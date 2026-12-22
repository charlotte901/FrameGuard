import {
  $,
  $$,
  icon,
  esc,
  stamp,
  clock,
  tc,
  cue,
  short,
  size,
  state as S,
  api,
  button as btn,
  iconButton as ib,
  levelMark,
  LEVEL,
  origin,
  opts,
  field,
  modal,
  formBox,
  toast,
  confirmBox,
  go,
  admin,
  canReview,
  media,
  still,
  download,
} from "./core.js";
import { report } from "./report.js";

let chosen,
  tab = "risks",
  order = "rank",
  only = "",
  frame = 0,
  busy = false,
  last = null,
  drafts = {};
const pending = (t) => t.risks.filter((r) => r.decision === "待复核").length;
export const confirmed = (t) =>
  t.risks.filter((r) => r.decision === "确认风险").length;
export const fpsOf = (t) => t.info?.fps || 25;
export const local = (t) => (t.info?.mode || t.mode) === "local";
const at = (x) => Math.floor(x * 100) / 100;
const editable = () => canReview() && S.task.status === "待复核";
/** 复审要换一个人来定，提请的人自己不能再给结论（管理员除外） */
const waiting = (t) =>
  t.escalated && t.escalator === S.session.user.name && !admin();
const video = () => $("#video");
const risk = (id) => S.task.risks.find((r) => r.id === id);

function jump(sec, play = false) {
  const v = video();
  if (!v) return;
  v.currentTime = Math.max(0, Math.min(sec, (S.task.info.duration || 0) - 0.01));
  if (play) v.play().catch(() => {});
  else v.pause();
  paint();
}

// ---- 审核顺序 --------------------------------------------------------------
// 与媒体时间轴相互独立：重大画面在前，技术项和警示引用在后，但都必须复核。
export const dim = (r) =>
  r.dimension || (r.source === "人工" ? "人工标注" : "未分类");
const rank = (r) =>
  (r.scene && r.level === "中" ? -0.5 : 0) +
  (r.advisory ? 20 : dim(r) === "技术质检" ? 10 : 0) +
  ["高", "中", "低"].indexOf(r.level);
export const priority = (rows) =>
  [...rows].sort((a, b) => rank(a) - rank(b) || a.start - b.start);
const listed = () =>
  (order === "rank"
    ? priority(S.task.risks)
    : [...S.task.risks].sort((a, b) => a.start - b.start || rank(a) - rank(b))
  ).filter(
    (r) =>
      !only ||
      (only === "todo" ? r.decision === "待复核" : r.level === only || dim(r) === only),
  );
/** 选中疑点时画面停在哪一帧 */
function focusTime(r) {
  if (Number.isFinite(r.focus)) return r.focus;
  const { duration, frames } = S.task.info;
  const pic = r.related?.find(
    (p) => p.source === "画面" && p.start < r.end && p.end > r.start,
  );
  if (r.source === "画面" && r.by.includes("DeepSeek"))
    return r.start + Math.min((r.end - r.start) / 2, duration / frames / 2);
  if (pic && r.source === "语音") return (pic.start + pic.end) / 2;
  return r.start;
}

// ---- 顶栏 ------------------------------------------------------------------
const inField = () => location.hash.split("/")[3] === "field";
function context(t, active) {
  const ended = active || t.status === "失败";
  const more = [
    ended ? '<button data-act="retry">重新初筛</button>' : "",
    active ? '<button data-act="keys">快捷键</button>' : "",
    admin() && ended ? `<button data-act="delete" data-id="${t.id}">删除</button>` : "",
  ].join("");
  $("#ctx").innerHTML =
    `<a class="ico" href="${inField() ? "#/field" : "#/list"}" aria-label="返回${inField() ? "原片对照" : "片单"}">${icon("arrow-left", 18)}</a>
    <h1>${esc(t.title)}</h1><span class="gap"></span>
    ${active && S.session.configured ? btn("ask", "提问", "text") : ""}${active ? btn("report", "报告", "text") : ""}
    ${more ? `<details class="menu"><summary aria-label="更多">${icon("ellipsis", 18)}</summary><div>${more}</div></details>` : ""}`;
}

// ---- 初筛进度 --------------------------------------------------------------
function runView(t) {
  const failed = t.status === "失败";
  const p = t.percent || 0;
  const steps = [
    [8, "校验、转码"],
    [30, "抽帧，测响度、黑场和静帧"],
    [45, "读取 AI 标识"],
    ...(local(t)
      ? [[96, "匹配规则"]]
      : [
          [58, "转写语音"],
          [68, "研判画面和文本"],
          [96, "合并证据"],
        ]),
  ];
  const items = steps
    .map(([from, name], i) => {
      const next = steps[i + 1]?.[0] ?? 101;
      const now = p >= from && p < next && t.status !== "排队中";
      return `<li class="${p >= next ? "past" : now ? (failed ? "stopped" : "current") : ""}" ${now ? 'aria-current="step"' : ""}>${name}</li>`;
    })
    .join("");
  return `<div class="monitor bars">${failed ? '<p class="slate"><b>初筛失败</b></p>' : `<p class="slate big">${p}<small>%</small></p>`}</div>
    <section class="steps" aria-live="polite"><ol>${items}</ol>
      ${failed ? `<p class="bad">${esc(t.stage)}</p>${btn("retry", "重新初筛", "solid")}` : t.status === "排队中" ? '<p class="note">正在排队</p>' : ""}</section>`;
}

