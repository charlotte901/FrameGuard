import {
  $,
  $$,
  icon,
  esc,
  short,
  size,
  state as S,
  api,
  API,
  button as btn,
  iconButton as ib,
  levelMark,
  LEVEL,
  opts,
  field,
  modal,
  formBox,
  confirmBox,
  close,
  toast,
  go,
  admin,
  running,
  still,
} from "./core.js";
import { review, reviewAction, shortcut } from "./review.js";
import { statsPage, fieldPage } from "./stats.js";

const NAV = [
  ["list", "片单"],
  ["stats", "统计"],
  ["rules", "规则"],
];
// 旧地址仍可打开：任务、复核、报告都是片单的不同筛选
const ALIAS = {
  home: ["list"],
  tasks: ["list", "all"],
  pending: ["list", "pending"],
  reports: ["list", "done"],
};
const PAGES = ["list", "new", "detail", "stats", "field", "rules", "members"];
let polling = null,
  upload = null,
  uploadUrl,
  carry = null,
  subtitles = "",
  term = "",
  filter = "",
  generation = 0,
  events = null,
  tick = null,
  stale = false,
  later,
  who = "", // 刚注册或登录过的姓名，回到登录页时填好
  back = ""; // 登录前想打开的地址

const password = (label, name, complete, extra = "") =>
  field(
    label,
    `<input name="${name}" type="password" autocomplete="${complete}" required maxlength="128" ${extra}>`,
  );
const FRESH = 'minlength="10" placeholder="至少 10 位"';

// ---- 外壳 ------------------------------------------------------------------
const mark =
  '<a class="mark" href="#/list" aria-label="帧鉴，回到片单"><img src="brand.svg" alt=""><span>帧鉴</span></a>';
function shell() {
  const { user, configured, applicants } = S.session;
  const on = S.page === "field" ? "stats" : S.page;
  const nav = NAV.map(
    ([k, name]) =>
      `<a href="#/${k}" ${k === on ? 'aria-current="page"' : ""}>${name}</a>`,
  ).join("");
  const menu = [
    admin()
      ? `<button data-act="model">云端密钥<em>${configured ? "已配置" : "未配置"}</em></button><a href="#/members">成员${applicants ? `<em>${applicants} 份申请</em>` : ""}</a>`
      : "",
    '<button data-act="keys">快捷键</button>',
    '<button data-act="password">修改密码</button><button data-act="logout">退出</button>',
  ].join("");
  $("#root").innerHTML = `<header class="bar">${mark}
      ${S.page === "detail" ? '<div id="ctx" class="ctx"></div>' : `<nav aria-label="主导航">${nav}</nav><span class="gap"></span>`}
      <span id="offline" class="offline" ${S.down ? "" : "hidden"}>连接中断，正在重试</span>
      ${S.page === "detail" ? "" : `${S.page === "new" ? "" : '<a class="btn solid" href="#/new">送审</a>'}<details class="menu"><summary><span>${esc(user.name)}${applicants ? `<sup title="${applicants} 份注册申请">${applicants}</sup>` : ""}</span></summary><div>${menu}</div></details>`}
    </header><main id="view" class="${S.page}"></main>`;
}

