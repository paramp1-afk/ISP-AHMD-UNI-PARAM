// The LedgerLens agent, in the browser. A port of the Python agent (src/agent, src/matching,
// src/parsers) so the website can investigate any borrower's files, not just the samples.
// Nothing here touches the network or the page: it takes text in and gives results back,
// so the same file runs in the browser and under node (tools/check_agent_js.mjs).
//
//   prepare(inputs)            files -> red flags, match evidence, and (if needed) the question for claude.ai
//   finish(prepared, reply)    Claude's pasted reply -> checked, rated report
//   extractInvoice(lines)      OCR lines of one scanned invoice -> fields, with every doubt as a warning
import DATA from "./agent-data.js";

export class AgentError extends Error {
  constructor(message) { super(message); this.name = "AgentError"; }
}

const { SYSTEM_PROMPT, PASTE_INSTRUCTIONS, OUTPUT_SCHEMA, INDEPENDENT_SOURCES, KNOWN_PATTERNS } = DATA;
const KNOWN_BY_ID = Object.fromEntries(KNOWN_PATTERNS.map((p) => [p.id, p]));
const MIN_MONTHS = 6;

// ------------------------------------------------------------------ numbers and text

const r2 = (n) => Math.round(n * 100) / 100;
const num0 = (n) => Math.round(n).toLocaleString("en-US");
const rs = (n) => `Rs ${num0(n)}`;
const isInf = (n) => n === Infinity;

export function parseMoney(value) {
  let t = String(value ?? "").trim().replace(/^(₹|rs\.?|inr)\s*/i, "").replace(/,/g, "").trim();
  let neg = false;
  if (/^\(.*\)$/.test(t)) { neg = true; t = t.slice(1, -1); }
  if (!/^-?\d+(\.\d+)?$/.test(t)) throw new AgentError(`not a number: '${value}'`);
  return neg ? -Number(t) : Number(t);
}

const MON = { jan: 1, feb: 2, mar: 3, apr: 4, may: 5, jun: 6, jul: 7, aug: 8, sep: 9, oct: 10, nov: 11, dec: 12 };
function iso(y, m, d) {
  const dt = new Date(Date.UTC(y, m - 1, d));
  if (dt.getUTCFullYear() !== y || dt.getUTCMonth() !== m - 1 || dt.getUTCDate() !== d) return null;
  return `${String(y).padStart(4, "0")}-${String(m).padStart(2, "0")}-${String(d).padStart(2, "0")}`;
}
const year = (s) => (s.length === 2 ? (+s >= 69 ? 1900 + +s : 2000 + +s) : +s);

export function parseDate(text) {
  const t = String(text ?? "").trim().replace(/\s+00:00:00$/, "").replace(/,/g, " ").replace(/\s+/g, " ").replace(/\bSept\b/i, "Sep");
  let m;
  if ((m = t.match(/^(\d{4})[-/](\d{1,2})[-/](\d{1,2})$/))) { const r = iso(+m[1], +m[2], +m[3]); if (r) return r; }
  if ((m = t.match(/^(\d{1,2})[-/.](\d{1,2})[-/.](\d{4}|\d{2})$/))) { const r = iso(year(m[3]), +m[2], +m[1]); if (r) return r; }
  if ((m = t.match(/^(\d{1,2})[- ]([A-Za-z]+)[- ](\d{4}|\d{2})$/))) {
    const mo = MON[m[2].slice(0, 3).toLowerCase()];
    if (mo) { const r = iso(year(m[3]), mo, +m[1]); if (r) return r; }
  }
  throw new AgentError(`unrecognised date '${text}'`);
}

// ------------------------------------------------------------------------ CSV

export function parseCsv(text) {
  const rows = [];
  let row = [], field = "", quoted = false;
  const s = String(text).replace(/^﻿/, "");
  for (let i = 0; i < s.length; i++) {
    const c = s[i];
    if (quoted) {
      if (c === '"') { if (s[i + 1] === '"') { field += '"'; i++; } else quoted = false; } else field += c;
    } else if (c === '"') quoted = true;
    else if (c === ",") { row.push(field); field = ""; }
    else if (c === "\n" || c === "\r") {
      if (c === "\r" && s[i + 1] === "\n") i++;
      row.push(field); field = "";
      if (row.some((x) => x.trim() !== "")) rows.push(row);
      row = [];
    } else field += c;
  }
  row.push(field);
  if (row.some((x) => x.trim() !== "")) rows.push(row);
  return rows;
}

function readTable(text, name) {
  const rows = parseCsv(text);
  if (!rows.length) throw new AgentError(`${name}: the file is empty`);
  const header = rows[0].map((h) => h.trim().toLowerCase());
  return { header, rows: rows.slice(1).map((r) => Object.fromEntries(header.map((h, i) => [h, (r[i] ?? "").trim()]))) };
}

function need(table, name, columns) {
  const missing = columns.filter((c) => !table.header.includes(c));
  if (missing.length) throw new AgentError(`${name}: missing columns ${missing.join(", ")}`);
}

// ----------------------------------------------------------- figures and evidence

const FIGURE_COLUMNS = ["month", "itc_claimed_3b", "itc_available_2b", "output_tax", "purchases"];

