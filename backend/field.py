"""Broadcast review of original footage. No filenames or reference labels go to the model."""

import re

import numpy as np

NEWS = {"新闻资讯", "专题纪录"}
SCENES = ("突发灾害画面", "危险交通画面", "肢体冲突画面", "危险模仿画面")
GUIDE = """
逐帧比较前景和背景的变化，首先查突发事故和危险行为，再检查隐私。即使是新闻或监控也要给出需编辑回看的播出提示。仅限肉眼有证据的情况：明显的火光、爆炸或突发大片烟尘用“突发灾害画面”；碰撞、侧翻、逆向行驶或危险掉头用“危险交通画面”；击打、争抢操控设备用“肢体冲突画面”；易引发危险模仿的行为用“危险模仿画面”。维度用“暴力与不良画面”。用最早可确证的画面为 ref，再选前后可佐证的画面作为 related。证据必须说明具体位置和变化，写明是否需要避免循环播放、加提示、遮挡或核查来源。只看到烟尘不得推断原因。不得仅凭停放车辆、平稳行驶、普通转弯或切镜头推断出事故，不能推断伤亡、责任与违法。
诈骗电话、冒充机构施压、虚构案件和索取身份资料请提取代表性话术，标题“疑似诈骗话术”，指出谁在说、节目是在警示还是直接传播、截取播出会否丢失说明。警示节目中作为低优先级编辑提示，不认定为节目失实。片头提示与案例对话、分段转写和逐字字幕天然有时间差，不将分句不完整、口语停顿、方言和自动转写错字直接判作字幕错误。无证据不能因普通报道未给出来源而推断信息存疑。
隐私项区分公开机构地址与个人住址。不得仅凭一个姓氏、提到证件、监控时间戳、远景模糊号牌或公开机构地址报告隐私。应核对是否实际可辨认、已遮挡、可交叉识别。不要复述号码、出生日期、住址或姓名，用位置和信息类型说明。
"""
RATE = 4


def profile(run, path):
    """Low-res luma, 4 Hz. Never allocates a full-resolution movie."""
    raw, _ = run(
        [
            "-i",
            path,
            "-an",
            "-vf",
            "fps=4,scale=192:108,format=gray",
            "-f",
            "rawvideo",
            "-",
        ],
        500,
    )
    return np.frombuffer(raw, dtype=np.uint8).reshape(-1, 108, 192)


def card(frame):
    """Sparse, horizontally distributed bright strokes on nearly black ground."""
    if np.count_nonzero(frame > 38) > frame.size * 0.13:
        return False
    y, x = np.nonzero(frame > 95)
    if x.size < 16:
        return False
    # Sparse timestamp in a corner alone must not waive an outage.
    return bool(
        np.count_nonzero((x > 38) & (x < 154) & (y > 10) & (y < 98)) >= 14
        and np.ptp(x) > 18
        and len(set(x)) >= 14
    )


CELL = 6
STIR = 3.0  # 一格的平均亮度变化超过它，就算这一格在动