// ---- 登录、注册、首次设置 --------------------------------------------------
const PASS = {
  login: password("密码", "password", "current-password"),
  fresh: password("密码", "password", "new-password", FRESH) + password("再输一次密码", "confirm", "new-password", 'minlength="10"'),
};
const GATES = {
  login: {
    title: "登录",
    submit: "登录",
    fields: PASS.login,
    other: '还没有账号？<a href="#/register">注册</a>',
  },
  register: {
    title: "注册",
    submit: "提交申请",
    fields: `${PASS.fresh}<fieldset class="row"><legend>角色</legend><div class="choice">${["编辑", "审核员"]
      .map((v, i) => `<label><input type="radio" name="role" value="${v}" ${i ? "" : "checked"}><span>${v}</span></label>`)
      .join("")}</div></fieldset>`,
    other: '已有账号？<a href="#/login">登录</a>',
  },
  // 平台里还没有任何账号时，先建管理员
  setup: { title: "创建管理员账号", submit: "创建", fields: PASS.fresh, other: "" },
};
const doorway = (content) => {
  $("#root").innerHTML = `<main class="gate"><div class="bars" aria-hidden="true"></div>
    <section><p class="mark"><img src="brand.svg" alt="">帧鉴</p>${content}</section></main>`;
};
function gate(kind) {
  const { title, submit, fields, other } = GATES[kind];
  document.title = title + " · 帧鉴";
  doorway(`<form id="gate" class="form"><h1>${title}</h1>
      ${field("姓名", `<input name="name" required maxlength="24" autocomplete="username" value="${esc(kind === "login" ? who : "")}">`)}
      ${fields}<p class="bad" id="wrong" role="alert"></p>
      <button class="btn solid">${submit}</button>
      ${other ? `<p class="other">${other}</p>` : ""}</form>`);
  const form = $("#gate");
  const { name, password } = form.elements;
  (name.value ? password : name).focus();
  form.oninput = () => ($("#wrong").textContent = "");
  form.onsubmit = async (e) => {
    e.preventDefault();
    const b = $(".solid", form);
    const { confirm, ...data } = Object.fromEntries(new FormData(form));
    b.disabled = true;
    try {
      if (confirm != null && confirm !== data.password) throw Error("两次输入的密码不一致");
      const { pending } = await api(kind === "login" ? "/login" : "/register", "POST", data);
      who = data.name.trim();
      if (pending) return applied();
      await route();
    } catch (err) {
      $("#wrong").textContent = err.message;
      b.disabled = false;
    }
  };
}
/** 申请已提交：留在原地说明下一步，不用一闪而过的提示 */
function applied() {
  document.title = "申请已提交 · 帧鉴";
  doorway(`<div class="sent"><h1 tabindex="-1">申请已提交</h1>
    <p>管理员通过后，用“${esc(who)}”和刚才的密码登录。</p>
    <a class="btn solid" href="#/login">返回登录</a></div>`);
  $(".sent h1").focus();
}

// ---- 片单 ------------------------------------------------------------------
const FILTERS = [
  ["pending", "待复核", (t) => t.status === "待复核"],
  ["run", "初筛中", running],
  ["fail", "失败", (t) => t.status === "失败"],
  ["done", "已归档", (t) => !!t.report],
  ["all", "全部", () => true],
];
function stateOf(t) {
  if (running(t))
    return `<span class="state">${esc(t.status)}<b>${t.percent}%</b></span>`;
  if (t.status === "失败") return '<span class="state bad">失败</span>';
  if (t.report)
    return `<span class="state">${t.report.decision === "复核通过" ? "通过" : "退回"}</span>`;
  const left = t.total - t.done;
  const count = left ? `<b>${left}</b>` : "";
  if (t.escalated) return `<span class="state">待复审${count}</span>`;
  if (!t.total) return '<span class="state">无疑点</span>';
  return `<span class="state">${left ? "待核" + count : "待结论"}</span>`;
}
/** 时间带：整条线是片长，疑点画在真实位置，越高越严重；初筛时同一条线显示进度 */
function strip(t) {
  if (running(t))
    return `<div class="strip" role="progressbar" aria-valuenow="${t.percent}" aria-label="初筛进度"><i class="fill" style="width:${t.percent}%"></i></div>`;
  if (!t.duration) return "<div></div>";
  const p = (x) => (Math.min(x, t.duration) / t.duration) * 100;
  const rank = { 低: 0, 中: 1, 高: 2 };
  const marks = [...(t.marks || [])]
    .sort((a, b) => rank[a[2]] - rank[b[2]])
    .map(
      ([a, b, level, decided]) =>
        `<i class="${LEVEL[level]}${decided ? " done" : ""}${b - a > t.duration * 0.9 ? " whole" : ""}" style="left:${p(a)}%;width:${p(b) - p(a)}%"></i>`,
    )
    .join("");
  return `<div class="strip" role="img" aria-label="高 ${t.high}，中 ${t.mid}，低 ${t.low}">${marks}</div>`;
}
/** 缩略图取最严重疑点所在的画面，没有疑点时取中间一帧 */
function preview(t) {
  if (!t.duration || !t.frames) return '<span class="still"></span>';
  const top =
    ["高", "中"]
      .map((level) => t.marks?.find((m) => m[2] === level && !m[4]))
      .find(Boolean) || null;
  const at = top ? (top[0] + Math.min(top[1], t.duration)) / 2 : t.duration / 2;
  const n = Math.min(t.frames, Math.floor((at / t.duration) * t.frames) + 1);
  return `<span class="still"><img loading="lazy" alt="" src="${still(t.id, n)}"></span>`;
}
function film(t) {
  return `<li class="film" data-id="${t.id}">${preview(t)}
    <div class="name"><a href="#/detail/${t.id}">${esc(t.title)}</a><small>${esc(t.kind)}<time>${t.created.slice(11, 16)}</time></small></div>
    ${strip(t)}<span class="dur">${t.duration ? short(t.duration) : ""}</span>${stateOf(t)}
    ${admin() && !running(t) ? ib("delete", "trash-2", "删除", `data-id="${t.id}"`, 16) : "<span></span>"}</li>`;
}
const dayName = (d) =>
  new Date(d).toLocaleDateString("zh-CN", {
    month: "long",
    day: "numeric",
    weekday: "long",
  });