// ---- 画面与时间线 ----------------------------------------------------------
function bay(t, manual) {
  const { duration } = t.info;
  return `<section class="bay" aria-label="画面">
    <div class="screen" id="screen"><video id="video" preload="metadata" playsinline crossorigin="use-credentials" poster="${still(t.id, 1)}" src="${media(t.id)}"></video></div>
    <div class="transport">
      ${ib("prev-risk", "skip-back", "上一处疑点（K）")}${ib("play", "play", "播放（空格）", 'id="playbtn"', 22)}${ib("next-risk", "skip-forward", "下一处疑点（J）")}
      <output class="now" id="tcnow" aria-label="当前时间码">${tc(0, fpsOf(t))}</output><span class="total">${tc(duration, fpsOf(t))}</span><span class="gap"></span>
      <select id="rate" aria-label="播放速度">${[0.5, 1, 1.5, 2].map((r) => `<option value="${r}" ${r === 1 ? "selected" : ""}>${r}×</option>`).join("")}</select>
      ${ib("mute", "volume-2", "静音", 'id="mutebtn"')}${ib("fullscreen", "maximize", "全屏")}
    </div>
    <div class="timeline" id="timeline">${timeline(t, manual)}</div>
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
    pts.push(Math.max(1, m * 0.48));
  }
  const top = pts.map((v, i) => `${i},${(50 - v).toFixed(1)}`).join(" L");
  const bottom = pts
    .map((v, i) => `${i},${(50 + v).toFixed(1)}`)
    .reverse()
    .join(" L");
  return `<svg viewBox="0 0 ${n - 1} 100" preserveAspectRatio="none" aria-hidden="true"><path d="M${top} L${bottom}Z"/></svg>`;
}
/** 合并的疑点按每一段画，其余就是它自己 */
const parts = (r) => (r.segments?.length ? r.segments : [r]);
const until = (r) => Math.max(...parts(r).map((p) => p.end));
/** 时间重叠的疑点错行排列 */
function pack(risks) {
  const ends = [];
  const lane = {};
  [...risks]
    .sort((a, b) => a.start - b.start || until(b) - until(a))
    .forEach((r) => {
      let i = ends.findIndex((e) => e <= r.start);
      if (i < 0) i = ends.push(0) - 1;
      ends[i] = until(r);
      lane[r.id] = i;
    });
  return { lane, count: Math.max(1, ends.length) };
}
function riskLane(t) {
  const d = t.info.duration || 1;
  const { lane, count } = pack(t.risks);
  return `<div class="track" id="risklane" data-seek style="--rows:${count}">${t.risks
    .flatMap((r) => parts(r).map((p) => [r, p]))
    .map(
      ([r, p]) =>
        `<button tabindex="-1" class="band ${LEVEL[r.level]}${r.decision === "排除风险" ? " out" : ""}${r.id === chosen ? " on" : ""}" data-act="locate" data-id="${r.id}"${p === r ? "" : ` data-at="${p.start}"`} style="left:${(p.start / d) * 100}%;width:${(Math.max(p.end - p.start, 0) / d) * 100}%;--row:${lane[r.id]}" title="${esc(r.title)} ${cue(p.start, fpsOf(t))}" aria-label="${r.level}风险，${esc(r.title)}，${clock(p.start)}"></button>`,
    )
    .join("")}</div>`;
}
function timeline(t, manual) {
  const { duration, frames = 0, audio, wave, extraTimes = [] } = t.info;
  const d = duration || 1;
  const pct = (x) => (x / d) * 100 + "%";
  const step =
    [1, 2, 5, 10, 15, 30, 60, 120, 300, 600].find((s) => d / s <= 9) || 900;
  let ticks = "";
  for (let x = 0; x < d * 0.96; x += step)
    ticks += `<span style="left:${pct(x)}">${x >= 3600 ? clock(x) : clock(x).slice(3)}</span>`;
  if (manual != null)
    ticks += `<button class="pin" data-act="jump" data-time="${manual}" style="left:${pct(manual)}">人工回看</button>`;
  const pictures = Array.from(
    { length: frames },
    (_, i) => `<img alt="" loading="lazy" src="${still(t.id, i + 1)}">`,
  ).join("");
  const extra = extraTimes
    .map((x) => `<i style="left:${pct(x)}"></i>`)
    .join("");
  const words = t.texts
    .map(
      ([a, b, src]) =>
        `<i class="${src === "语音" ? "" : "sub"}" style="left:${pct(a)};width:${pct(Math.max(b - a, 0))}"></i>`,
    )
    .join("");
  return `<span></span><div class="ruler" data-seek>${ticks}</div>
    <span>画面</span><div class="track frames" data-seek>${pictures}${extra}</div>
    <span>声音</span><div class="track wave" data-seek>${audio ? wavePath(wave || []) : ""}</div>
    ${t.texts.length ? `<span>文本</span><div class="track words" data-seek>${words}</div>` : ""}
    ${t.risks.length ? `<span>疑点</span>${riskLane(t)}` : ""}
    <div class="over"><span id="playhead"></span><span id="peek" hidden><img alt=""><b></b></span></div>`;
}
function paint() {
  const v = video();
  const t = S.task;
  if (!v || !t) return;
  const now = v.currentTime || 0;
  $("#playhead").style.left =
    Math.min(100, (now / (t.info.duration || 1)) * 100) + "%";
  $("#tcnow").textContent = tc(now, fpsOf(t));
  // 走到哪一段，右侧对应的行就亮起
  $$("#feed [data-from]").forEach((el) =>
    el.classList.toggle("live", +el.dataset.from <= now && now < +el.dataset.to),
  );
}
function loop() {
  paint();
  const v = video();
  if (v && !v.paused) frame = requestAnimationFrame(loop);
}
function bindBay(t, resume) {
  const v = video();
  const playing = (on) => {
    const b = $("#playbtn");
    if (!b) return;
    b.innerHTML = icon(on ? "pause" : "play", 22);
    b.title = b.ariaLabel = on ? "暂停（空格）" : "播放（空格）";
  };
  v.onplay = () => {
    playing(true);
    cancelAnimationFrame(frame);
    frame = requestAnimationFrame(loop);
  };
  v.onpause = () => {
    playing(false);
    cancelAnimationFrame(frame);
    paint();
  };
  v.onseeked = paint;
  v.ontimeupdate = () => v.paused && paint();
  v.onclick = () => (v.paused ? v.play().catch(() => {}) : v.pause());
  v.onerror = () => toast("视频无法播放，请刷新页面重试");
  v.onvolumechange = () => {
    const b = $("#mutebtn");
    if (!b) return;
    b.innerHTML = icon(v.muted ? "volume-x" : "volume-2", 18);
    b.title = b.ariaLabel = v.muted ? "取消静音" : "静音";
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
  // 时间线：按下拖动即定位，悬停预览最近的一帧（含动态补帧）
  const { duration, frames, extraTimes = [] } = t.info;
  const gap = duration / Math.max(1, frames);
  const nearest = (x) => {
    const i = Math.max(0, Math.min(frames - 1, Math.floor(x / gap)));
    let best = [Math.abs((i + 0.5) * gap - x), "f" + String(i + 1).padStart(2, "0")];
    extraTimes.forEach((e, n) => {
      if (Math.abs(e - x) < best[0])
        best = [Math.abs(e - x), "m" + String(n + 1).padStart(2, "0")];
    });
    return media(t.id, best[1] + ".jpg");
  };
  const line = $("#timeline");
  const peek = $("#peek");
  const timeAt = (x) => {
    const r = $(".over").getBoundingClientRect();
    return Math.max(0, Math.min(1, (x - r.left) / r.width)) * duration;
  };
  let scrubbing = false;
  line.onpointerdown = (e) => {
    if (e.button || e.target.closest("button") || !e.target.closest("[data-seek]"))
      return;
    scrubbing = true;
    line.setPointerCapture(e.pointerId);
    jump(timeAt(e.clientX));
  };
  line.onpointermove = (e) => {
    if (scrubbing) jump(timeAt(e.clientX));
    const show =
      e.pointerType === "mouse" && (scrubbing || !!e.target.closest("[data-seek]"));
    peek.hidden = !show;
    if (!show) return;
    const x = timeAt(e.clientX);
    const src = nearest(x);
    const img = peek.firstElementChild;
    if (frames && img.getAttribute("src") !== src) img.src = src;
    peek.lastElementChild.textContent = cue(x, fpsOf(t));
    peek.style.left = (x / duration) * 100 + "%";
  };
  line.onpointerup = line.onpointercancel = () => (scrubbing = false);
  line.onpointerleave = () => (peek.hidden = true);
  paint();
}

// ---- 分隔线 ----------------------------------------------------------------
/** 拖动调整画面与场记的宽度。按比例记在本机，双击还原；两边的下限写在样式里 */
function bindSplit(view) {
  const bar = $("#split");
  const log = $(".log");
  const share = () => (log.offsetWidth / view.clientWidth) * 100;
  const set = (v) => {
    if (v > 0) view.style.setProperty("--log", v + "%");
    else view.style.removeProperty("--log");
    bar.ariaValueNow = Math.round(100 - share());
  };
  const save = () => localStorage.setItem("fg-log", share().toFixed(2));
  set(parseFloat(localStorage.getItem("fg-log")));
  let grip = null;
  // 不让分隔线拿走焦点，否则拖完再按方向键就不是移动画面了
  bar.onmousedown = (e) => e.preventDefault();
  bar.onpointerdown = (e) => {
    if (e.button) return;
    grip = log.getBoundingClientRect().left - e.clientX;
    bar.setPointerCapture(e.pointerId);
    bar.classList.add("on");
  };
  bar.onpointermove = (e) => {
    if (grip == null) return;
    const r = view.getBoundingClientRect();
    set(Math.max(1, ((r.right - e.clientX - grip) / r.width) * 100));
  };
  bar.onpointerup = bar.onpointercancel = () => {
    if (grip == null) return;
    grip = null;
    bar.classList.remove("on");
    save();
  };
  bar.ondblclick = () => {
    localStorage.removeItem("fg-log");
    set();
  };
  bar.onkeydown = (e) => {
    const to = {
      ArrowLeft: share() + 2,
      ArrowRight: share() - 2,
      Home: 100,
      End: 1,
    }[e.key];
    if (!to) return;
    e.preventDefault();
    e.stopPropagation();
    set(to);
    save();
  };
}

// ---- 场记：疑点 ------------------------------------------------------------
export const contextText = (r) =>
  r.advisory ? `警示引用，原为${r.originalLevel}风险，建议核实后排除` : r.context;
export const versus = (r) =>
  r.comparison
    ? `<p class="versus" aria-label="${esc(r.comparison.subject)}"><span>口播<b>${esc(r.comparison.speech)}</b></span><i>≠</i><span>画面<b>${esc(r.comparison.visual)}</b></span></p>`
    : "";
/** 疑点对应的画面：动态补帧优先，其次是关联抽帧和同段抽帧 */
function shots(t, r) {
  const { duration, frames } = t.info;
  const gap = duration / Math.max(1, frames);
  const mid = (p) => (p.start + p.end) / 2;
  // 抽帧稀疏时，宁取区间内的下一帧，不取疑点开始之前的一帧
  const inside = (x) => {
    const n = Math.floor(x / gap) + 1;
    return (n - 0.5) * gap < r.start && (n + 0.5) * gap <= r.end ? (n + 0.5) * gap : x;
  };
  const refs = (r.related || []).filter((p) => p.source === "画面");
  const list = r.shot
    ? [
        { name: r.shot, time: r.focus },
        ...refs.filter((p) => p.shot).map((p) => ({ name: p.shot, time: mid(p) })),
      ].slice(0, 3)
    : [
        ...new Set(
          (r.source === "画面"
            ? [inside(focusTime(r)), ...refs.map(mid)]
            : refs.length
              ? refs.map(mid)
              : [inside(focusTime(r))]
          ).map((x) => Math.max(1, Math.min(frames, Math.floor(x / gap) + 1))),
        ),
      ]
        .slice(0, 3)
        .map((n) => ({
          name: "f" + String(n).padStart(2, "0") + ".jpg",
          time: (n - 0.5) * gap,
        }));
  return list.sort((a, b) => a.time - b.time);
}
function evidence(t, r) {
  const fps = fpsOf(t);
  const time = (x, text = "") =>
    `<button class="at" data-act="jump" data-time="${x}">${cue(x, fps)}${text}</button>`;
  const clips = t.texts
    .filter(([a, b, , text]) => a < r.end && b > r.start && text !== r.evidence)
    .slice(0, 3);
  const spoken = r.source === "语音" || clips.some((c) => c[2] === "语音");
  const rows = [
    ["同时", clips.map(([a, , src, text]) => `<p>${time(a)}${esc(text)}<small>${esc(src)}</small></p>`).join("")],
    ["分段", (r.segments || []).map((g) => time(g.start, g.title.includes("黑场") ? " 黑" : " 静")).join("")],
    ["依据", r.reason && esc(r.reason)],
    ["语境", r.contextReason && `${esc(contextText(r))}。${esc(r.contextReason)}`],
    ["建议", esc(r.tip)],
    ["来源", `${esc(origin(r.by))}，${esc(dim(r))}${spoken ? "。转写可能有误，以原声为准" : ""}`],
    ["复核", r.reviewer && r.decision !== "待复核" ? `${esc(r.reviewer)}，${VERDICT[r.decision]}${r.note ? "：" + esc(r.note) : ""}` : ""],
  ]
    .filter(([, v]) => v)
    .map(([k, v]) => `<div><dt>${k}</dt><dd>${v}</dd></div>`)
    .join("");
  const pictures = t.info.frames
    ? `<div class="shots">${shots(t, r)
        .map(
          ({ name, time: x }) =>
            `<button data-act="jump" data-time="${x}"><img src="${media(t.id, name)}" alt="${cue(x, fps)} 的画面"><span>${cue(x, fps)}</span></button>`,
        )
        .join("")}</div>`
    : "";
  const undo = r.decision !== "待复核";
  return `<div class="proof">${versus(r)}<p class="said">${esc(r.evidence)}</p>${pictures}<dl>${rows}</dl>
    ${
      editable()
        ? `${undo ? "" : `<textarea id="note" rows="1" maxlength="600" aria-label="复核意见" placeholder="意见（可不填）">${esc(drafts[r.id] || "")}</textarea>`}
      <div class="verdict">${
        undo
          ? btn("resolve-risk", "撤销<kbd>U</kbd>", "", 'data-v="待复核"')
          : btn("resolve-risk", "排除<kbd>N</kbd>", "", 'data-v="排除风险"') +
            btn("resolve-risk", "确认<kbd>Y</kbd>", "red", 'data-v="确认风险"')
      }<span class="gap"></span>${btn("replay", "从前 2 秒看", "text", `data-id="${r.id}"`)}</div>`
        : ""
    }</div>`;
}
const VERDICT = { 确认风险: "确认", 排除风险: "排除", 待复核: "" };
function riskRow(t, r) {
  const on = r.id === chosen;
  const whole = r.end - r.start > t.info.duration * 0.9;
  return `<li id="r${r.id}" class="${on ? "on" : ""}${r.decision === "排除风险" ? " out" : ""}">
    <button class="cue" data-act="locate" data-id="${r.id}" aria-expanded="${on}" ${whole ? "" : `data-from="${r.start}" data-to="${r.end}"`}>${levelMark(r.level)}<span class="t">${cue(r.start, fpsOf(t))}</span><span class="n">${esc(r.title)}</span><span class="v">${VERDICT[r.decision]}</span></button>${on ? evidence(t, r) : ""}</li>`;
}
function risksPane(t) {
  const count = (fn) => t.risks.filter(fn).length;
  if (!t.risks.length)
    return '<p class="none">没有发现疑点。抽样可能漏检，请看完全片。</p>';
  const option = (v, name, n) =>
    n ? `<option value="${esc(v)}" ${v === only ? "selected" : ""}>${esc(name)} ${n}</option>` : "";
  const sort = (v, name) =>
    `<button data-act="sort" data-v="${v}" aria-pressed="${order === v}">${name}</button>`;
  const dims = [...new Set(t.risks.map(dim))];
  return `<div class="cols">${sort("rank", "级")}${sort("time", "入点")}
      <select id="only" aria-label="筛选疑点">${option("", "全部", t.risks.length)}${option("todo", "未处置", pending(t))}<optgroup label="等级">${["高", "中", "低"].map((v) => option(v, v + "风险", count((r) => r.level === v))).join("")}</optgroup><optgroup label="维度">${dims.map((v) => option(v, v, count((r) => dim(r) === v))).join("")}</optgroup></select></div>
    ${t.info.incomplete ? '<p class="warn">云端分析不完整，不能直接通过。</p>' : ""}
    <ol class="cues">${listed().map((r) => riskRow(t, r)).join("")}</ol>`;
}

// ---- 场记：文本、质检、记录 ------------------------------------------------
function textsPane(t) {
  if (!t.texts.length)
    return `<p class="none">${local(t) ? "本机初筛不转写语音，这部片子也没有附字幕。" : "没有语音和字幕。"}</p>`;
  return `<ol class="lines">${t.texts
    .map(
      ([a, b, src, text]) =>
        `<li><button data-act="jump" data-time="${a}" data-from="${a}" data-to="${b}"><span class="t">${cue(a, fpsOf(t))}</span><span>${esc(text)}</span><small>${esc(src)}</small></button></li>`,
    )
    .join("")}</ol>`;
}
/** 刻度尺：粗段是合格区间，竖线是实测值 */
function scale(value, min, max, from, to) {
  const p = (x) => ((Math.min(max, Math.max(min, x)) - min) / (max - min)) * 100;
  return `<span class="scale" aria-hidden="true"><i style="left:${p(from)}%;width:${p(to) - p(from)}%"></i>${value == null ? "" : `<b style="left:${p(value)}%"></b>`}</span>`;
}
export const AIGC_NOTE = {
  缺少显式标识: "文件带有生成合成标记，但片中没有找到提示。请核对片头、字幕和音轨。",
  仅有显式标识: "片中有疑似提示，文件里没有标记。请回看原文并核验来源。",
  未检测到标识: "没有标识不代表不是 AI 生成，请结合画面判断。",
  标识齐全: "两种标识都有，请核对提示的位置和时长。",
};
function checksPane(t) {
  const { info } = t;
  const { qc: q, aigc: a } = info;
  const fps = fpsOf(t);
  const row = (k, v, verdict = "", bad = false) =>
    `<div><dt>${k}</dt><dd>${v}</dd><span class="${bad ? "bad" : ""}">${verdict}</span></div>`;
  const num = (v, unit) => (v == null ? "未测出" : `<b>${v.toFixed(1)}</b> ${unit}`);
  const judge = (ok) => (ok == null ? "" : ok ? "达标" : "超标");
  const ats = (list) =>
    `<span class="ats">${list.map(([s, e]) => `<button class="at" data-act="jump" data-time="${s}">${cue(s, fps)} <small>${(e - s).toFixed(1)} 秒</small></button>`).join("")}</span>`;
  const found = (list, tol) => (list.length ? ats(list) : `<small>${tol}</small>`);
  const still = q?.still?.length
    ? `<details><summary>静止镜头 ${q.still.length} 处</summary>${ats(q.still)}</details>`
    : "";
  return `${t.warnings.map((w) => `<p class="warn">${esc(w)}</p>`).join("")}
    ${
      q
        ? `<h2>声音</h2><dl class="checks">
      ${row("响度", num(q.loudness, "LKFS") + scale(q.loudness, -40, -10, -26, -22) + "<small>−24 ±2</small>", judge(q.loudnessOk), q.loudnessOk === false)}
      ${row("真峰值", num(q.truePeak, "dBTP") + scale(q.truePeak, -30, 0, -30, -2) + "<small>≤ −2</small>", judge(q.truePeakOk), q.truePeakOk === false)}
      ${row("响度范围", num(q.lra, "LU"))}
      ${row("静音", found(q.silence, "≥ 5 秒"), q.silence.length ? "" : "无")}</dl>
      <h2>画面</h2><dl class="checks">${row("黑场", found(q.black, "≥ 1.5 秒"), q.black.length ? "" : "无")}${row("静帧", found(q.freeze, "≥ 2 秒") + still, q.freeze.length ? "" : "无")}</dl>`
        : ""
    }
    ${a ? `<h2>AI 标识</h2>${aigc(t)}<p class="note">${AIGC_NOTE[a.status] || ""}</p>` : ""}
    <h2>素材</h2><dl class="checks">
      ${row("规格", `${info.width}×${info.height}，${Math.round(fps)} 帧/秒，${short(info.duration)}${info.size ? "，" + size(info.size) : ""}`)}
      ${row("送审", `${esc(t.kind)}，${stamp(t.created)}`)}
      ${info.guide && !local(t) ? row("重点", esc(info.guide)) : ""}
      ${row("抽帧", `${info.frames} 帧，约每 ${(info.duration / Math.max(1, info.frames)).toFixed(1)} 秒一帧${info.extraTimes?.length ? `；动作变化处补 ${info.extraTimes.length} 帧` : ""}`)}
      ${row("语音", local(t) ? "未转写" : info.audio ? `转写 ${info.asr} 段` : "无音轨")}
      ${row("研判", local(t) ? "本机规则" : `${esc(info.model)}，完成 ${info.aiBatches}/${info.batches} 组`)}</dl>`;
}
export function aigc(t) {
  const { implicit, explicit, visualChecked } = t.info.aigc;
  return `<dl class="checks"><div><dt>文件标记</dt><dd>${implicit ? `${esc(implicit.ContentProducer || "未填写服务方")}，编号 ${esc(implicit.ProduceID || "未填写")}` : `<small>元数据中未见</small>`}</dd><span>${implicit ? "有" : "无"}</span></div>
    <div><dt>片中提示</dt><dd>${explicit.length ? `<span class="ats">${explicit.map(([s, , src, text]) => `<button class="at" data-act="jump" data-time="${s}">${cue(s, fpsOf(t))} <small>${esc(src)}：${esc(text.slice(0, 24))}</small></button>`).join("")}</span>` : `<small>${visualChecked ? "字幕、语音和抽样画面中未见" : "字幕中未见，画面未查"}</small>`}</dd><span>${explicit.length ? "有" : "无"}</span></div></dl>`;
}
const logPane = (t) =>
  `<ol class="events">${[...t.events]
    .reverse()
    .map(
      (e) =>
        `<li><time>${stamp(e.time)}</time><p>${esc(e.action)}</p><span>${esc(e.actor)}</span></li>`,
    )
    .join("")}</ol>`;

// ---- 主视图 ----------------------------------------------------------------
export function review(view, t, keep = false) {
  const active = t.status === "待复核" || !!t.report;
  context(t, active);
  view.className = active ? "detail" : "detail wait";
  if (!active) {
    view.innerHTML = runView(t);
    return;
  }
  const old = video();
  // 地址里可以带时间：原片对照的人工回看点，或片单上点到的位置
  const pin = parseFloat(location.hash.split("/")[4]);
  const from = pin >= 0 && pin < t.info.duration ? pin : null;
  if (!keep) {
    tab = "risks";
    only = "";
    order = "rank";
    drafts = {};
    last = null;
  }
  if (!keep || !risk(chosen)) {
    const rows = priority(t.risks);
    // 从片单点进来：选中盖住这一刻、范围最小的疑点
    const here =
      !inField() &&
      from != null &&
      rows
        .filter((r) => parts(r).some((p) => p.start <= from && from < p.end))
        .sort((a, b) => a.end - a.start - (b.end - b.start))[0];
    chosen = (here || rows.find((r) => r.decision === "待复核") || rows[0])?.id;
  }
  // 他人更新了复核结果时，播放器原样保留，只重画时间线和场记
  if (keep && old) return draw();
  cancelAnimationFrame(frame);
  view.innerHTML = `${bay(t, inField() ? from : null)}
    <div class="split" id="split" role="separator" tabindex="0" aria-orientation="vertical" aria-label="画面与场记的宽度" title="拖动调整宽度，双击还原"></div>
    <section class="log" aria-label="场记" style="--ratio:${t.info.width}/${t.info.height}"><div id="tabs" role="group" aria-label="场记内容"></div><div id="feed" tabindex="-1"></div><div id="foot"></div></section>`;
  bindSplit(view);
  const first = risk(chosen);
  const start = from ?? (first ? focusTime(first) : null);
  bindBay(t, start == null ? null : { time: start, paused: true });
  draw();
}
/** 重画后把键盘焦点放回原来的控件；控件已消失时落到当前疑点 */
function keepFocus(render) {
  const el = document.activeElement;
  const inside = $("#view")?.contains(el);
  const box = el?.closest?.("[id]")?.id;
  const attrs = ["act", "id", "tab", "v", "time"]
    .filter((k) => el?.dataset?.[k])
    .map((k) => `[data-${k}="${CSS.escape(el.dataset[k])}"]`)
    .join("");
  const caret = el?.id === "note" ? [el.selectionStart, el.selectionEnd] : null;
  const from = el?.closest?.("#feed") && tab === "risks";
  render();
  if (!inside || document.contains(document.activeElement?.closest("#view *"))) return;
  const same =
    box && $(el.id ? "#" + el.id : `#${CSS.escape(box)} ${attrs || "x"}`);
  (same || (from && $(`#r${chosen} .cue`)))?.focus({ preventScroll: true });
  if (caret && same) same.setSelectionRange(...caret);
}
function draw() {
  keepFocus(() => {
    const t = S.task;
    const rows = listed();
    if (!rows.some((r) => r.id === chosen)) chosen = rows[0]?.id;
    const lane = $("#risklane");
    if (lane) lane.outerHTML = riskLane(t);
    else if (t.risks.length)
      $(".over").insertAdjacentHTML("beforebegin", `<span>疑点</span>${riskLane(t)}`);
    $("#tabs").innerHTML = [
      ["risks", "疑点", t.risks.length],
      ["texts", "文本", t.texts.length],
      ["checks", "质检", t.warnings.length ? "!" : ""],
      ["log", "记录", ""],
    ]
      .map(
        ([k, name, n]) =>
          `<button aria-pressed="${k === tab}" data-act="tab" data-tab="${k}">${name}<sup>${n || ""}</sup></button>`,
      )
      .join("");
    const pane = { risks: risksPane, texts: textsPane, checks: checksPane, log: logPane };
    $("#feed").innerHTML = pane[tab](t);
    $("#foot").innerHTML = foot(t);
    if ($("#only"))
      $("#only").onchange = (e) => {
        only = e.target.value;
        draw();
        if (chosen) jump(focusTime(risk(chosen)));
      };
    if ($("#note")) $("#note").oninput = (e) => (drafts[chosen] = e.target.value);
  });
  paint();
}
function foot(t) {
  if (t.report)
    return `<p class="closed"><b class="${t.report.decision === "复核通过" ? "" : "bad"}">${esc(t.report.decision)}</b>${esc(t.report.note)}<small>${esc(t.report.actor)}，${stamp(t.report.time)}</small></p>`;
  const n = t.risks.length;
  const d = n - pending(t);
  return `<i class="done" style="width:${n ? (d / n) * 100 : 0}%"></i><span class="tally" role="status">${t.escalated ? (waiting(t) ? "已提请复审，等其他审核员处理<br>" : esc(t.escalator || "审核员") + "提请复审<br>") : ""}${n ? `已核 <b>${d}</b>/${n}` : ""}</span>${last && last !== chosen && editable() ? btn("undo-last", "撤销<kbd>U</kbd>", "text", `title="撤销对“${esc(risk(last)?.title)}”的处置"`) : ""}<span class="gap"></span>
    ${editable() ? btn("mark", "标注<kbd>M</kbd>", "text") + (waiting(t) ? "" : btn("submit", "提交结论", "solid")) : ""}`;
}
function locate(id, play = false, at = null) {
  const r = risk(id);
  if (!r) return;
  tab = "risks";
  chosen = id;
  if (!listed().some((x) => x.id === id)) only = "";
  draw();
  jump(at ?? focusTime(r), play);
  $("#r" + id)?.scrollIntoView({ block: "nearest" });
}
function step(d) {
  const list = listed();
  if (!list.length) return;
  const i = list.findIndex((r) => r.id === chosen);
  locate(list[(i + d + list.length) % list.length].id);
}
async function change(body) {
  const t = S.task;
  S.task = await api("/tasks/" + t.id, "PATCH", { version: t.version, ...body });
}
/** 直接生效，随时可撤销，不弹窗打断 */
async function decide(id, decision) {
  const r = risk(id);
  if (!r || busy || !editable() || r.decision === decision) return;
  busy = true;
  const rows = listed();
  const i = rows.findIndex((x) => x.id === id);
  try {
    await change({
      action: "resolve",
      risk: id,
      decision,
      note: decision === "待复核" ? "" : (drafts[id] ?? r.note ?? "").trim(),
    });
  } finally {
    busy = false;
  }
  if (decision === "待复核") {
    last = null;
    return locate(id);
  }
  last = id;
  // 接着看下一处未处置的，保持当前排序
  const open = (x) => risk(x.id)?.decision === "待复核";
  const next =
    [...rows.slice(i + 1), ...rows.slice(0, Math.max(0, i))].find(open) ||
    priority(S.task.risks).find(open);
  if (next) locate(next.id);
  else draw();
}