export function loadFigures(text, name = "figures.csv") {
  const t = readTable(text, name);
  need(t, name, FIGURE_COLUMNS);
  const months = t.rows.map((row) => {
    if (!/^\d{4}-\d{2}$/.test(row.month)) throw new AgentError(`${name}: month '${row.month}' must look like 2026-03`);
    const n = (c) => {
      try { return parseMoney(row[c]); } catch { throw new AgentError(`${name}: ${row.month}: ${c} is not a number`); }
    };
    const m = { label: row.month, itcClaimed: n("itc_claimed_3b"), itcAvailable: n("itc_available_2b"), outputTax: n("output_tax"), purchases: n("purchases") };
    if (m.outputTax <= 0) throw new AgentError(`${name}: ${m.label}: output_tax must be above zero`);
    if (Math.min(m.itcClaimed, m.itcAvailable, m.purchases) < 0) throw new AgentError(`${name}: ${m.label}: figures cannot be negative`);
    return m;
  });
  const labels = months.map((m) => m.label);
  if (new Set(labels).size !== labels.length) throw new AgentError(`${name}: a month appears twice`);
  if (months.length < MIN_MONTHS) throw new AgentError(`${name}: needs at least ${MIN_MONTHS} months, found ${months.length}`);
  return months.sort((a, b) => (a.label < b.label ? -1 : 1));
}

export function loadEvidence(text, name = "evidence.csv") {
  const t = readTable(text, name);
  need(t, name, ["id", "source", "finding"]);
  const items = t.rows.map((r) => ({ id: r.id, source: r.source, finding: r.finding }));
  if (items.some((i) => !i.id)) throw new AgentError(`${name}: every row needs an id`);
  if (new Set(items.map((i) => i.id)).size !== items.length) throw new AgentError(`${name}: evidence IDs must be unique`);
  if (items.some((i) => /^M\d+$/.test(i.id))) throw new AgentError(`${name}: IDs M1, M2, ... are reserved for match results`);
  return items;
}

// ------------------------------------------------------------------- the figures

const MONTH_GAP_PCT = 10, TOTAL_GAP_PCT = 5, COVERAGE_PCT = 90, COVERAGE_MONTHS = 3, JUMP_PCT = 50, PURCHASES_RISE_PCT = 20;
const pct = (part, whole) => (whole === 0 ? (part <= 0 ? 0 : Infinity) : (part / whole) * 100);
const fmtPct = (p) => (isInf(p) ? "all of it" : `${p.toFixed(0)}%`);

export function viewMonths(months) {
  return months.map((m) => ({
    month: m, gap: m.itcClaimed - m.itcAvailable,
    gapPct: pct(m.itcClaimed - m.itcAvailable, m.itcAvailable), coveragePct: pct(m.itcClaimed, m.outputTax),
  }));
}
export function totalGapPct(months) {
  const claimed = months.reduce((s, m) => s + m.itcClaimed, 0), available = months.reduce((s, m) => s + m.itcAvailable, 0);
  return pct(claimed - available, available);
}

export function redFlags(months) {
  const views = viewMonths(months), flags = [];
  const over = views.filter((v) => v.gapPct > MONTH_GAP_PCT);
  if (over.length) {
    const worst = over.reduce((a, b) => (b.gapPct > a.gapPct ? b : a));
    flags.push(`Credit claimed in GSTR-3B exceeded what GSTR-2B backs by more than ${MONTH_GAP_PCT}% in ${over.length} month(s): ` +
      `${over.map((v) => v.month.label).join(", ")}. Worst: ${worst.month.label}, unbacked ${fmtPct(worst.gapPct)} (Rs ${num0(worst.gap)}).`);
  }
  const total = totalGapPct(months);
  if (total > TOTAL_GAP_PCT) flags.push(`Across the period, credit claimed exceeded what GSTR-2B backs by ${fmtPct(total)} (limit ${TOTAL_GAP_PCT}%).`);
  let run = [], best = [];
  for (const v of views) {
    run = v.coveragePct > COVERAGE_PCT ? [...run, v] : [];
    if (run.length > best.length) best = run;
  }
  if (best.length >= COVERAGE_MONTHS) {
    flags.push(`Credit claimed covered more than ${COVERAGE_PCT}% of output tax for ${best.length} months in a row ` +
      `(${best[0].month.label} to ${best[best.length - 1].month.label}), so almost no GST was paid in cash.`);
  }
  for (let i = 1; i < months.length; i++) {
    const prev = months[i - 1], cur = months[i];
    if (prev.itcClaimed <= 0 || prev.purchases <= 0) continue;
    const itcRise = pct(cur.itcClaimed - prev.itcClaimed, prev.itcClaimed), buyRise = pct(cur.purchases - prev.purchases, prev.purchases);
    if (itcRise > JUMP_PCT && buyRise < PURCHASES_RISE_PCT) {
      flags.push(`In ${cur.label}, credit claimed rose ${itcRise.toFixed(0)}% while purchases rose only ${buyRise.toFixed(0)}%.`);
    }
  }
  return flags;
}

// ------------------------------------------------- the purchase register and GSTR-2B

const ALIASES = {
  supplier_name: ["supplier_name", "party name", "supplier name", "supplier", "party", "name of supplier", "ledger name", "vendor", "vendor name", "account name", "particulars"],
  gstin: ["gstin", "party gstin", "supplier gstin", "gstin/uin", "gstin of supplier", "gst no", "gstin no", "vendor gstin", "gst number", "gstn"],
  invoice_no: ["invoice_no", "bill no.", "bill no", "invoice number", "invoice no", "inv no", "inv no.", "voucher no", "voucher no.", "vch no", "vch no.", "vch. no.", "vch/bill no", "bill number", "document no", "doc no", "doc no.", "invoice #", "inv. no.", "inv. no", "supplier invoice no", "supplier inv no", "ref no", "ref no."],
  invoice_date: ["invoice_date", "bill dt", "bill dt.", "bill date", "invoice dt", "invoice date", "date", "inv date", "vch date", "vch dt", "document date", "doc date", "date of invoice"],
  taxable_value: ["taxable_value", "taxable value", "taxable amt", "taxable amount", "taxable", "taxable val", "assessable value", "basic value"],
  tax_amount: ["tax_amount", "tax amount", "total tax", "tax", "gst amount", "total gst", "gst"],
};
const pick = (header, names) => names.find((n) => header.includes(n));