function listPage() {
  return `<h1 class="sr">片单</h1><div class="heads"><div id="filters" role="group" aria-label="筛选"></div>
    <label class="find">${icon("search", 16)}<input id="find" type="search" aria-label="搜索片名" placeholder="搜索片名" value="${esc(term)}"></label></div>
    <ol id="reel" class="reel"></ol>`;
}
function renderList() {
  if (!$("#reel")) return;
  // 一部片子都没有时，首页就是一块可以拖入视频的监视器
  $("#view .heads").hidden = !S.tasks.length;
  if (!S.tasks.length) {
    $("#reel").innerHTML = `<li class="blank"><a id="drop" class="monitor bars" href="#/new"><p class="slate"><b>拖入视频，或点此送审</b></p></a></li>`;
    return;
  }
  const shown = FILTERS.map(([k, name, fn]) => [
    k,
    name,
    S.tasks.filter(fn),
  ]).filter(([k, , list]) => list.length || ["pending", "all"].includes(k));
  if (!shown.some(([k]) => k === filter))
    filter = shown.find(([k]) => k === "pending")[2].length ? "pending" : "all";
  $("#filters").innerHTML = shown
    .map(
      ([k, name, list]) =>
        `<button data-act="filter" data-key="${k}" aria-pressed="${k === filter}">${name}<sup>${list.length}</sup></button>`,
    )
    .join("");
  const list = shown
    .find(([k]) => k === filter)[2]
    .filter((t) => t.title.toLowerCase().includes(term.toLowerCase()));
  let day = "";
  $("#reel").innerHTML =
    list
      .map((t) => {
        const d = t.created.slice(0, 10);
        const head = d === day ? "" : `<li class="day">${dayName(t.created)}</li>`;
        day = d;
        return head + film(t);
      })
      .join("") ||
    `<li class="none">${term ? "没有这个片名" : filter === "pending" ? "全部复核完了" : "没有片子"}</li>`;
}
/** 沿时间带移动：缩略图走到那一帧；点击则从那一刻开始看 */
function bindReel() {
  const reel = $("#reel");
  let here = null;
  const locate = (e) => {
    const row = e.target.closest(".film");
    const t = row && S.tasks.find((x) => x.id === row.dataset.id);
    const line = row && $(".strip", row);
    if (!t?.frames || !line || running(t)) return null;
    const r = line.getBoundingClientRect();
    if (e.clientX < r.left || e.clientX > r.right || e.clientY < r.top) return null;
    return { row, t, line, x: (e.clientX - r.left) / r.width };
  };
  const leave = () => {
    if (!here) return;
    here.img.src = here.src;
    here.line.style.removeProperty("--at");
    here = null;
  };
  reel.onpointermove = (e) => {
    const p = e.pointerType === "mouse" ? locate(e) : null;
    if (!p) return leave();
    const img = $(".still img", p.row);
    if (here?.img !== img) {
      leave();
      here = { img, src: img.src, line: p.line };
    }
    p.line.style.setProperty("--at", p.x * 100 + "%");
    const src = still(p.t.id, Math.min(p.t.frames, Math.floor(p.x * p.t.frames) + 1));
    if (img.src !== src) img.src = src;
  };
  reel.onpointerleave = leave;
  reel.onclick = (e) => {
    if (e.ctrlKey || e.metaKey || e.shiftKey || !e.detail) return;
    const p = locate(e);
    if (!p || e.target.closest("[data-act]")) return;
    e.preventDefault();
    go(`detail/${p.t.id}/at/${(p.x * p.t.duration).toFixed(2)}`);
  };
}
async function refresh() {
  S.tasks = await api("/tasks");
  renderList();
}

