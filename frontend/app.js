import {
  $,
  $$,
  icon,
  esc,
  stamp,
  size,
  clock,
  state as S,
  api,
  button as btn,
  action as ib,
  pill,
  opts,
  empty,
  modal,
  formBox,
  close,
  toast,
  confirmBox,
  go,
  admin,
  canReview,
  media,
  API,
} from "./core.js";
import { review, reviewAction, shortcut } from "./review.js";

const pages = {
  home: ["审核工作台", "layout-dashboard"],
  tasks: ["审核任务", "list-video"],
  pending: ["人工复核", "scan-eye"],
  reports: ["审核报告", "file-chart-column"],
  stats: ["数据看板", "chart-column"],
  rules: ["审核规则", "book-open-check"],
  members: ["成员管理", "users"],
  detail: ["任务详情", "file-video"],
};
const brand =
  '<img width="35" height="39" src="brand.svg" alt=""><strong>帧鉴</strong><b>FrameGuard</b>';
let polling,
  upload = null,
  uploadUrl,
  sub = "",
  term = "",
  filter = "",
  generation = 0,
  events = null,
  tick = null,
  stale = false,
  later;
const running = (t) => ["初筛中", "排队中"].includes(t.status);
const label = (t) =>
  t.status === "待复核" && t.escalated ? "待复审" : t.status;