export function loadRegister(text, name = "purchase register") {
  const t = readTable(text, name);
  const col = Object.fromEntries(Object.entries(ALIASES).map(([k, v]) => [k, pick(t.header, v)]));
  const parts = ["igst", "cgst", "sgst", "cess"].filter((c) => t.header.includes(c));
  const missing = ["supplier_name", "gstin", "invoice_no", "invoice_date", "taxable_value"].filter((k) => !col[k]);
  if (!col.tax_amount && !parts.length) missing.push("tax_amount");
  if (missing.length) throw new AgentError(`${name}: missing columns ${missing.join(", ")}. Columns found: ${[...t.header].sort().join(", ")}`);
  return t.rows.map((row, n) => {
    try {
      const tax = col.tax_amount ? parseMoney(row[col.tax_amount]) : parts.reduce((s, c) => s + (row[c] ? parseMoney(row[c]) : 0), 0);
      return { gstin: row[col.gstin].toUpperCase().replace(/\s+/g, ""), name: row[col.supplier_name], number: row[col.invoice_no],
        date: parseDate(row[col.invoice_date]), taxable: parseMoney(row[col.taxable_value]), tax: r2(tax) };
    } catch (e) { throw new AgentError(`${name} row ${n + 2}: ${e.message}`); }
  });
}

export function borrowerGstin(text) {
  try { return String(JSON.parse(text).data.gstin).trim().toUpperCase(); } catch { return null; }
}

export function loadGstr2b(text, name = "GSTR-2B") {
  let data, suppliers, docdata;
  try { data = JSON.parse(text); docdata = data.data.docdata; suppliers = docdata.b2b; if (!Array.isArray(suppliers)) throw 0; }
  catch { throw new AgentError(`${name}: not a GSTR-2B file (expected data.docdata.b2b). Download the JSON from the GST portal.`); }
  const out = [];
  const read = (sup, doc, numKeys, dateKeys, sign = 1) => {
    if ((doc.itcavl ?? "Y") !== "Y") return;
    const number = numKeys.map((k) => doc[k]).find((v) => v !== undefined);
    const when = dateKeys.map((k) => doc[k]).find((v) => v !== undefined);
    try {
      if (number === undefined || when === undefined) throw new AgentError("number or date missing");
      const tax = ["igst", "cgst", "sgst", "cess"].reduce((s, k) => s + (doc[k] === undefined ? 0 : parseMoney(doc[k])), 0);
      out.push({ gstin: String(sup.ctin).trim().toUpperCase(), name: sup.trdnm ?? "", number: String(number), date: parseDate(when),
        taxable: sign * parseMoney(doc.txval), tax: r2(sign * tax) });
    } catch (e) { throw new AgentError(`${name}: document ${number ?? "?"}: ${e.message}`); }
  };
  const amended = new Set();
  for (const sup of docdata.b2ba ?? []) for (const inv of sup.inv ?? []) if ("oinum" in inv) amended.add(`${String(sup.ctin).trim().toUpperCase()}|${inv.oinum}`);
  for (const sup of suppliers) for (const inv of sup.inv ?? []) if (!amended.has(`${String(sup.ctin).trim().toUpperCase()}|${inv.inum}`)) read(sup, inv, ["inum"], ["dt"]);
  for (const sup of docdata.b2ba ?? []) for (const inv of sup.inv ?? []) read(sup, inv, ["inum"], ["dt", "idt"]);
  for (const sup of docdata.cdnr ?? []) for (const nt of sup.nt ?? []) {
    const debit = String(nt.ntty ?? nt.typ ?? "C").toUpperCase().startsWith("D");
    read(sup, nt, ["ntnum", "nt_num"], ["ntdt", "nt_dt", "dt"], debit ? 1 : -1);
  }
  return out;
}

// -------------------------------------------------------------------- matching

export const MATCHED = "matched", AMOUNT_MISMATCH = "amount mismatch", MISSING_IN_2B = "missing in 2B",
  MISSING_IN_BOOKS = "missing in books", WRONG_GSTIN = "wrong GSTIN";
const TOLERANCE = 1, NUMBER_SIMILARITY = 85, GSTIN_SIMILARITY = 80;

export function normalizeNumber(n) {
  return n.toUpperCase().replace(/(?<!\d)0+(?=\d)/g, "").replace(/[^A-Z0-9]/g, "");
}

// Letters and digits OCR confuses. Two invoice numbers that are equal once these are folded together
// are almost certainly the same invoice read twice, so the similar-number pass counts them as close.
const fold = (s) => s.replace(/[OQD]/g, "0").replace(/[IL]/g, "1").replace(/S/g, "5").replace(/B/g, "8").replace(/Z/g, "2");
const numberScore = (a, b) => Math.max(ratio(a, b), ratio(fold(a), fold(b)));