// ---- 送审 ------------------------------------------------------------------
const chosenMode = () => $("input[name=mode]:checked")?.value || "local";
function newPage() {
  const mode = S.session.configured ? "cloud" : "local";
  return `<h1 class="sr">送审</h1><div id="drop" class="monitor bars" tabindex="0" role="button" aria-label="选择视频，或把视频拖到这里">
      <p class="slate"><b>拖入视频，或点此选择</b>MP4、MOV、MKV、WebM，15 分钟、500 MB 以内</p></div>
    <input hidden type="file" id="file" accept=".mp4,.mov,.mkv,.webm">
    <form id="new" class="form">
      ${field("片名", '<input id="title" name="title" maxlength="100" required>')}
      ${field("类型", `<select name="kind">${opts(S.session.kinds)}</select>`)}
      <div class="row"><span>字幕</span><span id="subtitle"></span></div><input type="file" id="sub" hidden accept=".srt,.vtt">
      <fieldset class="row"><legend>初筛</legend><div class="choice">${[
        ["local", "本机"],
        ["cloud", "云端"],
      ]
        .map(
          ([v, name]) =>
            `<label><input type="radio" name="mode" value="${v}" ${v === mode ? "checked" : ""}><span>${name}</span></label>`,
        )
        .join("")}</div></fieldset>
      <p id="scope" class="note"></p>
      <button class="btn solid">开始初筛</button>
      ${btn("demo", "用演示样片", "text")}</form>`;
}
function renderScope() {
  if (!$("#scope")) return;
  $("#scope").textContent =
    chosenMode() === "local"
      ? "只查字幕、响度、黑场、静帧和 AI 标识。"
      : S.session.configured
        ? "画面、声音和字幕会发到 DeepSeek，按用量计费。"
        : admin()
          ? "需要先配置 DeepSeek 密钥。"
          : "管理员还没有配置 DeepSeek 密钥。";
}
function renderSubtitle(name = "") {
  $("#subtitle").innerHTML = name
    ? `${esc(name)}${ib("rm-sub", "x", "移除字幕", "", 16)}`
    : btn("sub", "选择 SRT 或 VTT", "text");
}
function selectFile(file) {
  if (!file) return;
  if (
    !/\.(mp4|mov|mkv|webm)$/i.test(file.name) ||
    !file.size ||
    file.size > 500 * 1024 ** 2
  )
    return toast("请选择 500 MB 以内的 MP4、MOV、MKV 或 WebM 视频");
  if (uploadUrl) URL.revokeObjectURL(uploadUrl);
  upload = file;
  uploadUrl = URL.createObjectURL(file);
  const title = $("#title");
  if (!title.value || title.dataset.auto === title.value)
    title.value = title.dataset.auto = file.name
      .replace(/\.[^.]+$/, "")
      .slice(0, 100);
  const drop = $("#drop");
  drop.classList.remove("bars");
  drop.setAttribute("aria-label", file.name + "，点击更换");
  drop.innerHTML = `<video preload="metadata" muted playsinline src="${uploadUrl}#t=0.5"></video><p class="slate"><b>${esc(file.name)}</b>${size(file.size)}</p>`;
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
  $("#file").onchange = (e) => selectFile(e.target.files[0]);
  $$("input[name=mode]").forEach((r) => (r.onchange = renderScope));
  renderScope();
  renderSubtitle();
  $("#sub").onchange = async (e) => {
    const f = e.target.files[0];
    if (!f) return;
    const text = await f.text();
    if (
      !/\.(vtt|srt)$/i.test(f.name) ||
      !text.includes("-->") ||
      text.length > 120000 ||
      text.includes("\uFFFD")
    )
      return toast("字幕需为 UTF-8 编码的 SRT 或 VTT，最多 12 万字符");
    subtitles = text;
    renderSubtitle(f.name);
  };
  $("#new").onsubmit = (e) => {
    e.preventDefault();
    const cloud = chosenMode() === "cloud";
    if (cloud && !S.session.configured) return keyBox();
    if (!upload) {
      $("#drop").focus();
      return toast("先选择视频");
    }
    const form = new FormData(e.target);
    form.append("file", upload);
    form.append("subtitles", subtitles);
    if (!cloud) return sendFile(form, e.submitter).catch((err) => toast(err.message));
    confirmBox(
      "发送到 DeepSeek",
      `<p>《${esc(form.get("title"))}》的抽帧、音频和字幕将发送到 DeepSeek，按用量计费。请确认素材可以交给云端处理。</p>`,
      "确认发送",
      (b) => sendFile(form, b),
    );
  };
  if (carry) selectFile(carry);
  carry = null;
}
function sendFile(form, b) {
  const label = b.textContent;
  b.disabled = true;
  return new Promise((resolve, reject) => {
    const fail = (msg) => {
      b.textContent = label;
      b.disabled = false;
      reject(Error(msg));
    };
    const xhr = new XMLHttpRequest();
    xhr.open("POST", API + "/tasks");
    xhr.withCredentials = true;
    xhr.setRequestHeader("X-FG-Token", S.session.token);
    xhr.upload.onprogress = (e) => {
      b.textContent =
        e.loaded === e.total
          ? "校验中"
          : "上传 " + Math.round((e.loaded / e.total) * 100) + "%";
    };
    xhr.onerror = () => fail("上传中断，请检查网络后重试");
    xhr.onload = () => {
      let t;
      try {
        t = JSON.parse(xhr.responseText);
      } catch {}
      if (xhr.status !== 202)
        return fail(typeof t?.detail === "string" ? t.detail : "送审失败");
      go("detail/" + t.id);
      resolve();
    };
    xhr.send(form);
  });
}
// 在片单上直接拖入视频，带着文件进入送审页
document.addEventListener("dragover", (e) => {
  if (!["list", "new"].includes(S.page) || !e.dataTransfer?.types.includes("Files")) return;
  e.preventDefault();
  $("#drop")?.classList.add("over");
});
document.addEventListener("dragleave", (e) => {
  if (!e.relatedTarget) $("#drop")?.classList.remove("over");
});
document.addEventListener("drop", (e) => {
  const file = e.dataTransfer?.files[0];
  if (!file || !["list", "new"].includes(S.page)) return;
  e.preventDefault();
  $("#drop")?.classList.remove("over");
  if (S.page === "new") return selectFile(file);
  carry = file;
  go("new");
});

