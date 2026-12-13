-- ═══════════════════════════════════════════════════════════════════════════
-- 019_huvudbok.sql — verifikationer som går att lita på
--
-- VAD SOM SAKNADES
-- Nordbok har underlag (kvitton, fakturor, banktransaktioner) men ingen
-- bokföring. Momsen räknades direkt ur underlagen; SIE-filen byggde fram
-- verifikationer i minnet varje gång den skrevs och kastade dem sedan. En
-- verifikation som inte finns kvar har inget nummer, inget registreringsdatum
-- och ingen historik — och det är just de sakerna bokföringslagen kräver.
--
-- VAD LAGEN KRÄVER, OCH VAR DET HAMNAR NEDAN
--   BFL 5 kap. 6 §   varje affärshändelse har en verifikation
--                    → studio_verifikationer, en rad per händelse
--   BFL 5 kap. 7 §   när den sammanställdes, när händelsen inträffade, vad den
--                    avser, belopp, motpart, och vilket underlag
--                    → registrerad_at, datum, text, rader, motpart, kalla/kalla_id
--   BFL 5 kap. 5 §   rättelse ska visa vad som rättats, när och av vem — inget
--                    får suddas ut
--                    → raderna kan aldrig ändras eller tas bort. Fel rättas med
--                      makulera_verifikation(): en ny verifikation med omvända
--                      belopp, som pekar på den den upphäver.
--   BFL 5 kap. 4 §   löpande nummer i obruten följd
--                    → nummer tilldelas i databasen, i samma transaktion som
--                      verifikationen skrivs; misslyckas något får numret
--                      aldrig någon annan verifikation
--   BFL 7 kap. 2 §   bevaras till och med det sjunde året efter räkenskapsåret
--                    → user_id är ON DELETE RESTRICT. Den som raderar sitt konto
--                      raderar inte sin bokföring. (Övriga tabeller har cascade.)
--
-- BELOPP I HELA ÖREN
-- Första tabellen i projektet som gör så. bigint, aldrig numeric/flyttal.
-- Debet positivt, kredit negativt; varje verifikation summerar till noll.
--
-- MOMSRUTA PÅ RADEN
-- En rad som berör momsdeklarationen bär sitt rutnummer. Deklarationen blir då
-- en summa per ruta (moms_rutor() nedan), och samma bokföring som SIE-filen
-- visar är den som deklareras. lib/bokforing.js sätter rutorna.
--
-- SKRIVVÄGEN
-- Det finns ingen insert-, update- eller delete-policy. Enda vägen in är
-- bokfor() och makulera_verifikation(), som kontrollerar balans, konton,
-- rutor och momsperioder. En revisor med delad åtkomst (migration 006) kan läsa.
--
-- Kör i Supabase -> SQL Editor. Går att köra om.
-- ═══════════════════════════════════════════════════════════════════════════

-- ── Nummerserier ─────────────────────────────────────────────────────────────
create table if not exists public.studio_ver_serier (
  user_id       uuid not null references auth.users(id) on delete restrict,
  serie         text not null,
  rakenskapsar  int  not null,
  senaste       int  not null default 0,
  primary key (user_id, serie, rakenskapsar)
);

-- ── Verifikationer ───────────────────────────────────────────────────────────
create table if not exists public.studio_verifikationer (
  id                 uuid primary key default gen_random_uuid(),
  user_id            uuid not null references auth.users(id) on delete restrict,
  serie              text not null default 'A',
  rakenskapsar       int  not null,
  nummer             int  not null,

  datum              date not null,          -- affärshändelsen; kontantmetoden: betaldagen
  text               text not null check (btrim(text) <> ''),
  motpart            text,

  kalla              text not null check (kalla in ('kvitto','faktura','bank','manuell','makulering')),
  kalla_id           uuid,                   -- studio_receipts.id / studio_invoices.id / studio_bank_tx.id

  makulerar          uuid references public.studio_verifikationer(id) on delete restrict,
  skal               text,                   -- varför, på en makulering

  idempotens         text not null,          -- 'kvitto:<id>' — samma underlag bokförs aldrig två gånger
  fingeravtryck      text,                   -- innehållet när det bokfördes; lib/bokforing.js
  efterregistrerad   boolean not null default false,  -- bokförd i en redan deklarerad momsperiod, öppet

  registrerad_at     timestamptz not null default now(),
  registrerad_av     uuid,

  unique (user_id, serie, rakenskapsar, nummer),
  unique (user_id, idempotens),
  check (rakenskapsar = extract(year from datum)::int),
  check ((kalla = 'makulering') = (makulerar is not null))
);

