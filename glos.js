// Jedzenie i trening „głosem”: tekst z dyktowania klawiatury → pozycje. Czyste funkcje (testy: test/glos.test.mjs).
// Apka sama nie słucha mikrofonu ani nie wysyła tekstu poza własną bazę.

const LICZBY = { 'półtora': 1.5, 'pół': 0.5, 'jeden': 1, 'jedna': 1, 'jedno': 1, 'jednego': 1, 'jedną': 1, 'dwa': 2, 'dwie': 2, 'dwóch': 2, 'trzy': 3, 'trzech': 3, 'cztery': 4, 'czterech': 4, 'pięć': 5, 'sześć': 6, 'siedem': 7, 'osiem': 8, 'dziewięć': 9, 'dziesięć': 10 };
const LICZBA = '(\\d+(?:\\.\\d+)?|(?:' + Object.keys(LICZBY).join('|') + ')(?=\\s|$))'; // słowo liczebne tylko całe („dwie”, nie „dwiema”)
const num = s => LICZBY[s] ?? parseFloat(s);
const r1 = x => Math.round(x * 10) / 10;

// „1,5 kg” → „1.5 kg” przed podziałem na pozycje; dzielimy po przecinku (nie między cyframi), „ i ”, „oraz”, „plus”, średniku, nowej linii.
export function normalizuj(t) {
  // przecinek dziesiętny tylko przed jednostką („1,5 kg”, „102,5 kg”) – „8,8,7” zostaje listą powtórzeń; nowe linie zostają (dzielą pozycje)
  return String(t || '').toLowerCase().replace(/(\d),(\d+)(?=\s*(?:kg|kilo|dag|g\b|gr\b|gram|ml\b|l\b|litr|szklan))/g, '$1.$2').replace(/[ \t]+/g, ' ').trim();
}
const podziel = t => normalizuj(t).split(/\s*(?:,|;|\n|\boraz\b|\bplus\b|\bi\b|\ba także\b)\s*/).map(s => s.trim()).filter(Boolean);

// Najdłuższy pasujący rdzeń wygrywa („jogurt grecki” > „jogurt”); remis różnych produktów = niejednoznaczne.
export function dopasujProdukt(seg, baza) {
  const slowa = seg.split(/[^a-ząćęłńóśźż]+/).filter(Boolean);
  let best = 0, traf = [];
  for (const p of baza) {
    const sc = Math.max(0, ...p.r.map(r => (r.includes(' ') ? seg.includes(r) : slowa.some(w => w.startsWith(r))) ? r.length : 0));
    if (!sc) continue;
    if (sc > best) { best = sc; traf = [p]; } else if (sc === best && !traf.includes(p)) traf.push(p);
  }
  return { produkt: traf[0] || null, alternatywy: traf.slice(1) };
}

// Ilość w gramach: { gramy } albo { problem }.
export function ilosc(seg, p) {
  const m = seg.match(new RegExp('(?:^|\\s)' + LICZBA + '\\s*(kg|kilo\\w*|g\\b|gr\\b|gram\\w*|dag\\w*|ml\\b|mililitr\\w*|l\\b|litr\\w*|szklan\\w*|łyżecz\\w*|łyż\\w*|garś\\w*|kromk\\w*|plast\\w*|szt\\w*|sztuk\\w*)?'));
  if (!m) return p.szt ? { gramy: p.szt, zgadniete: true } : { problem: 'podaj gramy' };
  const n = num(m[1]), u = m[2] || '';
  if (/^(kg|kilo)/.test(u)) return { gramy: n * 1000 };
  if (/^dag/.test(u)) return { gramy: n * 10 };
  if (/^(g|gr|gram)/.test(u)) return { gramy: n };
  const ml = /^(ml|mililitr)/.test(u) ? n : /^(l|litr)/.test(u) ? n * 1000 : /^szklan/.test(u) ? n * 250 : null;
  if (ml != null) return p.ml ? { gramy: r1(ml * p.ml) } : { problem: 'podaj gramy' };
  if (/^łyżecz/.test(u)) return { gramy: n * 5, zgadniete: true };
  if (/^łyż/.test(u)) return { gramy: n * 15, zgadniete: true };
  if (/^garś/.test(u)) return { gramy: n * 30, zgadniete: true };
  // sztuki, kromki, plastry albo sama liczba: duża liczba bez jednostki = gramy („kurczak 200”)
  if (!u && n >= 20) return { gramy: n };
  return p.szt ? { gramy: n * p.szt, zgadniete: true } : { problem: 'podaj gramy' };
}