// ---- 规则与成员 ------------------------------------------------------------
function rulesPage(data) {
  const row = (r) =>
    `<tr class="${r.enabled ? "" : "off"}"><td>${levelMark(r.level)}</td><th scope="row">${esc(r.name)}</th><td>${esc(r.keywords.replaceAll("|", "、"))}</td><td class="soft">${esc(r.tip)}</td>
      <td class="tools">${admin() && !r.builtin ? ib("delete-rule", "trash-2", "删除", `data-id="${r.id}"`, 16) : ""}<button role="switch" aria-label="启用${esc(r.name)}" aria-checked="${r.enabled}" class="switch" data-act="switch" data-id="${r.id}" ${admin() ? "" : "disabled"}></button></td></tr>`;
  return `<div class="sheet"><h1 class="sr">规则</h1><div class="scroll"><table class="rules"><thead><tr><th>级</th><th>疑点</th><th>匹配</th><th>建议</th><th class="tools">${admin() ? btn("add-rule", "新增规则", "text") : ""}</th></tr></thead><tbody>${data.map(row).join("")}</tbody></table></div>
    <p class="note">依据 <a href="https://www.nrta.gov.cn/art/2022/2/11/art_2060_59538.html" target="_blank" rel="noopener">广播电视管理条例</a>、GY/T 282-2014、GB 45438-2025。</p></div>`;
}
function membersPage(data) {
  const row = ({ name, role, pending }) => {
    const act = (a, label) => btn(a, label, "text", `data-id="${esc(name)}"`);
    if (pending)
      return `<tr><th scope="row">${esc(name)}<small>申请加入</small></th><td><select aria-label="${esc(name)}的角色">${opts(["编辑", "审核员"], role)}</select></td><td class="tools">${act("approve", "通过") + act("reject", "拒绝")}</td></tr>`;
    return role === "管理员"
      ? `<tr><th scope="row">${esc(name)}</th><td>${esc(role)}</td><td class="tools"></td></tr>`
      : `<tr><th scope="row">${esc(name)}</th><td><select data-member="${esc(name)}" aria-label="${esc(name)}的角色">${opts(["编辑", "审核员"], role)}</select></td><td class="tools">${act("reset-password", "重置密码") + act("rm-member", "移除")}</td></tr>`;
  };
  return `<div class="sheet narrow"><h1 class="sr">成员</h1><table class="members"><thead><tr><th>姓名</th><th>角色</th><th class="tools">${btn("add-member", "添加成员", "text")}</th></tr></thead><tbody>${data.map(row).join("")}</tbody></table></div>`;
}

