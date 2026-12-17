-- 022_dubbletter.sql — samma köp, två underlag.
--
-- Anthropic skickar både en faktura och ett kvitto för EN dragning. Hash-kontrollen
-- i 004 ser dem som två olika filer, eftersom de ÄR två olika filer, och båda blev
-- egna rader i granskningskön. Bokförs båda dras kostnaden två gånger.
--
-- Raden får inte bara raderas. Sedan 2024-07-01 får papperskvittot kastas när det
-- digitaliserats, vilket gör den lagrade FILEN till det primära underlaget (se 004).
-- Raderas raden blir filen kvar i storage utan att något pekar på den — borttappad
-- i praktiken, och med den bevisningen för kostnaden.
--
-- Därför pekas dubbletten i stället på originalet. Båda filerna finns kvar med sina
-- hashar, kön visar en rad, bokföringen räknar en kostnad, och går det fel syns det
-- och kan backas med en uppdatering i stället för en återställning.

-- Vad underlaget själv säger om vilken transaktion det hör till. Utan dessa går
-- två underlag inte att binda ihop annat än på belopp och datum, och det räcker
-- inte: två likadana köp samma dag förekommer (se lib/dubblett.js).
alter table public.studio_receipts
  add column if not exists document_kind       text,
  add column if not exists document_number     text,
  add column if not exists references_document text,
  add column if not exists service_period      text;

alter table public.studio_receipts
  add column if not exists duplicate_of uuid
    references public.studio_receipts(id) on delete set null;

comment on column public.studio_receipts.duplicate_of is
  'Satt när raden är ett annat underlag för samma köp som raden den pekar på. Filen bevaras som underlag; raden visas inte i kön och bokförs aldrig.';

create index if not exists idx_receipts_duplicate_of
  on public.studio_receipts (duplicate_of) where duplicate_of is not null;

-- En dubblett kan inte själv vara original: annars kan en kedja dölja originalet.
create or replace function public.reject_duplicate_chain()
returns trigger language plpgsql as $$
begin
  if NEW.duplicate_of is not null then
    if NEW.duplicate_of = NEW.id then
      raise exception 'Ett kvitto kan inte vara dubblett av sig självt.';
    end if;
    if exists (select 1 from public.studio_receipts p
               where p.id = NEW.duplicate_of and p.duplicate_of is not null) then
      raise exception 'Originalet är självt markerat som dubblett — peka på det ursprungliga underlaget i stället.';
    end if;
  end if;
  return NEW;
end $$;

drop trigger if exists trg_duplicate_chain on public.studio_receipts;
create trigger trg_duplicate_chain
  before insert or update of duplicate_of on public.studio_receipts
  for each row execute function public.reject_duplicate_chain();