// ---- 提问 ------------------------------------------------------------------
function ask() {
  const t = S.task;
  modal(
    "提问",
    `<form id="ask" class="form"><textarea name="question" maxlength="400" required autofocus rows="3" aria-label="问题" placeholder="按优先级列出修改清单"></textarea>
      <p class="note">DeepSeek 依据本片的疑点、转写和质检记录回答，不会重看画面。</p></form><div id="answer" aria-live="polite"></div>`,
    '<button class="btn solid" form="ask">发送</button>',
    "wide",
  );
  const out = $("#answer");
  $("#ask").onsubmit = async (e) => {
    e.preventDefault();
    const b = e.submitter;
    b.disabled = true;
    b.textContent = "正在回答";
    out.className = "";
    out.textContent = "";
    try {
      const { answer } = await api(
        "/tasks/" + t.id + "/ask",
        "POST",
        Object.fromEntries(new FormData(e.target)),
      );
      out.textContent = answer;
    } catch (err) {
      out.className = "bad";
      out.textContent = err.message;
    } finally {
      b.disabled = false;
      b.textContent = "发送";
    }
  };
}

// ---- 快捷键 ----------------------------------------------------------------
const KEYS = [
  ["J K", "下一处、上一处疑点"],
  ["Y", "确认"],
  ["N", "排除"],
  ["U", "撤销"],
  ["M", "标注当前画面"],
  ["空格", "播放、暂停"],
  ["← →", "移动 1 秒，加 Shift 为 5 秒"],
  [", .", "上一帧、下一帧"],
  ["/", "在片单中搜索"],
  ["?", "显示快捷键"],
];
const keysHelp = () =>
  modal(
    "快捷键",
    `<dl class="keys">${KEYS.map(([k, v]) => `<div><dt>${k.split(" ").map((x) => `<kbd>${x}</kbd>`).join("")}</dt><dd>${v}</dd></div>`).join("")}</dl>`,
  );