-- En verifikation upphävs en gång.
create unique index if not exists uq_ver_makulerar
  on public.studio_verifikationer (makulerar) where makulerar is not null;
create index if not exists ix_ver_datum
  on public.studio_verifikationer (user_id, datum);
create index if not exists ix_ver_kalla
  on public.studio_verifikationer (user_id, kalla, kalla_id);

comment on table public.studio_verifikationer is
  'Huvudboken. Oföränderlig. Räkenskapsinformation enligt BFL — bevaras till och med det sjunde året efter räkenskapsåret.';

-- ── Rader ────────────────────────────────────────────────────────────────────
create table if not exists public.studio_verifikation_rader (
  id               bigint generated always as identity primary key,
  verifikation_id  uuid not null references public.studio_verifikationer(id) on delete restrict,
  user_id          uuid not null references auth.users(id) on delete restrict,
  rad              smallint not null,
  konto            text not null check (konto ~ '^[1-8][0-9]{3}$'),
  belopp_ore       bigint not null check (belopp_ore <> 0),   -- debet +, kredit −
  ruta             smallint check (ruta is null or ruta in
                     (5,6,7,8,10,11,12,20,21,22,23,24,30,31,32,35,36,37,38,39,40,41,42,48,50,60,61,62)),
  unique (verifikation_id, rad)
);
create index if not exists ix_rader_ver   on public.studio_verifikation_rader (verifikation_id);
create index if not exists ix_rader_konto on public.studio_verifikation_rader (user_id, konto);
create index if not exists ix_rader_ruta  on public.studio_verifikation_rader (user_id, ruta) where ruta is not null;

-- ── Oföränderligt ────────────────────────────────────────────────────────────
-- RLS nekar redan update och delete eftersom ingen policy tillåter det. Triggern
-- gäller även service-nyckeln och säger dessutom varför, i stället för "0 rows".
create or replace function public.studio_huvudbok_orubblig()
returns trigger
language plpgsql
as $$
begin
  raise exception 'Bokförda verifikationer ändras inte och tas inte bort (BFL 5 kap. 5 §). Använd makulera_verifikation() och bokför rätt i stället.'
    using errcode = 'check_violation';
end;
$$;

drop trigger if exists trg_ver_orubblig on public.studio_verifikationer;
create trigger trg_ver_orubblig
  before update or delete on public.studio_verifikationer
  for each row execute function public.studio_huvudbok_orubblig();

drop trigger if exists trg_rader_orubblig on public.studio_verifikation_rader;
create trigger trg_rader_orubblig
  before update or delete on public.studio_verifikation_rader
  for each row execute function public.studio_huvudbok_orubblig();

-- Antalet ökar bara med en ny rad, och nummerserien går inte att skruva tillbaka.
create or replace function public.studio_ver_serier_framat()
returns trigger
language plpgsql
as $$
begin
  if tg_op = 'DELETE' or new.senaste < old.senaste then
    raise exception 'En nummerserie går bara framåt.' using errcode = 'check_violation';
  end if;
  return new;
end;
$$;

drop trigger if exists trg_ver_serier_framat on public.studio_ver_serier;
create trigger trg_ver_serier_framat
  before update or delete on public.studio_ver_serier
  for each row execute function public.studio_ver_serier_framat();

-- ── Varje verifikation balanserar — kontrollerat när transaktionen avslutas ─
-- bokfor() kontrollerar redan. Den här fångar även den som skriver direkt med
-- service-nyckeln: en obalanserad verifikation kan inte committas, punkt.
-- Security definer: kontrollen ska se alla rader i verifikationen oavsett vem som
-- skriver. Körd som anroparen skulle RLS kunna dölja raderna, och då räknas en
-- balanserad verifikation som tom.
create or replace function public.studio_ver_balans()
returns trigger
language plpgsql
security definer
set search_path = public, pg_temp
as $$
declare
  v_sum   bigint;
  v_antal int;