export function makro(p, g) {
  const f = g / 100;
  return { kcal: Math.round(p.kcal * f), b: r1(p.b * f), w: r1(p.w * f), t: r1(p.t * f) };
}

// „2 jajka, 1,5 kg jabłek i 250 ml mleka” → [{ tekst, produkt, gramy, kcal, b, w, t, problem, alternatywy }]
export function parsujJedzenie(tekst, baza) {
  return podziel(tekst).map(seg => {
    const { produkt, alternatywy } = dopasujProdukt(seg, baza);
    if (!produkt) return { tekst: seg, produkt: null, problem: 'nie znam' };
    const q = ilosc(seg, produkt);
    // remis produktów albo ilość „na sztuki/łyżki” = szacunek: podgląd prosi o sprawdzenie, zapis ma „~” w nazwie
    return q.problem ? { tekst: seg, produkt, alternatywy, problem: q.problem } : { tekst: seg, produkt, alternatywy, gramy: q.gramy, zgadniete: !!q.zgadniete || alternatywy.length > 0, ...makro(produkt, q.gramy) };
  });
}

// Zapis: znane pozycje = JEDEN posiłek z sumą; każda nieznana = osobny wpis bez kalorii („do policzenia”), więc braki widać po przeładowaniu.
export function posilkiDoZapisu(pozycje) {
  const ok = pozycje.filter(p => !p.problem), zle = pozycje.filter(p => p.problem);
  const sum = k => ok.reduce((a, p) => a + p[k], 0);
  const out = ok.length ? [{ name: ok.map(p => (p.zgadniete ? '~' : '') + Math.round(p.gramy) + ' g ' + p.produkt.nazwa).join(', '), kcal: sum('kcal'), protein: Math.round(sum('b')), carbs: Math.round(sum('w')), fat: Math.round(sum('t')) }] : [];
  return out.concat(zle.map(p => ({ name: p.tekst, kcal: null, protein: null, carbs: null, fat: null })));
}

// Tydzień / miesiąc: cel liczony tylko za dni z wpisami; pokrycie osobno dla kcal, B, W, T (stare wpisy nie mają W/T).
export function sumyOkresu(meals, od, doDnia, celKcal, celB) {
  const w = meals.filter(m => m.date >= od && m.date <= doDnia), dni = new Set(w.map(m => m.date));
  const wszystkie = Math.round((Date.parse(doDnia) - Date.parse(od)) / 864e5) + 1;
  const niepelne = new Set(w.filter(m => m.kcal == null).map(m => m.date));
  const s = k => w.reduce((a, m) => a + (m[k] ?? 0), 0), maW = k => w.filter(m => m[k] != null).length;
  const n = dni.size, dniZ = k => new Set(w.filter(m => m[k] != null).map(m => m.date)).size;
  return {
    dni: wszystkie, dniZWpisami: n, niepelne: niepelne.size, bezKalorii: w.length - maW('kcal'),
    kcal: s('kcal'), b: s('protein'), w: s('carbs'), t: s('fat'),
    celKcal: celKcal * n, celB: celB * n,
    // średnie tylko z dni, w których wartość jest znana (wpis „do policzenia” nie udaje zera)
    srKcal: dniZ('kcal') ? Math.round(s('kcal') / dniZ('kcal')) : 0, srB: dniZ('protein') ? Math.round(s('protein') / dniZ('protein')) : 0,
    pokrycie: { kcal: maW('kcal'), b: maW('protein'), w: maW('carbs'), t: maW('fat'), wpisy: w.length },
  };
}