const badge = () => S.tasks.filter((t) => t.status === "待复核").length;
function login() {
  $("#root").innerHTML =
    `<main class="login"><form class="panel stack" id="login"><div class="brand">${brand}</div><h1>登录审核工作台</h1><label>成员名称<input name="name" required placeholder="请输入成员名称" autocomplete="username"></label><label>密码<input name="password" autocomplete="current-password" type="password" required></label><button class="btn primary">登录</button></form></main>`;
  $("#login").onsubmit = async (e) => {
    e.preventDefault();
    try {
      await api("/login", "POST", Object.fromEntries(new FormData(e.target)));
      await route();
    } catch (err) {
      toast(err.message);
    }
  };
}
function shell() {
  const { configured, user } = S.session;
  const nav = (k) =>
    `<a class="nav ${S.page === k || (S.page === "detail" && k === "tasks") ? "active" : ""}" href="#/${k}">${icon(pages[k][1], 19)}${pages[k][0]}${k === "pending" && badge() ? "<em>" + badge() + "</em>" : ""}</a>`;
  $("#root").innerHTML = `
    <aside>
      <a href="#/home" class="brand">${brand}</a>
      <nav><small>工作空间</small>${["home", "tasks", "pending", "reports", "stats"].map(nav).join("")}
        <small>系统管理</small>${nav("rules")}${admin() ? nav("members") : ""}
      </nav>
      <div class="sidefoot">
       <button data-act="model" class="engine"><span class="chip">${icon("cpu", 20)}</span><span><strong>DeepSeek</strong><small><i class="dot ${configured ? "" : "off"}"></i>${configured ? "服务已配置" : "等待配置"}</small></span>${icon("chevron-right", 15)}</button>
       <button data-act="help" class="nav">${icon("circle-help", 19)}帮助中心${icon("arrow-up-right", 15)}</button>
      </div>
    </aside>
    <div class="veil" data-act="menu"></div>
    <div class="main">
      <header><div class="row">${ib("menu", "panel-left", "切换导航")}<span class="divider"></span><b>${pages[S.page][0]}</b></div>
      <div class="row tools">
        <span id="live" class="live ${S.live ? "on" : ""}" title="${S.live ? "实时推送已连接" : "实时推送未连接，使用定时刷新"}"><i></i><small>实时</small></span>
        <button class="quick" data-act="search">${icon("search", 16)}<span>搜索审核任务</span><kbd>Ctrl K</kbd></button>
        <button data-act="alerts" class="btn round bell" title="任务通知" aria-label="任务通知">${icon("bell", 20)}${badge() ? "<i></i>" : ""}</button>
        <span class="divider"></span>
        <button class="user row" data-act="account"><span class="avatar">${esc(user.name[0])}</span><b>${esc(user.name)}</b>${icon("chevron-down", 15)}</button>
      </div></header>
      <main id="view"></main>
    </div>`;
}
function home() {
  return `<section class="hero">
    <div class="kicker">${icon("sparkles", 15)} AI 智能初筛</div>
    <h1>广电视频内容审核</h1>
    <p>智能分析画面、语音与字幕，定位风险片段，辅助人工复核。</p>
    <div class="row hero-actions">${btn("demo", "载入演示样片", "play", "primary")}<small>无需素材和网络，现场合成一段含 9 类风险点的 24 秒样片</small></div>
  </section>
  <form id="new" class="create">
   <section class="panel upload">
    <div class="section-title"><h2>${icon("video", 21)}视频素材</h2><button type="button" class="link muted" data-act="guide">${icon("info", 15)}上传说明</button></div>
    <input hidden type="file" id="file" accept=".mp4,.mov,.mkv,.webm">
    <div id="drop" tabindex="0" role="button" aria-label="选择视频文件">
      <img src="upload.svg" width="106" height="83" alt="">
      <strong>将视频拖拽至此，或<span>点击上传</span></strong>
      <p>支持 MP4、MOV、MKV、WebM 格式</p><p>单个文件不超过 500 MB，时长不超过 15 分钟</p>
    </div>
    <input type="file" id="sub" hidden accept=".srt,.vtt">
    <div class="subline"><button data-act="sub" type="button" class="link">${icon("paperclip", 16)}<span id="subname">添加字幕文件</span></button><span id="subinfo">可选，支持 SRT / VTT</span></div>
   </section>
   <section class="panel config">
     <div class="section-title"><h2>${icon("sliders-horizontal", 19)}审核设置</h2><button type="button" class="link muted" data-act="reset">${icon("rotate-ccw", 14)}重置</button></div>
     <label>任务名称<input id="title" name="title" maxlength="100" placeholder="上传后自动填入文件名，可修改"></label>
     <label>节目类型<select name="kind" id="kind">${opts(S.session.kinds)}</select></label>
     <div class="dimension">初筛模式</div>
     <div class="modes" role="radiogroup" aria-label="初筛模式">${[
       ["cloud", "cloud", "云端智能初筛", "DeepSeek 研判画面、语音与语义"],
       ["local", "hard-drive", "本地快速初筛", "离线运行：字幕规则、技术质检、标识核验"],
     ]
       .map(
         ([v, i, t, d]) =>
           `<label class="mode"><input type="radio" name="mode" value="${v}" ${v === (S.session.configured ? "cloud" : "local") ? "checked" : ""}><span>${icon(i, 18)}<b>${t}</b><small>${d}</small></span></label>`,
       )
       .join("")}</div>
     <div class="dimension">分析维度<span title="随初筛模式变化">${icon("circle-help", 14)}</span></div>
     <div class="dims" id="dims"></div>
     <button class="btn primary start" id="begin">${icon("scan-line", 20)}开始智能审核</button>
   </section>
  </form>
  <section class="panel recent"><div class="section-title"><h2>${icon("history", 19)}最近任务</h2><a class="link" href="#/tasks">查看全部 ${icon("chevron-right", 15)}</a></div><div id="recent"></div></section>`;
}
const DIMS = [
  ["image", "画面", "cloud"],
  ["audio-lines", "语音", "cloud"],
  ["captions", "字幕", "all"],
  ["brain-circuit", "语义", "cloud"],
  ["gauge", "质检", "all"],
  ["tag", "标识", "all"],
];
const chosenMode = () => $("input[name=mode]:checked")?.value || "local";
function renderDims() {
  const mode = chosenMode();
  $("#dims").innerHTML = DIMS.map(
    ([i, t, scope]) =>
      `<span class="${scope === "all" || scope === mode ? "" : "off"}" title="${scope === "all" || scope === mode ? "本模式启用" : "仅云端模式"}">${icon(i, 16)}${t}</span>`,
  ).join("");
}
function selectFile(file) {
  if (!file) return;
  if (
    !/\.(mp4|mov|mkv|webm)$/i.test(file.name) ||
    !file.size ||
    file.size > 500 * 1024 ** 2
  )
    return toast("请选择 500 MB 以内的 MP4、MOV、MKV 或 WebM 视频。");
  if (uploadUrl) URL.revokeObjectURL(uploadUrl);
  upload = file;
  uploadUrl = URL.createObjectURL(file);
  if (!$("#title").value || $("#title").dataset.auto === $("#title").value) {
    $("#title").value = file.name.replace(/\.[^.]+$/, "").slice(0, 100);
    $("#title").dataset.auto = $("#title").value;
  }
  $("#drop").classList.add("chosen");
  $("#drop").innerHTML =
    `<video preload="metadata" muted src="${uploadUrl}"></video><strong>${esc(file.name)}</strong><p>${size(file.size)} · 点击更换视频</p>`;
}
function bindUpload() {
  const drop = $("#drop");
  drop.onclick = () => $("#file").click();
  drop.onkeydown = (e) => {
    if (["Enter", " "].includes(e.key)) {
      e.preventDefault();
      drop.click();
    }
  };
  drop.ondragover = (e) => {
    e.preventDefault();
    drop.classList.add("over");
  };
  drop.ondragleave = () => drop.classList.remove("over");
  drop.ondrop = (e) => {
    e.preventDefault();
    drop.classList.remove("over");
    selectFile(e.dataTransfer.files[0]);
  };
  $("#file").onchange = (e) => selectFile(e.target.files[0]);
  $$("input[name=mode]").forEach((r) => (r.onchange = renderDims));
  renderDims();
  $("#sub").onchange = async (e) => {
    const f = e.target.files[0];
    if (!f) return;
    const v = await f.text();
    if (
      !/\.(vtt|srt)$/i.test(f.name) ||
      !v.includes("-->") ||
      v.length > 120000 ||
      v.includes("�")
    )
      return toast("请选择有效 UTF-8 字幕，最多 12 万字符。");
    sub = v;
    $("#subname").textContent = f.name;
    $("#subinfo").innerHTML = ib("rm-sub", "x", "移除字幕");
  };
  $("#new").onsubmit = (e) => {
    e.preventDefault();
    const cloud = chosenMode() === "cloud";
    if (cloud && !S.session.configured) return model();
    if (!upload) return toast("请先选择待审核的视频素材");
    if (!$("#title").value.trim()) return $("#title").focus();
    const form = new FormData(e.target);
    form.append("file", upload);
    form.append("subtitles", sub);
    confirmBox(
      cloud ? "提交云端初筛" : "提交本地初筛",
      cloud
        ? `<b>${esc(form.get("title"))}</b><p>视频会传至审核后端。系统将抽取的画面、音频分段和字幕发送至 DeepSeek，按接口用量计费。请确认素材已获授权，可交由云端处理。</p><p class="muted">初筛结果需要人工核验，抽帧可能遗漏短暂内容。</p>`
        : `<b>${esc(form.get("title"))}</b><p>视频只在审核后端本机处理，不发送到任何云服务。本地模式检查外挂字幕、规则库、响度与画面技术指标及 AIGC 标识，不做语音转写和画面语义分析。</p><p class="muted">请在复核时完整审看原片。</p>`,
      "确认并开始",
      () => sendFile(form),
    );
  };
}
function sendFile(form) {
  return new Promise((resolve, reject) => {
    const xhr = new XMLHttpRequest();
    xhr.open("POST", API + "/tasks");
    xhr.withCredentials = true;
    xhr.setRequestHeader("X-FG-Token", S.session.token);
    const b = $("[data-act=confirm]");
    xhr.upload.onprogress = (e) => {
      b.textContent =
        e.loaded === e.total
          ? "正在校验…"
          : "上传中 " + Math.round((e.loaded / e.total) * 100) + "%";
    };
    xhr.onerror = () => {
      b.textContent = "重试";
      reject(Error("上传中断，请检查网络"));
    };
    xhr.onload = () => {
      let t;
      try {
        t = JSON.parse(xhr.responseText);
      } catch {}
      if (xhr.status !== 202) {
        b.textContent = "重试";
        return reject(
          Error(typeof t?.detail === "string" ? t.detail : "素材提交失败"),
        );
      }
      go("detail/" + t.id);
      resolve();
    };
    xhr.send(form);
  });
}
function rows(ts, small = false) {
  if (!ts.length)
    return empty(
      small ? "暂无审核任务，提交视频后将在这里显示" : "暂无符合条件的任务",
      "folder-open",
    );
  return `<div class="table-wrap"><table><thead><tr><th>任务名称</th><th>节目类型</th><th>审核状态</th><th>风险项</th><th>创建时间</th><th>操作</th></tr></thead><tbody>${ts
    .map(
      (t) => `
  <tr><td><a href="#/detail/${t.id}" class="file-name">${t.duration ? `<img loading="lazy" alt="" src="${media(t.id, "f01.jpg")}">` : "<i>" + icon("file-video") + "</i>"}<span>${esc(t.title)}</span></a></td>
  <td>${esc(t.kind)}</td><td>${pill(t.report?.decision || label(t))}${running(t) ? " " + t.percent + "%" : ""}</td><td>${t.duration ? `<b>${t.total}</b> ${t.high ? '<span class="bad"> · 高风险 ' + t.high + "</span>" : ""}` : "—"}</td><td>${stamp(t.created)}</td>
  <td><a class="link" href="#/detail/${t.id}">${t.report ? "查看报告" : t.status === "待复核" && canReview() ? "去复核" : "详情"}</a>
  ${admin() && !running(t) && !small ? ib("delete", "trash-2", "删除任务", 'data-id="' + t.id + '"') : ""}</td></tr>`,
    )
    .join("")}</tbody></table></div>`;
}
function listPage() {
  const reports = S.page === "reports",
    pending = S.page === "pending";
  const desc = reports
    ? "查看已提交的人工审核结论、风险处置及操作记录。"
    : pending
      ? "核实 AI 标记的疑点，补充人工意见，提交复核结论。"
      : "跟踪云端初筛进度，管理已提交的素材和审核结果。";
  return `<div class="heading"><div><h1>${pages[S.page][0]}</h1><p>${desc}</p></div>${btn("home", "新建审核", "plus", "primary")}</div>
 <section class="panel"><div class="filters"><input id="find" placeholder="搜索任务名称" aria-label="搜索任务名称"><select id="filter" aria-label="状态">
 ${opts(["全部状态", ...(reports ? ["复核通过", "退回修改"] : pending ? ["待复核", "待复审"] : ["排队中", "初筛中", "待复核", "待复审", "已归档", "失败"])])}</select>${ib("refresh", "refresh-cw", "刷新")}</div><div id="tasks"></div></section>`;
}
function renderRows() {
  if ($("#recent")) $("#recent").innerHTML = rows(S.tasks.slice(0, 5), true);
  if ($("#tasks"))
    $("#tasks").innerHTML = rows(
      S.tasks.filter(
        (t) =>
          (S.page === "reports"
            ? !!t.report
            : S.page === "pending"
              ? t.status === "待复核"
              : true) &&
          t.title.toLowerCase().includes(term.toLowerCase()) &&
          (!filter ||
            filter === "全部状态" ||
            label(t) === filter ||
            t.report?.decision === filter),
      ),
    );
}
async function refresh() {
  S.tasks = await api("/tasks");
  renderRows();
  const em = $('a[href="#/pending"] em');
  const n = badge();
  if (em && n) em.textContent = n;
  else if (em) em.remove();
  else if (n) $('a[href="#/pending"]')?.insertAdjacentHTML("beforeend", "<em>" + n + "</em>");
}
// Server-Sent Events：任务进度和他人的复核操作实时推送到页面，断线时回退为定时刷新。
function setLive(on) {
  S.live = on;
  const el = $("#live");
  if (!el) return;
  el.classList.toggle("on", on);
  el.title = on ? "实时推送已连接" : "实时推送未连接，使用定时刷新";
}
function connect() {
  if (events || !window.EventSource) return;
  events = new EventSource(API + "/events", { withCredentials: true });
  events.onopen = () => setLive(true);
  events.onerror = () => {
    setLive(false);
    if (events?.readyState === EventSource.CLOSED) events = null;
    if (tick && !polling) polling = setTimeout(() => tick().catch(() => {}), 2600);
  };
  events.addEventListener("task", (e) => {
    onTask(JSON.parse(e.data)).catch((err) => toast(err.message));
  });
}
async function sync() {
  stale = false;
  S.task = await api("/tasks/" + S.id);
  review($("#view"), S.task, true);
}
async function onTask(d) {
  if (S.page === "detail" && d.id === S.id) {
    if (d.deleted) {
      toast("该任务已被删除");
      return go("tasks");
    }
    if (!S.task || d.version <= S.task.version) return;
    if (running(d) || running(S.task)) return tick?.();
    if (d.actor && d.actor !== S.session.user?.name) {
      if ($("#modal").open) {
        stale = true;
        return toast(d.actor + " 刚刚更新了此任务，关闭窗口后自动同步");
      }
      await sync();
      return toast(d.actor + "：" + d.action);
    }
    return;
  }
  clearTimeout(later);
  later = setTimeout(async () => {
    if (["home", "tasks", "pending", "reports"].includes(S.page)) await refresh();
    else if (S.page === "stats" && !running(d) && !$("#modal").open)
      $("#view").innerHTML = statsPage(await api("/stats"));
  }, 400);
}
$("#modal").addEventListener("close", () => {
  if (stale && S.page === "detail") sync().catch((err) => toast(err.message));
});
const percent = (x) => (x == null ? "—" : Math.round(x * 100) + "%");
function bar(parts, label) {
  // 原生 SVG 堆叠条：viewBox 0–100，preserveAspectRatio=none 让条形随容器伸缩。
  const total = parts.reduce((n, p) => n + p.value, 0) || 1;
  let x = 0;
  return `<svg class="bar" viewBox="0 0 100 10" preserveAspectRatio="none" role="img" aria-label="${esc(label)}"><rect width="100" height="10" rx="2" class="track"/>${parts
    .map((p) => {
      const w = (p.value / total) * 100;
      const r = `<rect x="${x}" width="${w}" height="10" class="${p.cls}"><title>${esc(p.name)} ${p.value}</title></rect>`;
      x += w;
      return r;
    })
    .join("")}</svg>`;
}
function scale(rows, cls) {
  const max = Math.max(1, ...rows.map(([, n]) => n));
  return rows
    .map(
      ([k, n, own]) =>
        `<div class="metric-row"><span title="${esc(k)}">${esc(k)}</span>${bar([{ name: k, value: n, cls: own || cls }, { name: "", value: max - n, cls: "none" }], k + " " + n)}<b>${n}</b></div>`,
    )
    .join("");
}
function statsPage(s) {
  const risks = Object.values(s.levels).reduce((a, b) => a + b, 0);
  const tiles = [
    ["审核任务", s.tasks, "个"],
    ["风险项", risks, "项"],
    ["平均初筛耗时", s.analysisSeconds ?? "—", "秒"],
    ["初筛耗时 / 片长", s.realtimeFactor ?? "—", "倍"],
    ["平均复核耗时", s.reviewSeconds == null ? "—" : (s.reviewSeconds / 60).toFixed(1), "分钟"],
  ];
  const engines = Object.entries(s.engines).sort((a, b) => b[1].total - a[1].total);
  const counts = (obj) =>
    Object.entries(obj).length
      ? Object.entries(obj)
          .map(([k, n]) => `<span>${pill(k)}<b>${n}</b></span>`)
          .join("")
      : '<span class="muted">暂无</span>';
  return `<div class="heading"><div><h1>数据看板</h1><p>汇总全部任务的初筛与复核结果，用于评估 AI 提示的可靠性和审核效率。</p></div>${ib("refresh-stats", "refresh-cw", "刷新")}</div>
  <div class="kpis">${tiles.map(([k, v, u]) => `<div class="panel kpi"><small>${k}</small><b>${v}<small>${v === "—" ? "" : u}</small></b></div>`).join("")}</div>
  <div class="statgrid">
   <section class="panel"><div class="section-title"><h2>${icon("check")}各来源提示被人工确认的比例</h2></div>
    <div class="legend"><span><i class="confirmed"></i>确认风险</span><span><i class="excluded"></i>排除风险</span><span><i class="pending"></i>待复核</span></div>
    ${
      engines.length
        ? engines
            .map(
              ([name, e]) =>
                `<div class="metric-row wide"><span><b>${esc(name)}</b><small>${e.total} 项 · 已处置 ${e.decided}</small></span>${bar(
                  [
                    { name: "确认", value: e.confirmed, cls: "confirmed" },
                    { name: "排除", value: e.excluded, cls: "excluded" },
                    { name: "待复核", value: e.total - e.decided, cls: "pending" },
                  ],
                  name,
                )}<b title="确认 ÷（确认 + 排除）">${percent(e.precision)}</b></div>`,
            )
            .join("")
        : empty("完成复核后显示", "chart-column")
    }
    <p class="hint">确认率 = 人工确认 ÷（确认 + 排除），衡量提示的精确程度。漏检无法从这里看出，需要另行抽查全片。</p></section>
   <section class="panel"><div class="section-title"><h2>${icon("triangle-alert")}风险等级分布</h2></div>${scale(
     ["高", "中", "低"].map((k, i) => [k + "风险", s.levels[k] || 0, ["high", "mid", "low"][i]]),
     "level",
   )}
    <div class="section-title sub"><h2>${icon("list-video")}高频风险类型</h2></div>${s.titles.length ? scale(s.titles, "type") : empty("暂无风险项")}</section>
   <section class="panel"><div class="section-title"><h2>${icon("gauge")}质检与标识</h2></div>
    <dl class="counts"><dt>任务状态</dt><dd>${counts(s.status)}</dd><dt>初筛模式</dt><dd>${counts(Object.fromEntries(Object.entries(s.modes).map(([k, n]) => [k === "local" ? "本地初筛" : "云端初筛", n])))}</dd><dt>响度（GY/T 282-2014）</dt><dd>${counts(s.loudness)}</dd><dt>AIGC 标识</dt><dd>${counts(s.aigc)}</dd></dl></section>
  </div>`;
}
function rules(data) {
  return `<div class="heading"><div><h1>审核规则</h1><p>按任务创建时的版本匹配语音和字幕。规则独立于 DeepSeek 的语境分析。</p></div>${admin() ? btn("add-rule", "新建规则", "plus", "primary") : ""}</div>
 <section class="panel"><div class="section-title"><h2>规则库 <small>${data.filter((r) => r.enabled).length} / ${data.length} 已启用</small></h2>${btn("standard", "审核依据", "book-open")}</div>
 ${data.map((r) => `<div class="rule"><div>${pill(r.level)}<b>${esc(r.name)}</b><em>${r.builtin ? "内置" : "自定义"}</em><p>${esc(r.keywords.replaceAll("|", "、"))}</p><small>${esc(r.tip)}</small></div><div class="row">${admin() && !r.builtin ? ib("delete-rule", "trash-2", "删除规则", 'data-id="' + r.id + '"') : ""}<button role="switch" aria-label="${esc(r.name)}" aria-checked="${r.enabled}" class="switch" data-act="switch" data-id="${r.id}" ${admin() ? "" : "disabled"}></button></div></div>`).join("")}</section>`;
}
function members(data) {
  return `<div class="heading"><div><h1>成员管理</h1><p>${S.session.team ? "成员共享本工作空间的任务和报告。" : "当前为本机单人模式。设置管理员密码后可开启成员登录。"}</p></div>${btn("add-member", S.session.team ? "添加成员" : "启用团队登录", "user-plus", "primary")}</div>
  <section class="panel">${data.map((m) => `<div class="rule"><div class="row"><div class="avatar">${esc(m.name[0])}</div><div><b>${esc(m.name)}</b> ${pill(m.role)}<p>${m.role === "管理员" ? "任务、复核、规则与成员管理" : m.role === "编辑" ? "提交素材、查看报告" : "提交素材、复核风险、出具报告"}</p></div></div><div class="row">${S.session.team && m.role !== "管理员" ? btn("reset-password", "重置密码", "", "", 'data-id="' + esc(m.name) + '"') : ""}${m.role !== "管理员" ? btn("rm-member", "移除", "", "", 'data-id="' + esc(m.name) + '"') : ""}</div></div>`).join("")}</section>`;
}
function model() {
  const { configured } = S.session;
  if (!admin())
    return modal(
      "AI 服务",
      `<div class="copy"><h3>DeepSeek · ${esc(S.session.model)}</h3><p>${configured ? "管理员已配置云端密钥。" : "尚未配置云端密钥，请联系审核管理员；也可以先使用本地快速初筛。"}</p></div>`,
    );
  return keyBox();
}
async function keyBox() {
  const k = await api("/settings/key");
  const remember = k.canSave
    ? `<label class="check"><input type="checkbox" name="remember" value="1" ${k.saved ? "checked" : ""}>在本机加密保存（Windows DPAPI，仅当前系统用户可解密），重启后仍有效</label>`
    : '<p class="hint">密钥只保存在运行中的后端进程里，重启后需重新输入。需要长期配置时，请改用 DEEPSEEK_API_KEY 环境变量。</p>';
  modal(
    "配置 DeepSeek 密钥",
    `<form id="keyform" class="stack" autocomplete="off">
      <div class="keystate">${pill(k.configured ? "已配置" : "未配置")}<span>${k.configured ? "当前密钥末 4 位 " + esc(k.tail || "****") + " · 模型 " + esc(k.model) : "模型 " + esc(k.model)}</span></div>
      <label>API Key<input name="key" type="password" required minlength="8" maxlength="200" autocomplete="off" spellcheck="false" placeholder="sk-…" autofocus></label>
      ${remember}
      <p class="hint">保存前会用该密钥查询一次账户余额（不计费）以确认有效。密钥只发送到本机后端，页面不会再显示完整密钥。云端初筛按 DeepSeek 用量计费。</p>
      <div id="keyresult"></div>
    </form>`,
    (k.configured ? btn("clear-key", "清除密钥", "trash-2", "danger") : "") +
      button_close() +
      `<button type="submit" class="btn primary" form="keyform">验证并保存</button>`,
  );
  $("#keyform").onsubmit = async (e) => {
    e.preventDefault();
    const b = e.submitter;
    b.disabled = true;
    b.textContent = "正在验证…";
    const data = new FormData(e.target);
    try {
      const r = await api("/settings/key", "POST", {
        key: data.get("key"),
        remember: data.get("remember") === "1",
      });
      e.target.reset();
      S.session.configured = true;
      $("#keyresult").innerHTML = `<p class="ok">${icon("check", 16)}密钥有效${r.balance ? "，账户余额 " + esc(r.balance) : ""}${r.available ? "" : "（余额不足，云端调用可能失败）"}${r.savedNow ? "，已加密保存到本机" : r.savedNow === false ? "，但本机保存失败，本次运行内有效" : ""}。</p>`;
      document.querySelectorAll(".engine small").forEach((el) => {
        el.innerHTML = '<i class="dot"></i>服务已配置';
      });
      toast("DeepSeek 密钥已生效");
      if (S.page === "home") renderDims();
    } catch (err) {
      $("#keyresult").innerHTML = `<p class="warn">${icon("triangle-alert", 15)}${esc(err.message)}</p>`;
    } finally {
      b.disabled = false;
      b.textContent = "验证并保存";
    }
  };
}
const button_close = () => btn("close", "关闭");
function search() {
  modal(
    "搜索审核任务",
    '<input id="q" placeholder="输入素材或任务名称"><div id="hits"></div>',
  );
  const update = () =>
    ($("#hits").innerHTML =
      S.tasks
        .filter((t) =>
          t.title.toLowerCase().includes($("#q").value.toLowerCase()),
        )
        .slice(0, 15)
        .map(
          (t) =>
            `<a class="result" href="#/detail/${t.id}" data-act="close">${esc(t.title)}${pill(label(t))}</a>`,
        )
        .join("") || empty("没有匹配的任务"));
  $("#q").oninput = update;
  $("#q").focus();
  update();
}
async function handle(a, b) {
  const id = b.dataset.id;
  switch (a) {
    case "close":
      return close();
    case "menu":
      return document.body.classList.toggle(
        matchMedia("(max-width:900px)").matches ? "open" : "collapsed",
      );
    case "home":
      return go("home");
    case "demo": {
      const mode = $("input[name=mode]:checked") ? chosenMode() : "local";
      const start = async () =>
        go("detail/" + (await api("/demo", "POST", { mode })).id);
      if (mode === "cloud") {
        if (!S.session.configured) return model();
        return confirmBox(
          "载入演示样片",
          "<p>后端将现场合成一段 24 秒的测试样片，并提交云端初筛。抽样画面、音频和字幕会发送至 DeepSeek，按用量计费。</p>",
          "开始",
          start,
        );
      }
      b.disabled = true;
      try {
        return await start();
      } finally {
        b.disabled = false;
      }
    }
    case "refresh-stats":
      if (S.page === "stats") $("#view").innerHTML = statsPage(await api("/stats"));
      return toast("数据已刷新");
    case "refresh":
      await refresh();
      return toast("任务列表已刷新");
    case "reset":
      return route();
    case "sub":
      return $("#sub").click();
    case "rm-sub":
      sub = "";
      $("#sub").value = "";
      $("#subname").textContent = "添加字幕文件";
      $("#subinfo").textContent = "可选，支持 SRT / VTT";
      return;
    case "model":
      return model();
    case "clear-key":
      return confirmBox(
        "清除密钥",
        "清除后云端初筛和 AI 助手不可用，本地快速初筛不受影响。Windows 下会同时删除本机加密保存的密钥。",
        "清除",
        async () => {
          await api("/settings/key", "DELETE");
          await route();
          toast("已清除 DeepSeek 密钥");
        },
        true,
      );
    case "search":
      return search();
    case "alerts":
      await refresh();
      return modal(
        "任务通知",
        S.tasks
          .filter((t) => !t.report)
          .slice(0, 15)
          .map(
            (t) =>
              `<a class="result" data-act="close" href="#/detail/${t.id}">${esc(t.title)}${pill(label(t))}</a>`,
          )
          .join("") || empty("暂无待处理任务", "bell"),
      );
    case "account":
      return modal(
        "个人中心",
        `<div class="row"><span class="avatar">${esc(S.session.user.name[0])}</span><b>${esc(S.session.user.name)}</b>${pill(S.session.user.role)}</div><p>${S.session.team ? "团队登录已启用，登录有效期为 8 小时。" : "本机单人工作空间。可在成员管理中启用团队登录。"}</p>`,
        S.session.team
          ? btn("password", "修改密码", "key-round") +
              btn("logout", "退出登录", "log-out")
          : btn("manage", "成员管理", "users"),
      );
    case "password":
      return formBox(
        "修改密码",
        `<label>当前密码<input name="current" type="password" autocomplete="current-password" required maxlength="128"></label><label>新密码<input name="password" type="password" autocomplete="new-password" required minlength="10" maxlength="128" placeholder="至少 10 位"></label><label>确认新密码<input name="confirm" type="password" autocomplete="new-password" required minlength="10" maxlength="128"></label><p class="muted">修改后，其他设备上的登录将失效。</p>`,
        "保存",
        async ({ current, password, confirm }) => {
          if (password !== confirm) throw Error("两次输入的新密码不一致");
          await api("/password", "POST", { current, password });
          toast("密码已修改");
        },
      );
    case "reset-password":
      return formBox(
        "重置「" + id + "」的密码",
        `<label>新密码<input name="password" type="password" autocomplete="new-password" required minlength="10" maxlength="128" placeholder="至少 10 位"></label><p class="muted">重置后该成员需使用新密码重新登录。请通过安全渠道告知对方。</p>`,
        "重置密码",
        async (data) => {
          await api(
            "/members/" + encodeURIComponent(id) + "/password",
            "POST",
            data,
          );
          toast("已重置密码");
        },
      );
    case "manage":
      close();
      return go("members");
    case "logout":
      events?.close();
      events = null;
      await api("/logout", "POST");
      close();
      return route();
    case "guide":
      return modal(
        "上传说明",
        '<div class="copy"><h3>视频文件</h3><p>支持 MP4、MOV、MKV、WebM，单个文件不超过 500 MB，时长 0.5 秒至 15 分钟，分辨率不超过 4096 × 2160。建议使用 H.264 与 AAC 编码。</p><h3>外挂字幕</h3><p>可附加与视频时间轴对应的 UTF-8 编码 SRT 或 VTT 文件。画面内字幕随画面抽样分析。</p><h3>素材保护</h3><p>请勿提交涉密或未经授权的素材。审核后端会保存视频和记录，管理员可以删除任务。</p></div>',
      );
    case "help":
      return modal(
        "使用帮助",
        '<div class="copy"><h3>01　新建审核</h3><p>上传视频，可附加字幕，选择对应的节目类型。确认授权后开始云端分析。</p><h3>02　核实证据</h3><p>初筛完成后进入人工复核。点击风险项回看原片，确认或排除提示。抽帧和语音转写可能漏检，仍需通看全片。</p><h3>03　出具报告</h3><p>逐条处理疑点并填写意见。可退回、请求复审或复核通过。已归档任务可打印报告、导出数据或重新送审。</p><h3>快捷键</h3><p>Ctrl + K 搜索任务，Esc 关闭窗口。</p></div>',
      );
    case "standard":
      return modal(
        "审核依据",
        '<div class="copy">内置规则为辅助提示，不等同于法规结论。具体审核需结合栏目类型及本单位审查制度。<p><a class="link" href="https://www.nrta.gov.cn/art/2022/2/11/art_2060_59538.html" target="_blank" rel="noopener">《广播电视管理条例》第三十二至三十六条 ↗</a></p></div>',
      );
    case "switch":
      await api(
        "/rules/" +
          id +
          "?enabled=" +
          (b.getAttribute("aria-checked") !== "true"),
        "PATCH",
      );
      return route();
    case "add-rule":
      return formBox(
        "新建规则",
        `<label>规则名称<input name="name" maxlength="24" required></label><label>风险等级<select name="level">${opts(["高", "中", "低"], "中")}</select></label><label>关键词<input name="keywords" required maxlength="180" placeholder="多个关键词用 | 分隔"></label><label>处理建议<textarea name="tip" required maxlength="180"></textarea></label>`,
        "保存规则",
        async (data) => {
          await api("/rules", "POST", data);
          await route();
        },
      );
    case "add-member":
      return formBox(
        S.session.team ? "添加成员" : "设置审核管理员密码",
        `${S.session.team ? '<label>姓名<input name="name" maxlength="24" required></label><label>角色<select name="role"><option>审核员</option><option>编辑</option></select></label>' : '<input name="name" type="hidden" value="审核管理员"><p>请记住登录名「审核管理员」与密码。开启后访问本工作空间需要登录。</p>'}<label>登录密码<input name="password" type="password" autocomplete="new-password" required minlength="10" maxlength="128" placeholder="至少 10 位"></label>`,
        "确认",
        async (data) => {
          await api("/members", "POST", data);
          await route();
        },
      );
    case "delete":
    case "delete-rule":
    case "rm-member": {
      const path = {
        delete: "tasks",
        "delete-rule": "rules",
        "rm-member": "members",
      }[a];
      return confirmBox(
        "确认操作",
        a === "delete"
          ? "将永久删除该任务的视频、报告和全部操作记录。"
          : a === "rm-member"
            ? "该成员将失去工作空间访问权限。"
            : "删除后新建任务将不再应用此规则。",
        "确认删除",
        async () => {
          await api("/" + path + "/" + encodeURIComponent(id), "DELETE");
          await route();
        },
        true,
      );
    }
    default:
      return reviewAction(a, b, route);
  }
}
async function route() {
  const run = ++generation;
  clearTimeout(polling);
  close();
  document.body.classList.remove("open");
  if (uploadUrl) URL.revokeObjectURL(uploadUrl);
  upload = null;
  sub = "";
  term = "";
  filter = "";
  const [page, id] = location.hash.slice(2).split("/");
  S.page = Object.hasOwn(pages, page) ? page : "home";
  S.id = id;
  try {
    S.session = await api("/status");
    if (!S.session.user) return login();
    if (S.page === "members" && !admin()) return go("home");
    S.tasks = await api("/tasks");
    if (run !== generation) return;
    connect();
    stale = false;
    shell();
    const view = $("#view");
    document.title = pages[S.page][0] + " · 帧鉴 FrameGuard";
    const display = async () => {
      if (run !== generation) return;
      if (S.page === "detail") {
        if (!/^[0-9a-f]{32}$/.test(id)) return go("tasks");
        const t = await api("/tasks/" + id);
        if (run !== generation) return;
        S.task = t;
        review(view, t);
        if (!running(t)) return;
      } else {
        await refresh();
        if (!S.tasks.some(running)) return;
      }
      clearTimeout(polling);
      polling = null;
      if (S.live) return;
      polling = setTimeout(
        () => display().catch((err) => toast(err.message)),
        2600,
      );
    };
    tick = display;
    if (S.page === "home") {
      view.innerHTML = home();
      bindUpload();
      renderRows();
    } else if (S.page === "rules") view.innerHTML = rules(await api("/rules"));
    else if (S.page === "members")
      view.innerHTML = members(await api("/members"));
    else if (S.page === "stats") view.innerHTML = statsPage(await api("/stats"));
    else if (S.page === "detail") return await display();
    else {
      view.innerHTML = listPage();
      renderRows();
      $("#find").oninput = (e) => {
        term = e.target.value;
        renderRows();
      };
      $("#filter").onchange = (e) => {
        filter = e.target.value;
        renderRows();
      };
    }
    if (S.tasks.some(running) && !S.live)
      polling = setTimeout(
        () => display().catch((err) => toast(err.message)),
        2600,
      );
    window.scrollTo(0, 0);
  } catch (err) {
    $("#root").innerHTML =
      `<div class="center stack"><h2>暂时无法打开工作空间</h2><p>${esc(err.message === "Failed to fetch" ? "请检查后端服务是否已启动。" : err.message)}</p><div>${btn("reset", "重试", "refresh-cw", "primary")} <a href="#/home" class="link">返回工作台</a></div></div>`;
  }
}
document.addEventListener("click", (e) => {
  const b = e.target.closest("[data-act]");
  if (!b || b.disabled) return;
  handle(b.dataset.act, b).catch((err) => toast(err.message));
});
window.addEventListener("hashchange", route);
document.addEventListener("keydown", (e) => {
  if ((e.ctrlKey || e.metaKey) && e.key === "k" && S.session.user) {
    e.preventDefault();
    search();
  } else if (S.page === "detail") shortcut(e);
});
route();
