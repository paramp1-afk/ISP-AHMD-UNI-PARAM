// Spot the fake, opened from the button in the corner: two invoices, ten seconds, five rounds. The genuine ones are sample invoices that match the sample
// GSTR-2B; each fake is forged from one of them. The real agent code (js/agent.js) checks both in every round.
import * as agent from "../js/agent.js";
const FILES = ["../samples/purchase_register_navrang_nov2026.csv", "../samples/GSTR2B_24AAFFN4410C1ZY_112026.json"];
const SECONDS = 10;
const calm = matchMedia("(prefers-reduced-motion: reduce)").matches;
const rs = (n) => "₹" + n.toLocaleString("en-IN", { minimumFractionDigits: n % 1 ? 2 : 0, maximumFractionDigits: 2 });
const pick = (a) => a[Math.floor(Math.random() * a.length)];
const el = (tag, cls, text) => { const n = document.createElement(tag); if (cls) n.className = cls; if (text != null) n.textContent = text; return n; };

let data;
const load = () => (data ??= (async () => {
  const [csv, json] = await Promise.all(FILES.map(async (f) => { const r = await fetch(new URL(f, import.meta.url)); if (!r.ok) throw new Error(f); return r.text(); }));
  const books = agent.loadRegister(csv), portal = agent.loadGstr2b(json);
  const good = new Set(agent.reconcile(books, portal).filter((r) => r.classification === agent.MATCHED).map((r) => r.book.gstin + r.book.number));
  const rows = agent.parseCsv(csv).slice(1).map((c) => ({ gstin: c[0], name: c[1], number: c[2], date: c[3], taxable: +c[4], igst: +c[5], cgst: +c[6], sgst: +c[7], total: +c[8] }))
    .filter((r) => !r.igst && good.has(r.gstin + r.number));
  return { books, portal, rows };
})().catch((e) => { data = null; throw e; }));

// what the agent says about an invoice's own fields, and about its place in GSTR-2B
const doubts = (v) => agent.extractInvoice([`GSTIN: ${v.gstin}`, `Invoice No: ${v.number}`, `Date: ${v.date}`, `Taxable value ${v.taxable}`, `CGST ${v.cgst}`, `SGST ${v.sgst}`, `Total ${v.total}`].map((text) => ({ text, confidence: 1 }))).warnings;
const unreported = (v, d) => {
  const own = d.books.some((b) => b.gstin === v.gstin && b.number === v.number);
  const extra = { gstin: v.gstin, name: v.name, number: v.number, date: agent.parseDate(v.date), taxable: v.taxable, tax: v.cgst + v.sgst };
  return agent.reconcile(own ? d.books : [...d.books, extra], d.portal).some((r) => r.classification === agent.MISSING_IN_2B && r.book.number === v.number);
};
const catches = (v, d) => doubts(v).length > 0 || unreported(v, d);

const ROUNDS = [
  { bad: "gstin", why: (f) => `The GSTIN starts with “${f.gstin.slice(0, 2)}”. A real one always starts with two numbers, the state code. Gujarat is 24.`,
    forge: (r) => ({ ...r, gstin: pick([..."ACEGHKMNPRTVWX"]) + r.gstin.slice(1) }) },
  { bad: "date", why: (f) => `There is no ${f.date.slice(0, 2)} November. The month has only 30 days.`,
    forge: (r) => ({ ...r, date: r.date.replace(/^\d\d/, "31") }) },
  { bad: "tax", why: () => "CGST and SGST are different. On a sale within one state, they are always equal.",
    forge: (r) => { const d = Math.max(90, Math.round(r.cgst * 0.12)); return { ...r, cgst: r.cgst + d, sgst: r.sgst - d }; } },
  { bad: "gstin", same: true, why: () => "One digit of the GSTIN was changed. Every GSTIN ends in a check digit, and this one no longer fits.",
    forge: (r) => { const i = 7 + Math.floor(Math.random() * 4), c = (Number(r.gstin[i]) + 1 + Math.floor(Math.random() * 8)) % 10; return { ...r, gstin: r.gstin.slice(0, i) + c + r.gstin.slice(i + 1) }; } },
  { bad: "number", same: true, why: () => "On paper, nothing is wrong. But the supplier never reported this invoice, so it is missing from GSTR-2B.",
    forge: (r) => ({ ...r, number: r.number.replace(/\d+$/, () => String(500 + Math.floor(Math.random() * 100))) }) },
];