// rapidfuzz's fuzz.ratio: 2 * longest common subsequence / (len a + len b), as a percent
export function ratio(a, b) {
  if (!a.length && !b.length) return 100;
  const dp = Array.from({ length: a.length + 1 }, () => new Uint16Array(b.length + 1));
  for (let i = 1; i <= a.length; i++) for (let j = 1; j <= b.length; j++)
    dp[i][j] = a[i - 1] === b[j - 1] ? dp[i - 1][j - 1] + 1 : Math.max(dp[i - 1][j], dp[i][j - 1]);
  return ((2 * dp[a.length][b.length]) / (a.length + b.length)) * 100;
}

function pair(book, portal, note = "") {
  const diff = r2(book.tax - portal.tax);
  if (Math.abs(diff) <= TOLERANCE) return { classification: MATCHED, book, portal, itcAtRisk: 0, reason: note || "Books and GSTR-2B agree." };
  const reason = `Books show ${rsd(book.tax)} tax, GSTR-2B shows ${rsd(portal.tax)}.`;
  return { classification: AMOUNT_MISMATCH, book, portal, itcAtRisk: Math.max(0, diff), reason: `${note} ${reason}`.trim() };
}
const rsd = (x) => `Rs ${x.toLocaleString("en-US", { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;

export function reconcile(books, portal) {
  const results = [];
  let openBooks = [...books], openPortal = [...portal];

  let still = [];
  for (const b of openBooks) {
    const key = `${b.gstin}|${normalizeNumber(b.number)}`;
    const i = openPortal.findIndex((p) => `${p.gstin}|${normalizeNumber(p.number)}` === key);
    if (i >= 0) results.push(pair(b, openPortal.splice(i, 1)[0])); else still.push(b);
  }
  openBooks = still; still = [];
  for (const b of openBooks) {
    let best = -1, bestScore = 0;
    openPortal.forEach((p, i) => {
      if (p.gstin !== b.gstin) return;
      const score = numberScore(normalizeNumber(b.number), normalizeNumber(p.number));
      if (score > bestScore) { best = i; bestScore = score; }
    });
    if (best >= 0 && bestScore >= NUMBER_SIMILARITY) {
      const p = openPortal.splice(best, 1)[0];
      results.push(pair(b, p, `Invoice number differs: books '${b.number}', GSTR-2B '${p.number}'.`));
    } else still.push(b);
  }
  openBooks = still; still = [];
  for (const b of openBooks) {
    const i = openPortal.findIndex((p) => p.gstin !== b.gstin && ratio(p.gstin, b.gstin) >= GSTIN_SIMILARITY &&
      numberScore(normalizeNumber(b.number), normalizeNumber(p.number)) >= NUMBER_SIMILARITY && Math.abs(p.tax - b.tax) <= TOLERANCE);
    if (i >= 0) {
      const p = openPortal.splice(i, 1)[0];
      results.push({ classification: WRONG_GSTIN, book: b, portal: p, itcAtRisk: b.tax,
        reason: `Books record GSTIN ${b.gstin}, but GSTR-2B has this invoice under ${p.gstin}.` });
    } else still.push(b);
  }
  for (const b of still) results.push({ classification: MISSING_IN_2B, book: b, portal: null, itcAtRisk: b.tax, reason: "The supplier has not reported this invoice in GSTR-2B." });
  for (const p of openPortal) results.push({ classification: MISSING_IN_BOOKS, book: null, portal: p, itcAtRisk: 0,
    reason: `GSTR-2B shows ${rsd(p.tax)} credit for an invoice not in the books.` });
  return results;
}

const SOURCE = "Matching engine (purchase register vs GSTR-2B)";
const SUPPLIER_SHARE_PCT = 25, MATCH_GAP_PCT = 10;
const sum = (a) => a.reduce((s, x) => s + x, 0);
const cap = (s) => s[0].toUpperCase() + s.slice(1);

export function evidenceFromResults(results) {
  const items = [];
  const matched = results.filter((r) => r.classification === MATCHED);
  items.push(`${results.length} invoices compared; ${matched.length} matched.`);
  const byClass = new Map();
  for (const r of results) if (r.classification !== MATCHED) byClass.set(r.classification, [...(byClass.get(r.classification) ?? []), r]);
  for (const [cls, rows] of byClass) {
    if (cls === MISSING_IN_BOOKS) {
      items.push(`${cap(cls)}: ${rows.length} invoice(s) in GSTR-2B carrying ${rs(sum(rows.map((r) => r.portal.tax)))} of credit that the purchase register does not show.`);
    } else {
      items.push(`${cap(cls)}: ${rows.length} invoice(s), ${rs(sum(rows.map((r) => r.itcAtRisk)))} of credit in the books not backed by GSTR-2B (${rows.map((r) => r.book.number).join(", ")}).`);
    }
  }
  const unbacked = sum(results.map((r) => r.itcAtRisk));
  if (unbacked > 0) {
    const bySupplier = new Map();
    for (const r of results) if (r.itcAtRisk > 0) bySupplier.set(r.book.gstin, [...(bySupplier.get(r.book.gstin) ?? []), r]);
    const ranked = [...bySupplier.entries()].sort((a, b) => sum(b[1].map((r) => r.itcAtRisk)) - sum(a[1].map((r) => r.itcAtRisk)));
    for (const [gstin, rows] of ranked) {
      const value = sum(rows.map((r) => r.itcAtRisk)), share = (value / unbacked) * 100;
      if (share > SUPPLIER_SHARE_PCT) items.push(`Supplier ${rows[0].book.name} (${gstin}) is behind ${share.toFixed(0)}% of the unbacked credit: ${rs(value)} across ${rows.length} invoice(s).`);
    }
  }
  return items.map((finding, i) => ({ id: `M${i + 1}`, source: SOURCE, finding }));
}

export function matchFlags(results) {
  const inBooks = sum(results.filter((r) => r.book).map((r) => r.book.tax)), atRisk = sum(results.map((r) => r.itcAtRisk));
  if (inBooks <= 0) return [];
  const p = (atRisk / inBooks) * 100;
  if (p <= MATCH_GAP_PCT) return [];
  return [`The matching engine found ${rs(atRisk)} of the ${rs(inBooks)} credit in the books (${p.toFixed(0)}%) not backed by GSTR-2B (limit ${MATCH_GAP_PCT}%).`];
}

// --------------------------------------------------------------------- OCR text

const B36 = "0123456789ABCDEFGHIJKLMNOPQRSTUVWXYZ";
const GSTIN_RE = /^\d{2}[A-Z]{5}\d{4}[A-Z][1-9A-Z]Z[0-9A-Z]$/;
export function gstinChecksumOk(g) {
  let total = 0;
  for (let i = 0; i < 14; i++) { const p = B36.indexOf(g[i]) * (i % 2 === 0 ? 1 : 2); total += Math.floor(p / 36) + (p % 36); }
  return B36[(36 - (total % 36)) % 36] === g[14];
}
function fixGstin(token) {
  const digit = { O: "0", Q: "0", D: "0", I: "1", L: "1", S: "5", B: "8", Z: "2" };
  const alpha = { 0: "O", 1: "I", 5: "S", 8: "B", 2: "Z" };
  return [...token.toUpperCase()].map((c, i) => {
    if ([0, 1, 7, 8, 9, 10].includes(i) && digit[c]) return digit[c];
    if ([2, 3, 4, 5, 6, 11].includes(i) && alpha[c]) return alpha[c];
    if (i === 13 && "127IL".includes(c)) return "Z"; // the 14th character of a GSTIN is always Z
    return c;
  }).join("");
}
function amountOf(line) {
  const clean = line.replace(/@?\s*\d+(?:\.\d+)?\s*%/g, " ");
  const found = [...clean.matchAll(/(?:₹|rs\.?|inr)?\s*(\d[\d,]*(?:\.\d{1,2})?)/gi)];
  return found.length ? parseMoney(found[found.length - 1][1]) : null;
}
const LABELS = {
  taxable: /taxable\s*(value|amount|amt)|sub\s*-?\s*total|total\s*before\s*tax|assessable/i,
  cgst: /\bcgst/i, sgst: /\b(sgst|utgst)/i, igst: /\bigst/i, cess: /\bcess/i,
  total: /grand\s*total|invoice\s*(total|value|amount)|total\s*(invoice\s*)?(amount|value)|net\s*payable|\btotal\b/i,
};
const DATE_IN_TEXT = /\b(\d{1,2}[-/.]\d{1,2}[-/.]\d{2,4}|\d{4}[-/]\d{1,2}[-/]\d{1,2}|\d{1,2}[- ](?:jan|feb|mar|apr|may|jun|jul|aug|sep|sept|oct|nov|dec)[a-z]*[- ,]*\d{2,4})\b/i;
const MIN_CONFIDENCE = 0.85;

// lines: [{text, confidence 0..1}]
export function extractInvoice(lines, buyerGstin = null, fileName = "scan") {
  const warnings = [], used = [];
  const buyer = buyerGstin ? buyerGstin.trim().toUpperCase() : null;
  const found = [];
  for (const ln of lines) {
    // OCR splits and garbles GSTINs ("24HHHPH8888H 174"), so slide a 15-character window over the
    // letters and digits after the word GSTIN and repair each one before testing its layout.
    const up = ln.text.toUpperCase(), at = up.search(/GST/);
    const run = (at >= 0 ? up.slice(at) : up).replace(/[^A-Z0-9]/g, "");
    for (let i = 0; i + 15 <= run.length; i++) {
      const fixed = fixGstin(run.slice(i, i + 15));
      if (GSTIN_RE.test(fixed) && fixed !== buyer && !found.some((f) => f[0] === fixed)) found.push([fixed, ln.confidence]);
    }
  }
  let gstin = null;
  if (found.length) {
    gstin = found[0][0]; used.push(found[0][1]);
    if (found.length > 1) warnings.push(`Two GSTINs found besides the borrower's (${found[0][0]}, ${found[1][0]}); check which one is the supplier.`);
    if (!gstinChecksumOk(gstin)) warnings.push(`Supplier GSTIN ${gstin} fails the GSTIN check digit: a misread, or not a real GSTIN.`);
  } else warnings.push("No supplier GSTIN found.");

  let number = null;
  for (const ln of lines) {
    const m = ln.text.replace(/N0/g, "No").match(/(?:invoice|inv|bill|tax\s*invoice)\s*(?:no|number|num|#)\b\.?\s*[:\-#]?\s*([A-Z0-9][A-Z0-9/\-]*)/i);
    if (m) { number = m[1].replace(/^[-/]+|[-/]+$/g, ""); used.push(ln.confidence); break; }
  }
  if (!number) warnings.push("No invoice number found.");

  let date = null;
  for (const ln of lines) {
    const m = ln.text.match(DATE_IN_TEXT);
    if (m) { try { date = parseDate(m[1]); used.push(ln.confidence); break; } catch { /* try the next line */ } }
  }
  if (!date) warnings.push("No invoice date found (a full day, month and year is needed).");

  const vals = {};
  for (const [key, re] of Object.entries(LABELS)) {
    const hits = [];
    for (const ln of lines) {
      if (!re.test(ln.text)) continue;
      const a = amountOf(key === "total" ? ln.text : ln.text.split(re).pop());
      if (a !== null) hits.push([a, ln.confidence]);
    }
    if (hits.length) { const h = key === "total" ? hits.reduce((x, y) => (y[0] > x[0] ? y : x)) : hits[0]; vals[key] = h[0]; used.push(h[1]); }
  }
  let taxable = vals.taxable ?? null, total = vals.total ?? null;
  const parts = ["cgst", "sgst", "igst", "cess"].filter((k) => k in vals).map((k) => vals[k]);
  let tax = parts.length ? sum(parts) : null;
  if (tax === null && taxable !== null && total !== null && total >= taxable) { tax = total - taxable; warnings.push("No CGST, SGST or IGST line found; tax taken as total minus taxable value."); }
  if (taxable === null && tax !== null && total !== null) { taxable = total - tax; warnings.push("No taxable value line found; taken as total minus tax."); }
  if (taxable === null) warnings.push("No taxable value found.");
  if (tax === null) warnings.push("No tax amount found.");
  if (taxable !== null && tax !== null && total !== null && Math.abs(taxable + tax - total) > TOLERANCE)
    warnings.push(`Taxable value ${rsd(taxable).slice(3)} + tax ${rsd(tax).slice(3)} is not the total ${rsd(total).slice(3)}: a digit was probably misread.`);
  if ("cgst" in vals && "sgst" in vals && Math.abs(vals.cgst - vals.sgst) > TOLERANCE) warnings.push("CGST and SGST differ; they should be equal on an in-state sale.");
  if (used.length && Math.min(...used) < MIN_CONFIDENCE) warnings.push(`Low OCR confidence (${Math.round(Math.min(...used) * 100)}%) on a line used; check against the scan.`);

  const nameLine = lines.find((ln) => /^\s*(from|supplier|sold\s*by|seller)\b/i.test(ln.text));
  const name = nameLine ? nameLine.text.split(":").pop().trim() : "";
  const invoice = gstin && number && date && taxable !== null && tax !== null
    ? { gstin, name, number, date, taxable: r2(taxable), tax: r2(tax) } : null;
  return { fileName, invoice, warnings, needsReview: invoice === null || warnings.length > 0 };
}

export function describeScans(results) {
  const notes = results.filter((r) => r.needsReview).map((r) => `${r.fileName} (${r.invoice ? "used in matching" : "left out of matching"}): ${r.warnings.join(" ")}`);
  if (results.length) notes.unshift(`${results.length} scanned invoice(s) read by OCR; ${results.filter((r) => r.invoice).length} used in matching.`);
  return notes;
}

// ----------------------------------------------------------------- the question

const escapeText = (s) => String(s).replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;");
const escapeAttr = (s) => escapeText(s).replace(/"/g, "&quot;").replace(/'/g, "&#x27;");
const f1 = (n) => (isInf(n) ? "inf" : n.toFixed(1));

export function buildUserMessage(months, flags, evidence) {
  const rows = viewMonths(months).map((v) =>
    `${v.month.label}: claimed in 3B ${num0(v.month.itcClaimed)}, available in 2B ${num0(v.month.itcAvailable)}, gap ${num0(v.gap)}, ` +
    `output tax ${num0(v.month.outputTax)}, credit covers ${isInf(v.coveragePct) ? "inf" : v.coveragePct.toFixed(0)}% of output tax, purchases ${num0(v.month.purchases)}`).join("\n");
  const patterns = KNOWN_PATTERNS.map((p) => `- ${p.id} (${p.severity}): ${p.name}. ${p.description}`).join("\n");
  const items = evidence.map((e) => `<evidence id="${escapeAttr(e.id)}" source="${escapeAttr(e.source)}">${escapeText(e.finding)}</evidence>`).join("\n");
  return `<figures>\n${rows}\nGap across the period: ${f1(totalGapPct(months))}% of credit backed by GSTR-2B\n</figures>\n\n` +
    `<red_flags>\n${flags.map((f) => "- " + f).join("\n")}\n</red_flags>\n\n<known_patterns>\n${patterns}\n</known_patterns>\n\n<evidence_items>\n${items}\n</evidence_items>`;
}

export function buildPastePrompt(userMessage) {
  const schema = JSON.stringify(OUTPUT_SCHEMA, null, 1);
  return `${SYSTEM_PROMPT}\n\n${userMessage}\n\n${PASTE_INSTRUCTIONS.replace("{schema}", schema)}\n`;
}

// ---------------------------------------------------- Claude's reply, and the checks

export function parseAnswerText(text) {
  const start = text.indexOf("{"), end = text.lastIndexOf("}");
  if (start === -1 || end < start) throw new AgentError("The pasted answer has no JSON object in it. Paste Claude's whole reply.");
  let raw;
  try { raw = JSON.parse(text.slice(start, end + 1)); }
  catch (e) { throw new AgentError(`The pasted answer is not valid JSON (${e.message}). Paste Claude's whole reply, or ask it to reply with JSON only.`); }
  checkShape(raw, OUTPUT_SCHEMA, "answer");
  return raw;
}

function checkShape(value, schema, where) {
  const bad = (msg) => { throw new AgentError(`The pasted answer is malformed: ${msg}`); };
  if (schema.type === "object") {
    if (value === null || typeof value !== "object" || Array.isArray(value)) bad(`${where} should be an object.`);
    for (const key of schema.required) {
      if (!(key in value)) bad(`${where} is missing '${key}'.`);
      checkShape(value[key], schema.properties[key], `${where}.${key}`);
    }
  } else if (schema.type === "array") {
    if (!Array.isArray(value)) bad(`${where} should be a list.`);
    value.forEach((item, i) => checkShape(item, schema.items, `${where}[${i}]`));
  } else if (schema.type === "string") {
    if (typeof value !== "string") bad(`${where} should be text.`);
    if (schema.enum && !schema.enum.includes(value)) bad(`${where} is '${value}', expected one of ${schema.enum.join(", ")}.`);
  }
}

const STATEMENT = "statement", INDEPENDENT = "independent", UNTESTED = "untested";

export function checkAndEnforce(raw, evidence) {
  const known = new Set(evidence.map((e) => e.id));
  const origins = new Map(raw.evidence_origins.map((o) => [o.id, [o.origin, o.why]]));
  const unknownIds = [...origins.keys()].filter((i) => !known.has(i));
  if (unknownIds.length) throw new AgentError(`Answer classifies evidence that does not exist: ${unknownIds.join(", ")}`);
  const unclassified = [...known].filter((i) => !origins.has(i));
  if (unclassified.length) throw new AgentError(`Answer does not classify evidence: ${unclassified.join(", ")}`);
  for (const e of evidence) if (/^M/.test(e.id) && origins.get(e.id)[0] !== INDEPENDENT) origins.set(e.id, [INDEPENDENT, "Produced by the matching engine from GST records."]);
  for (const e of evidence) {
    if (origins.get(e.id)[0] === INDEPENDENT && !INDEPENDENT_SOURCES.some((s) => e.source.toLowerCase().includes(s)))
      origins.set(e.id, [STATEMENT, `Source '${e.source}' is not an outside record; treated as a statement (the model had called it independent: ${origins.get(e.id)[1]})`]);
  }
  const statementIds = new Set([...origins].filter(([, [o]]) => o === STATEMENT).map(([i]) => i));

  const hypotheses = raw.hypotheses.map((h) => {
    const bad = h.evidence_ids.filter((i) => !known.has(i));
    if (bad.length) throw new AgentError(`Hypothesis '${h.id}' cites evidence that does not exist: ${bad.join(", ")}`);
    const k = KNOWN_BY_ID[h.id];
    const hyp = { id: h.id, name: k ? k.name : h.name, severity: k ? k.severity : h.severity, known: !!k,
      expectations: h.expectations, verdict: h.verdict, evidenceIds: [...h.evidence_ids], reasoning: h.reasoning, notes: [] };
    if (hyp.verdict !== UNTESTED && !hyp.evidenceIds.some((i) => !statementIds.has(i))) {
      hyp.notes.push(`Marked ${hyp.verdict} only on statements; changed to untested.`);
      hyp.verdict = UNTESTED;
    }
    return hyp;
  });
  const seen = hypotheses.map((h) => h.id);
  if (new Set(seen).size !== seen.length) throw new AgentError("Answer lists the same hypothesis twice.");
  const skipped = KNOWN_PATTERNS.filter((p) => !seen.includes(p.id)).map((p) => p.id);
  if (skipped.length) throw new AgentError(`Answer skips known patterns: ${skipped.join(", ")}`);

  const questions = new Map();
  const isBorrower = (q) => q.ask.trim().toLowerCase() === "borrower";
  for (const q of [...raw.questions].sort((a, b) => Number(!isBorrower(a)) - Number(!isBorrower(b)))) {
    const who = isBorrower(q) ? "Borrower" : q.ask.trim();
    questions.set(who, [...(questions.get(who) ?? []), q.question]);
  }
  return { origins, hypotheses, nextChecks: raw.next_checks.map((c) => ({ check: c.check, settles: c.settles, why: c.why })), questions };
}

export function rate(hypotheses) {
  const names = (sev, verdict) => hypotheses.filter((h) => h.severity === sev && h.verdict === verdict).map((h) => h.name);
  const seriousSupported = names("serious", "supported");
  if (seriousSupported.length) return { level: "High", reason: `Serious explanation supported by independent evidence: ${seriousSupported.join(", ")}.` };
  const parts = [];
  const seriousUntested = names("serious", UNTESTED), watchSupported = names("watch", "supported");
  if (seriousUntested.length) parts.push(`serious explanations not yet ruled out: ${seriousUntested.join(", ")}`);
  if (watchSupported.length) parts.push(`explanations worth watching are supported: ${watchSupported.join(", ")}`);
  if (parts.length) return { level: "Watch", reason: cap(parts.join("; ")) + "." };
  return { level: "Low", reason: "Every serious explanation is contradicted by independent evidence." };
}
export const NO_RED_FLAGS = { level: "Low", reason: "No red flags in the GST figures." };

// ------------------------------------------------------------------------ report

const cell = (t) => String(t).replace(/\|/g, "\\|").replace(/\n/g, " ");
const pctText = (p) => (isInf(p) ? "n/a" : `${p.toFixed(0)}%`);
const SEV_ORDER = { serious: 0, watch: 1 };
const VERDICT = { supported: "**Supported**", contradicted: "Contradicted", untested: "Not yet tested" };

export function renderReport(name, months, flags, evidence, rating, analysis, scanNotes, answeredBy = null) {
  const out = [`# LedgerLens report: ${name}`, "", "## 1. What looks odd", "",
    "| Month | ITC claimed (3B) | ITC in 2B | Gap | Gap % | Credit / output tax |", "|---|---|---|---|---|---|"];
  for (const v of viewMonths(months)) out.push(`| ${v.month.label} | ${num0(v.month.itcClaimed)} | ${num0(v.month.itcAvailable)} | ${num0(v.gap)} | ${pctText(v.gapPct)} | ${pctText(v.coveragePct)} |`);
  out.push("", `Gap across the period: ${pctText(totalGapPct(months))}.`, "");
  out.push(...(flags.length ? flags.map((f) => `- ${f}`) : ["Nothing looks odd in the GST figures."]), "");

  out.push("## 2. Explanations tested", "");
  if (analysis && answeredBy) out.push(`_Answered by ${answeredBy}. They read the evidence text for known signs, so write findings plainly. Ask Claude for a deeper second opinion._`, "");
  if (analysis) {
    out.push("| Explanation | Severity | Verdict | Evidence | Reasoning |", "|---|---|---|---|---|");
    for (const h of [...analysis.hypotheses].sort((a, b) => (SEV_ORDER[a.severity] ?? 2) - (SEV_ORDER[b.severity] ?? 2))) {
      const nm = h.known ? h.name : `${h.name} (added for this case)`;
      out.push(`| ${cell(nm)} | ${h.severity} | ${VERDICT[h.verdict]} | ${h.evidenceIds.join(", ") || "-"} | ${cell([h.reasoning, ...h.notes.map((n) => `_${n}_`)].join(" "))} |`);
    }
    out.push("", "**What each explanation predicts**", "", ...analysis.hypotheses.map((h) => `- **${h.name}**: ${h.expectations.join("; ")}`), "");
  } else out.push("Not run, because nothing looks odd.", "");

  out.push("**Evidence**", "", "| ID | Source | Origin | Finding |", "|---|---|---|---|");
  for (const e of evidence) {
    let origin = "-";
    if (analysis) { const [kind, why] = analysis.origins.get(e.id); origin = `${kind === STATEMENT ? "Statement" : "Independent"}: ${why}`; }
    out.push(`| ${e.id} | ${cell(e.source)} | ${cell(origin)} | ${cell(e.finding)} |`);
  }
  out.push("", "## 3. Risk rating", "", `**${rating.level}**: ${rating.reason}`, "", "## 4. Next checks", "");
  if (analysis && analysis.nextChecks.length) out.push(...analysis.nextChecks.map((c, i) => `${i + 1}. ${c.check} _Settles: ${c.settles.join(", ")}._ ${c.why}`));
  else out.push("None.");
  out.push("", "## 5. Questions to ask", "");
  if (analysis && analysis.questions.size) for (const [who, qs] of analysis.questions) out.push(`**${who}**`, "", ...qs.map((q, i) => `${i + 1}. ${q}`), "");
  else out.push("None.", "");
  if (scanNotes && scanNotes.length) out.push("## 6. Scanned invoices to check", "", "OCR can misread digits. Compare each of these with the paper before relying on the matching.", "", ...scanNotes.map((n) => `- ${n}`), "");
  return out.join("\n");
}

// ----------------------------------------------------------------- the two steps

/**
 * inputs: { name, figures, evidence, register?, gstr2b?, scans? }
 *   figures, evidence, register: CSV text   gstr2b: JSON text   scans: results of extractInvoice()
 * Returns everything needed to show the red flags, and either the finished result (nothing looked odd)
 * or the question to paste into claude.ai.
 */
export function prepare(inputs) {
  const name = (inputs.name || "").trim() || "Uploaded case";
  if (!inputs.figures) throw new AgentError("figures.csv is needed: the monthly GST figures.");
  if (!inputs.evidence) throw new AgentError("evidence.csv is needed: what is known about the borrower, with its source.");
  const months = loadFigures(inputs.figures);
  let evidence = loadEvidence(inputs.evidence);
  const hasBooks = !!inputs.register || (inputs.scans && inputs.scans.length > 0);
  if (hasBooks && !inputs.gstr2b) throw new AgentError("Give both the purchase register (or scanned invoices) and the GSTR-2B JSON, or neither.");
  if (!hasBooks && inputs.gstr2b) throw new AgentError("Give both the purchase register (or scanned invoices) and the GSTR-2B JSON, or neither.");
  let flags = redFlags(months), scanNotes = [], results = null;
  if (hasBooks) {
    const books = inputs.register ? loadRegister(inputs.register) : [];
    const scans = inputs.scans ?? [];
    books.push(...scans.filter((s) => s.invoice).map((s) => s.invoice));
    scanNotes = describeScans(scans);
    results = reconcile(books, loadGstr2b(inputs.gstr2b));
    evidence = [...evidence, ...evidenceFromResults(results)];
    flags = [...flags, ...matchFlags(results)];
  }
  const prepared = { name, months, flags, evidence, scanNotes, results, message: null, prompt: null, result: null };
  if (!flags.length) {
    const rating = NO_RED_FLAGS;
    prepared.result = { rating, flags, evidence, analysis: null, report: renderReport(name, months, flags, evidence, rating, null, scanNotes) };
  } else {
    prepared.message = buildUserMessage(months, flags, evidence);
    prepared.prompt = buildPastePrompt(prepared.message);
  }
  return prepared;
}

export function finish(prepared, answerText, answeredBy = null) {
  if (!String(answerText ?? "").trim()) throw new AgentError("The pasted answer is empty.");
  const analysis = checkAndEnforce(parseAnswerText(answerText), prepared.evidence);
  const rating = rate(analysis.hypotheses);
  return { rating, flags: prepared.flags, evidence: prepared.evidence, analysis,
    report: renderReport(prepared.name, prepared.months, prepared.flags, prepared.evidence, rating, analysis, prepared.scanNotes, answeredBy) };
}
