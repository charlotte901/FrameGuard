import {
  $,
  $$,
  icon,
  esc,
  stamp,
  clock,
  tc,
  short,
  state as S,
  api,
  button as btn,
  action as ib,
  pill,
  toneOf,
  opts,
  empty,
  modal,
  formBox,
  toast,
  confirmBox,
  go,
  canReview,
  media,
  download,
} from "./core.js";

let chosen,
  tab = "risks",
  level = "全部",
  dimension = "",
  frame = 0,
  burned = "";
const done = (t) => t.risks.filter((x) => x.decision !== "待复核").length;
const final = (t) => t.risks.filter((x) => x.decision === "确认风险").length;
const fpsOf = (t) => t.info?.fps || 25;
const at = (x) => Math.floor(x * 100) / 100;
const editable = () => canReview() && !S.task.report;
const local = (t) => (t.info?.mode || t.mode) === "local";
const video = () => $("#video");
const span = (r) => Math.max(0, r.end - r.start).toFixed(1) + " 秒";

function jump(sec, play = false) {
  const v = video();
  if (!v) return;
  v.currentTime = Math.max(0, Math.min(sec, (S.task.info.duration || 0) - 0.01));
  if (play) v.play().catch(() => {});
  else v.pause();
  paint();
}

// ---- 页头 ------------------------------------------------------------------
const inField=()=>location.hash.split("/")[3]==="field";
function head(t, active) {
  const info = t.info || {};
  const state = t.report?.decision || (t.escalated ? "待复审" : t.status);
  const actions = [
    active && S.session.configured ? btn("ask", "AI 助手", "sparkles") : "",
    active ? btn("report", "审核报告", "file-text") : "",
    active || t.status === "失败" ? btn("retry", "重新初筛", "refresh-cw") : "",
  ].join("");
  const meta = [
    `<span>${icon("tag", 14)}${esc(t.kind)}</span>`,
    `<span>${icon("clock", 14)}${stamp(t.created)}</span>`,
    active ? `<span>${icon("monitor", 14)}${info.width} × ${info.height} · ${Math.round(fpsOf(t))} fps</span>` : "",
    active ? `<span>${icon("film", 14)}${short(info.duration)}</span>` : "",
    `<span class="tc" title="任务编号 ${t.id}">#${t.id.slice(0, 8)}</span>`,
  ].join("");
  return `<div class="detail-head">
    <a class="back" href="${inField()?"#/field":"#/tasks"}">${icon("arrow-left", 15)}${inField()?"原片实测":"审核任务"}</a>
    <div class="detail-title"><h1>${esc(t.title)}</h1>${pill(state)}${pill(local(t) ? "本地初筛" : "云端初筛")}</div>
    <div class="meta">${meta}</div>
    <div class="detail-actions">${actions}</div></div>`;
}

// ---- 初筛进度 --------------------------------------------------------------
function runView(t) {
  const failed = t.status === "失败";
  const steps = local(t)
    ? [
        [8, "校验与转码"],
        [30, "抽帧、技术质检与响度测量"],
        [45, "读取 AIGC 隐式标识"],
        [96, "规则匹配，生成风险清单"],
      ]
    : [
        [8, "校验与转码"],
        [30, "抽帧、技术质检与响度测量"],
        [45, "读取 AIGC 隐式标识"],
        [58, "DeepSeek 语音转写"],
        [68, "DeepSeek 画面与文本研判"],
        [96, "合并证据，生成风险清单"],
      ];
  const p = t.percent || 0;
  const items = steps
    .map(([th, name], i) => {
      const next = steps[i + 1]?.[0] ?? 101;
      let cls = "";
      if (p >= next) cls = "done";
      else if (p >= th && t.status !== "排队中") cls = failed ? "fail" : "now";
      const mark =
        cls === "done"
          ? icon("check", 13)
          : cls === "now"
            ? icon("loader-circle", 13).replace('class="ic"', 'class="ic spin"')
            : cls === "fail"
              ? icon("x", 13)
              : i + 1;
      return `<li class="${cls}"><span>${mark}</span><span>${name}</span></li>`;
    })
    .join("");
  return `<section class="card run" aria-live="polite">
    <div class="run-visual ${failed ? "failed" : ""}" aria-hidden="true"><div class="film">${"<i></i>".repeat(14)}</div><div class="scanline"></div><div class="pct">${p}<small>%</small></div></div>
    <div class="run-body">
      <div><p class="eyebrow">${esc(t.status)}</p><h2>${esc(t.stage)}</h2></div>
      <div class="progress ${failed ? "" : ""}" role="progressbar" aria-valuenow="${p}" aria-valuemin="0" aria-valuemax="100"><i style="width:${p}%"></i></div>
      <ol class="steps">${items}</ol>
      <p class="hint">${failed ? "任务未完成，没有生成审核结论。可以检查素材后重新初筛。" : "任务在后台处理，可以离开此页；完成后页面会自动更新。"}</p>
      ${failed ? btn("retry", "重新初筛", "refresh-cw", "primary") : `<a class="link" href="#/tasks">返回任务列表${icon("arrow-right", 14)}</a>`}
    </div></section>`;
}

