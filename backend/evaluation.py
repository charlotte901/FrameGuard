"""Offline, pre-labelled target evaluation. Gold labels never enter the inference path."""

import json
from pathlib import Path
from statistics import mean


def ratio(num, den):
    return round(num / den, 4) if den else None


def metrics(rows, field):
    counted = [r for r in rows if r["available"]]
    pos = [r for r in counted if r["positive"]]
    neg = [r for r in counted if not r["positive"]]
    tp = sum(r[field] for r in pos)
    fp = sum(r[field] for r in neg)
    offsets = [
        r["priorityOffset" if field == "priority" else "offset"]
        for r in pos
        if r[field]
    ]
    return dict(
        tp=tp,
        fn=len(pos) - tp,
        fp=fp,
        tn=len(neg) - fp,
        recall=ratio(tp, len(pos)),
        miss=ratio(len(pos) - tp, len(pos)),
        fpr=ratio(fp, len(neg)),
        precision=ratio(tp, tp + fp),
        startError=round(mean(offsets), 3) if offsets else None,
    )


def evaluate(labels, tasks):
    """Require exact task identity; re-runs, incomplete tasks and human marks never inflate scores."""
    by_id = {t["id"]: t for t in tasks}
    rows, costs = [], []
    if not isinstance(labels, list) or len(labels) > 1000:
        raise ValueError("无效的评估清单")
    seen = set()
    for label in labels:
        tid = label["task"]
        a, b = label["start"], label["end"]
        if (
            tid in seen
            or type(label["positive"]) is not int
            or label["positive"] not in (0, 1)
            or not 0 <= a < b <= 900
            or not isinstance(label["target"], str)
        ):
            raise ValueError("标签或时段不合法")
        seen.add(tid)
        task = by_id.get(tid)
        row = dict(
            task=tid,
            name=label["name"],
            id=label["id"],
            target=label["target"],
            positive=label["positive"],
            available=False,
        )
        rows.append(row)
        if (
            not task
            or task["status"] not in ("待复核", "已归档")
            or task["info"].get("incomplete")
            or task["mode"] != "cloud"
            or task["kind"] != label["kind"]
        ):
            continue
        hits = [
            r
            for r in task["risks"]
            if r["source"] != "人工"
            and label["target"] in (r["title"], r.get("originalTitle"))
            and a < r["end"]
            and r["start"] < b
        ]
        urgent = [r for r in hits if r["level"] in ("高", "中")]
        other = sum(r not in hits and r["source"] != "人工" for r in task["risks"])
        cost = task["info"].get("processingSeconds")
        if cost is not None:
            costs.append(cost)

        def error(items, a=a, positive=label["positive"]):
            return (
                round(min(abs(r["start"] - a) for r in items), 3)
                if items and positive
                else None
            )

        row.update(
            available=True,
            anyHit=bool(hits),
            priority=bool(urgent),
            offset=error(hits),
            priorityOffset=error(urgent),
            others=other,
            cost=cost,
            levels=[r["level"] for r in hits],
        )
    return dict(
        rows=rows,
        valid=sum(r["available"] for r in rows),
        all=metrics(rows, "anyHit"),
        priority=metrics(rows, "priority"),
        seconds=round(mean(costs), 2) if costs else None,
    )


def snapshot(data, tasks):
    path = Path(data) / "evaluation.json"
    if not path.is_file():
        return None
    try:
        return evaluate(json.loads(path.read_text(encoding="utf-8")), tasks)
    except (OSError, ValueError, TypeError, KeyError):
        return {"error": "评估清单无效，请核对样本 ID、节目类型、标注和时间区间。"}