// ---- 云端密钥 --------------------------------------------------------------
async function keyBox() {
  if (!admin()) return toast("请联系管理员配置云端密钥");
  const k = await api("/settings/key");
  modal(
    "DeepSeek 密钥",
    `<form id="keyform" class="form" autocomplete="off">
      ${field("密钥", `<input name="key" type="password" required minlength="8" maxlength="200" autocomplete="off" spellcheck="false" placeholder="${k.configured ? "当前末四位 " + esc(k.tail || "****") : "sk-"}" autofocus>`)}
      ${k.canSave ? `<label class="tick"><input type="checkbox" name="remember" value="1" ${k.saved ? "checked" : ""}>在本机加密保存</label>` : '<p class="note">平台重启后需要重新输入。</p>'}
      <p id="keyresult" aria-live="polite"></p></form>`,
    (k.configured ? btn("clear-key", "清除", "text") : "") +
      '<button class="btn solid" form="keyform">验证并保存</button>',
  );
  $("#keyform").onsubmit = async (e) => {
    e.preventDefault();
    const b = e.submitter;
    const data = new FormData(e.target);
    b.disabled = true;
    b.textContent = "验证中";
    const out = $("#keyresult");
    try {
      const r = await api("/settings/key", "POST", {
        key: data.get("key"),
        remember: data.get("remember") === "1",
      });
      e.target.reset();
      S.session.configured = true;
      out.className = "";
      out.textContent =
        "密钥有效，已保存" +
        (r.balance ? "，余额 " + r.balance : "") +
        (r.available ? "" : "，余额不足，云端调用可能失败") +
        (r.savedNow === false ? "，但没能保存到本机，平台重启后需要重新输入" : "");
      const em = $(".menu [data-act=model] em");
      if (em) em.textContent = "已配置";
      renderScope();
    } catch (err) {
      out.className = "bad";
      out.textContent = err.message;
    } finally {
      b.disabled = false;
      b.textContent = "验证并保存";
    }
  };
}

// ---- 实时推送 --------------------------------------------------------------
// Server-Sent Events：任务进度和他人的复核操作实时推送到页面，断线时回退为定时刷新。
function setLive(on) {
  S.live = on;
  S.down = !on;
  const el = $("#offline");
  if (el) el.hidden = on;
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
      toast("这部片子已被删除");
      return go("list");
    }
    if (!S.task || d.version <= S.task.version) return;
    if (running(d) || running(S.task)) return tick?.();
    if (d.actor && d.actor !== S.session.user?.name) {
      if ($("#modal").open) {
        stale = true;
        return;
      }
      await sync();
      return toast(d.actor + "：" + d.action);
    }
    return;
  }
  clearTimeout(later);
  later = setTimeout(() => {
    const work =
      S.page === "list"
        ? refresh()
        : ["stats", "field"].includes(S.page) && !running(d) && paintStats();
    work?.catch?.((err) => toast(err.message));
  }, 400);
}
async function paintStats() {
  const page = S.page;
  const [data, rows, tasks] = await Promise.all([
    page === "stats" ? api("/stats") : null,
    api("/field"),
    api("/tasks"),
  ]);
  if (S.page !== page) return;
  S.tasks = tasks;
  $("#view").innerHTML = page === "stats" ? statsPage(data, rows) : fieldPage(rows);
}
$("#modal").addEventListener("close", () => {
  if (stale && S.page === "detail") sync().catch((err) => toast(err.message));
});

