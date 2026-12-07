-- Poprawki po audycie (7.12): klucz ponowienia związany z treścią, brak pustych serii, wpisy tylko do własnych suplementów/treningów.
alter table public.trening_glosem_klucze add column if not exists p_date date, add column if not exists odcisk text;

create or replace function public.trening_glosem(p_date date, p_klucz uuid, p_cwiczenia jsonb)
returns uuid language plpgsql security invoker set search_path = public as $$
declare uid uuid := auth.uid(); wid uuid; k record; c jsonb; s jsonb; nr int; ods text := md5(coalesce(p_cwiczenia::text, ''));
begin
  if uid is null then raise exception 'brak zalogowania'; end if;
  if p_date is null or p_klucz is null or p_cwiczenia is null or jsonb_typeof(p_cwiczenia) <> 'array' or jsonb_array_length(p_cwiczenia) = 0 then raise exception 'brak ćwiczeń'; end if;
  perform pg_advisory_xact_lock(hashtext(uid::text || p_date::text));
  select * into k from trening_glosem_klucze where klucz = p_klucz;
  if found then
    if k.p_date is distinct from p_date or k.odcisk is distinct from ods then raise exception 'ten klucz zapisał już inny trening'; end if;
    return k.workout_id;
  end if;
  for c in select * from jsonb_array_elements(p_cwiczenia) loop
    if coalesce(trim(c->>'exercise'), '') = '' or jsonb_typeof(c->'sets') is distinct from 'array' or jsonb_array_length(c->'sets') = 0 then raise exception 'ćwiczenie bez serii'; end if;
  end loop;
  select id into wid from workouts where user_id = uid and date = p_date and kind = 'silownia' and coalesce(status, 'zrobiony') = 'zrobiony' order by created_at desc limit 1;
  if wid is null then insert into workouts (user_id, date, name, kind, status, notes) values (uid, p_date, 'Siłownia', 'silownia', 'zrobiony', 'zapisane głosem') returning id into wid; end if;
  for c in select * from jsonb_array_elements(p_cwiczenia) loop
    select coalesce(max(set_no), 0) into nr from workout_sets where workout_id = wid and exercise = trim(c->>'exercise');
    for s in select * from jsonb_array_elements(c->'sets') loop
      if (s->>'reps') is null or (s->>'reps')::int not between 1 and 200 then raise exception 'złe powtórzenia'; end if;
      nr := nr + 1;
      insert into workout_sets (user_id, workout_id, exercise, set_no, kg, reps, warmup) values (uid, wid, trim(c->>'exercise'), nr, nullif(s->>'kg', '')::numeric, (s->>'reps')::int, false);
    end loop;
  end loop;
  insert into trening_glosem_klucze (klucz, user_id, workout_id, p_date, odcisk) values (p_klucz, uid, wid, p_date, ods);
  return wid;
end $$;
revoke all on function public.trening_glosem(date, uuid, jsonb) from public, anon;
grant execute on function public.trening_glosem(date, uuid, jsonb) to authenticated;

drop policy if exists wlasne on public.suplementy_dziennik;
create policy wlasne on public.suplementy_dziennik for all to authenticated
  using (user_id = (select auth.uid()))
  with check (user_id = (select auth.uid()) and (suplement_id is null or exists (select 1 from public.suplementy s where s.id = suplement_id and s.user_id = (select auth.uid()))));
drop policy if exists wlasne on public.trening_glosem_klucze;
create policy wlasne on public.trening_glosem_klucze for all to authenticated
  using (user_id = (select auth.uid()))
  with check (user_id = (select auth.uid()) and exists (select 1 from public.workouts w where w.id = workout_id and w.user_id = (select auth.uid())));