begin
  select coalesce(sum(belopp_ore), 0), count(*) into v_sum, v_antal
    from public.studio_verifikation_rader where verifikation_id = new.verifikation_id;
  if v_sum <> 0 then
    raise exception 'Verifikationen balanserar inte: debet och kredit skiljer % öre.', v_sum
      using errcode = 'check_violation';
  end if;
  if v_antal < 2 then
    raise exception 'En verifikation behöver minst två rader.' using errcode = 'check_violation';
  end if;
  return null;
end;
$$;

drop trigger if exists trg_ver_balans on public.studio_verifikation_rader;
create constraint trigger trg_ver_balans
  after insert on public.studio_verifikation_rader
  deferrable initially deferred
  for each row execute function public.studio_ver_balans();

-- ── Läsrätt: ägaren, och en revisor med aktiv delad åtkomst ──────────────────
alter table public.studio_verifikationer     enable row level security;
alter table public.studio_verifikation_rader enable row level security;
alter table public.studio_ver_serier         enable row level security;

drop policy if exists ver_las on public.studio_verifikationer;
create policy ver_las on public.studio_verifikationer
  for select using (public.can_read(user_id));

drop policy if exists rader_las on public.studio_verifikation_rader;
create policy rader_las on public.studio_verifikation_rader
  for select using (public.can_read(user_id));

drop policy if exists serier_las on public.studio_ver_serier;
create policy serier_las on public.studio_ver_serier
  for select using (auth.uid() = user_id);

-- ── Vem anropar ──────────────────────────────────────────────────────────────
-- En inloggad användare bokför i sin egen bok. Service-nyckeln (scripts/bokfor.mjs)
-- har ingen auth.uid() och måste säga vems bok den skriver i — och får inget
-- annat än just det.
create or replace function public.studio_bokforare(p_user uuid)
returns uuid
language plpgsql
stable
set search_path = public, pg_temp
as $$
declare
  v uuid := auth.uid();
begin
  if v is not null then
    if p_user is not null and p_user <> v then
      raise exception 'Du kan bara bokföra i din egen bok.';
    end if;
    return v;
  end if;
  if coalesce(auth.role(), '') = 'service_role' and p_user is not null then
    return p_user;
  end if;
  raise exception 'not authenticated';
end;
$$;

-- ── Deklarerad period ────────────────────────────────────────────────────────
create or replace function public.studio_lamnad_period(p_user uuid, p_datum date)
returns text
language sql
stable
set search_path = public, pg_temp
as $$
  select period_key from public.studio_moms_perioder
   where user_id = p_user and p_datum between period_start and period_end
   limit 1;
$$;

-- ── Bokför ───────────────────────────────────────────────────────────────────
-- p_ver: { datum, text, motpart, kalla, kalla_id, idempotens, fingeravtryck,
--          serie?, rader: [{ konto, ore, ruta? }, ...] }
--
-- Samma idempotens två gånger skapar ingenting nytt; svaret säger då om innehållet
-- fortfarande stämmer (samma fingeravtryck) eller om underlaget ändrats sedan dess.
--
-- p_efterregistrering: bokför trots att momsperioden redan är deklarerad. Bara för
-- kvitton och fakturor som borde ha bokförts redan då — det första inläsandet av
-- historiken. Verifikationen märks, så att det syns.
create or replace function public.bokfor(
  p_ver               jsonb,
  p_user              uuid    default null,
  p_efterregistrering boolean default false
)
returns jsonb
language plpgsql
security definer
set search_path = public, pg_temp
as $$
declare
  v_user    uuid := public.studio_bokforare(p_user);
  v_datum   date;
  v_serie   text := coalesce(nullif(btrim(p_ver->>'serie'), ''), 'A');
  v_kalla   text := p_ver->>'kalla';
  v_idem    text := nullif(btrim(p_ver->>'idempotens'), '');
  v_ar      int;
  v_nr      int;
  v_id      uuid;
  v_fanns   public.studio_verifikationer%rowtype;
  v_rad     jsonb;
  v_i       int := 0;
  v_sum     bigint := 0;
  v_ore     bigint;
  v_ruta    smallint;
  v_moms    boolean := false;
  v_period  text;
