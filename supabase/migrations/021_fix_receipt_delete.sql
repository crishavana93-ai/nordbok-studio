-- 021: Fix silent delete-block on studio_receipts.
-- reject_locked_receipt returned NEW on DELETE; NEW is NULL in a DELETE trigger,
-- so every delete was silently skipped (0 rows), locked or not.
-- A BEFORE DELETE trigger must return OLD to let the delete proceed.
create or replace function public.reject_locked_receipt()
returns trigger
language plpgsql
as $$
begin
  if OLD.locked_at is not null then
    if TG_OP = 'DELETE' then
      raise exception 'Kvittot ingår i en inlämnad momsdeklaration (låst %) och kan inte tas bort.', OLD.locked_at;
    end if;
    if NEW.locked_at is not null then
      raise exception 'Kvittot ingår i en inlämnad momsdeklaration (låst %) och kan inte ändras. Gör en omprövning i stället.', OLD.locked_at;
    end if;
  end if;
  if TG_OP = 'DELETE' then
    return OLD;
  end if;
  return NEW;
end $$;
