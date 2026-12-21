import {
  $,
  $$,
  icon,
  esc,
  stamp,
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
  canReview,
  media,
  download,
} from "./core.js";
let chosen, tab, level;
const done = (t) => t.risks.filter((x) => x.decision !== "待复核").length;
const final = (t) => t.risks.filter((x) => x.decision === "确认风险").length;
const interval = (r) => clock(r.start) + " – " + clock(r.end);
const at = (t) => Math.floor(t * 100) / 100;
const editable = () => canReview() && !S.task.report;
const jump = (sec) => {
  const v = $("video");
  if (v) {
    v.pause();
    v.currentTime = sec;
  }
};
const logs = (t) =>
  t.events
    .slice()
    .reverse()
    .map(
      (e) =>
        `<div class="log"><small>${stamp(e.time)} · ${esc(e.actor)}</small><p>${esc(e.action)}</p></div>`,
    )
    .join("");
const local = (t) => (t.info.mode || t.mode) === "local";
function summary(t) {
  const info = t.info;
  return `<div class="facts" id="facts">${[
    ["画面采样", info.frames + " 帧"],
    [
      "语音转写",
      local(t) ? "未启用" : info.audio ? info.asr + " 段" : "无音轨",
    ],
    [
      "云端分析",
      local(t) ? "本地模式" : info.aiBatches + " / " + info.batches + " 组",
    ],
    ["疑点确认", final(t) + " 项"],
  ]
    .map(([k, v]) => `<div><small>${k}</small><b>${v}</b></div>`)
    .join("")}</div>`;
}
function warnings(t) {
  return t.warnings
    .map((w) => `<p class="warn">${icon("triangle-alert", 15)}${esc(w)}</p>`)
    .join("");
}
const db = (x, unit) =>
  x == null ? "—" : `${x.toFixed(1)}<small>${unit}</small>`;