// ---- 监看区与时间轴 --------------------------------------------------------
function stage(t) {
  const info = t.info;
  return `<section class="stage" aria-label="监看区">
    <div class="screen" id="screen">
      <video id="video" preload="metadata" playsinline crossorigin="use-credentials" poster="${media(t.id, "f01.jpg")}" src="${media(t.id)}"></video>
      <div class="screen-tags" id="burn"></div>
      <button class="big-play" data-act="play" aria-label="播放">${icon("play", 26)}</button>
      <span class="screen-corner">${info.width}×${info.height} · ${Math.round(fpsOf(t))}p</span>
    </div>
    <div class="transport">
      <button class="tbtn" data-act="prev-risk" title="上一项风险（K）" aria-label="上一项风险">${icon("skip-back", 17)}</button>
      <button class="tbtn txt skip-sec" data-act="seek" data-d="-5" title="后退 5 秒（Shift + ←）">−5s</button>
      <button class="tbtn play" data-act="play" id="playbtn" title="播放 / 暂停（空格）" aria-label="播放">${icon("play", 18)}</button>
      <button class="tbtn txt skip-sec" data-act="seek" data-d="5" title="前进 5 秒（Shift + →）">+5s</button>
      <button class="tbtn" data-act="next-risk" title="下一项风险（J）" aria-label="下一项风险">${icon("skip-forward", 17)}</button>
      <div class="tc-read" aria-label="当前时间码"><span id="tcnow">${tc(0, fpsOf(t))}</span><small>/ ${tc(info.duration, fpsOf(t))}</small></div>
      <span class="spacer"></span>
      <select class="rate" id="rate" aria-label="播放速度">${[0.5, 1, 1.5, 2].map((r) => `<option value="${r}" ${r === 1 ? "selected" : ""}>${r}×</option>`).join("")}</select>
      <button class="tbtn" data-act="mute" id="mutebtn" title="静音" aria-label="静音">${icon("volume-2", 17)}</button>
      <button class="tbtn" data-act="fullscreen" title="全屏" aria-label="全屏">${icon("maximize", 17)}</button>
    </div>
    <div class="timeline" id="timeline">${timeline(t)}</div>
  </section>`;
}
function wavePath(wave) {
  const n = 240;
  const step = Math.max(1, wave.length / n);
  const pts = [];
  for (let i = 0; i < n; i++) {
    const a = Math.floor(i * step);
    const b = Math.max(a + 1, Math.floor((i + 1) * step));
    let m = 0;
    for (let j = a; j < b && j < wave.length; j++) m = Math.max(m, wave[j]);
    pts.push(Math.max(1.5, m * 0.46));
  }
  const top = pts.map((v, i) => `${i},${(50 - v).toFixed(1)}`).join(" L");
  const bottom = pts
    .map((v, i) => `${i},${(50 + v).toFixed(1)}`)
    .reverse()
    .join(" L");
  return `<svg viewBox="0 0 ${n - 1} 100" preserveAspectRatio="none" aria-hidden="true"><path d="M${top} L${bottom}Z"/></svg>`;
}
function pack(risks) {
  const ends = [];
  const lane = {};
  [...risks]
    .sort((a, b) => a.start - b.start || b.end - a.end)
    .forEach((r) => {
      let i = ends.findIndex((e) => e <= r.start);
      if (i < 0) {
        i = ends.length;
        ends.push(0);
      }
      ends[i] = r.end;
      lane[r.id] = i;
    });
  return { lane, count: Math.max(1, ends.length) };
}
function riskLane(t) {
  const d = t.info.duration || 1;
  const { lane, count } = pack(t.risks);
  return {
    height: count * 18 + 6,
    html: t.risks
      .map(
        (r) =>
          `<button class="band ${r.level} ${r.decision} ${r.id === chosen ? "on" : ""}" data-act="locate" data-id="${r.id}" style="left:${(r.start / d) * 100}%;width:${(Math.max(r.end - r.start, 0) / d) * 100}%;top:${4 + lane[r.id] * 18}px" title="${esc(r.level)}风险 · ${esc(r.title)} · ${clock(r.start)}–${clock(r.end)}" aria-label="${esc(r.level)}风险：${esc(r.title)}，${clock(r.start)}"></button>`,
      )
      .join(""),
  };
}
function timeline(t) {
  const info = t.info;
  const d = info.duration || 1;
  const pct = (x) => (x / d) * 100 + "%";
  const step = [1, 2, 5, 10, 15, 30, 60, 120, 300, 600].find((s) => d / s <= 9) || 900;
  const ticks = [];
  for (let x = 0; x < d; x += step)
    ticks.push(`<span style="left:${pct(x)}">${x >= 3600 ? clock(x) : clock(x).slice(3)}</span>`);
  const n = info.frames || 0;
  const frames = Array.from(
    { length: n },
    (_, i) => `<img alt="" loading="lazy" src="${media(t.id, "f" + String(i + 1).padStart(2, "0") + ".jpg")}">`,
  ).join("");
  const cues = t.texts
    .map(
      ([a, b, src, text]) =>
        `<span class="cue ${esc(src)}" style="left:${pct(a)};width:${pct(Math.max(b - a, 0))}" title="${clock(a)} ${esc(src)}：${esc(text.slice(0, 60))}"></span>`,
    )
    .join("");
  const lane = riskLane(t);
  return `<div class="tl-ruler"><span></span><div class="ticks">${ticks.join("")}</div></div>
    <div class="tl-lane lane-frames"><span class="tl-label">画面<em>${n}</em></span><div class="tl-track" data-seek>${frames}</div></div>
    <div class="tl-lane lane-audio"><span class="tl-label">音频</span><div class="tl-track" data-seek>${info.audio ? wavePath(info.wave || []) : ""}</div></div>
    <div class="tl-lane lane-text"><span class="tl-label">文本<em>${t.texts.length}</em></span><div class="tl-track" data-seek>${cues}</div></div>
    <div class="tl-lane lane-risk"><span class="tl-label">风险<em>${t.risks.length}</em></span><div class="tl-track" id="risklane" data-seek style="height:${lane.height}px">${lane.html}</div></div>
    <div class="tl-overlay"><span class="playhead" id="playhead" style="left:0"></span><span class="hoverline" id="hoverline"><span></span></span></div>`;
}
function paint() {
  const v = video();
  const t = S.task;
  if (!v || !t) return;
  const d = t.info.duration || 1;
  const now = v.currentTime || 0;
  const ph = $("#playhead");
  if (ph) ph.style.left = Math.min(100, (now / d) * 100) + "%";
  const read = $("#tcnow");
  if (read) read.textContent = tc(now, fpsOf(t));
  const live = t.risks.filter((r) => r.start <= now && now < r.end);
  const key = live.map((r) => r.id).join();
  if (key !== burned) {
    burned = key;
    const el = $("#burn");
    if (el)
      el.innerHTML = live
        .slice(0, 3)
        .map((r) => `<span class="burn ${r.level}"><i></i>${esc(r.title)}</span>`)
        .join("") + (live.length > 3 ? `<span class="burn">+${live.length - 3}</span>` : "");
  }
}
function loop() {
  paint();
  const v = video();
  if (v && !v.paused) frame = requestAnimationFrame(loop);
}
function bindStage(t, resume) {
  const v = video();
  const screen = $("#screen");
  const setPlaying = (on) => {
    screen?.classList.toggle("playing", on);
    const pb = $("#playbtn");
    if (pb) {
      pb.innerHTML = icon(on ? "pause" : "play", 18);
      pb.setAttribute("aria-label", on ? "暂停" : "播放");
    }
  };
  v.onplay = () => {
    setPlaying(true);
    cancelAnimationFrame(frame);
    frame = requestAnimationFrame(loop);
  };
  v.onpause = () => {
    setPlaying(false);
    cancelAnimationFrame(frame);
    paint();
  };
  v.onseeked = paint;
  v.ontimeupdate = () => v.paused && paint();
  v.onclick = () => (v.paused ? v.play().catch(() => {}) : v.pause());
  v.onerror = () => toast("视频暂时无法播放，请检查后端服务或浏览器解码支持");
  v.onvolumechange = () => {
    const m = $("#mutebtn");
    if (m) m.innerHTML = icon(v.muted ? "volume-x" : "volume-2", 17);
  };
  $("#rate").onchange = (e) => (v.playbackRate = +e.target.value);
  if (resume)
    v.addEventListener(
      "loadedmetadata",
      () => {
        v.currentTime = resume.time;
        if (!resume.paused) v.play().catch(() => {});
      },
      { once: true },
    );
  // 时间轴：按下拖动即擦洗定位，悬停显示时间
  const tl = $("#timeline");
  const area = () => $(".tl-overlay").getBoundingClientRect();
  const timeAt = (x) => {
    const r = area();
    return Math.max(0, Math.min(1, (x - r.left) / r.width)) * t.info.duration;
  };
  let scrubbing = false;
  tl.onpointerdown = (e) => {
    if (e.button !== 0 || e.target.closest(".band") || !e.target.closest("[data-seek]")) return;
    scrubbing = true;
    tl.setPointerCapture(e.pointerId);
    jump(timeAt(e.clientX));
  };
  tl.onpointermove = (e) => {
    const r = area();
    const inside = e.clientX >= r.left && e.clientX <= r.right;
    tl.classList.toggle("hovering", inside && !scrubbing);
    if (inside) {
      const hl = $("#hoverline");
      hl.style.left = ((e.clientX - r.left) / r.width) * 100 + "%";
      hl.firstChild.textContent = clock(timeAt(e.clientX));
    }
    if (scrubbing) jump(timeAt(e.clientX));
  };
  tl.onpointerup = tl.onpointercancel = () => (scrubbing = false);
  tl.onpointerleave = () => tl.classList.remove("hovering");
  paint();
}

