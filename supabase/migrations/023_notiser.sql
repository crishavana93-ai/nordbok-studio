-- 023_notiser.sql — en notis skickas en gång, aldrig igen.
--
-- Hela poängen med nedräkningen är att den hörs. En notis som upprepas varje
-- morgon tills deadlinen passerar hörs inte alls — den blir brus man sveper bort,
-- och nästa gång det är allvar sveper man bort den också.
--
-- Varje notis har därför en nyckel: "moms:2026-Q4:fore:14" är deklarationen för
-- Q4 vid fjorton dagar kvar. Unikt index per användare och nyckel gör ett andra
-- utskick omöjligt, även om cronen råkar köra två gånger samma dag.

create table if not exists public.studio_notiser (
  id        uuid primary key default gen_random_uuid(),
  user_id   uuid not null references auth.users(id) on delete cascade,
  nyckel    text not null,
  kanal     text not null default 'webpush',
  skickad   timestamptz not null default now(),
  titel     text,
  text      text
);

create unique index if not exists studio_notiser_unik
  on public.studio_notiser (user_id, nyckel, kanal);

create index if not exists studio_notiser_skickad
  on public.studio_notiser (user_id, skickad desc);

alter table public.studio_notiser enable row level security;

drop policy if exists egna_notiser on public.studio_notiser;
create policy egna_notiser on public.studio_notiser
  for all using (auth.uid() = user_id) with check (auth.uid() = user_id);
