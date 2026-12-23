"""Writes the sample cases that need no Claude: clean figures, and a register and GSTR-2B whose gaps stay under
the 10% line, so the agent rates them Low at once. Everything is made up (names, GSTINs, amounts).
Run from the repo root:  python tools/make_instant_samples.py
Then check them:         node tools/check_samples.mjs
"""
import csv
import json
from pathlib import Path

OUT = Path("site/samples/agent")
# One made-up borrower GSTIN per case: the site saves cases by GSTIN, so a shared one mixes the companies together.
BUYERS = {
    "steady_manufacturer": "24DDDCD1201D1Z1",
    "small_gap_follow_ups": "24MMMCM1202M1Z2",
    "credit_notes_and_amendments": "24TTTCT1203T1Z3",
    "interstate_trader": "24KKKCK1204K1Z4",
    "seasonal_retailer": "24JJJCJ1205J1Z5",
}


def gst(inv_tax, interstate):
    return ({"igst": inv_tax, "cgst": 0, "sgst": 0} if interstate
            else {"igst": 0, "cgst": inv_tax / 2, "sgst": inv_tax / 2})


def build(case, suppliers, invoices, credit_notes=(), figures=None, evidence=None, rate=0.18):
    """invoices: (supplier, number, day, taxable, kind, extra) where kind is ok, miss2b, amt, gstin_typo or amend."""
    reg, b2b, b2ba, cdnr = [], {}, {}, {}
    claimed = 0.0
    for sup, num, day, taxable, kind, extra in invoices:
        name, g, inter = suppliers[sup]
        tax = round(taxable * rate)
        claimed += tax
        books_g = g
        if kind == "gstin_typo":
            books_g = g[:-3] + ("X" if g[-3] != "X" else "Y") + g[-2:]
        reg.append([name, books_g, num, f"2026-03-{day:02d}", taxable, tax])
        dt = f"{day:02d}-03-2026"
        row = lambda n, t, x: {"inum": n, "dt": dt, "val": t + x, "txval": t, **gst(x, inter), "itcavl": "Y"}
        if kind == "miss2b":
            continue
        if kind == "amt":
            b2b.setdefault(sup, []).append(row(num, taxable, tax - extra))
        elif kind == "amend":
            b2b.setdefault(sup, []).append(row(num, taxable - 5000, round((taxable - 5000) * rate)))  # the superseded original
            amended = row(num, taxable, tax); amended["oinum"] = num; amended["oidt"] = dt
            b2ba.setdefault(sup, []).append(amended)
        else:
            b2b.setdefault(sup, []).append(row(num, taxable, tax))
    for sup, num, day, taxable in credit_notes:
        name, g, inter = suppliers[sup]
        tax = round(taxable * rate)
        cdnr.setdefault(sup, []).append({"ntnum": num, "ntdt": f"{day:02d}-03-2026", "ntty": "C", "val": taxable + tax, "txval": taxable, **gst(tax, inter), "itcavl": "Y"})

    def group(d, key):
        return [{"ctin": suppliers[s][1], "trdnm": suppliers[s][0], key: docs} for s, docs in d.items()]
    docdata = {"b2b": group(b2b, "inv")}
    if b2ba: docdata["b2ba"] = group(b2ba, "inv")
    if cdnr: docdata["cdnr"] = group(cdnr, "nt")
    d = OUT / case
    d.mkdir(parents=True, exist_ok=True)
    with open(d / "purchase_register.csv", "w", newline="", encoding="utf-8") as f:
        w = csv.writer(f); w.writerow(["supplier_name", "gstin", "invoice_no", "invoice_date", "taxable_value", "tax_amount"]); w.writerows(reg)
    (d / "gstr2b.json").write_text(json.dumps({"data": {"gstin": BUYERS[case], "rtnprd": "032026", "docdata": docdata}}, indent=1), encoding="utf-8")
    fig = [(m, *vals) for m, vals in zip(["2025-10", "2025-11", "2025-12", "2026-01", "2026-02", "2026-03"], figures(claimed))]
    with open(d / "figures.csv", "w", newline="", encoding="utf-8") as f:
        w = csv.writer(f); w.writerow(["month", "itc_claimed_3b", "itc_available_2b", "output_tax", "purchases"]); w.writerows(fig)
    with open(d / "evidence.csv", "w", newline="", encoding="utf-8") as f:
        w = csv.writer(f); w.writerow(["id", "source", "finding"]); w.writerows(evidence)
    return claimed