export function shortcut(e) {
  if (!S.task || !video() || $("#modal").open) return;
  if (e.ctrlKey || e.metaKey || e.altKey) return;
  if (e.target.id === "note" && e.key === "Escape") return e.target.blur();
  if (e.target.closest("input, textarea, select")) return;
  const v = video();
  const key = e.key.length === 1 ? e.key.toLowerCase() : e.key;
  const run = (job) => job.catch((err) => toast(err.message));
  const nudge = (s) => jump((v.currentTime || 0) + s);
  const handlers = {
    j: () => step(1),
    k: () => step(-1),
    y: () => run(decide(chosen, "确认风险")),
    n: () => run(decide(chosen, "排除风险")),
    u: () => run(undo()),
    m: () => editable() && run(reviewAction("mark")),
    "?": keysHelp,
    ArrowRight: () => nudge(e.shiftKey ? 5 : 1),
    ArrowLeft: () => nudge(e.shiftKey ? -5 : -1),
    ".": () => nudge(1 / fpsOf(S.task)),
    ",": () => nudge(-1 / fpsOf(S.task)),
    " ": () => {
      // 焦点停在当前疑点上时，空格仍然是播放
      const el = e.target.closest("button, summary, a, video");
      if (el && !el.matches(".cue[aria-expanded=true]")) return false;
      v.paused ? v.play().catch(() => {}) : v.pause();
    },
  };
  if (!handlers[key] || (e.repeat && "ynum".includes(key))) return;
  if (handlers[key]() !== false) e.preventDefault();
}
const undo = () => {
  const now = risk(chosen);
  return decide(now && now.decision !== "待复核" ? chosen : last, "待复核");
};

