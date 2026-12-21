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
export const stamp = (v) => new Date(v).toLocaleString("sv-SE").slice(0, 16);
export const clock = (s) =>
  [Math.floor(s / 3600), Math.floor(s / 60) % 60, Math.floor(s) % 60]
    .map((n) => String(n).padStart(2, "0"))
    .join(":");
export const size = (b) =>
  b > 1048576 ? (b / 1048576).toFixed(1) + " MB" : Math.ceil(b / 1024) + " KB";
// 本机开发：前端静态服务（默认 5173）跨端口访问 8877 的 API；
// 团队部署：前端与 /api 同源，由反向代理转发。
export const API =
  ["127.0.0.1", "localhost"].includes(location.hostname) &&
  location.port &&
  location.port !== "8877"
    ? location.protocol + "//" + location.hostname + ":8877/api"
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
export const button = (action, label, ico = "", cls = "", attrs = "") =>
  `<button type="button" data-act="${action}" class="btn ${cls}" ${attrs}>${ico ? icon(ico, 17) : ""}${label}</button>`;
export const action = (name, ico, label, attrs = "") =>
  button(
    name,
    "",
    ico,
    "round",
    `title="${label}" aria-label="${label}" ${attrs}`,
  );
const tones = {
  red: ["高", "退回修改", "失败", "确认风险", "超标", "缺少显式标识"],
  amber: ["中", "待复核", "待复审", "提请复审", "仅有显式标识", "检出"],
  green: ["已归档", "复核通过", "排除风险", "达标", "标识齐全", "未检出", "已配置"],
};
export const pill = (v) =>
  `<span class="pill ${Object.keys(tones).find((k) => tones[k].includes(v)) || "blue"}">${esc(v)}${["高", "中", "低"].includes(v) ? "风险" : ""}</span>`;
export const opts = (values, selected) =>
  values
    .map(
      (s) => `<option ${s === selected ? "selected" : ""}>${esc(s)}</option>`,
    )
    .join("");
export const empty = (msg, ico = "inbox") =>
  `<div class="empty">${icon(ico, 32)}<div>${msg}</div></div>`;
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
$("#modal").onclose = () => {
  if ($("#modal #toast")) document.body.append($("#toast"));
};
export function modal(title, body, footer = "", cls = "") {
  const m = $("#modal");
  if ($("#modal #toast")) document.body.append($("#toast"));
  m.className = cls;
  m.innerHTML = `<div class="dialoghead"><h2>${esc(title)}</h2>${action("close", "x", "关闭")}</div><div class="dialogbody">${body}</div>${footer ? "<footer>" + footer + "</footer>" : ""}`;
  m.showModal();
}
export const confirmBox = (title, desc, ok, handler, danger = false) => {
  modal(
    title,
    `<div class="copy">${desc}</div>`,
    button("close", "取消") +
      button("confirm", ok, "", danger ? "danger" : "primary"),
  );
  $("[data-act=confirm]").onclick = async (e) => {
    e.currentTarget.disabled = true;
    try {
      await handler();
      close();
    } catch (err) {
      toast(err.message);
      $("[data-act=confirm]").disabled = false;
    }
  };
};
export function formBox(title, content, submit, callback) {
  modal(
    title,
    `<form id="formbox" class="stack">${content}</form>`,
    button("close", "取消") +
      `<button type="submit" class="btn primary" form="formbox">${submit}</button>`,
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
