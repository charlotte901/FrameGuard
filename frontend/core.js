import { icons } from "./icons.js";

export const $ = (sel, root = document) => root.querySelector(sel);
export const $$ = (sel, root = document) =>
  Array.from(root.querySelectorAll(sel));
/** n 是 16px 字号下的大小，随全站字号一起放大 */
export const icon = (name, n = 18) =>
  `<svg style="width:${n / 16}rem;height:${n / 16}rem" viewBox="0 0 24 24" aria-hidden="true" class="ic">${icons[name]}</svg>`;
export const esc = (v) =>
  String(v ?? "").replace(
    /[&<>"']/g,
    (c) =>
      ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[
        c
      ],
  );

// ---- 时间 ------------------------------------------------------------------
const two = (n) => String(n).padStart(2, "0");
export const stamp = (v) => new Date(v).toLocaleString("sv-SE").slice(0, 16);
export const clock = (s) =>
  [Math.floor(s / 3600), Math.floor(s / 60) % 60, Math.floor(s) % 60]
    .map(two)
    .join(":");
/** 广电时间码 HH:MM:SS:FF，帧号按片源帧率换算 */
export const tc = (s, fps = 25) => {
  const f = Math.max(1, Math.round(fps));
  const total = Math.round(Math.max(0, s) * f);
  return clock(Math.floor(total / f)) + ":" + two(total % f);
};
/** 场记表里的入点：不足一小时省去小时位 */
export const cue = (s, fps) => (s < 3600 ? tc(s, fps).slice(3) : tc(s, fps));
/** 片长：0:24、1:02:03 */
export const short = (s) => {
  s = Math.round(s || 0);
  const h = Math.floor(s / 3600);
  const m = Math.floor(s / 60) % 60;
  return (h ? h + ":" + two(m) : m) + ":" + two(s % 60);
};
export const size = (b) =>
  b > 1048576 ? (b / 1048576).toFixed(1) + " MB" : Math.ceil(b / 1024) + " KB";

// ---- 接口与状态 ------------------------------------------------------------
// 本机开发：前端静态服务跨端口访问 API，端口由 start.py 写入 meta；
// 团队部署：前端与 /api 同源，由反向代理转发。
const apiPort = $('meta[name="fg-api-port"]')?.content || "8877";
export const API =
  ["127.0.0.1", "localhost"].includes(location.hostname) &&
  location.port &&
  location.port !== apiPort
    ? location.protocol + "//" + location.hostname + ":" + apiPort + "/api"
    : "/api";
export const media = (id, name = "video.mp4") =>
  API + "/media/" + id + "/" + name;
export const still = (id, n) => media(id, "f" + two(n) + ".jpg");
export const state = {
  session: {},
  tasks: [],
  page: "",
  id: null,
  task: null,
  live: false,
};
export const canReview = () => state.session.user?.role !== "编辑";
export const admin = () => state.session.user?.role === "管理员";
export const running = (t) => ["初筛中", "排队中"].includes(t.status);

export async function api(path, method = "GET", data, again = false) {
  const headers = { "X-FG-Token": state.session.token || "" };
  let body;
  if (data instanceof FormData) body = data;
  else if (data) {
    headers["Content-Type"] = "application/json";
    body = JSON.stringify(data);
  }
  const res = await fetch(API + path, {
    method,
    headers,
    body,
    credentials: "include",
  }).catch(() => {
    throw Error("连不上服务器，请确认平台已启动。");
  });
  const obj = await res.json().catch(() => ({ detail: "服务器没有正常响应，请稍后重试。" }));
  if (!res.ok) {
    // 平台重启后令牌会换新：取来新令牌，把刚才的操作重发一次
    if (obj.code === "stale" && !again) {
      state.session = await api("/status");
      return api(path, method, data, true);
    }
    if (res.status === 401 && path !== "/login") location.reload();
    throw new Error(
      typeof obj.detail === "string"
        ? obj.detail
        : "提交的信息不完整，请检查后再试。",
    );
  }
  return obj;
}
export const go = (path) => {
  location.hash = "#/" + path;
};
export function download(name, blob) {
  const a = document.createElement("a");
  a.href = URL.createObjectURL(blob);
  a.download = name;
  a.click();
  setTimeout(() => URL.revokeObjectURL(a.href), 1000);
}

// ---- 控件 ------------------------------------------------------------------
export const button = (action, label, cls = "", attrs = "") =>
  `<button type="button" data-act="${action}" class="btn ${cls}" ${attrs}>${label}</button>`;
export const iconButton = (action, name, label, attrs = "", n = 18) =>
  `<button type="button" data-act="${action}" class="ico" title="${label}" aria-label="${label}" ${attrs}>${icon(name, n)}</button>`;
/** 早先的记录里写作“本地规则”，界面上统一叫本机 */
export const origin = (by) => by.replace("本地规则", "本机规则");
/** 等级只用一个字和一种颜色表示，不加底色 */
export const LEVEL = { 高: "h", 中: "m", 低: "l" };
export const levelMark = (v) =>
  `<b class="lv ${LEVEL[v]}" title="${v}风险">${v}</b>`;
export const opts = (values, selected) =>
  values
    .map(
      (v) => `<option ${v === selected ? "selected" : ""}>${esc(v)}</option>`,
    )
    .join("");

// ---- 提示与弹窗 ------------------------------------------------------------
let timer;
export function toast(msg) {
  clearTimeout(timer);
  const el = $("#toast");
  ($("#modal").open ? $("#modal") : document.body).append(el);
  el.textContent = msg;
  el.classList.add("visible");
  timer = setTimeout(() => el.classList.remove("visible"), 3600);
}
export const close = () => $("#modal").close();
const releaseToast = () => {
  if ($("#modal #toast")) document.body.append($("#toast"));
};
$("#modal").addEventListener("close", releaseToast);
export function modal(title, body, footer = "", cls = "") {
  const m = $("#modal");
  releaseToast();
  m.className = cls;
  m.innerHTML = `<header><h2 id="modal-title">${esc(title)}</h2>${iconButton("close", "x", "关闭")}</header><div class="body">${body}</div>${footer ? "<footer>" + footer + "</footer>" : ""}`;
  if (!m.open) m.showModal();
}
export function confirmBox(title, desc, ok, handler) {
  modal(title, desc, button("close", "取消") + button("confirm", ok, "solid"));
  const b = $("[data-act=confirm]");
  b.focus();
  b.onclick = async () => {
    b.disabled = true;
    try {
      await handler(b);
      close();
    } catch (err) {
      toast(err.message);
      b.disabled = false;
    }
  };
}
export function formBox(title, content, submit, callback) {
  modal(
    title,
    `<form id="formbox" class="form">${content}</form>`,
    button("close", "取消") +
      `<button class="btn solid" form="formbox">${submit}</button>`,
  );
  const form = $("#formbox");
  // Ctrl / ⌘ + Enter 在多行输入框中直接提交
  form.onkeydown = (e) => {
    if (e.key === "Enter" && (e.ctrlKey || e.metaKey)) {
      e.preventDefault();
      form.requestSubmit($("[form=formbox]"));
    }
  };
  form.onsubmit = async (e) => {
    e.preventDefault();
    const b = e.submitter;
    b.disabled = true;
    try {
      await callback(Object.fromEntries(new FormData(form)));
      close();
    } catch (err) {
      toast(err.message);
    } finally {
      b.disabled = false;
    }
  };
}
/** 表单行：左侧标签，右侧控件，中间不加框 */
export const field = (label, control) =>
  `<label class="row"><span>${label}</span>${control}</label>`;
