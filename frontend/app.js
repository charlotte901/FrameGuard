import {
  $,
  $$,
  icon,
  esc,
  stamp,
  short,
  ago,
  size,
  state as S,
  api,
  button as btn,
  action as ib,
  pill,
  opts,
  empty,
  riskbar,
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
  applyTheme,
  nextTheme,
  themePref,
  themeMeta,
} from "./core.js";
import { review, reviewAction, shortcut } from "./review.js";

const pages = {
  home: ["审核工作台", "layout-dashboard"],
  tasks: ["审核任务", "list-video"],
  pending: ["人工复核", "scan-eye"],
  reports: ["审核报告", "file-chart-column"],
  stats: ["数据看板", "chart-column"],
  field: ["原片实测", "scan-eye"],
  rules: ["审核规则", "book-open-check"],
  members: ["成员管理", "users"],
  detail: ["任务详情", "file-video"],
};
const brand =
  '<img src="brand.svg" alt="" width="30" height="33"><span><b>帧鉴</b><small>FrameGuard</small></span>';
let polling,
  upload = null,
  uploadUrl,
  sub = "",
  term = "",
  filter = "all",
  generation = 0,
  events = null,
  tick = null,
  stale = false,
  later;
const running = (t) => ["初筛中", "排队中"].includes(t.status);
const label = (t) =>
  t.status === "待复核" && t.escalated ? "待复审" : t.status;
const badge = () => S.tasks.filter((t) => t.status === "待复核").length;

// ---- 登录 ------------------------------------------------------------------
function login() {
  $("#root").innerHTML = `<main class="login">
    <section class="login-art" aria-hidden="true">
      <div class="brand">${brand}</div>
      <div>
        <h2>看清每一帧，<br><span>把关每一句。</span></h2>
        <p>面向广电编辑与审核员的播前审看平台：AI 初筛定位疑点，技术质检对照国标，AIGC 标识逐项核验，最终结论由人工把关。</p>
        <div class="demo-tl"><div class="lanes">
          <div class="row-l"><i style="left:8%;width:14%;background:#ff6a6f"></i><i style="left:46%;width:9%;background:#f3a62a"></i><i style="left:71%;width:18%;background:#5aaaf8"></i></div>
          <div class="row-l wave"></div>
          <div class="row-l"><i style="left:4%;width:22%;background:rgb(139 149 255 / .6)"></i><i style="left:30%;width:18%;background:rgb(139 149 255 / .6)"></i><i style="left:52%;width:26%;background:rgb(139 149 255 / .6)"></i><i style="left:82%;width:14%;background:rgb(139 149 255 / .6)"></i></div>
          <span class="ph"></span></div></div>
      </div>
      <p class="foot">GY/T 282-2014 响度 · GB 45438-2025 AIGC 标识 · DeepSeek 多模态研判</p>
    </section>
    <section class="login-form">
      <form id="login" class="stack">
        <div><h1>登录审核工作台</h1><p class="sub">使用管理员分配的成员名称和密码登录。</p></div>
        <label>成员名称<input name="name" required autocomplete="username" placeholder="例如：审核管理员"></label>
        <label>密码<input name="password" type="password" required autocomplete="current-password"></label>
        <button class="btn primary lg block">登录</button>
        <p class="hint">连续输错 10 次会暂时锁定 1 分钟。忘记密码请联系审核管理员重置。</p>
      </form>
    </section></main>`;
  $("#login [name=name]").focus();
  $("#login").onsubmit = async (e) => {
    e.preventDefault();
    const b = e.submitter;
    b.disabled = true;
    try {
      await api("/login", "POST", Object.fromEntries(new FormData(e.target)));
      await route();
    } catch (err) {
      toast(err.message);
      b.disabled = false;
    }
  };
}

// ---- 外壳 ------------------------------------------------------------------
function navItem(k) {
  const on = S.page === k || (S.page === "detail" && k === "tasks");
  const count = k === "pending" && badge() ? `<em class="count">${badge()}</em>` : "";
  return `<a class="nav-item ${on ? "is-active" : ""}" href="#/${k}" ${on ? 'aria-current="page"' : ""}>${icon(pages[k][1], 18)}<span>${pages[k][0]}</span>${count}</a>`;
}
function themeButton() {
  const [ico, name] = themeMeta[themePref()];
  return ib("theme", ico, "主题：" + name + "（点击切换）", 'id="theme-btn"');
}
function shell() {
  const { configured, user } = S.session;
  $("#root").innerHTML = `<div class="app">
    <aside class="rail" aria-label="主导航">
      <a href="#/home" class="brand">${brand}</a>
      <nav class="nav">
        <p class="nav-label">工作空间</p>
        ${["home", "tasks", "pending", "reports", "field", "stats"].map(navItem).join("")}
        <p class="nav-label">系统管理</p>
        ${navItem("rules")}${admin() ? navItem("members") : ""}
      </nav>
      <div class="rail-foot">
        <button data-act="model" class="service"><span class="service-icon">${icon("cpu", 18)}</span><span><b>DeepSeek</b><small><i class="led ${configured ? "on" : ""}"></i>${configured ? "云端服务已就绪" : "未配置密钥"}</small></span>${icon("chevron-right", 15)}</button>
        <button data-act="help" class="nav-item">${icon("circle-help", 18)}<span>使用帮助</span></button>
      </div>
    </aside>
    <div class="scrim" data-act="menu"></div>
    <div class="main">
      <header class="topbar">
        <div class="topbar-left">${ib("menu", "panel-left", "切换导航")}<nav class="crumbs" aria-label="当前位置" id="crumbs">${crumbs()}</nav></div>
        <div class="topbar-right">
          <span id="live" class="live ${S.live ? "is-on" : ""}" title="${S.live ? "实时推送已连接" : "实时推送未连接，使用定时刷新"}"><i></i><small>实时</small></span>
          <button class="cmdk" data-act="search" aria-label="搜索任务与命令">${icon("search", 16)}<span>搜索任务与命令</span><kbd>Ctrl K</kbd></button>
          ${themeButton()}
          <button data-act="alerts" class="icon-btn" title="待处理任务" aria-label="待处理任务">${icon("bell", 18)}${badge() ? '<i class="dot-badge"></i>' : ""}</button>
          <button class="me" data-act="account" aria-label="个人中心"><span class="avatar">${esc(user.name[0])}</span><span class="me-name">${esc(user.name)}<small>${esc(user.role)}</small></span>${icon("chevron-down", 15)}</button>
        </div>
      </header>
      <main id="view" class="view"></main>
    </div></div>`;
}
function crumbs(current) {
  const group = ["rules", "members"].includes(S.page) ? "系统管理" : "工作空间";
  if (S.page === "detail")
    return `<a href="#/tasks">审核任务</a><span class="sep">/</span><b id="crumb-current">${esc(current || "任务详情")}</b>`;
  return `<span>${group}</span><span class="sep">/</span><b>${pages[S.page][0]}</b>`;
}
export function setCrumb(text) {
  const el = $("#crumb-current");
  if (el) el.textContent = text;
}