begin
  if v_idem is null then raise exception 'idempotens saknas.'; end if;
  if v_kalla is null or v_kalla = 'makulering' then
    raise exception 'Ogiltig källa: %. Makulering görs med makulera_verifikation().', coalesce(v_kalla, 'null');
  end if;

  select * into v_fanns from public.studio_verifikationer where user_id = v_user and idempotens = v_idem;
  if found then
    return jsonb_build_object('id', v_fanns.id, 'serie', v_fanns.serie, 'nummer', v_fanns.nummer,
      'ny', false, 'andrad', v_fanns.fingeravtryck is distinct from (p_ver->>'fingeravtryck'));
  end if;

  begin
    v_datum := (p_ver->>'datum')::date;
  exception when others then
    raise exception 'Ogiltigt datum: %', p_ver->>'datum';
  end;
  if v_datum is null then raise exception 'Datum saknas.'; end if;

  if jsonb_typeof(p_ver->'rader') <> 'array' or jsonb_array_length(p_ver->'rader') < 2 then
    raise exception 'En verifikation behöver minst två rader.';
  end if;

  for v_rad in select * from jsonb_array_elements(p_ver->'rader') loop
    if (v_rad->>'ore') !~ '^-?[0-9]+$' then
      raise exception 'Belopp ska vara hela ören, inte %.', v_rad->>'ore';
    end if;
    v_ore := (v_rad->>'ore')::bigint;
    v_sum := v_sum + v_ore;
    if (v_rad->>'ruta') is not null then v_moms := true; end if;
  end loop;
  if v_sum <> 0 then
    raise exception 'Verifikationen balanserar inte: % öre i differens.', v_sum;
  end if;

  if v_moms then
    v_period := public.studio_lamnad_period(v_user, v_datum);
    if v_period is not null and not p_efterregistrering then
      raise exception 'Momsperioden % är redan deklarerad. Bokför rättelsen i en öppen period, eller rätta deklarationen hos Skatteverket.', v_period;
    end if;
  end if;
  if p_efterregistrering and v_kalla not in ('kvitto', 'faktura') then
    raise exception 'Efterregistrering gäller bara kvitton och fakturor.';
  end if;

  v_ar := extract(year from v_datum)::int;
  insert into public.studio_ver_serier (user_id, serie, rakenskapsar, senaste)
    values (v_user, v_serie, v_ar, 1)
  on conflict (user_id, serie, rakenskapsar)
    do update set senaste = studio_ver_serier.senaste + 1
  returning senaste into v_nr;

  insert into public.studio_verifikationer (
    user_id, serie, rakenskapsar, nummer, datum, text, motpart, kalla, kalla_id,
    idempotens, fingeravtryck, efterregistrerad, registrerad_av
  ) values (
    v_user, v_serie, v_ar, v_nr, v_datum, btrim(p_ver->>'text'), nullif(btrim(p_ver->>'motpart'), ''),
    v_kalla, nullif(p_ver->>'kalla_id', '')::uuid,
    v_idem, p_ver->>'fingeravtryck', p_efterregistrering and v_period is not null, v_user
  ) returning id into v_id;

  for v_rad in select * from jsonb_array_elements(p_ver->'rader') loop
    v_i := v_i + 1;
    v_ruta := nullif(v_rad->>'ruta', '')::smallint;
    insert into public.studio_verifikation_rader (verifikation_id, user_id, rad, konto, belopp_ore, ruta)
      values (v_id, v_user, v_i, v_rad->>'konto', (v_rad->>'ore')::bigint, v_ruta);
  end loop;

  return jsonb_build_object('id', v_id, 'serie', v_serie, 'nummer', v_nr, 'ny', true, 'andrad', false);
end;
$$;

revoke all on function public.bokfor(jsonb, uuid, boolean) from public;
grant execute on function public.bokfor(jsonb, uuid, boolean) to authenticated, service_role;