// ---- 操作 ------------------------------------------------------------------
export async function reviewAction(a, b, route) {
  if (a === "keys") return keysHelp();
  const t = S.task;
  if (!t) return;
  const v = video();
  switch (a) {
    case "retry":
      return confirmBox(
        "重新初筛",
        `<p>按最新规则另建一条记录，这一条保留。${local(t) ? "" : "抽帧、音频和字幕会再次发送到 DeepSeek，按用量计费。"}</p>`,
        "重新初筛",
        async () =>
          go("detail/" + (await api("/tasks/" + t.id + "/retry", "POST")).id),
      );
    case "play":
      if (v) v.paused ? v.play().catch(() => {}) : v.pause();
      return;
    case "prev-risk":
      return step(-1);
    case "next-risk":
      return step(1);
    case "mute":
      if (v) v.muted = !v.muted;
      return;
    case "fullscreen":
      return $("#screen")?.requestFullscreen?.().catch(() => {});
    case "sort":
      order = b.dataset.v;
      draw();
      return $("#r" + chosen)?.scrollIntoView({ block: "nearest" });
    case "tab":
      tab = b.dataset.tab;
      draw();
      $("#feed").scrollTop = 0;
      return;
    case "jump":
      return jump(+b.dataset.time);
    case "locate":
      return locate(b.dataset.id, false, b.dataset.at ? +b.dataset.at : null);
    case "report-jump":
      $("#modal").close();
      return locate(b.dataset.id);
    case "replay":
      return jump(Math.max(0, risk(b.dataset.id).start - 2), true);
    case "resolve-risk":
      return decide(chosen, b.dataset.v);
    case "undo-last":
      return undo();
    case "mark": {
      v?.pause();
      const start = Math.min(at(v?.currentTime || 0), at(t.info.duration - 0.1));
      const second = (name, value) =>
        `<input name="${name}" type="number" required min="0" max="${t.info.duration}" step=".01" value="${value}" aria-label="${name === "start" ? "开始" : "结束"}秒">`;
      return formBox(
        "标注疑点",
        field("疑点", '<input required name="title" maxlength="32" autofocus>') +
          field("等级", `<select name="level">${opts(["高", "中", "低"], "中")}</select>`) +
          `<div class="row"><span>起止</span><span class="pair">${second("start", start)}至${second("end", at(Math.min(start + 4, t.info.duration)))}秒</span></div>` +
          field("描述", '<textarea name="note" required maxlength="500"></textarea>'),
        "添加",
        async (data) => {
          await change({ action: "mark", ...data });
          const added = S.task.risks.find(
            (r) => !t.risks.some((o) => o.id === r.id),
          );
          if (added) locate(added.id);
        },
      );
    }
    case "submit": {
      const left = pending(t);
      if (left) {
        locate(priority(t.risks).find((r) => r.decision === "待复核").id);
        return toast(`还有 ${left} 处疑点没有处置`);
      }
      const bad = confirmed(t);
      const blocked = bad
        ? `有 ${bad} 处疑点已确认，不能通过。`
        : t.info.incomplete
          ? "云端分析不完整，不能直接通过。"
          : "";
      const choice = [
        ["复核通过", "通过", !blocked],
        ["退回修改", "退回修改", true],
        ["提请复审", "提请复审", true],
      ];
      const pick = blocked ? "退回修改" : "复核通过";
      return formBox(
        "提交结论",
        `<fieldset class="row"><legend>结论</legend><div class="choice">${choice
          .map(
            ([v, name, ok]) =>
              `<label><input type="radio" name="decision" value="${v}" ${ok ? "" : "disabled"} ${v === pick ? "checked" : ""}><span>${name}</span></label>`,
          )
          .join("")}</div></fieldset>
        ${field("意见", '<textarea name="note" required maxlength="600" autofocus></textarea>')}
        <p class="note">${blocked || "请确认已看完全片。"}通过或退回后归档，不能再改。</p>`,
        "提交",
        async (data) => {
          await change({ action: "submit", ...data });
          await route();
          toast("已提交：" + data.decision);
        },
      );
    }
    case "ask":
      v?.pause();
      return ask();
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
