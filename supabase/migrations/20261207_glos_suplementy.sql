-- Jedzenie i trening głosem + suplementy (7.12.2026). Wszystko addytywne.

-- 1. Makro w posiłkach (stare wpisy zostają z NULL = „brak danych”, nie zero).
alter table public.meals add column if not exists carbs integer, add column if not exists fat integer;

-- 2. Trening głosem: numer serii unikalny w treningu (wspólna reguła dla zapisu z apki i ręcznego przez Claude).
create unique index if not exists workout_sets_nr_unikalny on public.workout_sets (workout_id, exercise, set_no);

create table if not exists public.trening_glosem_klucze (
  klucz uuid primary key,
  user_id uuid not null default auth.uid() references auth.users(id) on delete cascade,
  workout_id uuid not null references public.workouts(id) on delete cascade,
  created_at timestamptz not null default now()
);
alter table public.trening_glosem_klucze enable row level security;
drop policy if exists wlasne on public.trening_glosem_klucze;
create policy wlasne on public.trening_glosem_klucze for all to authenticated
  using (user_id = (select auth.uid())) with check (user_id = (select auth.uid()));

-- p_cwiczenia: [{"exercise":"Przysiad","sets":[{"kg":100,"reps":10},...]}, ...]
-- Jedna transakcja; blokada na (użytkownik, dzień) – równoległe zapisy idą po kolei; ponowienie z tym samym kluczem nic nie dubluje.
create or replace function public.trening_glosem(p_date date, p_klucz uuid, p_cwiczenia jsonb)
returns uuid language plpgsql security invoker set search_path = public as $$
declare
  uid uuid := auth.uid(); wid uuid; c jsonb; s jsonb; nr int;
begin
  if uid is null then raise exception 'brak zalogowania'; end if;
  if jsonb_typeof(p_cwiczenia) <> 'array' or jsonb_array_length(p_cwiczenia) = 0 then raise exception 'brak ćwiczeń'; end if;
  perform pg_advisory_xact_lock(hashtext(uid::text || p_date::text));
  select workout_id into wid from trening_glosem_klucze where klucz = p_klucz;
  if wid is not null then return wid; end if;
  select id into wid from workouts where user_id = uid and date = p_date and kind = 'silownia' and coalesce(status, 'zrobiony') = 'zrobiony'
    order by created_at desc limit 1;
  if wid is null then
    insert into workouts (user_id, date, name, kind, status, notes) values (uid, p_date, 'Siłownia', 'silownia', 'zrobiony', 'zapisane głosem')
    returning id into wid;
  end if;
  for c in select * from jsonb_array_elements(p_cwiczenia) loop
    if coalesce(trim(c->>'exercise'), '') = '' or jsonb_typeof(c->'sets') <> 'array' then raise exception 'złe ćwiczenie'; end if;
    select coalesce(max(set_no), 0) into nr from workout_sets where workout_id = wid and exercise = trim(c->>'exercise');
    for s in select * from jsonb_array_elements(c->'sets') loop
      if (s->>'reps') is null or (s->>'reps')::int not between 1 and 200 then raise exception 'złe powtórzenia'; end if;
      nr := nr + 1;
      insert into workout_sets (user_id, workout_id, exercise, set_no, kg, reps, warmup)
        values (uid, wid, trim(c->>'exercise'), nr, nullif(s->>'kg', '')::numeric, (s->>'reps')::int, false);
    end loop;
  end loop;
  insert into trening_glosem_klucze (klucz, user_id, workout_id) values (p_klucz, uid, wid);
  return wid;
end $$;
revoke all on function public.trening_glosem(date, uuid, jsonb) from public, anon;
grant execute on function public.trening_glosem(date, uuid, jsonb) to authenticated;

-- 3. Suplementy: karta (fakty ze źródeł) + dziennik (codzienne przyjęcie, ocena dnia, ocena tygodniowa).
create table if not exists public.suplementy (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null default auth.uid() references auth.users(id) on delete cascade,
  nazwa text not null, pora text, po_co text, dowody text, skutki text, uwaga text, obserwuj text,
  zrodla jsonb not null default '[]', aktywny boolean not null default false, od date,
  decyzja text not null default 'czeka' check (decyzja in ('czeka', 'testuje', 'zostaje', 'odstawiam')),
  sort int not null default 0, created_at timestamptz not null default now()
);
create table if not exists public.suplementy_dziennik (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null default auth.uid() references auth.users(id) on delete cascade,
  date date not null,
  suplement_id uuid references public.suplementy(id) on delete cascade, -- NULL = ocena całego dnia
  rodzaj text not null check (rodzaj in ('dzien', 'tydzien')),
  wziety boolean, ocena int check (ocena between 1 and 5),
  dziala text check (dziala in ('tak', 'nie_wiem', 'nie')), skutki text, decyzja text,
  created_at timestamptz not null default now()
);
create unique index if not exists suplementy_dziennik_dzien on public.suplementy_dziennik (user_id, date, coalesce(suplement_id, '00000000-0000-0000-0000-000000000000'::uuid)) where rodzaj = 'dzien';
alter table public.suplementy enable row level security;
alter table public.suplementy_dziennik enable row level security;
drop policy if exists wlasne on public.suplementy;
drop policy if exists wlasne on public.suplementy_dziennik;
create policy wlasne on public.suplementy for all to authenticated using (user_id = (select auth.uid())) with check (user_id = (select auth.uid()));
create policy wlasne on public.suplementy_dziennik for all to authenticated using (user_id = (select auth.uid())) with check (user_id = (select auth.uid()));
