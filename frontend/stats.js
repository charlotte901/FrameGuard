import { esc, short, media, state as S, LEVEL, levelMark } from "./core.js";

const percent = (v) => (v == null ? "" : Math.round(v * 100) + "%");
const tabs = (rows) =>
  rows.length
    ? `<div class="heads"><div role="group" aria-label="统计内容"><a href="#/stats" ${S.page === "stats" ? 'aria-current="page"' : ""}>统计</a><a href="#/field" ${S.page === "field" ? 'aria-current="page"' : ""}>原片对照<sup>${rows.length}</sup></a></div></div>`
    : "";

/** 横条表：名称、条、数 */
function tally(title, entries) {
  const max = Math.max(1, ...entries.map(([, n]) => n));
  return entries.length
    ? `<section><h2>${title}</h2><table class="tally"><tbody>${entries
        .map(
          ([k, n]) =>
            `<tr><th scope="row">${esc(k)}</th><td><i style="width:${(n / max) * 100}%"></i></td><td>${n}</td></tr>`,
        )
        .join("")}</tbody></table></section>`
    : "";
}
function evaluation(e) {
  if (!e) return "";
  if (e.error) return `<p class="warn">${esc(e.error)}</p>`;
  const row = (m, name) =>
    `<tr><th scope="row">${name}</th><td>${m.tp}</td><td>${m.fp}</td><td>${m.fn}</td><td>${m.tn}</td><td>${percent(m.recall)}</td><td>${percent(m.fpr)}</td><td>${percent(m.precision)}</td><td>${m.startError == null ? "" : m.startError.toFixed(2) + " 秒"}</td></tr>`;
  return `<section class="full"><h2>标注样本<small>${e.valid} 条</small></h2><div class="scroll"><table class="nums"><thead><tr><th></th><th>检中</th><th>误报</th><th>漏检</th><th>正确排除</th><th>检出率</th><th>误报率</th><th>精确率</th><th>起点偏差</th></tr></thead><tbody>${row(e.all, "全部提示")}${row(e.priority, "只算中、高")}</tbody></table></div>
    <p class="note">样本少，每条只测一个目标，不能代表实际准确率。</p>
    <details><summary>逐条结果</summary><div class="scroll"><table class="nums"><thead><tr><th>样本</th><th>目标</th><th>预期</th><th>提示</th><th>额外提示</th><th>起点偏差</th><th>用时</th></tr></thead><tbody>${e.rows
      .map(
        (r) =>
          `<tr><th scope="row">${r.available ? `<a href="#/detail/${encodeURIComponent(r.task)}">${esc(r.id)} ${esc(r.name)}</a>` : esc(r.name)}</th><td>${esc(r.target)}</td><td>${r.positive ? "应提示" : "不应提示"}</td><td>${r.available ? r.levels.map(levelMark).join(" ") || "无" : "未计入"}</td><td>${r.others ?? ""}</td><td>${r.offset == null ? "" : r.offset + " 秒"}</td><td>${r.cost == null ? "" : r.cost.toFixed(1) + " 秒"}</td></tr>`,
      )
      .join("")}</tbody></table></div></details></section>`;
}
export function statsPage(s, rows) {
  const sum = (k) => S.tasks.reduce((n, t) => n + (t[k] || 0), 0);
  const total = Object.values(s.levels).reduce((a, b) => a + b, 0);
  const n = (v) => `<b>${v}</b>`;
  const lead = [
    `${n(s.tasks)} 部片子，${n(total)} 处疑点，已处置 ${n(sum("done"))} 处，确认 ${n(sum("confirmed"))} 处。<br>`,
    s.analysisSeconds == null
      ? ""
      : `初筛平均 ${n(s.analysisSeconds)} 秒${s.realtimeFactor == null ? "" : `，是片长的 ${n(s.realtimeFactor)} 倍`}。`,
    s.reviewSeconds == null
      ? ""
      : `复核平均 ${n((s.reviewSeconds / 60).toFixed(1))} 分钟。`,
  ].join("");
  const engines = Object.entries(s.engines).sort((a, b) => b[1].total - a[1].total);
  const sorted = (o) => Object.entries(o).sort((a, b) => b[1] - a[1]);
  const groups = [
    ["响度", s.loudness],
    ["AI 标识", s.aigc],
  ].filter(([, o]) => Object.keys(o).length);
  return `<div class="sheet"><h1 class="sr">统计</h1>${tabs(rows)}
    <p class="lead">${lead}</p>
    ${
      total
        ? `<div class="split">${["高", "中", "低"]
            .filter((k) => s.levels[k])
            .map((k) => `<span class="${LEVEL[k]}" style="flex:${s.levels[k]}">${k} <b>${s.levels[k]}</b></span>`)
            .join("")}</div>`
        : ""
    }
    <div class="two">
      ${tally("常见疑点", s.titles)}${tally("审核维度", sorted(s.dimensions || {}))}
      ${
        engines.length
          ? `<section><h2>提示来源</h2><table class="nums"><thead><tr><th></th><th>提示</th><th>已处置</th><th>确认</th><th>确认率</th></tr></thead><tbody>${engines
              .map(
                ([k, e]) =>
                  `<tr><th scope="row">${esc(k)}</th><td>${e.total}</td><td>${e.decided}</td><td>${e.confirmed}</td><td>${percent(e.precision)}</td></tr>`,
              )
              .join("")}</tbody></table></section>`
          : ""
      }
      ${groups.length ? `<section><h2>质检与标识</h2><table class="nums"><tbody>${groups.map(([name, o]) => sorted(o).map(([k, v], i) => `<tr><td class="soft">${i ? "" : name}</td><th scope="row">${esc(k)}</th><td>${v}</td></tr>`).join("")).join("")}</tbody></table></section>` : ""}
      ${evaluation(s.evaluation)}
    </div></div>`;
}