def steady(c):  # six months of calm figures that end on this month's claim
    base = [0.92, 0.95, 0.94, 0.97, 0.96, 1.0]
    return [(round(c * b), round(c * b * 0.99), round(c * b * 1.42), round(c * b / 0.18 * 1.0)) for b in base]


def festival(c):  # the claim and the purchases rise together into the festival month
    base = [0.62, 0.78, 1.1, 0.9, 0.84, 0.88]
    return [(round(c * b / 0.88), round(c * b / 0.88 * 0.985), round(c * b / 0.88 * 1.38), round(c * b / 0.88 / 0.18)) for b in base]


S = {  # name, gstin, interstate
    "a": ("Mehta Packaging Works", "24MMMPM1101M1Z1", False), "b": ("Zaveri Fasteners", "24ZZZPZ2202Z1Z2", False),
    "c": ("Kothari Industrial Gases", "24KKKPK3303K1Z3", False), "d": ("Patel Tool Room", "24PPPPP4404P1Z4", False),
    "e": ("Desai Lubricants", "24DDDPD5505D1Z5", False), "f": ("Rathod Steel Centre", "24RRRPR6606R1Z6", False),
}
EV_GOOD = lambda who: [
    ("E1", "owner's statement", "The owner says purchases are steady and every supplier is paid within 30 days."),
    ("E2", "GST portal filing history", f"All of {who}'s main suppliers filed GSTR-1 on time in every month from October 2025 to March 2026."),
    ("E3", "bank statements", "Supplier payments match purchase volumes and go to the same registered accounts every month."),
]

# 1. every invoice matches
build("steady_manufacturer", S, [
    ("a", "MP-1101", 2, 420000, "ok", 0), ("a", "MP-1109", 11, 380000, "ok", 0), ("b", "ZF-0412", 3, 265000, "ok", 0),
    ("b", "ZF-0430", 19, 310000, "ok", 0), ("c", "KG-221", 5, 148000, "ok", 0), ("c", "KG-236", 22, 152000, "ok", 0),
    ("d", "PT-77", 8, 95000, "ok", 0), ("d", "PT-81", 24, 118000, "ok", 0), ("e", "DL-905", 10, 72000, "ok", 0),
    ("e", "DL-918", 26, 68000, "ok", 0), ("f", "RS-3301", 6, 540000, "ok", 0), ("f", "RS-3322", 20, 610000, "ok", 0),
], figures=steady, evidence=EV_GOOD("the borrower"))

# 2. a few small gaps, so three supplier emails are worth sending
build("small_gap_follow_ups", S, [
    ("a", "MP-2201", 2, 420000, "ok", 0), ("a", "MP-2209", 11, 90000, "miss2b", 0), ("b", "ZF-0512", 3, 265000, "ok", 0),
    ("b", "ZF-0530", 19, 310000, "amt", 4500), ("c", "KG-321", 5, 148000, "ok", 0), ("c", "KG-336", 22, 152000, "ok", 0),
    ("d", "PT-87", 8, 95000, "gstin_typo", 0), ("d", "PT-91", 24, 118000, "ok", 0), ("e", "DL-1005", 10, 72000, "ok", 0),
    ("e", "DL-1018", 26, 68000, "ok", 0), ("f", "RS-4401", 6, 540000, "ok", 0), ("f", "RS-4422", 20, 610000, "ok", 0),
    ("f", "RS-4430", 27, 330000, "ok", 0), ("a", "MP-2230", 28, 260000, "ok", 0),
], figures=steady, evidence=[
    ("E1", "accountant's note", "The accountant says one supplier invoice was entered a day before the supplier filed, and one GSTIN was keyed wrongly."),
    ("E2", "GST portal filing history", "All suppliers filed GSTR-1 for March 2026 by the due date except Mehta Packaging Works, which filed 4 days late."),
    ("E3", "bank statements", "Supplier payments match purchase volumes and go to the same registered accounts every month."),
])

# 3. a credit note, a debit note and an amended invoice in GSTR-2B
build("credit_notes_and_amendments", S, [
    ("a", "MP-3301", 2, 420000, "ok", 0), ("a", "MP-3309", 11, 380000, "amend", 0), ("b", "ZF-0612", 3, 265000, "ok", 0),
    ("b", "ZF-0630", 19, 310000, "ok", 0), ("c", "KG-421", 5, 148000, "ok", 0), ("d", "PT-97", 8, 95000, "ok", 0),
    ("d", "PT-101", 24, 118000, "miss2b", 0), ("e", "DL-1105", 10, 72000, "ok", 0), ("f", "RS-5501", 6, 540000, "ok", 0),
    ("f", "RS-5522", 20, 610000, "ok", 0),
], credit_notes=[("b", "ZF-CN-09", 15, 24000), ("f", "RS-CN-14", 23, 60000)], figures=steady, evidence=[
    ("E1", "owner's statement", "The owner says two suppliers issued credit notes for returned goods, and one invoice was corrected by the supplier."),
    ("E2", "GST portal GSTR-2B", "GSTR-2B for March 2026 lists two credit notes and an amended invoice, MP-3309, from three suppliers."),
    ("E3", "bank statements", "Refunds for the returned goods were received from both suppliers in April 2026."),
])