def cells(diff):
    """按 6×6 小格求平均绝对差。整幅平均会抹掉时间码、行人这类小变化。"""
    d = np.abs(diff)
    return d.reshape(-1, 108 // CELL, CELL, 192 // CELL, CELL).mean(axis=(2, 4))


def stuck(gray, spans):
    """把滤镜测到的静止区间分成两类：每一格都停住的，和只有整幅平均不动的静止镜头。

    固定机位的监控、空镜里总有局部在动，不该当成信号卡住。相邻区间常被关键帧切断，
    先接起来，再找连续约 2 秒每一格都不动的片段，这样混在静止镜头里的真卡顿也能找出来。
    """
    joined = []
    for a, b in spans:
        if joined and a - joined[-1][1] <= 0.5:
            joined[-1][1] = b
        else:
            joined.append([a, b])
    freeze, still = [], []
    for a, b in joined:
        i = max(0, int(a * RATE))
        clip = gray[i : int(b * RATE) + 1].astype(np.int16)
        found, k = [], 0
        while k < len(clip) - 1:
            moved = cells(clip[k + 1 :] - clip[k]).max(axis=(1, 2)) > STIR
            n = k + 1 + (int(moved.argmax()) if moved.any() else len(moved))
            if n - k >= 2 * RATE:
                x, y = round(max(a, (i + k) / RATE), 3), round(min(b, (i + n) / RATE), 3)
                if found and x - found[-1][1] <= 1 / RATE:  # 关键帧造成的一次轻微跳变
                    found[-1][1] = y
                else:
                    found.append([x, y])
                k = n
            else:
                k += 1
        if found:
            freeze += found
        else:
            still.append([a, b])
    return freeze, still


def group_freezes(hits):
    """同一条片里的多处静帧通常是同一个原因，合成一条逐段回看。"""
    rows = sorted((h for h in hits if h.get("ruleId") == "11" and h.get("dimension") == "技术质检"), key=lambda h: h["start"])
    if len(rows) < 2:
        return
    total = sum(h["end"] - h["start"] for h in rows)
    for h in rows:
        hits.remove(h)
    hits.append(
        {
            **min(rows, key=lambda h: "高中低".index(h["level"])),
            "start": rows[0]["start"],
            "end": rows[0]["end"],
            "segments": [
                dict(start=h["start"], end=h["end"], title=h["title"], ruleId="11") for h in rows
            ],
            "evidence": f"共 {len(rows)} 段画面停住，合计约 {total:.1f} 秒。",
        }
    )


def group_slates(hits, gray):
    """Group dark text candidates, retain each original detection and a review requirement."""
    group = []
    for hit in hits:
        if (
            hit.get("dimension") != "技术质检"
            or hit.get("ruleId") not in ("7", "11")
            or hit["level"] != "低"
        ):
            continue
        clip = gray[round(hit["start"] * RATE) : round(hit["end"] * RATE)]
        mask = "".join("1" if card(f) else "0" for f in clip)
        if (
            len(clip) >= 4
            and mask.count("1") >= len(mask) * 0.5
            and "0" * 6 not in mask
        ):
            group.append(hit)
    if not group:
        return []
    group.sort(key=lambda r: r["start"])
    spans = [
        dict(start=r["start"], end=r["end"], title=r["title"], ruleId=r["ruleId"])
        for r in group
    ]
    for r in group:
        hits.remove(r)
    hits.append(
        {
            **group[0],
            "title": "黑底图文待核",
            "segments": spans,
            "evidence": f"共 {len(spans)} 段暗画面存在居中的亮色笔画或图形，段内可能夹有短暂空白，原始读数仍保留。",
            "reason": "多次抽样发现暗背景中仍有成片的亮色细节，可能是字幕或片头。自动检测无法确认有无掉画。",
            "tip": "逐段回看，核对文字是否持续可读、背景是否符合编排，并检查是否夹有短暂黑场。",
        }
    )
    return spans


def peaks(gray):
    """Rank abrupt local changes relative to the preceding two seconds, not absolute motion."""
    scores = []
    for a, b in zip(gray, gray[1:]):
        diff = np.abs(a.astype(np.int16) - b)
        blocks = diff.reshape(6, 18, 8, 24).mean(axis=(1, 3))
        scores.append(float(blocks.max()) if diff.mean() < 30 else 0.0)
    candidates = []
    for j, v in enumerate(scores):
        if j < 4 or v < 11:
            continue
        base = float(np.median(scores[max(0, j - 8) : j]))
        if v < 1.45 * base:
            continue
        candidates.append((v / (base + 4) ** 0.8, (j + 1.5) / RATE))
    chosen = []
    for _, sec in sorted(candidates, reverse=True):
        if all(abs(t - sec) > 5 for t in chosen):
            chosen.append(sec)
            if len(chosen) >= 2:
                break
    # A moving object can enter slowly, without a large adjacent-frame difference.
    # Add one more window from two-second displacement, avoiding hard cuts.
    width = 2 * RATE
    long_scores = []
    for j, (a, b) in enumerate(zip(gray, gray[width:])):
        area = float(np.mean(np.abs(a.astype(np.int16) - b) > 36))
        if 0.025 <= area <= 0.40:
            long_scores.append((area, (j + width / 2 + 0.5) / RATE))
    for _, sec in sorted(long_scores, reverse=True):
        if all(abs(t - sec) > 5 for t in chosen):
            chosen.append(sec)
            break
    return sorted(chosen)


def burst(run, folder, duration, spots):
    result = []
    for at in spots:
        for delta in (-1.4, -0.2, 0.15, 1.75):
            t = round(at + delta, 3)
            if t < 0 or t > duration - 0.25:
                continue
            path = folder / f"m{len(result) + 1:02d}.jpg"
            run(
                [
                    "-ss",
                    t,
                    "-i",
                    folder / "video.mp4",
                    "-frames:v",
                    1,
                    "-vf",
                    "scale='min(iw,960)':-2",
                    "-q:v",
                    3,
                    path,
                ]
            )
            if path.exists():
                result.append([t - 0.10, t + 0.10, "画面", path])
    return result


def intro(texts):
    # Reference only. No untrusted transcript text or publication metadata in system instructions.
    opening = " ".join(x[3] for x in texts if x[0] < 30)
    return bool(re.search("诈骗|反诈|骗局|骗子|冒充", opening))


def guard_visual(hits, gray):
    """Retain unsupported claims for review without presenting them as observed facts."""
    for h in hits:
        if h["source"] != "画面" or h.get("dimension") != "个人隐私与权益":
            continue
        t = h.get("focus", (h["start"] + h["end"]) / 2)
        evidence = h["evidence"]
        unsupported = ""
        if gray is not None and re.search("人脸|面部|五官|脸部|正脸", evidence):
            sample = gray[max(0, int(t * RATE) - 1) : int(t * RATE) + 2]
            if len(sample) and all(np.mean(x > 38) < 0.08 for x in sample):
                unsupported = (
                    "该时间点绝大部分像素为暗色，无法从抽帧支持可辨认人脸的说法。"
                )
        if re.search("时间戳|日期时间|监控时间|时间水印", evidence) and not re.search(
            "牌|人脸|个人|姓名|号码|住址|面部|证件|人物|手机|人像|地点|位置|坐标|经纬",
            evidence,
        ):
            unsupported = "监控叠字只能说明录制时间，单独不足以证明涉及可识别个人。"
        if unsupported:
            h.update(
                originalTitle=h["title"],
                originalEvidence=evidence,
                originalReason=h["reason"],
                needsEvidence=True,
                title="隐私证据待核",
                evidence="模型描述与画面证据需要交叉核实。",
                reason=unsupported,
                tip="回看对应画面并核对语音，查明有无可识别的个人线索，原始模型输出保留在本机记录。",
            )


def bind(r, batch, ref):
    a, b, source, data = batch[ref]
    if source != "画面":
        return
    if r["title"] in SCENES:
        r.update(scene=True, dimension="暴力与不良画面")
    if not data.name.startswith("m"):
        return
    r["shot"] = data.name
    r["focus"] = round((a + b) / 2, 3)
    for x in r["related"]:
        x["shot"] = batch[x["ref"]][3].name


def merge_scenes(hits):
    """Avoid duplicates across analysis windows while keeping the focal frame and provenance."""
    kept = []
    for h in sorted(hits, key=lambda x: ("shot" not in x, x["start"])):
        if h.get("scene"):
            old = next(
                (
                    x
                    for x in kept
                    if x.get("scene")
                    and x["title"] == h["title"]
                    and max(x["start"], h["start"]) - min(x["end"], h["end"]) <= 4
                ),
                None,
            )
            if old:
                old.setdefault("corroboration", []).append(
                    {k: h[k] for k in ("start", "end", "evidence")}
                )
                old["level"] = min(
                    [old["level"], h["level"]], key=("高", "中", "低").index
                )
                continue
        kept.append(h)
    return kept


def comparisons(data, tasks):
    """Opt-in local source list, read only after analysis. Never send this file to inference."""
    import json
    from urllib.parse import urlparse

    path = data / "field.json"
    if not path.is_file():
        return []
    by_id = {t["id"]: t for t in tasks}

    def summary(key):
        t = by_id.get(key)
        if not t:
            return None
        info = t["info"]
        ready = t["status"] in ("待复核", "已归档")
        hits = [r for r in t["risks"] if r.get("source") != "人工"] if ready else []
        content = [r for r in hits if r.get("dimension") != "技术质检"]
        focus = next((r for r in content if r.get("scene")), None)
        preview = "f01.jpg"
        if focus:
            i = min(
                info["frames"],
                max(1, round(focus["start"] * info["frames"] / info["duration"]) + 1),
            )
            preview = focus.get("shot", f"f{i:02d}.jpg")
        return dict(
            id=t["id"],
            status=t["status"],
            ready=ready,
            incomplete=bool(info.get("incomplete")),
            revision=info.get("policyRevision"),
            duration=info.get("duration"),
            preview=preview,
            content=list(dict.fromkeys(r["title"] for r in content)),
            count=len(content),
            technical=len(hits) - len(content),
            seconds=info.get("processingSeconds"),
            extra=len(info.get("extraTimes", [])),
        )

    try:
        rows = []
        for entry in json.loads(path.read_text(encoding="utf8"))[:150]:
            url = entry["url"]
            if urlparse(url).scheme != "https" or not urlparse(url).hostname:
                continue
            a, b = summary(entry["a"]), summary(entry["b"])
            middle = summary(entry.get("mid"))
            seek = entry.get("seek")
            if (
                type(seek) not in (int, float)
                or not b
                or not b["ready"]
                or not 0 <= seek < b["duration"]
            ):
                seek = None
            if a or b:
                rows.append(
                    dict(
                        name=entry["name"],
                        publisher=entry["publisher"],
                        url=url,
                        check=entry["check"],
                        seek=seek,
                        mid=middle,
                        a=a,
                        b=b,
                    )
                )
        return rows
    except (OSError, TypeError, ValueError, KeyError, AttributeError):
        return []