export function fieldPage(rows) {
  const run = (t, name) =>
    !t
      ? `<td data-name="${name}">记录已删除</td>`
      : `<td data-name="${name}"><a href="#/detail/${t.id}/field">${t.ready ? `内容 <b>${t.count}</b>，质检 <b>${t.technical}</b>` : esc(t.status)}</a>${t.ready ? `<p>${esc(t.content.join("、") || "没有内容疑点")}</p>` : ""}<small>${[t.incomplete ? "分析不完整" : "", t.seconds != null ? t.seconds.toFixed(1) + " 秒" : "", t.extra ? "补帧 " + t.extra : "", esc(t.revision || "")].filter(Boolean).join("，")}</small></td>`;
  return `<div class="sheet"><h1 class="sr">原片对照</h1>${tabs(rows)}${
    rows.length
      ? `<table class="compare"><thead><tr><th>公开原片</th><th>初测</th><th>复测</th><th>人工回看</th></tr></thead><tbody>${rows
          .map(({ name, publisher, url, check, a, b, mid, seek }) => {
            const t = b?.ready ? b : a?.ready ? a : null;
            return `<tr><th scope="row"><div class="origin">${t ? `<a href="#/detail/${t.id}/field" tabindex="-1" aria-hidden="true"><img loading="lazy" alt="" src="${media(t.id, t.preview)}"></a>` : ""}<div>${esc(name)}<small><a target="_blank" rel="noopener noreferrer" href="${esc(url)}">${esc(publisher)}</a>${t ? " " + short(t.duration) : ""}</small></div></div></th>
              ${run(a, "初测")}${run(b, "复测")}
              <td data-name="人工回看">${seek != null && b ? `<a href="#/detail/${b.id}/field/${seek}">${seek.toFixed(2)} 秒</a>` : ""}<p>${esc(check)}</p>${mid ? `<small><a href="#/detail/${mid.id}/field">中间一轮 ${esc(mid.revision)}</a></small>` : ""}</td></tr>`;
          })
          .join("")}</tbody></table><p class="note">提示多少不代表准确率。人工回看点没有提供给模型。</p>`
      : '<p class="none">还没有对照记录。</p>'
  }</div>`;
}
