-- Fixes: "permission denied for table analysis_runs" (Postgres error 42501: the signed-in role has no GRANT on the table).
-- Run once in Supabase: SQL Editor -> New query -> paste -> Run.
-- Grants only open the tables to signed-in users. Row-level security is not changed here, so keep your existing policies.

grant usage on schema public to authenticated;
grant select, insert, update, delete on
  public.borrowers, public.suppliers, public.invoices, public.gstr2b_invoices,
  public.invoice_matches, public.monthly_figures, public.evidence, public.analysis_runs
to authenticated;
grant usage, select on all sequences in schema public to authenticated;