// ---- 仪表 ------------------------------------------------------------------
function gauge({ name, value, unit, ok, min, max, zone, zoneType, ticks, note }) {
  const pos = (x) => ((Math.min(max, Math.max(min, x)) - min) / (max - min)) * 100;
  const verdict = ok == null ? pill("未测") : pill(ok ? "达标" : "超标");
  return `<div class="gauge"><div class="gauge-head"><div><small>${name}</small><span class="readout">${value == null ? "—" : value.toFixed(1)}<small>${unit}</small></span></div>${verdict}</div>
    <div class="meter" role="img" aria-label="${name} ${value == null ? "未测" : value.toFixed(1) + " " + unit}，${note}">
      <div class="meter-track"><span class="meter-zone ${zoneType}" style="left:${pos(zone[0])}%;width:${pos(zone[1]) - pos(zone[0])}%"></span>${value == null ? "" : `<span class="meter-needle" style="left:${pos(value)}%"></span>`}</div>
      <div class="meter-scale">${ticks.map((x) => `<span style="left:${pos(x)}%">${x}</span>`).join("")}</div></div>
    <small>${note}</small></div>`;
}
function levelsCard(t) {
  const q = t.info.qc;
  if (!q) return "";
  return `<section class="card"><div class="card-head"><h2>${icon("gauge", 17)}音频电平</h2><small>GY/T 282-2014</small></div><div class="card-body">
    ${gauge({ name: "综合响度", value: q.loudness, unit: "LKFS", ok: q.loudnessOk, min: -40, max: -10, zone: [-26, -22], zoneType: "ok", ticks: [-40, -32, -24, -16, -10], note: "目标 −24 LKFS，容差 ±2 LU" })}
    ${gauge({ name: "真峰值", value: q.truePeak, unit: "dBTP", ok: q.truePeakOk, min: -30, max: 0, zone: [-2, 0], zoneType: "bad", ticks: [-30, -20, -10, 0], note: "上限 −2 dBTP" })}
    <p class="hint" style="margin-top:14px">响度范围 LRA ${q.lra == null ? "—" : q.lra.toFixed(1) + " LU"}，反映节目动态，仅作参考。</p>
  </div></section>`;
}
function eventsCard(t) {
  const q = t.info.qc;
  if (!q) return "";
  const kinds = [
    ["black", "黑场", "≥ 1.5 秒", "square"],
    ["freeze", "冻结帧", "≥ 2 秒，已排除黑场", "pause"],
    ["silence", "长时静音", "≥ 5 秒，低于 −48 dB", "volume-x"],
  ];
  const rowsHtml = kinds
    .map(([k, name, rule, ico]) => {
      const list = q[k] || [];
      if (!list.length)
        return `<div class="event">${icon(ico, 17)}<span><b>${name}</b><small>${rule}</small></span>${pill("未检出")}</div>`;
      return list
        .slice(0, 3)
        .map(
          ([a, b], i) =>
            `<button class="event" data-act="jump" data-time="${a}" title="跳到 ${clock(a)}">${icon(ico, 17)}<span><b>${name}${list.length > 1 ? ` ${i + 1}/${list.length}` : ""}</b><small>持续 ${(b - a).toFixed(1)} 秒 · ${rule}</small></span><span class="tc">${tc(a, fpsOf(t))}</span></button>`,
        )
        .join("");
    })
    .join("");
  return `<section class="card"><div class="card-head"><h2>${icon("activity", 17)}播出安全</h2><small>画面与音频事件</small></div><div class="card-body events">${rowsHtml}</div></section>`;
}
const AIGC_NOTE = {
  缺少显式标识: [
    "err",
    "已读取隐式标识，请核对片头、字幕与音轨中是否有相应的生成合成提示。",
  ],
  仅有显式标识: ["", "检测到疑似显式提示，未读取到隐式标识。请回看原文并核验内容来源。"],
  未检测到标识: ["info", "未检测到标识不代表内容不是 AI 生成，仍需结合画面人工判断。"],
  标识齐全: ["ok", "隐式与显式标识均已发现，请核对显式提示的位置与持续时间。"],
};
function aigcBody(t, compact = false) {
  const a = t.info.aigc;
  const where = a.visualChecked ? "字幕、语音和抽样画面" : "已提交的字幕";
  const implicit = a.implicit
    ? `服务提供者 <b>${esc(a.implicit.ContentProducer || "未填写")}</b> · 内容编号 <span class="tc">${esc(a.implicit.ProduceID || "未填写")}</span>`
    : '<span class="muted">原片元数据中未发现</span>';
  const explicit = a.explicit.length
    ? `<div class="chipline">${a.explicit
        .map(
          ([s, , src, text]) =>
            `<button class="chipbtn" data-act="jump" data-time="${s}"><span class="tc">${clock(s)}</span>${esc(src)}：${esc(text.slice(0, 24))}</button>`,
        )
        .join("")}</div>`
    : `<span class="muted">未在${where}中发现</span>`;
  const [tone, note] = AIGC_NOTE[a.status] || ["info", ""];
  return `<dl class="kv"><div><dt>隐式标识（文件元数据）</dt><dd>${implicit}</dd></div><div><dt>显式标识（字幕、语音${a.visualChecked ? "、画面" : ""}）</dt><dd>${explicit}</dd></div></dl>
    ${compact ? "" : `<div class="notices" style="margin-top:14px">${a.visualChecked ? "" : `<div class="notice info">${icon("info", 15)}<span>本地模式未分析画面，画面内的显式提示需人工确认。</span></div>`}<div class="notice ${tone}">${icon(tone === "ok" ? "circle-check" : "triangle-alert", 15)}<span>${note}</span></div></div>`}`;
}
function aigcCard(t) {
  if (!t.info.aigc) return "";
  return `<section class="card span-all"><div class="card-head"><h2>${icon("tag", 17)}AIGC 标识</h2>${pill(t.info.aigc.status)}</div><div class="card-body">${aigcBody(t)}<small style="display:block;margin-top:10px">依据 GB 45438-2025</small></div></section>`;
}
function facts(t) {
  const info = t.info;
  return `<div class="facts" id="facts">${[
    ["画面采样", info.frames + " 帧" + (info.extraTimes?.length ? " + " + info.extraTimes.length + " 张动态补帧" : "")],
    ["语音转写", local(t) ? "未启用" : info.audio ? info.asr + " 段" : "无音轨"],
    ["云端研判", local(t) ? "本地模式" : info.aiBatches + " / " + info.batches + " 组"],
    ["已确认风险", final(t) + " 项"],
  ]
    .map(([k, v]) => `<div><small>${k}</small><b>${v}</b></div>`)
    .join("")}</div>`;
}
function scopeCard(t) {
  const warns = t.warnings
    .map((w) => `<div class="notice">${icon("triangle-alert", 15)}<span>${esc(w)}</span></div>`)
    .join("");
  return `<section class="card span-all"><div class="card-head"><h2>${icon("scan-search", 17)}分析范围</h2><small>${esc(t.info.model)}</small></div><div class="card-body stack" style="gap:12px">
    ${facts(t)}${warns ? `<div class="notices">${warns}</div>` : ""}
    <p class="hint">画面按约 ${(t.info.duration / Math.max(1, t.info.frames)).toFixed(1)} 秒一帧抽样，语音按 15 秒分段定位，时间轴显示的是证据所在区间。提交结论前请完整审看原片。</p></div></section>`;
}
function verdictCard(t) {
  if (t.report) {
    const tone = toneOf(t.report.decision);
    return `<section class="card verdict"><span class="tone-icon ${tone}">${icon(t.report.decision === "复核通过" ? "circle-check" : "clipboard-check", 20)}</span><div class="grow"><b>复核结论：${esc(t.report.decision)}</b><p>${esc(t.report.note)}</p><small>${esc(t.report.actor)} · ${stamp(t.report.time)}</small></div></section>`;
  }
  if (t.escalated)
    return `<div class="notice">${icon("triangle-alert", 15)}<span>${esc(t.escalator || "审核员")} 已提请复审，任务保留在复核队列中，等待其他审核员处理。</span></div>`;
  return "";
}