// ---- 工作台 ----------------------------------------------------------------
function greeting() {
  const h = new Date().getHours();
  return h < 5 ? "夜深了" : h < 11 ? "早上好" : h < 13 ? "中午好" : h < 18 ? "下午好" : "晚上好";
}
function home() {
  const pend = S.tasks.filter((t) => t.status === "待复核");
  const hot = pend.filter((t) => t.high).length;
  const run = S.tasks.filter(running).length;
  const archived = S.tasks.filter((t) => t.report).length;
  const today = new Date().toLocaleDateString("zh-CN", {
    year: "numeric",
    month: "long",
    day: "numeric",
    weekday: "long",
  });
  const sub = pend.length
    ? `有 <b>${pend.length}</b> 个任务等待复核${hot ? `，其中 <b>${hot}</b> 个含高风险` : ""}。`
    : "暂无待复核任务。可以提交新素材，或载入演示样片体验完整流程。";
  const tile = (href, tone, ico, n, text) =>
    `<a class="stat-tile" href="${href}"><span class="tone-icon ${tone}">${icon(ico, 20)}</span><span><b>${n}</b><small>${text}</small></span></a>`;
  const cloud = S.session.configured;
  return `<section class="hello">
      <div><p class="eyebrow">${today}</p><h1>${greeting()}，${esc(S.session.user.name)}</h1><p class="sub">${sub}</p></div>
      <div class="page-actions">${btn("demo", "载入演示样片", "play")}${pend.length ? `<a class="btn primary" href="#/pending">${icon("scan-eye", 16)}开始复核</a>` : ""}</div>
    </section>
    <div class="stat-tiles">
      ${tile("#/pending", "amber", "scan-eye", pend.length, "待复核任务")}
      ${tile("#/pending", "red", "triangle-alert", hot, "含高风险待处理")}
      ${tile("#/tasks", "blue", "activity", run, "正在初筛")}
      ${tile("#/reports", "green", "circle-check", archived, "已归档报告")}
    </div>
    <section class="card composer" aria-labelledby="composer-title">
      <form id="new" class="composer-grid">
        <div class="composer-media">
          <div class="step-title" id="composer-title"><i>1</i>选择素材<button type="button" class="link muted" data-act="guide">${icon("info", 14)}上传说明</button></div>
          <div id="drop" class="drop" tabindex="0" role="button" aria-label="选择视频文件，或将视频拖放到此处">
            <span class="drop-icon">${icon("upload", 26)}</span>
            <strong>拖放视频到这里，或<span>浏览文件</span></strong>
            <p>单个文件不超过 500 MB · 时长 0.5 秒至 15 分钟 · 最高 4096 × 2160</p>
            <div class="formats"><span>MP4</span><span>MOV</span><span>MKV</span><span>WebM</span></div>
          </div>
          <input hidden type="file" id="file" accept=".mp4,.mov,.mkv,.webm">
          <div class="attach">${icon("captions", 18)}<div class="grow"><b id="subname">外挂字幕（可选）</b><small id="subinfo">SRT / VTT，UTF-8 编码，用于规则匹配与语义分析</small></div><span id="subact">${btn("sub", "选择文件", "paperclip", "sm")}</span></div>
          <input type="file" id="sub" hidden accept=".srt,.vtt">
        </div>
        <div class="composer-settings">
          <div class="step-title"><i>2</i>审核设置<button type="button" class="link muted" data-act="reset">${icon("rotate-ccw", 14)}重置</button></div>
          <label>任务名称<input id="title" name="title" maxlength="100" placeholder="选择素材后自动填入文件名"></label>
          <label>节目类型<select name="kind" id="kind">${opts(S.session.kinds)}</select><small class="guide-line" id="programme-guide"></small></label>
          <div><label id="mode-label">初筛模式</label>
            <div class="modes" role="radiogroup" aria-labelledby="mode-label">${[
              ["cloud", "cloud", "云端智能初筛", "DeepSeek 研判画面、语音与语义"],
              ["local", "hard-drive", "本地快速初筛", "离线运行，素材不出本机"],
            ]
              .map(
                ([v, i, t, d]) =>
                  `<label class="mode"><input type="radio" name="mode" value="${v}" ${v === (cloud ? "cloud" : "local") ? "checked" : ""}><span class="mode-card"><b>${icon(i, 17)}${t}</b><small>${d}</small></span></label>`,
              )
              .join("")}</div>
          </div>
          <div><label>分析维度</label><div class="dims" id="dims"></div></div>
          <div class="composer-cta"><button class="btn primary lg block" id="begin">${icon("scan-line", 18)}开始初筛</button><small id="cta-note"></small></div>
        </div>
      </form>
    </section>
    <section class="card"><div class="card-head"><h2>${icon("history", 17)}最近任务</h2><a class="link" href="#/tasks">全部任务${icon("chevron-right", 14)}</a></div><div class="card-body" style="padding:8px 0 4px"><div id="recent" class="tasks"></div></div></section>`;
}
const DIMS = [
  ["image", "画面语义", "cloud"],
  ["audio-lines", "语音转写", "cloud"],
  ["captions", "字幕规则", "all"],
  ["scan-eye", "语境辨析", "cloud"],
  ["gauge", "技术质检", "all"],
  ["tag", "AIGC 标识", "all"],
];
const chosenMode = () => $("input[name=mode]:checked")?.value || "local";
function renderDims() {
  const mode = chosenMode();
  if (!$("#dims")) return;
  $("#dims").innerHTML = DIMS.map(
    ([i, t, scope]) =>
      `<span class="${scope === "all" || scope === mode ? "" : "off"}" title="${scope === "all" || scope === mode ? "本模式启用" : "仅云端模式"}">${icon(i, 14)}${t}</span>`,
  ).join("");
  $("#programme-guide").textContent = mode === "cloud"
    ? S.session.guides?.[$("#kind").value] || "结合节目类型研判。"
    : "仅匹配外挂字幕和本地规则，不做语义判断。";
  $("#cta-note").textContent =
    mode === "cloud"
      ? S.session.configured
        ? "抽样画面、音频分段和字幕将发送至 DeepSeek，按用量计费"
        : "尚未配置 DeepSeek 密钥，提交前需先配置"
      : "素材只在本机处理，不发送到任何云服务";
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
  const drop = $("#drop");
  drop.classList.add("chosen");
  drop.setAttribute("aria-label", "已选择 " + file.name + "，点击更换");
  drop.innerHTML = `<video preload="metadata" muted playsinline src="${uploadUrl}"></video><div class="drop-meta">${icon("film", 20)}<div class="grow"><b>${esc(file.name)}</b><small>${size(file.size)} · 点击或拖放可更换</small></div></div>`;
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
  $("#kind").onchange = renderDims;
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
      return toast("请选择有效的 UTF-8 字幕文件，最多 12 万字符。");
    sub = v;
    const cues = (v.match(/-->/g) || []).length;
    $("#subname").textContent = f.name;
    $("#subinfo").textContent = cues + " 条字幕 · " + size(f.size);
    $("#subact").innerHTML = ib("rm-sub", "x", "移除字幕", "", "sm");
  };
  $("#new").onsubmit = (e) => {
    e.preventDefault();
    const cloud = chosenMode() === "cloud";
    if (cloud && !S.session.configured) return model();
    if (!upload) {
      $("#drop").focus();
      return toast("请先选择待审核的视频素材");
    }
    if (!$("#title").value.trim()) return $("#title").focus();
    const form = new FormData(e.target);
    form.append("file", upload);
    form.append("subtitles", sub);
    confirmBox(
      cloud ? "提交云端初筛" : "提交本地初筛",
      `<p><b>${esc(form.get("title"))}</b> · ${esc(form.get("kind"))} · ${size(upload.size)}</p>` +
        (cloud
          ? "<p>视频会上传到审核后端。抽样画面、音频分段和字幕将发送至 DeepSeek，按接口用量计费。请确认素材已获授权，可交由云端处理。</p><p class=\"muted\">初筛结果需要人工核验，抽帧可能遗漏短暂内容。</p>"
          : "<p>视频只在审核后端本机处理，不发送到任何云服务。本地模式检查外挂字幕、规则库、响度与画面技术指标及 AIGC 标识，不做语音转写和画面语义分析。</p><p class=\"muted\">复核时请完整审看原片。</p>"),
      "开始初筛",
      (b) => sendFile(form, b),
    );
  };
}
function sendFile(form, b) {
  return new Promise((resolve, reject) => {
    const xhr = new XMLHttpRequest();
    xhr.open("POST", API + "/tasks");
    xhr.withCredentials = true;
    xhr.setRequestHeader("X-FG-Token", S.session.token);
    xhr.upload.onprogress = (e) => {
      b.textContent =
        e.loaded === e.total
          ? "正在校验素材…"
          : "上传中 " + Math.round((e.loaded / e.total) * 100) + "%";
    };
    xhr.onerror = () => {
      b.textContent = "重试";
      reject(Error("上传中断，请检查网络后重试"));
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

// ---- 任务列表 --------------------------------------------------------------
function taskRow(t, small) {
  const thumb = t.duration
    ? `<img loading="lazy" alt="" src="${media(t.id, "f01.jpg")}"><span class="tc">${short(t.duration)}</span>`
    : icon(t.status === "失败" ? "alert-circle" : "film", 22);
  let status;
  if (running(t))
    status = `${pill(t.status, "dot")}<div class="progress" role="progressbar" aria-valuenow="${t.percent}" aria-valuemin="0" aria-valuemax="100" aria-label="初筛进度"><i style="width:${t.percent}%"></i></div><small>${t.percent}% · ${esc(t.stage)}</small>`;
  else if (t.status === "失败")
    status = `${pill("失败")}<small title="${esc(t.stage)}">${esc(t.stage.slice(0, 18))}${t.stage.length > 18 ? "…" : ""}</small>`;
  else
    status = `${pill(t.report?.decision || label(t))}<small>已复核 ${t.done} / ${t.total}</small>`;
  const risk =
    t.duration && t.status !== "失败"
      ? `<b>${t.total} 项${t.high ? `<em> · 高 ${t.high}</em>` : ""}</b>${riskbar(t.high, t.mid ?? 0, t.low ?? 0)}`
      : '<small>—</small>';
  const flags = [
    pill(t.mode === "local" ? "本地初筛" : "云端初筛"),
    t.advisory && t.done < t.total ? '<span class="pill green">警示引用待核</span>' : "",
    t.aigc === "缺少显式标识" ? '<span class="pill red">缺 AI 标识</span>' : "",
    t.loudnessOk === false ? '<span class="pill amber">响度超标</span>' : "",
  ].join("");
  const go = t.report
    ? "查看报告"
    : t.status === "待复核" && canReview()
      ? "去复核"
      : "查看";
  return `<div class="task">
    <span class="thumb">${thumb}</span>
    <div class="task-main"><a class="task-title" href="#/detail/${t.id}">${esc(t.title)}</a>
      <div class="task-sub"><span>${esc(t.kind)}</span><span title="${stamp(t.created)}">${ago(t.created)}</span>${flags}</div></div>
    <div class="task-status">${status}</div>
    <div class="task-risk">${risk}</div>
    <div class="task-act"><span class="go"><span>${go}</span>${icon("chevron-right", 15)}</span>${admin() && !running(t) && !small ? ib("delete", "trash-2", "删除任务", 'data-id="' + t.id + '"', "sm danger") : ""}</div>
  </div>`;
}
function rows(ts, small = false) {
  if (!ts.length)
    return small
      ? empty("还没有审核任务。提交素材或载入演示样片后会显示在这里。", "film")
      : empty("没有符合条件的任务", "folder-open");
  const head = small
    ? ""
    : '<div class="task head" aria-hidden="true"><span>素材</span><span>任务</span><span>状态</span><span>风险分布</span><span></span></div>';
  return head + ts.map((t) => taskRow(t, small)).join("");
}
const FILTERS = {
  tasks: [
    ["all", "全部", () => true],
    ["run", "进行中", running],
    ["pending", "待复核", (t) => label(t) === "待复核"],
    ["again", "待复审", (t) => label(t) === "待复审"],
    ["done", "已归档", (t) => !!t.report],
    ["fail", "失败", (t) => t.status === "失败"],
  ],
  pending: [
    ["all", "全部", () => true],
    ["pending", "待复核", (t) => label(t) === "待复核"],
    ["again", "待复审", (t) => label(t) === "待复审"],
    ["hot", "含高风险", (t) => t.high > 0],
  ],
  reports: [
    ["all", "全部", () => true],
    ["pass", "复核通过", (t) => t.report?.decision === "复核通过"],
    ["back", "退回修改", (t) => t.report?.decision === "退回修改"],
  ],
};
const scope = () =>
  S.tasks.filter((t) =>
    S.page === "reports" ? !!t.report : S.page === "pending" ? t.status === "待复核" : true,
  );
function listPage() {
  const copy = {
    tasks: "跟踪初筛进度，管理已提交的素材和审核结果。",
    pending: "逐项核实 AI 与规则标出的疑点，补充人工意见并提交复核结论。",
    reports: "查看已归档的审核结论、风险处置与操作记录，可导出或打印。",
  }[S.page];
  return `<div class="page-head"><div><h1>${pages[S.page][0]}</h1><p>${copy}</p></div><div class="page-actions">${btn("home", "新建审核", "plus", "primary")}</div></div>
   <section class="card"><div class="toolbar"><div class="seg" role="tablist" aria-label="按状态筛选" id="segs"></div>
     <div class="input-icon">${icon("search", 16)}<input id="find" type="search" placeholder="搜索任务名称" aria-label="搜索任务名称"></div></div>
     <div id="tasks" class="tasks"></div></section>`;
}
function renderRows() {
  if ($("#recent")) $("#recent").innerHTML = rows(S.tasks.slice(0, 5), true);
  if (!$("#tasks")) return;
  const list = FILTERS[S.page] || FILTERS.tasks;
  if (!list.some(([k]) => k === filter)) filter = "all";
  const base = scope();
  $("#segs").innerHTML = list
    .map(
      ([k, name, fn]) =>
        `<button role="tab" aria-selected="${k === filter}" data-act="filter" data-key="${k}" class="${k === filter ? "on" : ""}">${name}<em>${base.filter(fn).length}</em></button>`,
    )
    .join("");
  const fn = list.find(([k]) => k === filter)[2];
  $("#tasks").innerHTML = rows(
    base.filter(
      (t) => fn(t) && t.title.toLowerCase().includes(term.toLowerCase()),
    ),
  );
}
async function refresh() {
  S.tasks = await api("/tasks");
  renderRows();
  const link = $('a.nav-item[href="#/pending"]');
  const n = badge();
  const em = link?.querySelector(".count");
  if (em && n) em.textContent = n;
  else if (em) em.remove();
  else if (n && link) link.insertAdjacentHTML("beforeend", `<em class="count">${n}</em>`);
}

// ---- 实时推送 --------------------------------------------------------------
// Server-Sent Events：任务进度和他人的复核操作实时推送到页面，断线时回退为定时刷新。
function setLive(on) {
  S.live = on;
  const el = $("#live");
  if (!el) return;
  el.classList.toggle("is-on", on);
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
    else if (S.page === "field" && !running(d)) {
      const rows=await api("/field");
      if(S.page==="field") $("#view").innerHTML=fieldPage(rows);
    }
    else if (S.page === "stats" && !running(d) && !$("#modal").open)
      $("#view").innerHTML = statsPage(await api("/stats"));
  }, 400);
}
$("#modal").addEventListener("close", () => {
  if (stale && S.page === "detail") sync().catch((err) => toast(err.message));
});

// ---- 数据看板 --------------------------------------------------------------
const percent = (x) => (x == null ? "—" : Math.round(x * 100) + "%");
function bar(parts, labelText) {
  // 原生 SVG 堆叠条：viewBox 0–100，preserveAspectRatio=none 让条形随容器伸缩。
  const total = parts.reduce((n, p) => n + p.value, 0) || 1;
  let x = 0;
  return `<svg class="bar" viewBox="0 0 100 10" preserveAspectRatio="none" role="img" aria-label="${esc(labelText)}"><rect width="100" height="10" class="track"/>${parts
    .map((p) => {
      const w = (p.value / total) * 100;
      const r = `<rect x="${x}" width="${w}" height="10" class="${p.cls}"><title>${esc(p.name)} ${p.value}</title></rect>`;
      x += w;
      return r;
    })
    .join("")}</svg>`;
}
function scale(list, cls) {
  const max = Math.max(1, ...list.map(([, n]) => n));
  return list
    .map(
      ([k, n, own]) =>
        `<div class="metric"><span title="${esc(k)}">${esc(k)}</span>${bar([{ name: k, value: n, cls: own || cls }, { name: "", value: max - n, cls: "none" }], k + " " + n)}<b>${n}</b></div>`,
    )
    .join("");
}
function fieldPage(rows) {
  const column = (t,label) => {
    if (!t) return '<div class="field-run">该次任务不可用</div>';
    return `<a href="#/detail/${t.id}/field" class="field-run" title="打开${label}记录">
      <div><strong>${label} ${icon("play",13)}</strong><small>${t.ready ? `内容 ${t.count}　质检 ${t.technical}` : esc(t.status)}</small></div>
      ${t.ready?`<p>${esc(t.content.join("、")||"未标出内容疑点")}</p>`:""}
      <small>${t.incomplete?"分析不完整 · ":""}${esc(t.revision||"")}${t.seconds!=null?"　"+t.seconds.toFixed(1)+" 秒":""}${t.extra?"　补帧 "+t.extra+" 张":""}</small></a>`;
  };
  return `<div class="page-head"><div><h1>原片实测</h1><p>同一条公开原片，按版本对照分析。点选任务查看模型证据，点选人工时间点检查遗漏。</p></div>
    <div class="page-actions"><a class="btn" href="#/tasks">全部任务</a></div></div>
    ${rows.length?`<div class="field-summary"><b>${rows.length} 条原片</b><span>人工核查重点单独列出，不参与模型判断。提示数量只反映复核工作量，不能当作准确率。</span></div>
    <section class="card field-list">${rows.map(({name,publisher,url,check,a,b,mid,seek})=>{
      const t=b?.ready?b:a?.ready?a:null;
      return `<article class="field-row">
        <div class="field-origin">
          ${t?`<a aria-label="回看${esc(name)}" class="field-cover" href="#/detail/${t.id}/field"><img loading="lazy" alt="" src="${media(t.id,t.preview)}"><small>${short(t.duration)}</small></a>`:""}
          <div><h2>${esc(name)}</h2><small>${esc(publisher)}</small><a class="link" target="_blank" rel="noopener noreferrer" href="${esc(url)}">查看出处 ↗</a></div>
        </div>
        ${column(a,"初测")}${column(b,mid?"最新复测":"复测")}
        <div class="field-check"><strong>人工回看</strong> ${seek!=null?`<a class="link" href="#/detail/${b.id}/field/${seek}">${icon("play",12)} ${seek.toFixed(2)} 秒</a>`:""}<p>${esc(check)}</p>${mid?`<a class="link" href="#/detail/${mid.id}/field">查看中间轮次 · ${esc(mid.revision)} ↗</a>`:""}</div>
      </article>`;
    }).join("")}</section>` : empty("当前工作台没有绑定原片对照记录。可通过 data/field.json 配置两次分析的任务编号和来源。")}`;
}
function evaluationPanel(e) {
  if (!e) return "";
  if (e.error) return `<div class="notice">${esc(e.error)}</div>`;
  const score = (m, text)=>`<tr><td>${text}</td><td>${m.tp}</td><td>${m.fp}</td><td>${m.fn}</td><td>${m.tn}</td><td>${percent(m.recall)}</td><td>${percent(m.fpr)}</td><td>${percent(m.miss)}</td><td>${percent(m.precision)}</td><td>${m.startError==null?"—":m.startError.toFixed(2)+" 秒"}</td></tr>`;
  return `<section class="card evaluation"><div class="card-head"><h2>${icon("scan-search",18)}标注样本评估</h2><small>有效 ${e.valid} / ${e.rows.length}　平均处理 ${e.seconds??"—"} 秒</small></div>
  <div class="card-body"><div class="eval-scroll"><table><thead><tr><th>统计口径</th><th>检中</th><th>误报</th><th>漏检</th><th>正确排除</th><th>检出率</th><th>误报率</th><th>漏检率</th><th>精确率</th><th>平均起点偏差</th></tr></thead>
  <tbody>${score(e.all,"所有提示（含待核）")}${score(e.priority,"仅中、高风险")}</tbody></table></div>
  <p class="hint">每条样本只评估一个预设目标，需同类且时段重叠。低优先级提示仍需人工复核。分母只含完成分析的标注片，结果不能代表全片或真实业务准确率。</p>
  <details><summary>查看逐条结果与原视频</summary><div class="eval-scroll"><table><thead><tr><th>样本</th><th>预设目标</th><th>预期</th><th>实际提示</th><th>额外提示</th><th>起点偏差</th><th>处理时间</th></tr></thead><tbody>
  ${e.rows.map(r=>`<tr><td>${r.available?`<a class="link" href="#/detail/${encodeURIComponent(r.task)}">${esc(r.id)}　${esc(r.name)}</a>`:esc(r.name)}</td><td>${esc(r.target)}</td><td>${r.positive?"应提示":"不应提示"}</td><td>${!r.available?"未计入":r.levels.map(p=>pill(p)).join("") || "无"}</td><td>${r.others??"—"}</td><td>${r.offset==null?"—":r.offset+" 秒"}</td><td>${r.cost==null?"—":r.cost.toFixed(2)+" 秒"}</td></tr>`).join("")}</tbody></table></div></details>
  </div></section>`;
}
function statsPage(s) {
  const risks = Object.values(s.levels).reduce((a, b) => a + b, 0);
  const sum = (k) => S.tasks.reduce((n, t) => n + (t[k] || 0), 0);
  const decided = sum("done");
  const confirmed = sum("confirmed");
  const kpi = (ico, tone, name, v, unit) =>
    `<div class="card kpi"><small><span class="tone-icon ${tone}" style="width:26px;height:26px;border-radius:7px">${icon(ico, 14)}</span>${name}</small><b>${v}${v === "—" ? "" : `<small>${unit}</small>`}</b></div>`;
  const engines = Object.entries(s.engines).sort((a, b) => b[1].total - a[1].total);
  const counts = (obj) =>
    Object.entries(obj).length
      ? Object.entries(obj)
          .map(([k, n]) => `<span>${pill(k)}<b>${n}</b></span>`)
          .join("")
      : '<span class="muted">暂无数据</span>';
  const funnelMax = Math.max(1, sum("total"));
  return `<div class="page-head"><div><h1>数据看板</h1><p>汇总全部任务的初筛与复核结果，用来评估 AI 提示的可靠程度和审核效率。</p></div><div class="page-actions">${btn("refresh-stats", "刷新", "refresh-cw")}</div></div>
  <div class="kpis">
    ${kpi("film", "accent", "审核任务", s.tasks, "个")}
    ${kpi("triangle-alert", "red", "风险项", risks, "项")}
    ${kpi("activity", "blue", "平均初筛耗时", s.analysisSeconds ?? "—", "秒")}
    ${kpi("gauge", "violet", "初筛耗时 / 片长", s.realtimeFactor ?? "—", "倍")}
    ${kpi("clock", "green", "平均复核耗时", s.reviewSeconds == null ? "—" : (s.reviewSeconds / 60).toFixed(1), "分钟")}
  </div>
  ${evaluationPanel(s.evaluation)}
  <div class="grid-3">
   <section class="card"><div class="card-head"><h2>${icon("check", 17)}各来源提示被人工确认的比例</h2></div><div class="card-body">
    <div class="legend"><span><i class="confirmed"></i>确认风险</span><span><i class="excluded"></i>排除风险</span><span><i class="pending"></i>待复核</span></div>
    ${
      engines.length
        ? engines
            .map(
              ([name, e]) =>
                `<div class="metric wide"><span><b>${esc(name)}</b><small>${e.total} 项 · 已处置 ${e.decided}</small></span>${bar(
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
    <p class="hint" style="margin-top:12px">确认率 = 人工确认 ÷（确认 + 排除）。同一项可能有两个来源，按来源分别计数。未处置项不计入分母，漏检需抽查全片。</p></div></section>
   <section class="card"><div class="card-head"><h2>${icon("triangle-alert", 17)}风险分布</h2></div><div class="card-body">
    ${scale(["高", "中", "低"].map((k, i) => [k + "风险", s.levels[k] || 0, ["high", "mid", "low"][i]]), "type")}
    <h3 style="margin:18px 0 6px;color:var(--text-3);font-size:12px">高频风险类型</h3>
    ${s.titles.length ? scale(s.titles, "type") : empty("暂无风险项")}
    ${s.dimensions ? `<h3 class="dim-title">按审核维度统计</h3>${scale(Object.entries(s.dimensions).sort((a,b)=>b[1]-a[1]),"type")}` : ""}</div></section>
   <div class="stack" style="gap:var(--gap)">
    <section class="card"><div class="card-head"><h2>${icon("clipboard-check", 17)}复核进度</h2></div><div class="card-body funnel">
      <div><span>风险项</span><i style="width:100%"></i><b>${sum("total")}</b></div>
      <div><span>已处置</span><i style="width:${(decided / funnelMax) * 100}%"></i><b>${decided}</b></div>
      <div><span>确认风险</span><i style="width:${(confirmed / funnelMax) * 100}%"></i><b>${confirmed}</b></div>
    </div></section>
    <section class="card"><div class="card-head"><h2>${icon("gauge", 17)}质检与标识</h2></div><div class="card-body">
     <dl class="counts"><div><dt>任务状态</dt><dd>${counts(s.status)}</dd></div><div><dt>初筛模式</dt><dd>${counts(Object.fromEntries(Object.entries(s.modes).map(([k, n]) => [k === "local" ? "本地初筛" : "云端初筛", n])))}</dd></div><div><dt>响度（GY/T 282-2014）</dt><dd>${counts(s.loudness)}</dd></div><div><dt>AIGC 标识（GB 45438-2025）</dt><dd>${counts(s.aigc)}</dd></div></dl></div></section>
   </div>
  </div>`;
}

// ---- 规则与成员 ------------------------------------------------------------
const CHECK_NAME = {
  keyword: "关键词",
  pii: "格式匹配",
  black: "画面质检",
  freeze: "画面质检",
  silence: "音频质检",
  loudness: "音频质检",
  truepeak: "音频质检",
  aigc: "标识核验",
};
function rulesPage(data) {
  const groups = [
    ["内容规则 · 匹配字幕与语音转写", (r) => ["keyword", "pii"].includes(r.check || "keyword")],
    ["技术质检 · GY/T 282-2014 与播出安全", (r) => ["black", "freeze", "silence", "loudness", "truepeak"].includes(r.check)],
    ["合规标识 · GB 45438-2025", (r) => r.check === "aigc"],
  ];
  const row = (r) =>
    `<div class="list-row ${r.enabled ? "" : "off"}"><span class="sev ${esc(r.level)}" title="${esc(r.level)}风险">${esc(r.level)}</span>
      <div class="grow"><div class="titleline"><b>${esc(r.name)}</b><span class="pill">${CHECK_NAME[r.check] || "关键词"}</span>${r.builtin ? "" : '<span class="pill violet">自定义</span>'}</div>
      <p>${esc(r.keywords.replaceAll("|", "、"))}</p><small>${icon("lightbulb", 13).replace('class="ic"', 'class="ic" style="display:inline;vertical-align:-2px;margin-right:4px"')}${esc(r.tip)}</small></div>
      <div class="actions">${admin() && !r.builtin ? ib("delete-rule", "trash-2", "删除规则", 'data-id="' + r.id + '"', "sm danger") : ""}<button role="switch" aria-label="启用「${esc(r.name)}」" aria-checked="${r.enabled}" class="switch" data-act="switch" data-id="${r.id}" ${admin() ? "" : 'disabled title="仅管理员可修改"'}></button></div></div>`;
  return `<div class="page-head"><div><h1>审核规则</h1><p>规则在任务创建时生成快照，修改只影响之后的任务。规则判断独立于 DeepSeek 的语境分析。</p></div><div class="page-actions">${btn("standard", "审核依据", "book-open")}${admin() ? btn("add-rule", "新建规则", "plus", "primary") : ""}</div></div>
   <section class="card"><div class="card-head" style="padding-bottom:14px;border-bottom:1px solid var(--line)"><h2>${icon("book-open-check", 17)}规则库</h2><small>${data.filter((r) => r.enabled).length} / ${data.length} 已启用</small></div>
   ${groups
     .map(([name, fn]) => {
       const list = data.filter(fn);
       return list.length ? `<div class="group-label">${name}</div>${list.map(row).join("")}` : "";
     })
     .join("")}</section>`;
}
function membersPage(data) {
  const desc = {
    管理员: "管理任务、规则与成员，配置云端服务",
    审核员: "提交素材、复核风险、出具报告",
    编辑: "提交素材、查看任务与报告",
  };
  return `<div class="page-head"><div><h1>成员管理</h1><p>${S.session.team ? "成员共享本工作空间的任务和报告，操作记录按成员署名。" : "当前为本机单人模式。设置管理员密码后即可开启成员登录。"}</p></div><div class="page-actions">${btn("add-member", S.session.team ? "添加成员" : "启用团队登录", "user-plus", "primary")}</div></div>
  <section class="card">${data
    .map(
      (m) =>
        `<div class="list-row"><span class="avatar lg">${esc(m.name[0])}</span><div class="grow"><div class="titleline"><b>${esc(m.name)}</b>${pill(m.role)}${m.name === S.session.user.name ? '<span class="pill blue">我</span>' : ""}</div><small>${desc[m.role] || ""}</small></div>
        <div class="actions">${S.session.team && m.role !== "管理员" ? btn("reset-password", "重置密码", "key-round", "sm", 'data-id="' + esc(m.name) + '"') : ""}${m.role !== "管理员" ? btn("rm-member", "移除", "", "sm ghost", 'data-id="' + esc(m.name) + '"') : ""}</div></div>`,
    )
    .join("")}</section>`;
}

// ---- 云端服务 --------------------------------------------------------------
function model() {
  const { configured } = S.session;
  if (!admin())
    return modal(
      "云端 AI 服务",
      `<div class="copy"><h3>DeepSeek · ${esc(S.session.model)}</h3><p>${configured ? "管理员已配置云端密钥，可以使用云端智能初筛和 AI 助手。" : "尚未配置云端密钥，请联系审核管理员；也可以先使用本地快速初筛。"}</p></div>`,
    );
  return keyBox();
}
async function keyBox() {
  const k = await api("/settings/key");
  const remember = k.canSave
    ? `<label class="check"><input type="checkbox" name="remember" value="1" ${k.saved ? "checked" : ""}>在本机加密保存（Windows DPAPI，仅当前系统用户可解密），重启后仍有效</label>`
    : `<div class="notice info">${icon("info", 15)}<span>密钥只保存在运行中的后端进程里，重启后需重新输入。需要长期配置时，请改用 DEEPSEEK_API_KEY 环境变量。</span></div>`;
  modal(
    "配置 DeepSeek 密钥",
    `<form id="keyform" class="stack" autocomplete="off">
      <div class="row">${pill(k.configured ? "已配置" : "未配置")}<small>${k.configured ? "当前密钥末 4 位 " + esc(k.tail || "****") + " · 模型 " + esc(k.model) : "模型 " + esc(k.model)}</small></div>
      <label>API Key<input name="key" type="password" required minlength="8" maxlength="200" autocomplete="off" spellcheck="false" placeholder="sk-…" autofocus></label>
      ${remember}
      <p class="hint">保存前会用该密钥查询一次账户余额（不计费）来确认有效。密钥只发送到本机后端，页面不会再显示完整密钥。云端初筛按 DeepSeek 用量计费。</p>
      <div id="keyresult" aria-live="polite"></div>
    </form>`,
    (k.configured ? btn("clear-key", "清除密钥", "trash-2", "ghost spacer") : "") +
      btn("close", "关闭") +
      `<button type="submit" class="btn primary" form="keyform">验证并保存</button>`,
  );
  $("#keyform").onsubmit = async (e) => {
    e.preventDefault();
    const b = e.submitter;
    b.disabled = true;
    b.innerHTML = icon("loader-circle", 16).replace('class="ic"', 'class="ic spin"') + "正在验证…";
    const data = new FormData(e.target);
    try {
      const r = await api("/settings/key", "POST", {
        key: data.get("key"),
        remember: data.get("remember") === "1",
      });
      e.target.reset();
      S.session.configured = true;
      $("#keyresult").innerHTML = `<div class="notice ok">${icon("circle-check", 16)}<span>密钥有效${r.balance ? "，账户余额 " + esc(r.balance) : ""}${r.available ? "" : "（余额不足，云端调用可能失败）"}${r.savedNow ? "，已加密保存到本机" : r.savedNow === false ? "，但本机保存失败，本次运行内有效" : ""}。</span></div>`;
      $$(".service small").forEach((el) => {
        el.innerHTML = '<i class="led on"></i>云端服务已就绪';
      });
      toast("DeepSeek 密钥已生效");
      renderDims();
    } catch (err) {
      $("#keyresult").innerHTML = `<div class="notice err">${icon("triangle-alert", 15)}<span>${esc(err.message)}</span></div>`;
    } finally {
      b.disabled = false;
      b.textContent = "验证并保存";
    }
  };
}

// ---- 命令面板 --------------------------------------------------------------
function palette() {
  const commands = [
    ["新建审核", "plus", "#/home"],
    ["载入演示样片", "play", null, "demo"],
    ["人工复核", "scan-eye", "#/pending"],
    ["数据看板", "chart-column", "#/stats"],
    ["审核规则", "book-open-check", "#/rules"],
    ["切换明暗主题", "moon", null, "theme"],
    ["使用帮助", "circle-help", null, "help"],
  ];
  modal(
    "搜索",
    `<div class="palette-input">${icon("search", 18)}<input id="q" type="search" placeholder="搜索任务名称，或输入命令…" aria-label="搜索任务与命令" autocomplete="off"></div><div class="palette-list" id="hits" role="listbox"></div><div class="palette-foot"><span><kbd>↑</kbd><kbd>↓</kbd>选择</span><span><kbd>↵</kbd>打开</span><span><kbd>Esc</kbd>关闭</span></div>`,
    "",
    "palette",
  );
  $("#modal .dlg-head").hidden = true;
  $("#modal .dlg-body").style.padding = "0";
  let index = 0;
  const update = () => {
    const q = $("#q").value.trim().toLowerCase();
    const cmds = commands.filter(([n]) => !q || n.toLowerCase().includes(q));
    const tasks = S.tasks
      .filter((t) => t.title.toLowerCase().includes(q))
      .slice(0, 8);
    const html = [];
    if (cmds.length) {
      html.push('<p class="palette-group">命令</p>');
      cmds.forEach(([n, ico, href, act]) =>
        html.push(
          href
            ? `<a class="palette-item" role="option" href="${href}" data-act="close">${icon(ico, 16)}<b>${n}</b></a>`
            : `<button type="button" class="palette-item" role="option" data-act="${act}">${icon(ico, 16)}<b>${n}</b></button>`,
        ),
      );
    }
    if (tasks.length) {
      html.push('<p class="palette-group">任务</p>');
      tasks.forEach((t) =>
        html.push(
          `<a class="palette-item" role="option" href="#/detail/${t.id}" data-act="close"><span class="thumb-s">${t.duration ? `<img alt="" src="${media(t.id, "f01.jpg")}">` : icon("film", 14)}</span><b class="grow">${esc(t.title)}</b>${pill(t.report?.decision || label(t))}</a>`,
        ),
      );
    }
    $("#hits").innerHTML = html.join("") || empty("没有匹配的任务或命令", "search");
    index = 0;
    mark();
  };
  const items = () => $$("#hits .palette-item");
  const mark = () =>
    items().forEach((el, i) => {
      el.classList.toggle("on", i === index);
      el.setAttribute("aria-selected", i === index);
      if (i === index) el.scrollIntoView({ block: "nearest" });
    });
  $("#q").oninput = update;
  $("#q").onkeydown = (e) => {
    const n = items().length;
    if (!n) return;
    if (e.key === "ArrowDown" || e.key === "ArrowUp") {
      e.preventDefault();
      index = (index + (e.key === "ArrowDown" ? 1 : -1) + n) % n;
      mark();
    } else if (e.key === "Enter") {
      e.preventDefault();
      items()[index].click();
    }
  };
  update();
  $("#q").focus();
}

// ---- 操作分发 --------------------------------------------------------------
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
    case "theme": {
      const pref = nextTheme();
      applyTheme(pref);
      const tb = $("#theme-btn");
      if (tb) tb.outerHTML = themeButton();
      close();
      return toast("主题：" + themeMeta[pref][1]);
    }
    case "filter":
      filter = b.dataset.key;
      return renderRows();
    case "demo": {
      const mode = $("input[name=mode]:checked") ? chosenMode() : "local";
      const start = async () =>
        go("detail/" + (await api("/demo", "POST", { mode })).id);
      if (mode === "cloud") {
        if (!S.session.configured) return model();
        return confirmBox(
          "载入演示样片",
          "<p>后端将现场合成一段 24 秒的测试样片，并提交云端初筛。抽样画面、音频和字幕会发送至 DeepSeek，按用量计费（约 0.1 元以内）。</p>",
          "开始",
          start,
        );
      }
      close();
      b.disabled = true;
      try {
        toast("正在合成演示样片…");
        return await start();
      } finally {
        b.disabled = false;
      }
    }
    case "refresh-stats":
      if (S.page === "stats") $("#view").innerHTML = statsPage(await api("/stats"));
      return toast("数据已刷新");
    case "reset":
      return route();
    case "sub":
      return $("#sub").click();
    case "rm-sub":
      sub = "";
      $("#sub").value = "";
      $("#subname").textContent = "外挂字幕（可选）";
      $("#subinfo").textContent = "SRT / VTT，UTF-8 编码，用于规则匹配与语义分析";
      $("#subact").innerHTML = btn("sub", "选择文件", "paperclip", "sm");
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
      return palette();
    case "alerts": {
      await refresh();
      const list = S.tasks.filter((t) => !t.report && t.status !== "失败").slice(0, 12);
      return modal(
        "待处理任务",
        list.length
          ? `<div class="stack" style="gap:2px">${list
              .map(
                (t) =>
                  `<a class="palette-item" data-act="close" href="#/detail/${t.id}"><span class="thumb-s">${t.duration ? `<img alt="" src="${media(t.id, "f01.jpg")}">` : icon("film", 14)}</span><span class="grow"><b>${esc(t.title)}</b><br><small>${ago(t.created)} · ${t.total || 0} 项风险</small></span>${pill(label(t))}</a>`,
              )
              .join("")}</div>`
          : empty("暂无待处理任务", "bell"),
      );
    }
    case "account":
      return modal(
        "个人中心",
        `<div class="row" style="gap:14px"><span class="avatar lg">${esc(S.session.user.name[0])}</span><div><b style="font-size:15px">${esc(S.session.user.name)}</b><div style="margin-top:4px">${pill(S.session.user.role)}</div></div></div><p class="hint" style="margin-top:16px">${S.session.team ? "团队登录已启用，登录有效期为 8 小时。" : "本机单人工作空间。可在成员管理中启用团队登录。"}</p>`,
        S.session.team
          ? btn("password", "修改密码", "key-round") +
              btn("logout", "退出登录", "log-out")
          : btn("manage", "成员管理", "users"),
      );
    case "password":
      return formBox(
        "修改密码",
        `<label>当前密码<input name="current" type="password" autocomplete="current-password" required maxlength="128"></label><label>新密码<input name="password" type="password" autocomplete="new-password" required minlength="10" maxlength="128" placeholder="至少 10 位"></label><label>确认新密码<input name="confirm" type="password" autocomplete="new-password" required minlength="10" maxlength="128"></label><p class="hint">修改后，其他设备上的登录将失效。</p>`,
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
        `<label>新密码<input name="password" type="password" autocomplete="new-password" required minlength="10" maxlength="128" placeholder="至少 10 位" autofocus></label><p class="hint">重置后该成员需使用新密码重新登录。请通过安全渠道告知对方。</p>`,
        "重置密码",
        async (data) => {
          await api("/members/" + encodeURIComponent(id) + "/password", "POST", data);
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
        '<div class="copy"><h3>视频文件</h3><p>支持 MP4、MOV、MKV、WebM，单个文件不超过 500 MB，时长 0.5 秒至 15 分钟，分辨率不超过 4096 × 2160。建议使用 H.264 视频与 AAC 音频。</p><h3>外挂字幕</h3><p>可附加与视频时间轴对应的 UTF-8 编码 SRT 或 VTT 文件。画面内的硬字幕随画面抽样分析。</p><h3>素材保护</h3><p>请勿提交涉密或未经授权的素材。审核后端会保存视频和操作记录，管理员可以删除任务。本地模式下素材不会发送到任何云服务。</p></div>',
      );
    case "help":
      return modal(
        "使用帮助",
        `<div class="copy"><h3>01　提交素材</h3><p>上传视频并附加字幕，选择节目类型与初筛模式。没有素材时，可以载入演示样片体验完整流程。</p><h3>02　核实疑点</h3><p>初筛完成后进入人工复核。时间轴把画面、音频、文本和风险排在同一条时间线上，点任意风险跳到对应片段，再确认或排除。抽帧和分段转写可能漏检，仍需通看全片。</p><h3>03　出具报告</h3><p>逐条处理疑点并填写意见，选择退回修改、提请复审或复核通过。归档后可打印报告或导出数据。</p><h3>快捷键</h3></div><div class="keys" style="margin-top:8px"><kbd>Ctrl K</kbd><span>搜索任务与命令</span><kbd>?</kbd><span>审看页的全部快捷键</span><kbd>Esc</kbd><span>关闭窗口</span></div>`,
      );
    case "standard":
      return modal(
        "审核依据",
        `<div class="copy"><p>内置规则是辅助提示，不等同于法规结论。具体审核需结合栏目类型及本单位审查制度。</p><h3>参考</h3><p><a class="link" href="https://www.nrta.gov.cn/art/2022/2/11/art_2060_59538.html" target="_blank" rel="noopener">《广播电视管理条例》${icon("arrow-up-right", 13)}</a></p><p>GY/T 282-2014《数字电视节目平均响度和真峰值音频电平技术要求》：目标 −24 LKFS ±2 LU，真峰值不超过 −2 dBTP。</p><p>GB 45438-2025《网络安全技术 人工智能生成合成内容标识方法》：显式标识须同时包含“人工智能/AI”与“生成/合成”。</p></div>`,
      );
    case "switch":
      await api(
        "/rules/" + id + "?enabled=" + (b.getAttribute("aria-checked") !== "true"),
        "PATCH",
      );
      return route();
    case "add-rule":
      return formBox(
        "新建规则",
        `<div class="two"><label>规则名称<input name="name" maxlength="24" required autofocus></label><label>风险等级<select name="level">${opts(["高", "中", "低"], "中")}</select></label></div><label>关键词<input name="keywords" required maxlength="180" placeholder="多个关键词用 | 分隔，例如：特效|速效"></label><label>处理建议<textarea name="tip" required maxlength="180" placeholder="命中后给编辑的修改建议"></textarea></label>`,
        "保存规则",
        async (data) => {
          await api("/rules", "POST", data);
          await route();
        },
      );
    case "add-member":
      return formBox(
        S.session.team ? "添加成员" : "设置审核管理员密码",
        `${S.session.team ? `<div class="two"><label>姓名<input name="name" maxlength="24" required autofocus></label><label>角色<select name="role"><option>审核员</option><option>编辑</option></select></label></div>` : '<input name="name" type="hidden" value="审核管理员"><div class="notice info">' + icon("info", 15) + "<span>请记住登录名「审核管理员」与密码。开启后访问本工作空间需要登录。</span></div>"}<label>登录密码<input name="password" type="password" autocomplete="new-password" required minlength="10" maxlength="128" placeholder="至少 10 位"></label>`,
        "确认",
        async (data) => {
          await api("/members", "POST", data);
          await route();
        },
      );
    case "delete":
    case "delete-rule":
    case "rm-member": {
      const path = { delete: "tasks", "delete-rule": "rules", "rm-member": "members" }[a];
      return confirmBox(
        { delete: "删除任务", "delete-rule": "删除规则", "rm-member": "移除成员" }[a],
        a === "delete"
          ? "将永久删除该任务的视频、报告和全部操作记录，无法恢复。"
          : a === "rm-member"
            ? "该成员将立即失去工作空间访问权限，已有的操作记录会保留。"
            : "删除后新建任务将不再应用此规则，已有任务不受影响。",
        a === "rm-member" ? "移除" : "删除",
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

// ---- 路由 ------------------------------------------------------------------
async function route() {
  const run = ++generation;
  clearTimeout(polling);
  close();
  document.body.classList.remove("open");
  if (uploadUrl) URL.revokeObjectURL(uploadUrl);
  upload = null;
  sub = "";
  term = "";
  const [page, id] = location.hash.slice(2).split("/");
  const next = Object.hasOwn(pages, page) ? page : "home";
  if (next !== S.page) filter = "all";
  S.page = next;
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
        setCrumb(t.title);
        document.title = t.title + " · 帧鉴 FrameGuard";
        review(view, t);
        if (!running(t)) return;
      } else {
        await refresh();
        if (!S.tasks.some(running)) return;
      }
      clearTimeout(polling);
      polling = null;
      if (S.live) return;
      polling = setTimeout(() => display().catch((err) => toast(err.message)), 2600);
    };
    tick = display;
    if (S.page === "home") {
      view.innerHTML = home();
      bindUpload();
      renderRows();
    } else if (S.page === "rules") view.innerHTML = rulesPage(await api("/rules"));
    else if (S.page === "members") view.innerHTML = membersPage(await api("/members"));
    else if (S.page === "field") view.innerHTML = fieldPage(await api("/field"));
    else if (S.page === "stats") view.innerHTML = statsPage(await api("/stats"));
    else if (S.page === "detail") return await display();
    else {
      view.innerHTML = listPage();
      renderRows();
      $("#find").oninput = (e) => {
        term = e.target.value;
        renderRows();
      };
    }
    if (S.tasks.some(running) && !S.live)
      polling = setTimeout(() => display().catch((err) => toast(err.message)), 2600);
    window.scrollTo(0, 0);
  } catch (err) {
    $("#root").innerHTML = `<div class="center"><span class="tone-icon red" style="width:52px;height:52px;border-radius:14px">${icon("alert-circle", 24)}</span><h2>暂时无法打开工作空间</h2><p>${esc(err.message === "Failed to fetch" ? "无法连接审核后端，请确认本地服务与端口配置。" : err.message)}</p><div class="row">${btn("reset", "重试", "refresh-cw", "primary")}<a href="#/home" class="btn ghost">返回工作台</a></div></div>`;
  }
}
document.addEventListener("click", (e) => {
  const b = e.target.closest("[data-act]");
  if (!b || b.disabled) return;
  handle(b.dataset.act, b).catch((err) => toast(err.message));
});
window.addEventListener("hashchange", route);
document.addEventListener("keydown", (e) => {
  if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === "k" && S.session.user) {
    e.preventDefault();
    if (!$("#modal").open) palette();
  } else if (S.page === "detail") shortcut(e);
});
route();
