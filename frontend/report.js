import {
  esc,
  stamp,
  tc,
  button as btn,
  levelMark,
  modal,
  origin,
} from "./core.js";
import {
  AIGC_NOTE,
  aigc,
  confirmed,
  contextText,
  dim,
  fpsOf,
  local,
  priority,
  versus,
} from "./review.js";

/** 审片单：可直接打印归档 */
export function report(t) {
  const { info } = t;
  const q = info.qc;
  const fps = fpsOf(t);
  const span = (x) => `${tc(x.start, fps)} – ${tc(x.end, fps)}`;
  const pair = ([k, v]) => `<div><dt>${k}</dt><dd>${v}</dd></div>`;
  const meta = [
    ["编号", t.id.slice(0, 12)],
    ["类型", esc(t.kind)],
    ["片长", tc(info.duration, fps)],
    ["规格", `${info.width}×${info.height}，${Math.round(fps)} 帧/秒`],
    ["送审", stamp(t.created)],
    ["归档", t.report ? stamp(t.report.time) : "未归档"],
    ["初筛", local(t) ? "本机规则" : esc(info.model)],
    ["疑点", `${t.risks.length} 处，确认 ${confirmed(t)} 处`],
  ];
  const finding = (r) => `<tr><td>${levelMark(r.level)}</td>
      <td><button class="at" data-act="report-jump" data-id="${r.id}">${tc(r.start, fps)}</button><span class="t">${tc(r.end, fps)}</span></td>
      <td><b>${esc(r.title)}</b>${versus(r)}<p>${esc(r.evidence)}</p>
        ${(r.segments || []).map((p) => `<small>${esc(p.title)} ${span(p)}</small>`).join("")}
        ${(r.related || []).map((p) => `<small>${esc(p.source)} ${span(p)}${p.source === "画面" ? "" : " " + esc(p.text)}</small>`).join("")}
        ${r.reason ? `<p>依据：${esc(r.reason)}</p>` : ""}${r.contextReason ? `<p>语境：${esc(contextText(r))}。${esc(r.contextReason)}</p>` : ""}
        ${r.tip ? `<p>建议：${esc(r.tip)}</p>` : ""}<small>${esc(origin(r.by))}，${esc(dim(r))}</small></td>
      <td><b>${r.decision === "待复核" ? "未处置" : r.decision}</b>${r.reviewer && r.decision !== "待复核" ? `<small>${esc(r.reviewer)}</small>` : ""}${r.note ? `<p>${esc(r.note)}</p>` : ""}</td></tr>`;
  const measured = (v, unit) => (v == null ? "未测出" : v.toFixed(1) + " " + unit);
  const judge = (ok) => (ok == null ? "" : ok ? "达标" : "超标");
  const checks = q && [
    ["响度", measured(q.loudness, "LKFS"), "−24 ±2 LKFS", judge(q.loudnessOk)],
    ["真峰值", measured(q.truePeak, "dBTP"), "≤ −2 dBTP", judge(q.truePeakOk)],
    ["响度范围", measured(q.lra, "LU"), "", ""],
    ...[
      ["黑场", q.black, "≥ 1.5 秒"],
      ["静帧", q.freeze, "≥ 2 秒"],
      ["静音", q.silence, "≥ 5 秒"],
    ].map(([k, list, rule]) => [k, list.length + " 处", rule, list.length ? "检出" : "未检出"]),
  ];
  const sampled = [
    `画面约每 ${(info.duration / Math.max(1, info.frames)).toFixed(1)} 秒抽一帧`,
    info.extraTimes?.length ? `动作变化处补 ${info.extraTimes.length} 帧` : "",
    info.slates?.length ? `${info.slates.length} 段暗场或静帧按黑底图文合并` : "",
    q?.still?.length ? `${q.still.length} 处静止镜头不算静帧` : "",
  ]
    .filter(Boolean)
    .join("，");
  modal(
    "审片单",
    `<article class="paper">
      <header><h1>${esc(t.title)}</h1><strong class="${t.report && t.report.decision !== "复核通过" ? "bad" : ""}">${esc(t.report?.decision || (t.escalated ? "提请复审" : "草稿"))}</strong></header>
      <dl class="meta">${meta.map(pair).join("")}</dl>
      ${t.report ? `<h2>结论</h2><p>${esc(t.report.note)}</p><p class="by">${esc(t.report.actor)}，${stamp(t.report.time)}</p>` : ""}
      <h2>疑点</h2>${t.risks.length ? `<table class="findings"><thead><tr><th>级</th><th>入点 / 出点</th><th>内容</th><th>处置</th></tr></thead><tbody>${priority(t.risks).map(finding).join("")}</tbody></table>` : "<p>没有发现疑点。</p>"}
      ${checks ? `<h2>技术质检<small>GY/T 282-2014</small></h2><table><thead><tr><th>项目</th><th>测量值</th><th>标准</th><th>判定</th></tr></thead><tbody>${checks.map((r) => `<tr>${r.map((c) => `<td class="${c === "超标" || c === "检出" ? "bad" : ""}">${c}</td>`).join("")}</tr>`).join("")}</tbody></table>` : ""}
      ${info.aigc ? `<h2>AI 标识<small>GB 45438-2025</small></h2><p><b>${esc(info.aigc.status)}</b>。${AIGC_NOTE[info.aigc.status] || ""}</p>${aigc(t)}` : ""}
      <h2>操作记录</h2><table><tbody>${t.events.map((e) => `<tr><td class="t">${stamp(e.time)}</td><td>${esc(e.actor)}</td><td>${esc(e.action)}</td></tr>`).join("")}</tbody></table>
      <h2>说明</h2>${t.warnings.map((w) => `<p>${esc(w)}</p>`).join("")}
      ${info.guide && !local(t) ? `<p>核查重点：${esc(info.guide)}</p>` : ""}<p>${sampled}。启用规则：${t.rules.filter((r) => r.enabled).map((r) => esc(r.name)).join("、") || "无"}。抽样可能漏检，本单不能代替正式播出审查。</p>
      <div class="sign"><span>审核员</span><span>日期</span></div>
      <footer>帧鉴，${stamp(new Date())} 生成</footer>
    </article>`,
    btn("json", "导出 JSON", "text") + btn("print", "打印", "solid"),
    "report",
  );
}