// ---- 主视图 ----------------------------------------------------------------
export function review(view, t, keep = false) {
  const active = t.status === "待复核" || !!t.report;
  if (!active) {
    view.innerHTML = head(t, false) + runView(t);
    return;
  }
  const old = video();
  const at = inField() ? Number(location.hash.split("/")[4]) : NaN;
  const manual = Number.isFinite(at) && at>=0 && at<t.info.duration;
  const resume = keep && old ? { time: old.currentTime, paused: old.paused } : manual ? {time:at,paused:true}: null;
  cancelAnimationFrame(frame);
  burned = "";
  if (!keep) {
    tab = "risks";
    level = "全部";
    dimension = "";
  }
  if (!keep || !t.risks.some((r) => r.id === chosen))
    chosen = (priority(t.risks).find((r) => r.decision === "待复核") || priority(t.risks)[0])?.id;
  view.innerHTML =
    head(t, true) +
    (manual?`<div class="field-summary"><b>人工回看点 · ${at.toFixed(2)} 秒</b>此时间由实测人员选定，与右侧模型提示独立。<button class="link" data-act="jump" data-time="${at}">返回该画面</button></div>`:"") +
    `<div class="workbench">
      <div class="bench-main">${stage(t)}<div id="crosscheck"></div>${motionStrip(t)}${verdictCard(t)}
        <div class="instruments">${levelsCard(t)}${eventsCard(t)}${aigcCard(t)}${scopeCard(t)}</div>
      </div>
      <aside class="card inspector" aria-label="风险检查器"><div class="tabs" id="tabs" role="tablist"></div><div id="filters"></div><div id="feed" class="feed"></div><div id="resolve" class="insp-foot"></div></aside>
    </div>`;
  const initial = t.risks.find(r=>r.id===chosen);
  bindStage(t, resume || (initial ? {time: focusTime(initial),paused:true} : null));
  draw();
}
// 审核顺序与媒体时间轴相互独立。低优先级引用也必须复核。
const dim = r => r.dimension || (r.source === "人工" ? "人工标注" : "未分类");
const rank = r => (r.scene && r.level==="中" ? -0.5 : 0) + (r.advisory ? 20 : dim(r)==="技术质检" ? 10 : 0) + ["高","中","低"].indexOf(r.level);
const priority = rows => [...rows].sort((a,b)=>rank(a)-rank(b) || a.start-b.start);
function focusTime(r) {
  if (Number.isFinite(r.focus)) return r.focus;
  const pic = r.related?.find(p=>p.source==="画面" && p.start<r.end && p.end>r.start);
  if (r.source==="画面" && r.by.includes("DeepSeek")) return r.start + Math.min((r.end-r.start)/2, S.task.info.duration/S.task.info.frames/2);
  if (pic && r.source==="语音") return (pic.start+pic.end)/2;
  return r.start;
}
function contextText(r) {
  return r.advisory ? "警示引用 · 原" + r.originalLevel + "风险，建议核实后排除" : r.context;
}
function reasoning(r) {
  const ai = r.by.includes("DeepSeek") && !r.by.includes("安全审核") && r.source!=="人工";
  return `${r.comparison ? `<div class="compare-values" aria-label="${esc(r.comparison.subject)}"><small>口播转写</small><b>${esc(r.comparison.speech)}</b><span>≠</span><small>画面读数</small><b>${esc(r.comparison.visual)}</b></div>` : ""}
    ${r.reason ? `<p class="ev-label">${icon(ai?"sparkles":"scan-search",14)}${ai?"AI 判断依据":"触发依据"}</p><p>${esc(r.reason)}</p>` : ""}
    ${r.contextReason ? `<div class="reading ${r.advisory?"advice":""}"><b>AI 语境辨析 · ${esc(contextText(r))}</b><p>${esc(r.contextReason)}</p></div>` : ""}`;
}
function crosscheck(t, r) {
  if (!r) return "";
  const clips = t.texts.filter(([a,b])=>a<r.end && b>r.start).slice(0,4);
  const refs = (r.related || []).filter(p=>p.source==="画面");
  const points = r.source==="画面" ? [focusTime(r),...refs.map(p=>(p.start+p.end)/2)] : refs.length ? refs.map(p=>(p.start+p.end)/2) : [focusTime(r)];
  const interval = t.info.duration / t.info.frames;
  const thumbs = [...new Set(points.map(a=>Math.max(1,Math.min(t.info.frames,Math.floor(a/interval)+1))))].slice(0,3);
  const shots=r.shot ? [{name:r.shot,time:r.focus},...refs.filter(p=>p.shot).map(p=>({name:p.shot,time:(p.start+p.end)/2}))].slice(0,3).sort((a,b)=>a.time-b.time)
    : thumbs.sort((a,b)=>a-b).map(n=>({name:"f"+String(n).padStart(2,"0")+".jpg",time:(n-.5)*interval}));
  return `<section class="card cross-card"><div class="card-head"><h2>${icon("scan-eye",17)}证据对照</h2>
    <button class="link" data-act="replay" data-id="${r.id}">${icon("play",14)}从前 2 秒回看</button></div>
    <div class="cross-grid"><div class="contact-strip">${shots.map(({name,time})=>{
      return `<button data-act="jump" data-time="${time}" aria-label="定位抽样画面 ${tc(time,fpsOf(t))}"><img src="${media(t.id,name)}" alt=""><span>${tc(time,fpsOf(t))}</span></button>`;
    }).join("")}</div><div class="cross-text"><b>${r.shot?"动态补帧":refs.length?"关联抽帧":"同段抽帧"} · ${esc(r.title)}</b>
    ${clips.map(([a,b,src,text])=>`<button data-act="jump" data-time="${a}"><small>${esc(src)}　${clock(a)} – ${clock(b)}</small>${esc(text)}</button>`).join("") || `<p>${esc(r.evidence)}</p>`}
    <small>${clips.some(x=>x[2]==="语音")?"语音转写可能有误，请回听原声。":"抽样画面只能定位大致区间，请回看前后文。"}</small></div></div></section>`;
}
function motionStrip(t) {
  const times=t.info.extraTimes;
  if(!times?.length) return "";
  return `<section class="card motion-card"><div class="card-head"><h2>${icon("list-video",17)}动态补帧</h2><small>按画面变化选取 · ${times.length} 张</small></div>
    <div class="card-body"><div class="motion-strip">${times.map((time,i)=>`<button data-act="jump" data-time="${time}" aria-label="回看补帧 ${time.toFixed(2)} 秒"><img alt="" loading="lazy" src="${media(t.id,"m"+String(i+1).padStart(2,"0")+".jpg")}"><small>${time.toFixed(2)}s</small></button>`).join("")}</div>
    <p class="hint">补帧记录画面变化。即使模型没有标出风险，也可点击任一画面回看原视频。</p></div></section>`;
}
function riskItem(r) {
  const on = r.id === chosen;
  const t = S.task;
  const state =
    r.decision === "确认风险" ? icon("check", 13) : r.decision === "排除风险" ? icon("x", 13) : "";
  const body = on
    ? `<div class="evidence">
        <div class="ev-source">${esc(dim(r))}　/　${r.source === "画面" && r.by.includes("DeepSeek")?"抽帧描述":r.source==="语音"?"语音转写 · 待回听":esc(r.source)}</div>
        <div class="quote ${r.level}">${esc(r.evidence)}</div>
        ${r.segments ? `<div class="slate-links">${r.segments.map(seg=>`<button data-act="jump" data-time="${seg.start}" title="${esc(seg.title)} · ${(seg.end-seg.start).toFixed(1)} 秒">${clock(seg.start)} ${seg.title.includes("黑场")?"暗":"静"}</button>`).join("")}</div>`:""}
        ${reasoning(r)}
        <p class="ev-label">${icon("lightbulb", 14)}修改建议</p><p>${esc(r.tip)}</p>
        ${r.reviewer ? `<p class="verdict-note">${esc(r.reviewer)} · ${esc(r.decision)}${r.note ? "：" + esc(r.note) : ""}</p>` : ""}
        ${
          editable()
            ? `<div class="decide">${r.decision !== "待复核" ? btn("resolve-risk", "撤销<kbd>U</kbd>", "rotate-ccw", "sm ghost", 'data-v="待复核"') : ""}${btn("resolve-risk", "排除<kbd>N</kbd>", "x", "sm", 'data-v="排除风险"')}${btn("resolve-risk", "确认风险<kbd>Y</kbd>", "check", "sm confirm", 'data-v="确认风险"')}</div>`
            : ""
        }</div>`
    : "";
  return `<article id="r${r.id}" class="risk ${on ? "on" : ""} ${r.decision}">
    <button class="risk-btn" data-act="locate" data-id="${r.id}" aria-expanded="${on}">
      <span class="sev ${r.level}" title="${r.level}风险">${r.level}</span>
      <span><b>${esc(r.title)}${r.advisory?' <i class="advice-tag">警示引用</i>':""}</b><span class="sub"><span class="tc">${tc(r.start, fpsOf(t))}</span><span>${span(r)}</span><span>${esc(r.source)}</span><span>${esc(r.by)}</span></span></span>
      <span class="state ${r.decision}" title="${r.decision}">${state}</span>
    </button>${body}</article>`;
}
function draw() {
  const t = S.task;
  const within = visible();
  if (!within.some(r=>r.id===chosen)) chosen = within[0]?.id;
  $("#crosscheck").innerHTML = crosscheck(t, within.find(r=>r.id===chosen));
  const f = $("#facts");
  if (f) f.outerHTML = facts(t);
  const lane = riskLane(t);
  const rl = $("#risklane");
  if (rl) {
    rl.style.height = lane.height + "px";
    rl.innerHTML = lane.html;
  }
  const tabs = [
    ["risks", "风险", t.risks.length],
    ["texts", "转写与字幕", t.texts.length],
    ["log", "操作记录", t.events.length],
  ];
  $("#tabs").innerHTML = tabs
    .map(
      ([k, n, c]) =>
        `<button role="tab" aria-selected="${k === tab}" data-act="tab" data-tab="${k}" class="${k === tab ? "on" : ""}">${n}<em>${c}</em></button>`,
    )
    .join("");
  const levels = [
    ["全部", t.risks.length],
    ["待复核", t.risks.length - done(t)],
    ["高", t.risks.filter((r) => r.level === "高").length],
    ["中", t.risks.filter((r) => r.level === "中").length],
    ["低", t.risks.filter((r) => r.level === "低").length],
  ];
  $("#filters").innerHTML =
    tab === "risks" && t.risks.length
      ? `<div class="insp-bar"><div class="seg" aria-label="按等级筛选">${levels
          .map(
            ([v, c]) =>
              `<button data-act="level" data-level="${v}" class="${level === v ? "on" : ""}" aria-pressed="${level === v}">${v}<em>${c}</em></button>`,
          )
          .join("")}</div></div>`
      : "";
  if (tab === "risks" && t.risks.length) {
    const available = [...new Set(t.risks.map(dim))];
    $("#filters").insertAdjacentHTML("beforeend", `<div class="dimension-picker"><label for="dimension">审核维度</label><select id="dimension"><option value="">全部维度</option>${available.map(d=>`<option ${d===dimension?"selected":""} value="${esc(d)}">${esc(d)}（${t.risks.filter(r=>dim(r)===d).length}）</option>`).join("")}</select></div>`);
    $("#dimension").onchange = e=>{dimension=e.target.value; draw(); if(chosen)jump(focusTime(visible().find(r=>r.id===chosen)));$("#dimension").focus()};
  }
  const list = visible();
  $("#feed").innerHTML =
    tab === "log"
      ? t.events
          .slice()
          .reverse()
          .map(
            (e) =>
              `<div class="log"><small>${stamp(e.time)} · ${esc(e.actor)}</small><p>${esc(e.action)}</p></div>`,
          )
          .join("")
      : tab === "texts"
        ? t.texts
            .map(
              ([a, b, s, text]) =>
                `<button class="line" data-act="jump" data-time="${a}"><small><span class="tc">${tc(a, fpsOf(t))}</span>${esc(s)}</small><p>${esc(text)}</p></button>`,
            )
            .join("") || empty(local(t) ? "本地模式不做语音转写；未附加外挂字幕" : "没有转写文本或外挂字幕", "captions")
        : list.map(riskItem).join("") ||
          empty(
            t.risks.length ? "这个筛选条件下没有风险项" : "未发现疑点。抽样分析可能遗漏内容，仍需完整审看原片。",
            "shield-check",
          );
  const n = t.risks.length;
  const d = done(t);
  $("#resolve").innerHTML = `<div class="row"><span>已复核 <b>${d} / ${n}</b>${final(t) ? ` · 确认 <b>${final(t)}</b>` : ""}</span>${ib("keys", "keyboard", "快捷键（?）", "", "sm")}</div>
    <div class="progress ok" role="progressbar" aria-valuenow="${d}" aria-valuemin="0" aria-valuemax="${n}" aria-label="复核进度"><i style="width:${n ? (d / n) * 100 : 100}%"></i></div>
    ${editable() ? btn("submit", "提交复核结论", "clipboard-check", "primary block") : btn("report", "查看审核报告", "file-text", "block")}`;
}
const visible = () =>
  priority(S.task.risks.filter((r) =>
    (!dimension || dim(r)===dimension) &&
    (level === "全部" || (level === "待复核" ? r.decision === "待复核" : r.level === level))
  ));