// ---- 操作分发 --------------------------------------------------------------
async function handle(a, b) {
  const id = b.dataset.id;
  if (b.closest(".menu")) b.closest(".menu").open = false;
  switch (a) {
    case "close":
      return close();
    case "retry-route":
      return route();
    case "filter":
      filter = b.dataset.key;
      return renderList();
    case "demo": {
      const mode = chosenMode();
      if (mode === "cloud" && !S.session.configured) return keyBox();
      const start = async () =>
        go("detail/" + (await api("/demo", "POST", { mode })).id);
      if (mode === "cloud")
        return confirmBox(
          "演示样片",
          "<p>会合成一段 24 秒的测试片，抽帧、音频和字幕发送到 DeepSeek，按用量计费。</p>",
          "开始",
          start,
        );
      b.disabled = true;
      try {
        return await start();
      } finally {
        b.disabled = false;
      }
    }
    case "sub":
      return $("#sub").click();
    case "rm-sub":
      subtitles = "";
      $("#sub").value = "";
      return renderSubtitle();
    case "model":
      return keyBox();
    case "clear-key":
      return confirmBox(
        "清除密钥",
        "<p>清除后不能再做云端初筛和提问，本机保存的密钥也会删除。</p>",
        "清除",
        async () => {
          await api("/settings/key", "DELETE");
          await route();
        },
      );
    case "password":
      return formBox(
        "修改密码",
        password("当前密码", "current", "current-password", "autofocus") +
          password("新密码", "password", "new-password", FRESH) +
          password("再输一次", "confirm", "new-password", 'minlength="10"'),
        "保存",
        async ({ current, password, confirm }) => {
          if (password !== confirm) throw Error("两次输入的新密码不一致");
          await api("/password", "POST", { current, password });
          toast("密码已修改，其他设备需重新登录");
        },
      );
    case "reset-password":
      return formBox(
        "重置" + id + "的密码",
        password("新密码", "password", "new-password", FRESH + " autofocus"),
        "重置",
        async (data) => {
          await api("/members/" + encodeURIComponent(id) + "/password", "POST", data);
          toast("已重置，请把新密码告诉" + id);
        },
      );
    case "logout":
      events?.close();
      events = null;
      await api("/logout", "POST");
      back = "";
      return go("login");
    case "switch": {
      const on = b.getAttribute("aria-checked") !== "true";
      await api(`/rules/${id}?enabled=${on}`, "PATCH");
      $("#view").innerHTML = rulesPage(await api("/rules"));
      toast(on ? "之后送审的片子会检查这一条" : "之后送审的片子不再检查这一条");
      return $(`.switch[data-id="${id}"]`)?.focus();
    }
    case "add-rule":
      return formBox(
        "新增规则",
        field("疑点", '<input name="name" maxlength="24" required autofocus>') +
          field("等级", `<select name="level">${opts(["高", "中", "低"], "中")}</select>`) +
          field("关键词", '<input name="keywords" required maxlength="180" placeholder="多个词用顿号分开，如 特效、速效">') +
          field("建议", '<textarea name="tip" required maxlength="180"></textarea>'),
        "保存",
        async (data) => {
          await api("/rules", "POST", data);
          await route();
        },
      );
    case "approve": {
      const role = $("select", b.closest("tr")).value;
      await api(`/members/${encodeURIComponent(id)}/approve`, "POST", { role });
      toast(`已通过，${id}现在可以登录`);
      return route();
    }
    case "add-member":
      return formBox(
        "添加成员",
        field("姓名", '<input name="name" maxlength="24" required autofocus>') +
          field("角色", `<select name="role">${opts(["编辑", "审核员"])}</select>`) +
          password("密码", "password", "new-password", FRESH),
        "保存",
        async (data) => {
          await api("/members", "POST", data);
          await route();
        },
      );
    case "delete":
      return confirmBox(
        "删除片子",
        "<p>视频、疑点和全部记录都会永久删除，无法恢复。</p>",
        "删除",
        async () => {
          await api("/tasks/" + id, "DELETE");
          if (S.page === "detail") return go("list");
          await refresh();
        },
      );
    case "delete-rule":
    case "reject":
    case "rm-member": {
      const [title, desc, ok] = {
        "delete-rule": ["删除规则", "之后送审的片子不再检查这条规则。", "删除"],
        reject: [`拒绝${id}的申请`, "对方仍可以重新注册。", "拒绝"],
        "rm-member": ["移除" + id, "将立即失去访问权限，已有的操作记录会保留。", "移除"],
      }[a];
      return confirmBox(title, `<p>${desc}</p>`, ok, async () => {
        await api(`/${a === "delete-rule" ? "rules" : "members"}/${encodeURIComponent(id)}`, "DELETE");
        await route();
      });
    }
    default:
      return reviewAction(a, b, route);
  }
}

