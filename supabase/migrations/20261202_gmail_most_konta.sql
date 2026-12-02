-- Most Gmail na wiele kont (2.12.2026, decyzja Michała: zimne maile z osobnego darmowego konta,
-- żeby blokada nie dotknęła frycz.wideo, przez które idą rozmowy z klientami).
-- Research: zespol/research/limity-gmail-2026-12.md (repo zespol).
--
-- Konto = wiersz gmail_most_stan (konto, rola). Rola 'glowne' = frycz.wideo (wszystko jak dotąd),
-- rola 'wysylka' = konto tylko do zimnych maili maszyny (dane->>'zrodlo' = 'zagr_maszyna').
-- Dopóki nie ma wiersza 'wysylka', działa dokładnie jak przed zmianą (wszystko przez frycz.wideo).
-- Dodanie konta do wysyłki (po założeniu go przez Michała):
--   insert into gmail_most_stan (id, konto, rola, wysylka_dozwolona_do)
--   values (2, '<adres>', 'wysylka', array['mfryczu@gmail.com']);   -- najpierw tryb próbny
-- Gdy wiersz 'wysylka' istnieje, maile maszyny NIGDY nie idą przez frycz.wideo (czekają na swoje konto).
-- Stare wywołania (bez p_konto) działają – p_konto ma domyślnie frycz.wideo.

begin;

-- 1) Tabela: wiele wierszy, konto i rola.
alter table public.gmail_most_stan drop constraint if exists gmail_most_stan_id_check;
alter table public.gmail_most_stan alter column id drop default;
alter table public.gmail_most_stan add column if not exists konto text;
alter table public.gmail_most_stan add column if not exists rola text not null default 'glowne';
update public.gmail_most_stan set konto = 'frycz.wideo@gmail.com', rola = 'glowne' where id = 1 and konto is null;
alter table public.gmail_most_stan alter column konto set not null;
do $$ begin
  if not exists (select 1 from pg_constraint where conname = 'gmail_most_stan_konto_key') then
    alter table public.gmail_most_stan add constraint gmail_most_stan_konto_key unique (konto);
  end if;
  if not exists (select 1 from pg_constraint where conname = 'gmail_most_stan_rola_check') then
    alter table public.gmail_most_stan add constraint gmail_most_stan_rola_check check (rola in ('glowne', 'wysylka'));
  end if;
end $$;
create unique index if not exists gmail_most_stan_jedna_rola on public.gmail_most_stan (rola);

-- 2) Które konto wykonuje akcję. Kolejność: jawne dane.konto → konto, które dostało maila (archiwizacja)
--    albo prowadzi wątek (odpowiedź) → mail maszyny i jest konto 'wysylka' → frycz.wideo.
create or replace function public.gmail_most_konto_akcji(p_typ text, p_dane jsonb)
returns text language plpgsql stable security definer set search_path = public as $$
declare v text; v_glowne text; v_wysylka text;
begin
  select konto into v_glowne from gmail_most_stan where rola = 'glowne';
  select konto into v_wysylka from gmail_most_stan where rola = 'wysylka';
  if coalesce(p_dane->>'konto', '') <> '' then return lower(p_dane->>'konto'); end if;
  if v_wysylka is null then return v_glowne; end if;   -- jedno konto: jak przed zmianą

  if p_typ = 'gmail_archiwizuj' and coalesce(p_dane->>'gmail_id', '') <> '' then
    select dane->>'konto' into v from automaty_zdarzenia
     where typ = 'mail_przyszedl' and dane->>'gmail_id' = p_dane->>'gmail_id' order by id desc limit 1;
    return coalesce(v, v_glowne);
  end if;

  if p_typ = 'gmail_wyslij' and coalesce(p_dane->>'watek_id', '') <> '' then
    select wynik->>'most_konto' into v from automaty_akcje
     where typ = 'gmail_wyslij' and wynik->>'watek_id' = p_dane->>'watek_id' and wynik ? 'most_konto'
     order by id desc limit 1;
    if v is null then
      select dane->>'konto' into v from automaty_zdarzenia
       where typ = 'mail_przyszedl' and dane->>'watek_id' = p_dane->>'watek_id' order by id desc limit 1;
    end if;
    if v is not null then return v; end if;
  end if;

  if p_typ = 'gmail_wyslij' and p_dane->>'zrodlo' = 'zagr_maszyna' then return v_wysylka; end if;
  return v_glowne;
