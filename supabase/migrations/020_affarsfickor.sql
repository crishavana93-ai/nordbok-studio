-- 019: affärsfickor — vilka bankkonton/fickor som tillhör firman.
-- Banksyncen tar in alla fickor; bokföringens mått ska bara räkna företagets.
alter table public.studio_settings
  add column if not exists business_account_uids jsonb not null default '[]'::jsonb;