// ---- 路由 ------------------------------------------------------------------
async function route() {
  const run = ++generation;
  clearTimeout(polling);
  polling = null;
  close();
  if (uploadUrl) URL.revokeObjectURL(uploadUrl);
  uploadUrl = upload = null;
  subtitles = "";
  let [page, id] = location.hash.slice(2).split("/");
  if (Object.hasOwn(ALIAS, page)) {
    filter = ALIAS[page][1] || filter;
    page = ALIAS[page][0];
  }
  S.page = PAGES.includes(page) ? page : "list";
  S.id = id;
  try {
    S.session = await api("/status");
    const outside = ["login", "register"].includes(page);
    if (!S.session.user) {
      if (!outside) back = location.hash;
      return gate(S.session.first ? "setup" : page === "register" ? "register" : "login");
    }
    if (outside) return location.replace(back || "#/list");
    if (S.page === "members" && !admin()) return go("list");
    if (run !== generation) return;
    connect();
    stale = false;
    const display = async () => {
      if (run !== generation) return;
      let busy;
      if (S.page === "detail") {
        const t = await api("/tasks/" + id);
        if (run !== generation) return;
        S.task = t;
        document.title = t.title + " · 帧鉴";
        review($("#view"), t);
        busy = running(t);
      } else {
        await refresh();
        busy = S.tasks.some(running);
      }
      clearTimeout(polling);
      polling = null;
      if (busy && !S.live)
        polling = setTimeout(() => display().catch((err) => toast(err.message)), 2600);
    };
    tick = null;
    if (S.page === "detail") {
      if (!/^[0-9a-f]{32}$/.test(id)) return go("list");
      shell();
      tick = display;
      await display();
    } else if (S.page === "list") {
      S.tasks = await api("/tasks");
      if (run !== generation) return;
      shell();
      $("#view").innerHTML = listPage();
      renderList();
      bindReel();
      $("#find").oninput = (e) => {
        term = e.target.value;
        renderList();
      };
      tick = display;
      if (S.tasks.some(running) && !S.live)
        polling = setTimeout(() => display().catch((err) => toast(err.message)), 2600);
    } else {
      const load = { rules: "/rules", members: "/members" }[S.page];
      const data = load && (await api(load));
      if (run !== generation) return;
      shell();
      if (S.page === "new") {
        $("#view").innerHTML = newPage();
        bindUpload();
      } else if (S.page === "rules") $("#view").innerHTML = rulesPage(data);
      else if (S.page === "members") $("#view").innerHTML = membersPage(data);
      else await paintStats();
    }
    if (S.page !== "detail")
      document.title =
        { list: "片单", new: "送审", stats: "统计", field: "原片对照", rules: "规则", members: "成员" }[S.page] +
        " · 帧鉴";
    window.scrollTo(0, 0);
  } catch (err) {
    if (run !== generation) return;
    $("#root").innerHTML =
      `<main class="lost"><div class="bars" aria-hidden="true"></div><p>${esc(err.message)}</p>${btn("retry-route", "重试", "solid")}<a class="btn text" href="#/list">回到片单</a></main>`;
  }
}
document.addEventListener("click", (e) => {
  $$(".menu[open]").forEach((m) => m.contains(e.target) || (m.open = false));
  const b = e.target.closest("[data-act]");
  if (!b || b.disabled) return;
  handle(b.dataset.act, b).catch((err) => toast(err.message));
});
document.addEventListener("change", async (e) => {
  const name = e.target.dataset.member;
  if (!name) return;
  try {
    await api("/members/" + encodeURIComponent(name), "PATCH", { role: e.target.value });
    toast(`${name}现在是${e.target.value}`);
  } catch (err) {
    toast(err.message);
    route();
  }
});
window.addEventListener("hashchange", route);
document.addEventListener("keydown", (e) => {
  if (e.key === "Escape") $$(".menu[open]").forEach((m) => (m.open = false));
  const find = (e.ctrlKey || e.metaKey) && e.key.toLowerCase() === "k";
  const slash = e.key === "/" && !e.target.closest("input, textarea, select");
  if ((find || slash) && $("#find")) {
    e.preventDefault();
    $("#find").focus();
    $("#find").select();
  } else if (S.page === "detail") shortcut(e);
});
route();