function locate(id, play = false) {
  const r = S.task.risks.find((r) => r.id === id);
  if (!r) return;
  tab = "risks";
  chosen = id;
  if (!visible().some((x) => x.id === id)) {level = "全部";dimension = "";}
  draw();
  jump(focusTime(r), play);
  $("#r" + id)?.scrollIntoView({ block: "nearest", behavior: "smooth" });
}
function step(d) {
  const list = visible();
  if (!list.length) return;
  const i = list.findIndex((r) => r.id === chosen);
  locate(list[(i + d + list.length) % list.length].id);
}
async function change(body) {
  const t = S.task;
  S.task = await api("/tasks/" + t.id, "PATCH", { version: t.version, ...body });
}

// ---- 报告 ------------------------------------------------------------------
function report(t) {
  const info = t.info;
  const q = info.qc;
  const stampTone = { 复核通过: "green", 退回修改: "red", 提请复审: "amber" }[t.report?.decision] || "";
  const meta = [
    ["任务编号", `<span class="tc">${t.id.slice(0, 12)}</span>`],
    ["节目类型", esc(t.kind)],
    ["片长", short(info.duration)],
    ["分辨率", `${info.width} × ${info.height}`],
    ["初筛模式", local(t) ? "本地快速初筛" : "云端智能初筛"],
    ["分析引擎", esc(info.model)],
    ["提交时间", stamp(t.created)],
    ["归档时间", t.report ? stamp(t.report.time) : "未归档"],
  ];
  const qcRows = q
    ? [
        ["综合响度", q.loudness == null ? "—" : q.loudness.toFixed(1) + " LKFS", "−24 LKFS ±2 LU", q.loudnessOk],
        ["真峰值", q.truePeak == null ? "—" : q.truePeak.toFixed(1) + " dBTP", "≤ −2 dBTP", q.truePeakOk],
        ["响度范围", q.lra == null ? "—" : q.lra.toFixed(1) + " LU", "参考", null],
        ["黑场", q.black.length + " 处", "≥ 1.5 秒", q.black.length ? false : true],
        ["冻结帧", q.freeze.length + " 处", "≥ 2 秒", q.freeze.length ? false : true],
        ["长时静音", q.silence.length + " 处", "≥ 5 秒", q.silence.length ? false : true],
      ]
        .map(
          ([k, v, rule, ok]) =>
            `<tr><td>${k}</td><td class="tc">${v}</td><td>${rule}</td><td>${ok == null ? "—" : ok ? pill(k === "综合响度" || k === "真峰值" ? "达标" : "未检出") : pill(k === "综合响度" || k === "真峰值" ? "超标" : "检出")}</td></tr>`,
        )
        .join("")
    : "";
  const risks = priority(t.risks)
    .map(
      (r, i) =>
        `<section class="finding">
          <div class="finding-top">${pill(r.level)}<b>${esc(r.title)}</b><small>${esc(dim(r))} · ${esc(r.by)}</small>${pill(r.decision)}</div>
          <div class="finding-body"><div>
          <button class="report-time" data-act="report-jump" data-id="${r.id}">${icon("play",14)}${tc(r.start,fpsOf(t))} – ${tc(r.end,fpsOf(t))}</button>
          <div class="quote ${r.level}"><b>${esc(r.source)}</b>　${esc(r.evidence)}</div>
          ${(r.segments||[]).map(p=>`<small class="ref-row">${esc(p.title)} · ${tc(p.start,fpsOf(t))} – ${tc(p.end,fpsOf(t))}</small>`).join("")}
          ${(r.related||[]).map(p=>`<small class="ref-row">${esc(p.source)} · ${tc(p.start,fpsOf(t))}　${p.source==="画面"?"关联抽帧":esc(p.text)}</small>`).join("")}</div>
          <div>${reasoning(r)}<p class="ev-label">编辑建议</p><p>${esc(r.tip)}</p>
          ${r.reviewer?`<p class="verdict-note">${esc(r.reviewer)} · ${esc(r.decision)}　${esc(r.note)}</p>`:""}</div></div>
        </section>`,
    )
    .join("");
  modal(
    "审核报告",
    `<article class="paper">
      <header class="paper-head"><div><p class="eyebrow">帧鉴 FrameGuard · 内容风险审核报告</p><h1>${esc(t.title)}</h1><p>${esc(t.kind)} · ${short(info.duration)} · ${t.risks.length} 项风险，已确认 ${final(t)} 项</p></div><div class="paper-stamp ${stampTone}">${esc(t.report?.decision || "草稿")}</div></header>
      <dl class="paper-meta">${meta.map(([k, v]) => `<div><dt>${k}</dt><dd>${v}</dd></div>`).join("")}</dl>
      <h2>一、审核结论</h2>
      <div class="opinion">${t.report ? `<b>${esc(t.report.decision)}</b>　${esc(t.report.note)}<br><small>${esc(t.report.actor)} · ${stamp(t.report.time)}</small>` : "尚未归档，本报告为草稿。"}</div>
      <h2>二、风险证据与复核意见</h2>
      <p class="paper-guide">${local(t)?"本地匹配未分析语义。":esc(info.guide)}  ${info.extraTimes?.length?`均匀抽样之外补充 ${info.extraTimes.length} 张运动变化附近的画面。`:""}${info.slates?.length?`原始暗场与静帧读数中，${info.slates.length} 段按黑底图文合并待核。`:""}本次记录 ${t.risks.length} 项，待复核 ${t.risks.length-done(t)} 项。点击时间码可返回工作台复查。</p>
      ${risks || "<p>本次未检出疑点，仍需完整审看片段。</p>"}
      ${q ? `<h2>三、技术质检（GY/T 282-2014）</h2><table><thead><tr><th>项目</th><th>测量值</th><th>标准</th><th>判定</th></tr></thead><tbody>${qcRows}</tbody></table>` : ""}
      ${info.aigc ? `<h2>四、AIGC 标识核验（GB 45438-2025）</h2><p style="margin-bottom:8px">核验结果：${pill(info.aigc.status)}</p>${aigcBody(t, true)}` : ""}
      <h2>五、操作记录</h2>
      <table><thead><tr><th>时间</th><th>操作人</th><th>操作</th></tr></thead><tbody>${t.events.map((e) => `<tr><td class="tc">${stamp(e.time)}</td><td>${esc(e.actor)}</td><td>${esc(e.action)}</td></tr>`).join("")}</tbody></table>
      <h2>六、说明</h2>
      ${t.warnings.map((w) => `<div class="notice">${icon("triangle-alert", 14)}<span>${esc(w)}</span></div>`).join("")}
      <p style="margin-top:8px">本次启用规则：${t.rules.filter((r) => r.enabled).map((r) => esc(r.name)).join("、") || "无"}。</p>
      <p>抽样画面和分段语音可能遗漏内容。本报告用于辅助审核，不能替代正式播出审查。</p>
      <div class="sign"><div>审核员签字</div><div>日期</div></div>
      <p class="paper-foot">由帧鉴 FrameGuard 生成 · ${stamp(new Date())}</p>
    </article>`,
    btn("json", "导出 JSON", "download", "ghost spacer") +
      btn("close", "关闭") +
      btn("print", "打印 / 保存 PDF", "printer", "primary"),
    "wide",
  );
}