// ---------- trening ----------
const rdzen = w => w.slice(0, 5);
const SLOWA_NIE = /^(seri\w*|po|na|x|kg|kilo\w*|powt\w*|razy|ruch\w*|i|z|w)$/;

// Nazwa ćwiczenia → znane ćwiczenie z bazy, gdy pokrywa się co najmniej połowa słów (po 5 pierwszych literach).
export function dopasujCwiczenie(nazwa, znane) {
  const sl = n => n.toLowerCase().split(/[^a-ząćęłńóśźż]+/).filter(w => w.length > 2).map(rdzen);
  const a = sl(nazwa);
  let best = null, sc = 0;
  for (const z of znane) {
    const b = sl(z), wsp = a.filter(x => b.includes(x)).length / Math.max(a.length, b.length);
    if (wsp > sc) { sc = wsp; best = z; }
  }
  return sc > 0.5 || (sc === 0.5 && a.length === 1) ? { nazwa: best, znane: true } : { nazwa: nazwa.charAt(0).toUpperCase() + nazwa.slice(1), znane: false };
}

// „przysiad 3x10 100 kg, wyciskanie płasko 4 serie po 8 na 80 kilo, ławka 50 kg 8, 8, 7”
export function parsujTrening(tekst, znane = []) {
  const segs = [];
  for (const s of podziel(tekst)) {
    if (!/[a-ząćęłńóśźż]{3,}/.test(s.replace(/\b(kg|kilo\w*|seri\w*|powt\w*|razy|po|na)\b/g, '')) && segs.length) segs[segs.length - 1] += ' , ' + s;
    else segs.push(s);
  }
  return segs.map(seg => {
    const nazwa = seg.split(/\s+/).filter((w, i, a) => !/\d/.test(w) && !SLOWA_NIE.test(w) && !a.slice(0, i).some(x => /\d/.test(x)) && !LICZBY[w]).join(' ').trim();
    // granice słów po polsku (\b w JS nie zna „ć”, „ę”)
    const t = seg.replace(new RegExp('(?<![\\p{L}])(' + Object.keys(LICZBY).join('|') + ')(?![\\p{L}])', 'gu'), m => String(LICZBY[m]));
    const ileKg = (t.match(/\d+(?:\.\d+)?\s*(?:kg|kilo)/g) || []).length;
    const kgM = t.match(/(\d+(?:\.\d+)?)\s*(?:kg|kilo\w*)/), kg = kgM ? parseFloat(kgM[1]) : null;
    const bezKg = kgM ? t.replace(kgM[0], ' ') : t;
    let sets = [];
    const x = bezKg.match(/(\d+)\s*(?:x|×|razy|seri\w*(?:\s+po)?)\s*(\d+)/);
    if (x) sets = +x[1] >= 1 && +x[1] <= 20 && +x[2] >= 1 ? Array.from({ length: +x[1] }, () => ({ kg, reps: +x[2] })) : [];
    else {
      const reps = [...bezKg.matchAll(/\d+/g)].map(m => +m[0]).filter(n => n >= 1 && n <= 200);
      sets = reps.map(r => ({ kg, reps: r }));
    }
    const c = dopasujCwiczenie(nazwa || seg, znane);
    return { tekst: seg, exercise: c.nazwa, znane: c.znane, sets, problem: !nazwa ? 'brak nazwy' : ileKg > 1 ? 'różne ciężary – każdy ciężar osobno, np. „przysiad 100 kg 8, przysiad 110 kg 6”' : sets.length ? null : 'podaj serie (1–20) i powtórzenia' };
  });
}
