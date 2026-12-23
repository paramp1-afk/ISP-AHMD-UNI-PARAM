// Turns the agent's Markdown report into plain blocks, so the page and the PDF show the same thing.
// Nothing here touches the page or the network.

/** "a **b** _c_" -> [{t:"a "},{t:"b",b:true},{t:" "},{t:"c",i:true}] */
export function parseInline(s) {
  const runs = [], re = /\*\*(.+?)\*\*|(^|[\s(])_(.+?)_(?=[\s).,;:]|$)/g;
  let last = 0, m;
  while ((m = re.exec(s))) {
    if (m[1] !== undefined) { if (m.index > last) runs.push({ t: s.slice(last, m.index) }); runs.push({ t: m[1], b: true }); last = m.index + m[0].length; }
    else { const pre = s.slice(last, m.index) + m[2]; if (pre) runs.push({ t: pre }); runs.push({ t: m[3], i: true }); last = m.index + m[0].length; }
  }
  if (last < s.length) runs.push({ t: s.slice(last) });
  return runs;
}
export const plain = (s) => parseInline(s).map((r) => r.t).join("");

const splitRow = (row) => row.replace(/^\||\|$/g, "").split(/(?<!\\)\|/).map((c) => c.trim().replace(/\\\|/g, "|"));
// "A.; B.; C." is how the agent joins a list inside one bullet: show it as a list.
const splitList = (s) => s.split(/(?<=[.!?]);\s+(?=\S)/).map((x) => x.trim()).filter(Boolean);

export function parseReport(md) {
  const blocks = [], lines = String(md).replace(/\r/g, "").split("\n");
  for (let i = 0; i < lines.length; i++) {
    const l = lines[i];
    if (/^\|/.test(l) && /^\|[-| :]+\|\s*$/.test(lines[i + 1] || "")) {
      const head = splitRow(l); i += 2; const rows = [];
      while (i < lines.length && /^\|/.test(lines[i])) rows.push(splitRow(lines[i++]));
      i--; blocks.push({ k: "table", head, rows });
    } else if (/^# /.test(l)) blocks.push({ k: "h1", text: plain(l.slice(2)) });
    else if (/^## /.test(l)) blocks.push({ k: "h2", text: plain(l.slice(3)) });
    else if (/^- /.test(l)) {
      const items = [];
      while (i < lines.length && /^- /.test(lines[i])) {
        const t = lines[i++].slice(2), lead = /^\*\*(.+?)\*\*: (.+)$/.exec(t);
        const subs = lead ? splitList(lead[2]) : [];
        items.push(lead && subs.length > 1 ? { text: `**${lead[1]}**`, sub: subs } : { text: t, sub: [] });
      }
      i--; blocks.push({ k: "ul", items });
    } else if (/^\d+\. /.test(l)) {
      const items = [];
      while (i < lines.length && /^\d+\. /.test(lines[i])) items.push(lines[i++].replace(/^\d+\. /, ""));
      i--; blocks.push({ k: "ol", items });
    } else if (/^\*\*[^*]+\*\*$/.test(l.trim())) blocks.push({ k: "label", text: plain(l.trim()) });
    else if (l.trim()) blocks.push({ k: "p", text: l.trim() });
  }
  return blocks;
}

const escHtml = (s) => String(s).replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));
const inlineHtml = (s) => parseInline(s).map((r) => (r.b ? `<b>${escHtml(r.t)}</b>` : r.i ? `<i>${escHtml(r.t)}</i>` : escHtml(r.t))).join("");
const tone = (text) => {
  const v = plain(text).toLowerCase();
  return { supported: "good", contradicted: "mute", "not yet tested": "mute", serious: "bad", watch: "warn", benign: "good", independent: "good", statement: "mute" }[v] || "";
};

// the gap between claimed and backed credit, as a traffic light: under 10% green, under 30% yellow, otherwise red
const gapTone = (head, cell) => {
  if (!/^gap\s*%$/i.test(plain(head || "").trim())) return "";
  const n = parseFloat(String(plain(cell)).replace(/[^\d.-]/g, ""));
  return Number.isNaN(n) ? "" : n < 10 ? "good" : n < 30 ? "warn" : "bad";
};

export function toHtml(blocks) {
  return blocks.map((b) => {
    if (b.k === "h1") return `<h2 class="rpt-title">${escHtml(b.text)}</h2>`;
    if (b.k === "h2") return `<h3 class="rpt-h">${escHtml(b.text)}</h3>`;
    if (b.k === "label") return `<h4 class="rpt-label">${escHtml(b.text)}</h4>`;
    if (b.k === "p") return `<p>${inlineHtml(b.text)}</p>`;
    if (b.k === "ul") return `<ul>${b.items.map((it) => `<li>${inlineHtml(it.text)}${it.sub.length ? `<ul>${it.sub.map((x) => `<li>${inlineHtml(x)}</li>`).join("")}</ul>` : ""}</li>`).join("")}</ul>`;
    if (b.k === "ol") return `<ol>${b.items.map((x) => `<li>${inlineHtml(x)}</li>`).join("")}</ol>`;
    const wide = b.head.length > 4;
    return `<div class="rpt-tablewrap"><table class="${wide ? "rpt-wide" : ""}"><thead><tr>${b.head.map((h) => `<th>${escHtml(h)}</th>`).join("")}</tr></thead><tbody>${b.rows.map((r) => `<tr>${r.map((c, ci) => { const t = tone(c) || gapTone(b.head[ci], c); return `<td${t ? ` data-tone="${t}"` : ""}${ci === 0 ? ' class="first"' : ""}>${inlineHtml(c)}</td>`; }).join("")}</tr>`).join("")}</tbody></table></div>`;
  }).join("\n");
}