function deal(k, d) {
  for (let t = 0; t < 200; t++) {
    const real = pick(d.rows), base = pick(d.rows.filter((r) => r !== real && (r.gstin === real.gstin) === !!ROUNDS[k].same));
    const fake = base && ROUNDS[k].forge(base);
    if (fake && catches(fake, d) && !catches(real, d)) return { real, fake };
  }
  throw new Error("no fair pair");
}

const FIELDS = [["gstin", "GSTIN", (v) => v.gstin], ["number", "Invoice no.", (v) => v.number], ["date", "Date", (v) => v.date], ["taxable", "Taxable value", (v) => rs(v.taxable)],
  ["tax", "CGST", (v) => rs(v.cgst)], ["tax", "SGST", (v) => rs(v.sgst)], ["total", "Total", (v) => rs(v.total)]];

let frame = 0, timer = 0;
const halt = () => { cancelAnimationFrame(frame); clearTimeout(timer); };
function start() {
  const box = el("dialog", "spot"), opener = el("button", "spot__open", "Spot the fake"), shut = el("button", "spot__close", "×");
  opener.type = shut.type = "button"; opener.setAttribute("aria-haspopup", "dialog"); shut.setAttribute("aria-label", "Close the game");
  box.setAttribute("aria-labelledby", "spot-h");
  const wrap = el("div", "spot__in"), head = el("div", "spot__head"), h = el("h2", "display", "Spot the fake"), lead = el("p", "lead", "Two invoices. Ten seconds. One is a fake.");
  h.id = "spot-h"; head.append(h, lead);
  const bar = el("div", "spot__bar"), dots = el("div", "spot__dots"), clock = el("div", "spot__clock"), sand = el("i"), secs = el("span", "spot__secs");
  clock.append(sand); bar.append(dots, clock, secs);
  const table = el("div", "spot__table"), foot = el("div", "spot__foot"), say = el("div", "spot__say"), acts = el("div", "spot__acts");
  say.setAttribute("aria-live", "polite"); foot.append(say, acts);
  wrap.append(shut, head, bar, table, foot); box.append(wrap); document.body.append(opener, box);
  opener.addEventListener("click", () => { intro(); box.showModal(); acts.firstChild.focus({ preventScroll: true }); });
  shut.addEventListener("click", () => box.close());
  box.addEventListener("click", (e) => { if (e.target === box) box.close(); }); // a click outside the panel
  box.addEventListener("close", () => { run++; halt(); opener.focus({ preventScroll: true }); });

  let run = 0, d, round = 0, wins = [], caught = 0;
  const action = (text, act) => { const b = el("button", "go spot__go", text); b.type = "button"; b.addEventListener("click", act); acts.replaceChildren(b); return b; };
  const tell = (title, text, extra, tone = "") => { say.replaceChildren(el("p", `spot__title ${tone}`.trim(), title), el("p", "", text)); if (extra) say.append(el("p", "spot__agent", extra)); };
  const marks = () => { dots.replaceChildren(...ROUNDS.map((_, i) => el("i", i < wins.length ? (wins[i] ? "is-won" : "is-lost") : i === round && d ? "is-now" : ""))); dots.setAttribute("role", "img"); dots.setAttribute("aria-label", `${wins.filter(Boolean).length} caught, ${wins.length} of ${ROUNDS.length} played`); };
  const backs = () => table.replaceChildren(...[0, 1].map(() => { const c = el("div", "spot__card spot__card--back"), i = el("img"); i.src = "../img/logo.svg"; i.alt = ""; c.append(i); return c; }));
  const time = (left) => { sand.style.transform = `scaleX(${left / SECONDS})`; secs.textContent = `${Math.ceil(left)}s`; clock.classList.toggle("is-low", left <= 3); };

  function intro() { round = 0; wins = []; d = null; backs(); marks(); time(SECONDS); tell("Can you beat it?", "Five rounds. Each fake is harder to see than the last."); action("Start", begin); }
  async function begin() {
    const mine = run;
    try { d = await load(); } catch (e) { console.error("spot:", e); tell("Could not load the invoices", "Check the connection and try again."); return; }
    if (mine !== run) return; // closed while loading
    round = 0; wins = []; caught = 0; play();
  }
  function play() {
    const { real, fake } = deal(round, d), pair = Math.random() < 0.5 ? [real, fake] : [fake, real], t0 = performance.now();
    box.scrollTop = 0; // on phones the button sits below the cards
    marks(); acts.replaceChildren(); tell(`Round ${round + 1} of ${ROUNDS.length}`, "Tap the fake.");
    let done = false;
    const cards = pair.map((v, i) => {
      const c = el("button", "spot__card"); c.type = "button"; c.setAttribute("aria-label", `Invoice ${i + 1}: ${v.name}. ${FIELDS.map(([, l, f]) => `${l} ${f(v)}`).join(", ")}`);
      c.append(el("span", "spot__name", v.name));
      for (const [key, label, f] of FIELDS) { const r = el("span", `spot__row${key === "total" ? " spot__row--total" : ""}`); r.dataset.key = key; r.append(el("small", "", label), el("b", "", f(v))); c.append(r); }
      c.addEventListener("click", () => finish(v)); return c;
    });
    table.replaceChildren(...cards); cards[0].focus({ preventScroll: true });
    const tick = (now) => { const left = Math.max(0, SECONDS - (now - t0) / 1000); time(left); if (left > 0) frame = requestAnimationFrame(tick); };
    halt(); frame = requestAnimationFrame(tick); timer = setTimeout(() => finish(null), SECONDS * 1000);
    function finish(choice) {
      if (done) return; done = true; halt(); if (!choice) time(0);
      const won = choice === fake, took = ((performance.now() - t0) / 1000).toFixed(1), agentGot = catches(fake, d) && !catches(real, d);
      wins.push(won); caught += agentGot; marks();
      cards.forEach((c, i) => { const isFake = pair[i] === fake; c.disabled = true; c.classList.add(isFake ? "is-fake" : "is-real"); c.append(el("span", "spot__stamp", isFake ? "Fake" : "Genuine"));
        if (isFake) c.querySelectorAll(`[data-key="${ROUNDS[round].bad}"]`).forEach((r) => r.classList.add("is-bad")); });
      tell(won ? `Caught in ${took}s` : choice ? "That one was genuine" : "Time’s up", ROUNDS[round].why(fake), agentGot ? (won ? "LedgerLens caught it too." : "LedgerLens caught it.") : "LedgerLens missed it.", won ? "is-won" : "is-lost");
      const last = round === ROUNDS.length - 1;
      action(last ? "See your score" : "Next round", () => { round++; last ? score() : play(); }).focus({ preventScroll: true });
      foot.scrollIntoView({ block: "nearest", behavior: calm ? "instant" : "smooth" });
    }
  }
  function score() {
    const n = wins.filter(Boolean).length, all = ROUNDS.length;
    backs(); marks(); time(SECONDS);
    tell(`You caught ${n} of ${all}`, n === all ? "A perfect score. On the last one, the paper gave you nothing to go on." : "The last fake can’t be seen on paper at all. It only shows when you check the GST records.", `LedgerLens caught ${caught === all ? `all ${all}` : `${caught} of ${all}`}.`, n >= all / 2 ? "is-won" : "is-lost");
    action("Play again", begin).focus({ preventScroll: true });
  }
}
start();