// ---- AI 助手 ---------------------------------------------------------------
function ask() {
  const t = S.task;
  modal(
    "AI 审核助手",
    `<div class="stack" style="gap:14px"><p class="hint">依据本任务的风险证据、转写文本、技术质检与复核记录回答，不会重新读取整部影片。请勿在问题中输入其他敏感信息。</p>
      <div class="chipline">${["按风险优先级列出修改清单", "哪些地方还需要人工核实？", "这条广告最主要的合规问题是什么？"].map((x) => `<button type="button" class="chipbtn" data-act="suggest">${x}</button>`).join("")}</div>
      <form id="ask" class="stack" style="gap:10px"><textarea name="question" maxlength="400" required placeholder="向 AI 提问，例如：这段解说词如何改写更合规？"></textarea><div class="row" style="justify-content:flex-end"><button class="btn primary">${icon("sparkles", 16)}发送问题</button></div></form>
      <div id="answer" aria-live="polite"></div></div>`,
    "",
    "wide",
  );
  const out = $("#answer");
  $("#ask").onsubmit = async (e) => {
    e.preventDefault();
    const b = e.submitter;
    b.disabled = true;
    out.innerHTML = `<div class="notice info">${icon("loader-circle", 15).replace('class="ic"', 'class="ic spin"')}<span>正在分析任务证据…</span></div>`;
    try {
      const { answer } = await api("/tasks/" + t.id + "/ask", "POST", Object.fromEntries(new FormData(e.target)));
      out.innerHTML = `<div class="quote" style="white-space:pre-wrap;line-height:1.8">${esc(answer)}</div><small style="display:block;margin-top:8px">由 DeepSeek 生成，仅供参考，结论以人工审核为准。</small>`;
    } catch (err) {
      out.innerHTML = `<div class="notice err">${icon("triangle-alert", 15)}<span>${esc(err.message)}</span></div>`;
    } finally {
      b.disabled = false;
    }
  };
}