const judge = (ok) => (ok == null ? pill("未测") : pill(ok ? "达标" : "超标"));
function qcGrid(t) {
  const q = t.info.qc;
  if (!q) return "";
  const spans = (list, label, rule) => {
    const first = list[0];
    return [
      label,
      list.length + " 处",
      rule,
      pill(list.length ? "检出" : "未检出"),
      first ? first[0] : null,
    ];
  };
  const tiles = [
    ["综合响度", db(q.loudness, "LKFS"), "目标 −24 ±2 LU", judge(q.loudnessOk)],
    ["真峰值", db(q.truePeak, "dBTP"), "上限 −2 dBTP", judge(q.truePeakOk)],
    ["响度范围", db(q.lra, "LU"), "节目动态参考", ""],
    spans(q.black, "黑场", "≥ 1.5 秒"),
    spans(q.freeze, "冻结帧", "≥ 2 秒"),
    spans(q.silence, "静音", "≥ 5 秒，−48 dB"),
  ];
  return `<div class="metrics">${tiles
    .map(
      ([k, v, rule, state, at]) =>
        `<${at == null ? "div" : `button data-act="jump" data-time="${at}" title="跳到 ${clock(at)}"`} class="tile"><small>${k}</small><b>${v}</b><span>${state}<small>${rule}</small></span></${at == null ? "div" : "button"}>`,
    )
    .join("")}</div>`;
}
function qcPanel(t) {
  if (!t.info.qc) return "";
  return `<section class="panel scope"><div class="section-title"><h2>${icon("gauge")}技术质检</h2><small>GY/T 282-2014 · ITU-R BS.1770</small></div>${qcGrid(t)}</section>`;
}
function aigcBody(t) {
  const a = t.info.aigc;
  if (!a) return "";
  const where = a.visualChecked ? "字幕、语音和抽样画面" : "字幕和语音";
  const implicit = a.implicit
    ? `已检测到 · 服务提供者 ${esc(a.implicit.ContentProducer || "未填写")} · 内容编号 ${esc(a.implicit.ProduceID || "未填写")}`
    : "原片元数据中未发现";
  const explicit = a.explicit.length
    ? a.explicit
        .map(
          ([s, e, src, text]) =>
            `<button class="line" data-act="jump" data-time="${s}"><small>${clock(s)} – ${clock(e)}　${esc(src)}</small><p>${esc(text)}</p></button>`,
        )
        .join("")
    : `<p class="muted">未在${where}中发现</p>`;
  const note = {
    缺少显式标识:
      "按《人工智能生成合成内容标识办法》，播出前需在起始画面显著位置添加同时含“人工智能/AI”与“生成/合成”的提示。",
    仅有显式标识:
      "内容声明使用了 AI，但文件元数据没有隐式标识，传播前请核验来源并补充标识。",
    未检测到标识: "未检测到标识不代表内容不是 AI 生成，仍需结合画面人工判断。",
    标识齐全: "隐式与显式标识均已发现，请核对显式提示的位置与持续时间。",
  }[a.status];
  return `<dl class="aigc"><dt>隐式标识（文件元数据）</dt><dd>${implicit}</dd><dt>显式标识</dt><dd>${explicit}</dd></dl>${a.visualChecked ? "" : '<p class="hint">本地模式未分析画面，画面内的显式提示需人工确认。</p>'}<p class="hint">${note}</p>`;
}
function aigcPanel(t) {
  if (!t.info.aigc) return "";
  return `<section class="panel scope"><div class="section-title"><h2>${icon("tag")}AIGC 标识 ${pill(t.info.aigc.status)}</h2><small>GB 45438-2025</small></div>${aigcBody(t)}</section>`;
}
export function review(view, t, keep = false) {
  const info = t.info;
  const active = t.status === "待复核" || !!t.report;
  const heading = `<div class="heading reviewhead"><div><a class="link" href="#/tasks">${icon("arrow-left", 16)}返回任务</a><h1>${esc(t.title)} ${pill(t.report?.decision || (t.escalated ? "待复审" : t.status))} ${pill(t.mode === "local" ? "本地初筛" : "云端初筛")}</h1><p>${esc(t.kind)}　·　${stamp(t.created)}${active ? "　·　" + info.width + " × " + info.height + "　·　" + clock(info.duration) : ""}</p></div>
 <div class="row actions">${active ? btn("ask", "AI 助手", "sparkles") + btn("report", "审核报告", "file-text") : ""}${active || t.status === "失败" ? btn("retry", "重新初筛", "refresh-cw") : ""}</div></div>`;
  if (!active) {
    view.innerHTML =
      heading +
      `<section class="panel progress">${icon(t.status === "失败" ? "alert-circle" : "scan-line", 48)}<h2>${esc(t.stage)}</h2><progress max="100" value="${t.percent}"></progress><p>${t.percent}% · ${t.status === "失败" ? "任务未完成，未生成审核结论。" : "任务在后台处理，可离开此页。"}</p><a class="link" href="#/tasks">查看任务列表</a></section>`;
    return;
  }
  const old = $("video");
  const resume = keep && old ? { time: old.currentTime, paused: old.paused } : null;
  if (!keep) {
    tab = "风险清单";
    level = "全部";
  }
  if (!keep || !t.risks.some((r) => r.id === chosen))
    chosen = (t.risks.find((r) => r.decision === "待复核") || t.risks[0])?.id;
  view.innerHTML =
    heading +
    `<div class="review">
   <div class="stack">
    <section class="panel player">
      <video controls preload="metadata" playsinline crossorigin="use-credentials" poster="${media(t.id, "f01.jpg")}" src="${media(t.id)}"></video>
      <div class="timebar"><div class="section-title"><h3>风险时间轴</h3>${editable() ? btn("mark", "人工标注", "map-pin-plus") : ""}</div><div id="track"></div><div class="row between"><small>00:00:00</small><small id="playtime"></small><small>${clock(info.duration)}</small></div></div>
    </section>
    <section class="panel scope"><div class="section-title"><h2>${icon("scan-search")}分析范围</h2><small>${esc(info.model)}</small></div>${summary(t)}${warnings(t)}<p class="hint">画面为抽样分析，语音按分段定位。时间轴展示证据所在区间，提交前请通看全片。</p></section>
    ${qcPanel(t)}${aigcPanel(t)}
    ${t.report ? `<section class="panel scope"><h2>复核结论　${pill(t.report.decision)}</h2><p>${esc(t.report.note)}</p><small>${esc(t.report.actor)} · ${stamp(t.report.time)}</small></section>` : ""}
   </div>
   <section class="panel findings"><div id="tabs"></div><div id="feed"></div><div id="resolve"></div></section>
  </div>`;
  const v = $("video");
  v.ontimeupdate = () => {
    if ($("#playtime")) $("#playtime").textContent = clock(v.currentTime);
    if ($("#marker"))
      $("#marker").style.left = (v.currentTime / info.duration) * 100 + "%";
  };
  v.onerror = () => toast("视频暂时无法播放，检查服务或浏览器解码支持");
  if (resume)
    v.addEventListener(
      "loadedmetadata",
      () => {
        v.currentTime = resume.time;
        if (!resume.paused) v.play().catch(() => {});
      },
      { once: true },
    );
  $("#track").onclick = (e) => {
    if (e.target.closest("button")) return;
    const rect = $("#track").getBoundingClientRect();
    jump(((e.clientX - rect.left) / rect.width) * info.duration);
  };
  draw();
}
function draw() {
  const t = S.task;
  const facts = $("#facts");
  if (facts) facts.outerHTML = summary(t);
  const { duration, wave } = t.info;
  $("#track").innerHTML = `<div class="wave">${wave
    .filter((_, i) => i % 3 === 0)
    .map((x) => '<i style="height:' + Math.max(5, x) + '%"></i>')
    .join(
      "",
    )}</div>${t.risks.map((r) => `<button data-act="locate" data-id="${r.id}" title="${esc(r.title)} · ${interval(r)}" class="band l${r.level}${r.end - r.start >= duration * 0.9 ? " global" : ""}" style="left:${(r.start / duration) * 100}%;width:${((r.end - r.start) / duration) * 100}%"></button>`).join("")}<span id="marker" style="left:${($("video").currentTime / duration) * 100}%"></span>`;
  $("#tabs").innerHTML =
    `<div class="tabs">${["风险清单", "语音字幕", "操作记录"].map((x) => `<button data-act="tab" data-tab="${x}" class="${x === tab ? "active" : ""}">${x}${x === "风险清单" ? " " + t.risks.length : ""}</button>`).join("")}</div>`;
  let list = t.risks.filter((r) => level === "全部" || r.level === level);
  $("#feed").innerHTML =
    tab === "操作记录"
      ? logs(t)
      : tab === "语音字幕"
        ? t.texts
            .map(
              ([a, b, s, text]) =>
                `<button class="line" data-act="jump" data-time="${a}"><small>${clock(a)} – ${clock(b)}　${esc(s)}</small><p>${esc(text)}</p></button>`,
            )
            .join("") || empty("暂无语音或外挂字幕", "captions")
        : `<div class="levels">${["全部", "高", "中", "低"].map((v) => `<button data-act="level" data-level="${v}" class="${level === v ? "on" : ""}">${v === "全部" ? v : v + "风险"} ${t.risks.filter((r) => v === "全部" || r.level === v).length}</button>`).join("")}</div>` +
          (list
            .map(
              (
                r,
              ) => `<article id="r${r.id}" class="risk ${r.id === chosen ? "chosen" : ""}">
   <button class="riskbtn" data-act="locate" data-id="${r.id}"><div>${pill(r.level)}<b>${esc(r.title)}</b>${r.decision !== "待复核" ? pill(r.decision) : ""}</div>
    <small>${icon("clock", 13)} ${interval(r)}　·　${esc(r.source)}　·　${esc(r.by)}</small></button>
   ${
     chosen === r.id
       ? `<div class="evidence"><p>${esc(r.evidence)}</p><strong>${icon("lightbulb", 16)}修改建议</strong><p>${esc(r.tip)}</p>
   ${r.reviewer ? '<p class="muted">' + esc(r.reviewer) + " · " + esc(r.note || r.decision) + "</p>" : ""}
   ${editable() ? `<div class="row end">${r.decision !== "待复核" ? btn("resolve-risk", "撤销", "", "", 'data-v="待复核"') : ""}${btn("resolve-risk", "排除风险", "x", "", 'data-v="排除风险"')}${btn("resolve-risk", "确认风险", "check", "primary", 'data-v="确认风险"')}</div>` : ""}</div>`
       : ""
   }
 </article>`,
            )
            .join("") ||
            empty(
              t.risks.length
                ? "该等级暂无风险"
                : "未发现疑点，仍需人工通看原片",
              "shield-check",
            ));
  $("#resolve").innerHTML =
    `<span>已复核 <b>${done(t)} / ${t.risks.length}</b></span><div class="row">${ib("keys", "keyboard", "快捷键")}${editable() ? btn("submit", "提交复核", "clipboard-check", "primary") : btn("report", "查看报告", "file-text", "primary")}</div>`;
}
function locate(id) {
  tab = "风险清单";
  chosen = id;
  const r = S.task.risks.find((r) => r.id === id);
  if (!r) return;
  if (level !== r.level) level = "全部";
  draw();
  jump(r.start);
  $("#r" + id)?.scrollIntoView({ block: "nearest", behavior: "smooth" });
}
async function change(body) {
  const t = S.task;
  S.task = await api("/tasks/" + t.id, "PATCH", {
    version: t.version,
    ...body,
  });
}
function report(t) {
  modal(
    "内容风险审核报告",
    `<div id="paper">
 <div class="row between"><small>帧鉴 FrameGuard · ${stamp(t.created)}</small>${pill(t.report?.decision || "待复核")}</div>
 <h1>${esc(t.title)}</h1><p>${esc(t.kind)}　·　${clock(t.info.duration)}　·　${esc(t.info.model)}</p>
 <small>任务编号　${t.id}</small>${summary(t)}${warnings(t)}
 ${t.info.qc ? "<h3>技术质检（GY/T 282-2014）</h3>" + qcGrid(t) : ""}
 ${t.info.aigc ? "<h3>AIGC 标识（GB 45438-2025）　" + pill(t.info.aigc.status) + "</h3>" + aigcBody(t) : ""}
 <h3>人工意见</h3>
 ${t.report ? `<p>${esc(t.report.note)}</p><small>${esc(t.report.actor)}　${stamp(t.report.time)}</small>` : "<p>尚未归档，本报告为草稿。</p>"}
 <h3>风险明细（${t.risks.length}）</h3>
 ${t.risks.map((r) => `<div class="log"><b>${pill(r.level)}　${esc(r.title)}　${pill(r.decision)}</b><p>${interval(r)} · ${esc(r.source)} · ${esc(r.by)}</p><p>证据　${esc(r.evidence)}</p><p>建议　${esc(r.tip)}</p><small>${esc(r.reviewer)}　${esc(r.note)}</small></div>`).join("") || "<p>未检出疑点。</p>"}
 <h3>操作记录</h3>${logs(t)}
 <p>本次启用规则　${
   t.rules
     .filter((r) => r.enabled)
     .map((r) => esc(r.name))
     .join("、") || "无"
 }</p>
 <p>抽样画面和分段语音可能遗漏内容。本报告用于辅助审核，不能替代正式播出审查。</p>
 </div>`,
    btn("json", "导出 JSON", "download") +
      btn("print", "打印 / 保存 PDF", "printer", "primary"),
    "wide",
  );
}
function ask() {
  const t = S.task;
  modal(
    "DeepSeek 审核助手",
    `<div class="copy"><p>依据本次风险证据、转写文本和复核记录回答。请避免在问题中输入其他敏感信息。</p><div class="row suggestions">${["按风险优先级列出修改清单", "哪些地方还需要人工核实？"].map((x) => btn("suggest", x)).join("")}</div><form id="ask"><textarea name="question" maxlength="400" required placeholder="向 AI 提问，例如这段解说词如何改写？"></textarea><button class="btn primary">发送问题</button></form><div id="answer"></div></div>`,
  );
  const out = $("#answer");
  $("#ask").onsubmit = async (e) => {
    e.preventDefault();
    const b = e.submitter;
    b.disabled = true;
    out.textContent = "正在分析任务证据…";
    try {
      out.textContent = (
        await api(
          "/tasks/" + t.id + "/ask",
          "POST",
          Object.fromEntries(new FormData(e.target)),
        )
      ).answer;
    } catch (err) {
      out.textContent = err.message;
    } finally {
      b.disabled = false;
    }
  };
}
const KEYS = [
  ["J / K", "下一项 / 上一项风险"],
  ["Y", "确认风险"],
  ["N", "排除风险"],
  ["U", "撤销为待复核"],
  ["空格", "播放 / 暂停"],
  ["M", "在当前时间人工标注"],
  ["?", "显示快捷键"],
];
function keysHelp() {
  modal(
    "复核快捷键",
    `<div class="keys">${KEYS.map(([k, v]) => `<kbd>${k}</kbd><span>${v}</span>`).join("")}</div><p class="hint">输入框内或弹窗打开时快捷键不生效。</p>`,
  );
}
export function shortcut(e) {
  if (!S.task || !$("video") || $("#modal").open) return;
  if (e.ctrlKey || e.metaKey || e.altKey) return;
  if (e.target.closest("input, textarea, select, [contenteditable]")) return;
  const key = e.key.toLowerCase();
  const list = S.task.risks.filter((r) => level === "全部" || r.level === level);
  const step = (d) => {
    if (!list.length) return;
    const i = list.findIndex((r) => r.id === chosen);
    locate(list[(i + d + list.length) % list.length].id);
  };
  const decide = (v) => {
    if (editable() && chosen) reviewAction("resolve-risk", { dataset: { v } });
  };
  const handlers = {
    j: () => step(1),
    k: () => step(-1),
    y: () => decide("确认风险"),
    n: () => decide("排除风险"),
    u: () => decide("待复核"),
    m: () => editable() && reviewAction("mark"),
    "?": keysHelp,
    " ": () => {
      if (e.target.closest("button, video")) return false;
      const v = $("video");
      v.paused ? v.play().catch(() => {}) : v.pause();
    },
  };
  const run = handlers[key];
  if (!run) return;
  if (run() !== false) e.preventDefault();
}
export async function reviewAction(a, b, route) {
  const t = S.task;
  if (!t) return;
  switch (a) {
    case "retry":
      return confirmBox(
        "重新初筛",
        "将按最新规则建立独立任务，保留本次记录。画面、音频和字幕会再次发送至 DeepSeek 并按用量计费。",
        "重新提交",
        async () =>
          go("detail/" + (await api("/tasks/" + t.id + "/retry", "POST")).id),
      );
    case "level":
      level = b.dataset.level;
      return draw();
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
        return;
      }
      return formBox(
        choice,
        `<label>复核意见<textarea name="note" maxlength="600" autofocus placeholder="补充核查依据或修改建议（选填），Ctrl + Enter 提交"></textarea></label>`,
        choice,
        async (data) => {
          await change({
            action: "resolve",
            risk: chosen,
            decision: choice,
            ...data,
          });
          const next = S.task.risks.find((r) => r.decision === "待复核");
          if (next) locate(next.id);
          else draw();
          toast("已保存复核意见");
        },
      );
    }
    case "mark": {
      const start = Math.min(at($("video").currentTime), t.info.duration - 0.1);
      return formBox(
        "人工标注风险",
        `<label>风险名称<input required name="title" maxlength="32"></label><label>风险等级<select name="level">${opts(["高", "中", "低"], "中")}</select></label><div class="row"><label>开始（秒）<input name="start" type="number" required min="0" step=".01" value="${at(start)}"></label><label>结束（秒）<input name="end" type="number" required step=".01" value="${at(Math.min(start + 4, t.info.duration))}"></label></div><label>风险描述<textarea name="note" required maxlength="500"></textarea></label>`,
        "添加标注",
        async (data) => {
          await change({ action: "mark", ...data });
          locate(
            S.task.risks.find((r) => !t.risks.some((o) => o.id === r.id)).id,
          );
        },
      );
    }
    case "submit": {
      const remaining = t.risks.length - done(t);
      if (remaining) {
        locate(t.risks.find((r) => r.decision === "待复核").id);
        return toast("还有 " + remaining + " 项疑点需要复核");
      }
      const blocked = final(t) > 0 || t.info.incomplete;
      return formBox(
        "提交复核",
        `<p>已确认 ${final(t)} 项风险。${blocked ? "存在确认风险或分析缺口，暂不能通过。" : "请确保已完整审看素材。"}提请复审会保留任务，其他结论提交后将归档。</p><label>审核结论<select name="decision">${opts([...(blocked ? [] : ["复核通过"]), "退回修改", "提请复审"])}</select></label><label>审核意见<textarea name="note" required maxlength="600" placeholder="填写最终意见或待复审事项"></textarea></label>`,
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
      return;
    case "report":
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
