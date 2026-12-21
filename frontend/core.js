import { icons } from "./icons.js";

export const $ = (sel, root = document) => root.querySelector(sel);
export const $$ = (sel, root = document) =>
  Array.from(root.querySelectorAll(sel));
export const icon = (name, n = 18) =>
  `<svg xmlns="http://www.w3.org/2000/svg" width="${n}" height="${n}" viewBox="0 0 24 24" aria-hidden="true" class="ic">${icons[name] || icons.circle}</svg>`;
export const esc = (v) =>
  String(v ?? "").replace(
    /[&<>"']/g,
    (c) =>
      ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[
        c
      ],
  );

// ---- 时间格式 --------------------------------------------------------------
export const stamp = (v) => new Date(v).toLocaleString("sv-SE").slice(0, 16);
const two = (n) => String(n).padStart(2, "0");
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
/** 简短时长：24 秒 → 0:24，1 小时以上带小时 */
export const short = (s) => {
  s = Math.round(s || 0);
  const h = Math.floor(s / 3600);
  const m = Math.floor(s / 60) % 60;
  return (h ? h + ":" + two(m) : m) + ":" + two(s % 60);
};
export const ago = (v) => {
  const d = (Date.now() - new Date(v).getTime()) / 1000;
  if (d < 60) return "刚刚";
  if (d < 3600) return Math.floor(d / 60) + " 分钟前";
  if (d < 86400) return Math.floor(d / 3600) + " 小时前";
  if (d < 86400 * 7) return Math.floor(d / 86400) + " 天前";
  return stamp(v).slice(0, 10);
};
export const size = (b) =>
  b > 1048576 ? (b / 1048576).toFixed(1) + " MB" : Math.ceil(b / 1024) + " KB";

// ---- 接口与状态 ------------------------------------------------------------
// 本机开发：前端静态服务（默认 5173）跨端口访问 8877 的 API；
// 团队部署：前端与 /api 同源，由反向代理转发。
const apiPort = document.querySelector('meta[name="fg-api-port"]')?.content || "8877";
export const API =
  ["127.0.0.1", "localhost"].includes(location.hostname) &&
  location.port &&
  location.port !== apiPort
    ? location.protocol + "//" + location.hostname + ":" + apiPort + "/api"
    : "/api";
export const media = (id, name = "video.mp4") =>
  API + "/media/" + id + "/" + name;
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

// ---- 主题 ------------------------------------------------------------------
const THEMES = ["system", "light", "dark"];
export const themePref = () =>
  document.documentElement.getAttribute("data-pref") || "system";
export function applyTheme(pref = themePref()) {
  const dark =
    pref === "dark" ||
    (pref === "system" && matchMedia("(prefers-color-scheme: dark)").matches);
  // 切换瞬间关闭过渡动画，避免各控件以不同速度变色
  const root = document.documentElement;
  root.classList.add("no-anim");
  root.setAttribute("data-theme", dark ? "dark" : "light");
  root.setAttribute("data-pref", pref);
  requestAnimationFrame(() => requestAnimationFrame(() => root.classList.remove("no-anim")));
  try {
    localStorage.setItem("fg-theme", pref);
  } catch {}
}
export const nextTheme = () =>
  THEMES[(THEMES.indexOf(themePref()) + 1) % THEMES.length];
export const themeMeta = {
  system: ["monitor", "跟随系统"],
  light: ["sun", "浅色"],
  dark: ["moon", "深色"],
};
matchMedia("(prefers-color-scheme: dark)").addEventListener("change", () => {
  if (themePref() === "system") applyTheme("system");
});

// ---- 基础组件 --------------------------------------------------------------
export const button = (action, label, ico = "", cls = "", attrs = "") =>
  `<button type="button" data-act="${action}" class="btn ${cls}" ${attrs}>${ico ? icon(ico, 16) : ""}${label}</button>`;
export const action = (name, ico, label, attrs = "", cls = "") =>
  `<button type="button" data-act="${name}" class="icon-btn ${cls}" title="${label}" aria-label="${label}" ${attrs}>${icon(ico, 18)}</button>`;
const tones = {
  red: ["高", "退回修改", "失败", "确认风险", "超标", "缺少显式标识"],
  amber: ["中", "待复核", "待复审", "提请复审", "仅有显式标识", "检出"],
  green: ["已归档", "复核通过", "达标", "标识齐全", "未检出", "已配置"],
  blue: ["低", "初筛中", "排队中", "本地初筛"],
  violet: ["云端初筛", "DeepSeek"],
};
export const toneOf = (v) =>
  Object.keys(tones).find((k) => tones[k].includes(v)) || "gray";
export const pill = (v, extra = "") =>
  `<span class="pill ${toneOf(v)} ${extra}">${esc(v)}${["高", "中", "低"].includes(v) ? "风险" : ""}</span>`;
export const opts = (values, selected) =>
  values
    .map(
      (s) => `<option ${s === selected ? "selected" : ""}>${esc(s)}</option>`,
    )
    .join("");
export const empty = (msg, ico = "inbox", extra = "") =>
  `<div class="empty">${icon(ico, 36)}<div>${msg}</div>${extra}</div>`;
export const riskbar = (h = 0, m = 0, l = 0) => {
  const t = h + m + l;
  if (!t) return '<div class="riskbar" aria-hidden="true"></div>';
  return `<div class="riskbar" role="img" aria-label="高 ${h}，中 ${m}，低 ${l}">${[
    ["h", h],
    ["m", m],
    ["l", l],
  ]
    .filter(([, n]) => n)
    .map(([c, n]) => `<i class="${c}" style="flex:${n}"></i>`)
    .join("")}</div>`;
};

// ---- 提示与弹窗 ------------------------------------------------------------
let timer;
export function toast(msg) {
  clearTimeout(timer);
  const target = $("#modal").open ? $("#modal") : document.body;
  target.append($("#toast"));
  $("#toast").textContent = msg;
  $("#toast").classList.add("visible");
  timer = setTimeout(() => $("#toast").classList.remove("visible"), 3600);
}
export const close = () => $("#modal").close();
$("#modal").addEventListener("close", () => {
  if ($("#modal #toast")) document.body.append($("#toast"));
});
export function modal(title, body, footer = "", cls = "") {
  const m = $("#modal");
  if ($("#modal #toast")) document.body.append($("#toast"));
  m.className = cls;
  m.innerHTML = `<div class="dlg-head"><h2 id="modal-title">${esc(title)}</h2>${action("close", "x", "关闭", "", "sm")}</div><div class="dlg-body">${body}</div>${footer ? '<div class="dlg-foot">' + footer + "</div>" : ""}`;
  if (!m.open) m.showModal();
}
export const confirmBox = (title, desc, ok, handler, danger = false) => {
  modal(
    title,
    `<div class="copy">${desc}</div>`,
    button("close", "取消") +
      button("confirm", ok, "", danger ? "danger" : "primary"),
  );
  $("[data-act=confirm]").focus();
  $("[data-act=confirm]").onclick = async (e) => {
    const b = e.currentTarget;
    b.disabled = true;
    try {
      await handler(b);
      close();
    } catch (err) {
      toast(err.message);
      b.disabled = false;
    }
  };
};
export function formBox(title, content, submit, callback, tone = "primary") {
  modal(
    title,
    `<form id="formbox" class="stack">${content}</form>`,
    button("close", "取消") +
      `<button type="submit" class="btn ${tone}" form="formbox">${submit}<kbd>Ctrl ↵</kbd></button>`,
  );
  // Ctrl / ⌘ + Enter 在多行输入框中直接提交
  $("#formbox").onkeydown = (e) => {
    if (e.key === "Enter" && (e.ctrlKey || e.metaKey)) {
      e.preventDefault();
      e.currentTarget.requestSubmit($("[type=submit][form=formbox]"));
    }
  };
  $("#formbox").onsubmit = async (e) => {
    e.preventDefault();
    const b = e.submitter;
    b.disabled = true;
    try {
      await callback(Object.fromEntries(new FormData(e.target)));
      close();
    } catch (err) {
      toast(err.message);
    } finally {
      b.disabled = false;
    }
  };
}

// ---- 请求 ------------------------------------------------------------------
export async function api(path, method = "GET", data) {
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
  });
  const obj = await res.json().catch(() => ({ detail: "服务响应异常" }));
  if (!res.ok) {
    if (res.status === 401 && path != "/login") location.reload();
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
