-- 018_bankkoppling.sql — open-banking connections (Enable Banking).
--
-- One row per bank session the user has approved. The session id is the only
-- secret stored; it is useless without the app's private key, which lives in
-- Vercel's environment and never in the database.

create table if not exists public.studio_bank_connections (
  id             uuid primary key default gen_random_uuid(),
  user_id        uuid not null references auth.users(id) on delete cascade,
  provider       text not null default 'enablebanking',
  aspsp_name     text not null,            -- 'Revolut'
  aspsp_country  text not null,            -- 'SE' / 'LT'
  psu_type       text not null default 'personal',
  session_id     text,                     -- Enable Banking session; null until the callback
  state          uuid not null default gen_random_uuid(),   -- CSRF token for the redirect
  valid_until    timestamptz,              -- consent expiry (max 180 days); user must re-approve after
  accounts       jsonb default '[]'::jsonb, -- [{uid,name,iban,currency}]
  last_sync_at   timestamptz,
  last_error     text,
  created_at     timestamptz default now()
);
create index if not exists idx_bank_conn_user on public.studio_bank_connections(user_id);
alter table public.studio_bank_connections enable row level security;
drop policy if exists own_bank_conn on public.studio_bank_connections;
create policy own_bank_conn on public.studio_bank_connections
  for all using (auth.uid() = user_id) with check (auth.uid() = user_id);

-- Where a bank line came from, so a re-sync never doubles it and the UI can
-- say "Revolut Pro · synkad 14.02".
alter table public.studio_bank_tx add column if not exists external_id text;
alter table public.studio_bank_tx add column if not exists account_uid text;
-- Fullt (ej partiellt) index: ON CONFLICT i bank-syncen kan inte träffa ett
-- partiellt index. NULL-rader från CSV/PDF-import krockar aldrig med varandra.
create unique index if not exists studio_bank_tx_external
  on public.studio_bank_tx (user_id, account_uid, external_id);