// ---- 快捷键 ----------------------------------------------------------------
const KEYS = [
  ["复核", [
    ["J / K", "下一项 / 上一项风险"],
    ["Y", "确认风险"],
    ["N", "排除风险"],
    ["U", "撤销为待复核"],
    ["M", "在当前时间人工标注"],
  ]],
  ["播放", [
    ["空格", "播放 / 暂停"],
    ["← / →", "后退 / 前进 1 秒（按住 Shift 为 5 秒）"],
    [", / .", "上一帧 / 下一帧"],
  ]],
  ["其他", [
    ["?", "显示快捷键"],
    ["Ctrl K", "搜索任务与命令"],
  ]],
];
function keysHelp() {
  modal(
    "快捷键",
    `<div class="keys">${KEYS.map(([g, list]) => `<h3>${g}</h3>` + list.map(([k, v]) => `<kbd>${k}</kbd><span>${v}</span>`).join("")).join("")}</div><p class="hint" style="margin-top:16px">在输入框内或弹窗打开时，快捷键不生效。</p>`,
  );
}
export function shortcut(e) {
  if (!S.task || !video() || $("#modal").open) return;
  if (e.ctrlKey || e.metaKey || e.altKey) return;
  if (e.target.closest("input, textarea, select, [contenteditable]")) return;
  const v = video();
  const key = e.key.length === 1 ? e.key.toLowerCase() : e.key;
  const decide = (val) => {
    if (editable() && chosen) reviewAction("resolve-risk", { dataset: { v: val } });
  };
  const nudge = (s) => jump((v.currentTime || 0) + s);
  const handlers = {
    j: () => step(1),
    k: () => step(-1),
    y: () => decide("确认风险"),
    n: () => decide("排除风险"),
    u: () => decide("待复核"),
    m: () => editable() && reviewAction("mark"),
    "?": keysHelp,
    ArrowRight: () => nudge(e.shiftKey ? 5 : 1),
    ArrowLeft: () => nudge(e.shiftKey ? -5 : -1),
    ".": () => nudge(1 / fpsOf(S.task)),
    ",": () => nudge(-1 / fpsOf(S.task)),
    " ": () => {
      if (e.target.closest("button, video, a")) return false;
      v.paused ? v.play().catch(() => {}) : v.pause();
    },
  };
  const run = handlers[key];
  if (!run) return;
  if (run() !== false) e.preventDefault();
}

