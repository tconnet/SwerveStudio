-- PROTOTYPE ONLY. Disposable. Applied by hand to the owner's development project
-- (inltgbnnccsinqvyygnr) and nowhere else. Deliberately not in supabase/migrations, so db push
-- never carries it anywhere.
--
-- Exactly one table: no foreign keys, no constraints, no normalization. title_id is text so a
-- forced-ingest GUID with a suffix (…-1) can be stored at all.
create table if not exists public.prototype_pipeline_state (
  title_id text,
  payload jsonb,
  updated_at timestamptz default now()
);

-- Access control, not a constraint: like every other public table here, only the service key
-- (which bypasses RLS) can read or write it. No policies.
alter table public.prototype_pipeline_state enable row level security;

-- This project grants service_role only SELECT on new tables by default
-- (20261203210211_grant_app_read_access); writes are granted per table, as in
-- 20261204174248_api_write_access. Run each statement separately: the CLI takes one per call.
grant insert, update, delete on public.prototype_pipeline_state to service_role;

-- Second-loop allowance (2026-12-09), the only schema addition: one unique key on title_id, which an
-- idempotent upsert needs. Applied by hand to inltgbnnccsinqvyygnr, one statement per call.
create unique index prototype_pipeline_state_title_id_key on public.prototype_pipeline_state (title_id);

-- Teardown: drop table if exists public.prototype_pipeline_state;