-- ── Makulera ─────────────────────────────────────────────────────────────────
-- Upphäver en verifikation med en ny, med varje belopp omvänt. Originalet står
-- kvar oförändrat; makuleringen pekar på det och säger varför. Därefter bokförs
-- det rätta som en vanlig verifikation (med en ny idempotens).
--
-- Datumet är dagens om inget annat anges. Ligger originalet i en deklarerad
-- momsperiod påverkar makuleringen den period den daterats i — och då är det
-- deklarationen hos Skatteverket som ska rättas för den gamla perioden.
create or replace function public.makulera_verifikation(
  p_id    uuid,
  p_skal  text,
  p_datum date default null,
  p_user  uuid default null
)
returns jsonb
language plpgsql
security definer
set search_path = public, pg_temp
as $$
declare
  v_user  uuid := public.studio_bokforare(p_user);
  v_orig  public.studio_verifikationer%rowtype;
  v_datum date := coalesce(p_datum, current_date);
  v_ar    int;
  v_nr    int;
  v_id    uuid;
  v_moms  boolean;
  v_period text;
begin
  if p_skal is null or btrim(p_skal) = '' then
    raise exception 'En makulering måste ange varför.';
  end if;

  select * into v_orig from public.studio_verifikationer where id = p_id and user_id = v_user;
  if not found then raise exception 'Verifikationen hittades inte.'; end if;
  if v_orig.kalla = 'makulering' then raise exception 'En makulering makuleras inte. Bokför om det ursprungliga i stället.'; end if;
  if exists (select 1 from public.studio_verifikationer where makulerar = p_id) then
    raise exception 'Verifikation % är redan makulerad.', v_orig.serie || v_orig.nummer;
  end if;
  if v_datum < v_orig.datum then
    raise exception 'En makulering kan inte dateras före det den upphäver.';
  end if;

  select exists (select 1 from public.studio_verifikation_rader where verifikation_id = p_id and ruta is not null) into v_moms;
  if v_moms then
    v_period := public.studio_lamnad_period(v_user, v_datum);
    if v_period is not null then
      raise exception 'Momsperioden % är redan deklarerad. Datera makuleringen i en öppen period.', v_period;
    end if;
  end if;

  v_ar := extract(year from v_datum)::int;
  insert into public.studio_ver_serier (user_id, serie, rakenskapsar, senaste)
    values (v_user, v_orig.serie, v_ar, 1)
  on conflict (user_id, serie, rakenskapsar)
    do update set senaste = studio_ver_serier.senaste + 1
  returning senaste into v_nr;

  insert into public.studio_verifikationer (
    user_id, serie, rakenskapsar, nummer, datum, text, motpart, kalla, kalla_id,
    makulerar, skal, idempotens, registrerad_av
  ) values (
    v_user, v_orig.serie, v_ar, v_nr, v_datum,
    'Makulering av ' || v_orig.serie || v_orig.nummer || ': ' || v_orig.text,
    v_orig.motpart, 'makulering', v_orig.kalla_id,
    p_id, btrim(p_skal), 'makulering:' || p_id::text, v_user
  ) returning id into v_id;

  insert into public.studio_verifikation_rader (verifikation_id, user_id, rad, konto, belopp_ore, ruta)
    select v_id, v_user, rad, konto, -belopp_ore, ruta
      from public.studio_verifikation_rader where verifikation_id = p_id order by rad;

  return jsonb_build_object('id', v_id, 'serie', v_orig.serie, 'nummer', v_nr);
end;
$$;

revoke all on function public.makulera_verifikation(uuid, text, date, uuid) from public;
grant execute on function public.makulera_verifikation(uuid, text, date, uuid) to authenticated, service_role;

-- ── Momsdeklarationen ur huvudboken ──────────────────────────────────────────
-- Rutor på kreditsidan (försäljning, utgående moms) redovisas som minus
-- radsumman. Security invoker: RLS avgör vems bok som läses, precis som för
-- en vanlig select — en revisor med åtkomst får ägarens rutor, ingen annan.
create or replace function public.moms_rutor(p_owner uuid, p_from date, p_to date)
returns table (ruta smallint, belopp_ore bigint)
language sql
stable
security invoker
set search_path = public, pg_temp
as $$
  select r.ruta,
         sum(case when r.ruta in (5,6,7,8,10,11,12,30,31,32,35,36,37,38,39,40,41,42,60,61,62)
                  then -r.belopp_ore else r.belopp_ore end)::bigint
    from public.studio_verifikation_rader r
    join public.studio_verifikationer v on v.id = r.verifikation_id
   where v.user_id = p_owner
     and v.datum between p_from and p_to
     and r.ruta is not null
   group by r.ruta
   order by r.ruta;
$$;

grant execute on function public.moms_rutor(uuid, date, date) to authenticated;