end $$;

-- 3) Przypięcie klienta OAuth skryptu – osobno dla każdego konta. Nieznane konto = odmowa.
drop function if exists public.gmail_most_aud(text);
create or replace function public.gmail_most_aud(p_aud text, p_konto text default 'frycz.wideo@gmail.com')
returns boolean language plpgsql security definer set search_path = public as $$
declare v text;
begin
  update gmail_most_stan set aud = coalesce(aud, p_aud) where konto = lower(p_konto) returning aud into v;
  return v is not null and v = p_aud;
end $$;

drop function if exists public.gmail_most_blad(text);
create or replace function public.gmail_most_blad(p_blad text, p_konto text default 'frycz.wideo@gmail.com')
returns void language sql security definer set search_path = public as $$
  update gmail_most_stan set ostatni_blad = left(p_blad, 2000), zaktualizowano = now() where konto = lower(p_konto);
$$;

-- 4) Nowe maile → mail_przyszedl z polem konto.
drop function if exists public.gmail_most_maile(jsonb);
create or replace function public.gmail_most_maile(p_maile jsonb, p_konto text default 'frycz.wideo@gmail.com')
returns int language plpgsql security definer set search_path = public as $$
declare
  m jsonb; n int := 0; v_od text; v_konto text := lower(p_konto);
begin
  for m in select value from jsonb_array_elements(coalesce(p_maile, '[]'::jsonb)) loop
    continue when coalesce(m->>'gmail_id', '') = '';
    perform pg_advisory_xact_lock(hashtext('gmail_most:' || (m->>'gmail_id')));
    continue when exists (select 1 from automaty_zdarzenia
                           where typ = 'mail_przyszedl' and dane->>'gmail_id' = m->>'gmail_id');
    v_od := lower(coalesce(m->>'od', ''));
    insert into automaty_zdarzenia (typ, zrodlo, dane) values ('mail_przyszedl', 'gmail', jsonb_build_object(
      'gmail_id',  m->>'gmail_id',
      'watek_id',  m->>'watek_id',
      'od',        v_od,
      'od_nazwa',  m->>'od_nazwa',
      'od_domena', nullif(split_part(v_od, '@', 2), ''),
      'do',        m->>'do',
      'temat',     m->>'temat',
      'tresc',     left(coalesce(m->>'tresc', ''), 20000),
      'data',      m->>'data',
      'etykiety',  coalesce(m->'etykiety', '[]'::jsonb),
      'konto',     v_konto));
    n := n + 1;
  end loop;
  update gmail_most_stan set ostatni_kontakt = now(), ostatnie_nowe = n, alarm_wyslany = null,
         zaktualizowano = now() where konto = v_konto;
  return n;
end $$;

-- 5) Akcje do wykonania – tylko te, które należą do wołającego konta.
--    Tryb próbny (wysylka_dozwolona_do) liczony per konto; reszta jak w wersji z 27.11.
drop function if exists public.gmail_most_akcje(int);
create or replace function public.gmail_most_akcje(p_limit int default 10, p_konto text default 'frycz.wideo@gmail.com')
returns jsonb language plpgsql security definer set search_path = public as $$
declare
  a record; v_dozw text[]; v_out jsonb := '[]'::jsonb; v_konto text := lower(p_konto);