# 4. IGST purchases from other states, one GSTIN keyed wrongly
INTER = {"a": ("Bombay Bearings Co", "27BBBPB1111B1Z1", True), "b": ("Chennai Castings", "33CCCPC2222C1Z2", True),
         "c": ("Delhi Hardware Mart", "07DDDPD3333D1Z3", True), "d": ("Pune Gaskets", "27PPPPP4444P1Z4", True)}
build("interstate_trader", INTER, [
    ("a", "BB-8101", 3, 510000, "ok", 0), ("a", "BB-8120", 17, 480000, "ok", 0), ("b", "CC-4410", 5, 365000, "ok", 0),
    ("b", "CC-4432", 21, 340000, "ok", 0), ("c", "DH-612", 8, 122000, "gstin_typo", 0), ("c", "DH-640", 25, 139000, "ok", 0),
    ("d", "PG-3301", 10, 88000, "ok", 0), ("d", "PG-3318", 27, 95000, "amt", 3000),
], figures=steady, evidence=[
    ("E1", "owner's statement", "The owner says most purchases come from Mumbai and Chennai and are paid within 30 days."),
    ("E2", "GST portal filing history", "All four suppliers filed GSTR-1 on time every month from October 2025 to March 2026."),
    ("E3", "e-way bill portal", "E-way bills exist for every interstate invoice above Rs 50000, with matching vehicle numbers and dates."),
])

# 5. a festival spike in purchases and credit together
build("seasonal_retailer", S, [
    ("a", "MP-4401", 1, 910000, "ok", 0), ("a", "MP-4415", 9, 880000, "ok", 0), ("b", "ZF-0712", 4, 640000, "ok", 0),
    ("b", "ZF-0730", 16, 700000, "ok", 0), ("c", "KG-521", 6, 310000, "ok", 0), ("d", "PT-111", 12, 275000, "ok", 0),
    ("e", "DL-1205", 14, 190000, "ok", 0), ("f", "RS-6601", 18, 820000, "ok", 0), ("f", "RS-6622", 26, 760000, "ok", 0),
], figures=festival, evidence=[
    ("E1", "owner's statement", "The owner says stock was built up ahead of the festival season, as in every year."),
    ("E2", "GST portal filing history", "All suppliers filed GSTR-1 on time every month from October 2025 to March 2026."),
    ("E3", "bank statements", "Purchases and sales both rise ahead of the festival and fall back afterwards, matching last year's pattern."),
])

# the sample list: the cases that need no Claude come first
man = json.loads((OUT / "manifest.json").read_text(encoding="utf-8"))
man = [m for m in man if m["id"] not in {"steady_manufacturer", "small_gap_follow_ups", "credit_notes_and_amendments", "interstate_trader", "seasonal_retailer"}]
new = [
    ("steady_manufacturer", "steady_manufacturer: every invoice matches (Low)"),
    ("small_gap_follow_ups", "small_gap_follow_ups: a few small gaps and supplier emails to send (Low)"),
    ("credit_notes_and_amendments", "credit_notes_and_amendments: credit notes and an amended invoice (Low)"),
    ("interstate_trader", "interstate_trader: IGST purchases and one wrong GSTIN (Low)"),
    ("seasonal_retailer", "seasonal_retailer: a festival spike that is not a red flag (Low)"),
]
entries = [{"id": i, "label": l, "figures": "figures.csv", "evidence": "evidence.csv", "register": "purchase_register.csv", "gstr2b": "gstr2b.json", "instant": True} for i, l in new]
clean = [m for m in man if m["id"] == "clean"]
rest = [m for m in man if m["id"] != "clean"]
for m in rest:
    m.pop("instant", None)
    if m["id"] == "timing_gap":
        m["label"] = "timing_gap: suppliers filed late, gap closes (Watch, serious causes still to rule out)"
(OUT / "manifest.json").write_text(json.dumps(clean + entries + rest, indent=1, ensure_ascii=False) + "\n", encoding="utf-8")
print("wrote", [i for i, _ in new])