// ---- 操作 ------------------------------------------------------------------
export async function reviewAction(a, b, route) {
  const t = S.task;
  if (!t) return;
  const v = video();
  switch (a) {
    case "retry":
      return confirmBox(
        "重新初筛",
        local(t)
          ? "将按最新规则建立一个新任务，保留本次记录。本地模式不会调用云端服务。"
          : "将按最新规则建立一个新任务，保留本次记录。画面、音频和字幕会再次发送至 DeepSeek，按用量计费。",
        "重新初筛",
        async () => go("detail/" + (await api("/tasks/" + t.id + "/retry", "POST")).id),
      );
    case "play":
      if (v) v.paused ? v.play().catch(() => {}) : v.pause();
      return;
    case "seek":
      return v && jump(v.currentTime + +b.dataset.d);
    case "prev-risk":
      return step(-1);
    case "next-risk":
      return step(1);
    case "mute":
      if (v) v.muted = !v.muted;
      return;
    case "fullscreen":
      return $("#screen")?.requestFullscreen?.().catch(() => {});
    case "level":
      level = b.dataset.level;
      draw();
      if(chosen)jump(focusTime(visible().find(r=>r.id===chosen)));
      return;
    case "report-jump":
      $("#modal").close();
      locate(b.dataset.id);
      $("#screen")?.scrollIntoView({block:"nearest"});
      return;
    case "replay": {
      const risk = t.risks.find(r=>r.id===b.dataset.id);
      if(risk)jump(Math.max(0,risk.start-2),true);
      return;
    }
    case "tab":
      tab = b.dataset.tab;
      return draw();
    case "jump":
      return jump(+b.dataset.time);
    case "locate":
      return locate(b.dataset.id);
    case "resolve-risk": {
      const choice = b.dataset.v;
      if (choice === "待复核") {
        await change({ action: "resolve", risk: chosen, decision: choice });
        draw();
        return toast("已撤销，恢复为待复核");
      }
      const r = t.risks.find((x) => x.id === chosen);
      return formBox(
        choice + (r ? "：" + r.title : ""),
        `<div class="quote ${r?.level || ""}">${esc(r?.evidence || "")}</div><label>复核意见<textarea name="note" maxlength="600" autofocus placeholder="选填：补充核查依据或修改要求"></textarea></label>`,
        choice,
        async (data) => {
          await change({ action: "resolve", risk: chosen, decision: choice, ...data });
          const next = visible().find(x=>x.decision==="待复核") || priority(S.task.risks).find((x) => x.decision === "待复核");
          if (next) locate(next.id);
          else draw();
          toast(next ? "已保存，转到下一项待复核风险" : "全部风险已处理，可以提交复核结论");
        },
        choice === "确认风险" ? "danger" : "primary",
      );
    }
    case "mark": {
      const start = Math.min(at(v?.currentTime || 0), t.info.duration - 0.1);
      return formBox(
        "人工标注风险",
        `<label>风险名称<input required name="title" maxlength="32" autofocus placeholder="例如：画面出现未授权商标"></label><div class="two"><label>风险等级<select name="level">${opts(["高", "中", "低"], "中")}</select></label><div></div><label>开始（秒）<input name="start" type="number" required min="0" step=".01" value="${at(start)}"></label><label>结束（秒）<input name="end" type="number" required step=".01" value="${at(Math.min(start + 4, t.info.duration))}"></label></div><label>风险描述<textarea name="note" required maxlength="500" placeholder="描述看到或听到的问题"></textarea></label>`,
        "添加标注",
        async (data) => {
          await change({ action: "mark", ...data });
          const added = S.task.risks.find((r) => !t.risks.some((o) => o.id === r.id));
          if (added) locate(added.id);
          toast("已添加人工标注");
        },
      );
    }
    case "submit": {
      const remaining = t.risks.length - done(t);
      if (remaining) {
        locate(t.risks.find((r) => r.decision === "待复核").id);
        return toast("还有 " + remaining + " 项风险需要复核");
      }
      const blocked = final(t) > 0 || t.info.incomplete;
      return formBox(
        "提交复核结论",
        `<div class="facts" style="grid-template-columns:repeat(3,1fr)"><div><small>风险项</small><b>${t.risks.length}</b></div><div><small>已确认</small><b>${final(t)}</b></div><div><small>已排除</small><b>${t.risks.length - final(t)}</b></div></div>
        ${blocked ? `<div class="notice err">${icon("triangle-alert", 15)}<span>${final(t) ? "存在已确认风险" : "云端分析不完整"}，不能选择“复核通过”。</span></div>` : `<div class="notice ok">${icon("circle-check", 15)}<span>请确认已完整审看素材。</span></div>`}
        <label>审核结论<select name="decision">${opts([...(blocked ? [] : ["复核通过"]), "退回修改", "提请复审"])}</select></label><label>审核意见<textarea name="note" required maxlength="600" placeholder="填写最终意见；提请复审时说明需要复核的事项"></textarea></label><p class="hint">提请复审会保留任务在复核队列；其他结论提交后归档并锁定。</p>`,
        "确认提交",
        async (data) => {
          await change({ action: "submit", ...data });
          await route();
          toast("审核结论已保存");
        },
      );
    }
    case "ask":
      return ask();
    case "keys":
      return keysHelp();
    case "suggest":
      $("#ask textarea").value = b.textContent;
      return $("#ask textarea").focus();
    case "report":
      v?.pause();
      return report(t);
    case "json":
      return download(
        "FrameGuard-" + t.id + ".json",
        new Blob([JSON.stringify(t, null, 2)], { type: "application/json" }),
      );
    case "print":
      return window.print();
  }
}