begin
  for a in select id from automaty_akcje
            where typ = 'gmail_archiwizuj' and stan = 'w_toku'
              and (wynik->>'most_pobral')::timestamptz < now() - interval '15 minutes'
            for update skip locked loop
    update automaty_akcje set stan = 'czeka' where id = a.id;
  end loop;
  for a in select id, wynik from automaty_akcje
            where typ = 'gmail_wyslij' and stan = 'w_toku'
              and (wynik->>'most_pobral')::timestamptz < now() - interval '60 minutes'
            for update skip locked loop
    perform automaty_akcja_wynik(a.id, 'blad', jsonb_build_object(
      'blad', 'Most nie potwierdził wysyłki w 60 min – sprawdź „Wysłane” w Gmailu '
              || coalesce(a.wynik->>'most_konto', 'frycz.wideo@gmail.com') || '; nie ponawiam.'));
  end loop;

  select wysylka_dozwolona_do into v_dozw from gmail_most_stan where konto = v_konto;
  if not found then return v_out; end if;

  for a in select id, typ, dane from automaty_akcje
            where stan = 'czeka' and typ in ('gmail_wyslij', 'gmail_archiwizuj')
              and not (typ = 'gmail_wyslij' and v_dozw is not null
                       and not (lower(trim(coalesce(dane->>'do', ''))) = any (v_dozw)))
              and gmail_most_konto_akcji(typ, dane) = v_konto
            order by id limit greatest(1, least(p_limit, 50))
            for update skip locked loop
    update automaty_akcje
       set stan = 'w_toku', wynik = coalesce(wynik, '{}'::jsonb)
                                    || jsonb_build_object('most_pobral', now(), 'most_konto', v_konto)
     where id = a.id;
    v_out := v_out || jsonb_build_object('id', a.id, 'typ', a.typ, 'dane', a.dane);
  end loop;
  return v_out;
end $$;

-- 6) Wynik akcji – tylko od konta, które ją pobrało.
drop function if exists public.gmail_most_wynik(bigint, boolean, jsonb);
create or replace function public.gmail_most_wynik(p_akcja_id bigint, p_ok boolean, p_wynik jsonb,
                                                   p_konto text default 'frycz.wideo@gmail.com')
returns boolean language plpgsql security definer set search_path = public as $$
declare v_stan text; v_kto text;
begin
  select stan, wynik->>'most_konto' into v_stan, v_kto from automaty_akcje where id = p_akcja_id for update;
  if not found or v_stan <> 'w_toku' then return false; end if;
  if v_kto is not null and v_kto <> lower(p_konto) then return false; end if;
  -- automaty_akcja_wynik nadpisuje wynik – konto doklejamy, żeby odpowiedź w wątku poszła z tej samej skrzynki
  perform automaty_akcja_wynik(p_akcja_id, case when p_ok then 'zrobione' else 'blad' end,
                               coalesce(p_wynik, '{}'::jsonb)
                               || jsonb_strip_nulls(jsonb_build_object('most_konto', v_kto)));
  return true;
end $$;

-- 7) Strażnik: każde konto osobno (most milczy > 30 min → jeden push).
create or replace function public.gmail_most_straznik()
returns void language plpgsql security definer set search_path = public as $$
declare s record; v_user uuid;
begin
  select id into v_user from auth.users where email = 'mfryczu@gmail.com';
  for s in select * from gmail_most_stan
            where ostatni_kontakt is not null and ostatni_kontakt <= now() - interval '30 minutes'
              and alarm_wyslany is null loop
    perform push_send(v_user, 'Most Gmail stoi',
      'Automaty nie widzą maili ' || s.konto || ' od ' || to_char(s.ostatni_kontakt at time zone 'Europe/Warsaw', 'HH24:MI')
      || '. Otwórz script.google.com (konto ' || s.konto || ') → projekt „Most automatów” → Wykonania.');
    update gmail_most_stan set alarm_wyslany = now() where id = s.id;
  end loop;
end $$;

revoke all on function public.gmail_most_maile(jsonb, text), public.gmail_most_akcje(int, text),
  public.gmail_most_wynik(bigint, boolean, jsonb, text), public.gmail_most_aud(text, text),
  public.gmail_most_blad(text, text), public.gmail_most_straznik(), public.gmail_most_konto_akcji(text, jsonb)
  from public, anon, authenticated;
grant execute on function public.gmail_most_maile(jsonb, text), public.gmail_most_akcje(int, text),
  public.gmail_most_wynik(bigint, boolean, jsonb, text), public.gmail_most_aud(text, text),
  public.gmail_most_blad(text, text), public.gmail_most_konto_akcji(text, jsonb) to service_role;

commit;
