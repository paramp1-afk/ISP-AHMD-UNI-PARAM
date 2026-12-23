// Run: node tools/test_backend.mjs
// Checks how suppliers and credit notes are saved, using a small in-memory stand-in for the Supabase client.
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { loadGstr2b } from "../site/js/agent.js";

globalThis.document = { querySelector: () => null }; // auth.js looks for the sign-in slot when it loads
const { saveSuppliers, storedAmounts } = await import("../site/js/backend.js");

function fake(rows = [], insertError = null) {
  const calls = [];
  const client = { from: () => ({
    select: () => ({ eq: async (_c, b) => { calls.push("select"); return { data: rows.filter((r) => r.borrower_id === b).map((r) => ({ ...r })), error: null }; } }),
    insert: async (add) => { calls.push("insert"); if (insertError) return { error: insertError }; for (const r of add) rows.push({ id: `s${rows.length + 1}`, ...r }); return { error: null }; },
    update: (v) => ({ eq: async (_c, id) => { calls.push("update"); Object.assign(rows.find((r) => r.id === id), v); return { error: null }; } }),
  }) };
  return { client, rows, calls };
}
const row = (gstin, supplier_name, borrower_id = "b1") => ({ borrower_id, gstin, supplier_name });

const f = fake([{ id: "s1", ...row("G1", "Other borrower's", "b2") }]);
assert.equal((await saveSuppliers(f.client, "b1", [row("G1", "One"), row("G2", "Two")])).length, 2);
f.calls.length = 0;
assert.equal((await saveSuppliers(f.client, "b1", [row("G1", "One"), row("G2", "Two")])).length, 2);
assert.deepEqual(f.calls, ["select"], "a second run writes nothing");
await saveSuppliers(f.client, "b1", [row("G1", "One Ltd"), row("G3", "Three")]);
assert.equal(f.rows.filter((r) => r.borrower_id === "b1").length, 3);
assert.equal(f.rows.find((r) => r.borrower_id === "b1" && r.gstin === "G1").supplier_name, "One Ltd");
assert.equal(f.rows[0].supplier_name, "Other borrower's");
await saveSuppliers(fake([], { code: "23505", message: "duplicate" }).client, "b1", [row("G1", "One")]);
await assert.rejects(saveSuppliers(fake([], { code: "42501", message: "denied" }).client, "b1", [row("G1", "One")]), /Suppliers could not be saved: denied/);

assert.deepEqual(storedAmounts({ taxable: 100, tax: 18 }), { taxable_value: 100, tax_amount: 18, metadata: {} });
for (const sample of ["credit_notes_and_amendments", "agro_mixed_signals"]) {
  const docs = loadGstr2b(readFileSync(new URL(`../site/samples/agent/${sample}/gstr2b.json`, import.meta.url), "utf8"));
  assert.ok(docs.some((d) => d.tax < 0), `${sample} has a credit note`);
  for (const d of docs) {
    const s = storedAmounts(d, { a: 1 });
    assert.ok(s.tax_amount >= 0 && s.taxable_value >= 0 && s.metadata.a === 1);
    assert.equal(s.metadata.document_type, d.tax < 0 ? "credit_note" : undefined);
    if (d.tax < 0) assert.equal(s.metadata.signed_tax_amount, d.tax);
  }
}
console.log("supplier and credit note saving: all checks passed");
