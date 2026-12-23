-- One row per supplier GSTIN for each borrower. The table was created without this, so saving with
-- on_conflict=borrower_id,gstin failed with Postgres error 42P10.
-- Run once in Supabase: SQL Editor -> New query -> paste -> Run. The site works without it; it guards against duplicates.
-- If it reports duplicate keys, nothing was changed: merge the duplicate suppliers first, then run it again.

alter table public.suppliers
  add constraint suppliers_borrower_id_gstin_key unique (borrower_id, gstin);
