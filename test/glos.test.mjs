import { test } from 'node:test';
import assert from 'node:assert/strict';
import { parsujJedzenie, posilkiDoZapisu, sumyOkresu, parsujTrening, dopasujCwiczenie, normalizuj } from '../glos.js';
import { PRODUKTY } from '../produkty-odzywcze.js';

const p = t => parsujJedzenie(t, PRODUKTY);

test('jedzenie: całe zdanie z liczbą dziesiętną, ml i sztukami', () => {
  const r = p('1,5 kg jabłek, 250 ml mleka i 2 jajka');
  assert.equal(r.length, 3);
  assert.deepEqual(r.map(x => [x.produkt.nazwa, x.gramy]), [['jabłko', 1500], ['mleko', 257.5], ['jajko', 100]]);
  assert.equal(r[2].kcal, 148);
});

test('jedzenie: ml bez gęstości = „podaj gramy”, bez kalorii', () => {
  const [x] = p('200 ml kurczaka');
  assert.equal(x.problem, 'podaj gramy');
  assert.equal(x.kcal, undefined);
});

test('jedzenie: oliwa w ml przeliczona gęstością', () => {
  assert.equal(p('10 ml oliwy')[0].gramy, 9.2);
});

test('jedzenie: słowa liczebne, „pół”, gramy bez jednostki', () => {
  assert.equal(p('dwa banany')[0].gramy, 240);
  assert.equal(p('pół awokado')[0].gramy, 75);
  assert.equal(p('kurczak 200')[0].gramy, 200);
  assert.equal(p('200 gram ryżu')[0].produkt.nazwa, 'ryż (ugotowany)');
});

test('jedzenie: dłuższy rdzeń wygrywa, nieznane oznaczone', () => {
  assert.equal(p('150 g jogurtu greckiego')[0].produkt.nazwa, 'jogurt grecki');
  assert.equal(p('łyżka masła orzechowego')[0].produkt.nazwa, 'masło orzechowe');
  assert.equal(p('100 g suchego makaronu')[0].produkt.nazwa, 'makaron (suchy)');
  assert.equal(p('kebab')[0].problem, 'nie znam');
});

test('zapis: znane = jeden posiłek z sumą, nieznane osobno bez kalorii', () => {
  const rows = posilkiDoZapisu(p('2 jajka i kebab'));
  assert.equal(rows.length, 2);
  assert.equal(rows[0].kcal, 148);
  assert.equal(rows[0].protein, 12);
  assert.ok(rows[0].name.includes('100 g jajko'));
  assert.equal(rows[1].kcal, null);
});

test('okres: cel tylko za dni z wpisami, dni niepełne i pokrycie W/T (stare wpisy bez makro)', () => {
  const meals = [
    { date: '2026-12-01', kcal: 2000, protein: 100, carbs: null, fat: null }, // stary wpis
    { date: '2026-12-02', kcal: 1500, protein: 80, carbs: 150, fat: 50 },
    { date: '2026-12-02', kcal: null, protein: null, carbs: null, fat: null }, // do policzenia
    { date: '2026-11-30', kcal: 9999, protein: 1, carbs: 1, fat: 1 }, // poza okresem
  ];
  const s = sumyOkresu(meals, '2026-12-01', '2026-12-07', 2500, 120);
  assert.equal(s.dni, 7);
  assert.equal(s.dniZWpisami, 2);
  assert.equal(s.celKcal, 5000);
  assert.equal(s.kcal, 3500);
  assert.equal(s.srKcal, 1750);
  assert.equal(s.niepelne, 1);
  assert.equal(s.bezKalorii, 1);
  assert.deepEqual(s.pokrycie, { kcal: 2, b: 2, w: 1, t: 1, wpisy: 3 });
});

test('normalizacja: przecinek dziesiętny przed podziałem', () => {
  assert.equal(normalizuj('1,5 kg, 2 jajka'), '1.5 kg, 2 jajka');
});

const ZNANE = ['Wyciskanie sztangi płasko', 'Przysiad', 'Wyciskanie hantli skos dodatni', 'Dipy'];

test('trening: serie x powtórzenia, kg, kilka ćwiczeń', () => {
  const r = parsujTrening('wyciskanie sztangi płasko 4 serie po 8 na 80 kilo, przysiad 3x10 100 kg', ZNANE);
  assert.equal(r.length, 2);
  assert.equal(r[0].exercise, 'Wyciskanie sztangi płasko');
  assert.equal(r[0].sets.length, 4);
  assert.deepEqual(r[0].sets[0], { kg: 80, reps: 8 });
  assert.equal(r[1].exercise, 'Przysiad');
  assert.deepEqual(r[1].sets, Array(3).fill({ kg: 100, reps: 10 }));
});

test('trening: lista powtórzeń po przecinkach zostaje przy ćwiczeniu', () => {
  const [x] = parsujTrening('wyciskanie hantli skos 30 kg 10, 9, 8', ZNANE);
  assert.equal(x.exercise, 'Wyciskanie hantli skos dodatni');
  assert.deepEqual(x.sets.map(s => s.reps), [10, 9, 8]);
  assert.equal(x.sets[0].kg, 30);
});

test('trening: liczba dziesiętna kg, masa ciała, nowe ćwiczenie, brak serii', () => {
  assert.equal(parsujTrening('przysiad 3x5 102,5 kg', ZNANE)[0].sets[0].kg, 102.5);
  const [d] = parsujTrening('dipy trzy serie po 12', ZNANE);
  assert.deepEqual([d.exercise, d.sets.length, d.sets[0].kg], ['Dipy', 3, null]);
  assert.equal(parsujTrening('martwy ciąg 5x5 120 kg', ZNANE)[0].znane, false);
  assert.equal(parsujTrening('podciąganie', ZNANE)[0].problem, 'podaj serie (1–20) i powtórzenia');
});

test('trening: dopasowanie wymaga połowy słów', () => {
  assert.equal(dopasujCwiczenie('wyciskanie', ZNANE).znane, false);
  assert.equal(dopasujCwiczenie('przysiady', ZNANE).nazwa, 'Przysiad');
});

test('poprawki po audycie: nowe linie, „półtora”, liczebnik tylko całym słowem', () => {
  assert.equal(p('2 jajka\n250 ml mleka').length, 2);
  assert.equal(p('półtora kg jabłek')[0].gramy, 1500);
  assert.equal(p('jajecznica z dwiema kromkami').length, 1);
  assert.equal(p('jajecznica z dwiema kromkami')[0].gramy, 50); // nie 2 sztuki
});

test('poprawki po audycie: „8,8,7” bez spacji = 3 serie, limit serii, średnie bez zer z wpisów „do policzenia”', () => {
  assert.deepEqual(parsujTrening('przysiad 50 kg 8,8,7', ZNANE)[0].sets.map(s => s.reps), [8, 8, 7]);
  assert.ok(parsujTrening('przysiad 25x5', ZNANE)[0].problem);
  assert.ok(parsujTrening('przysiad 3x0', ZNANE)[0].problem);
  assert.equal(parsujTrening('przysiad pięć serii po osiem', ZNANE)[0].sets.length, 5);
  assert.match(parsujTrening('przysiad 100 kg 8, 110 kg 6', ZNANE)[0].problem, /różne ciężary/);
  const s = sumyOkresu([{ date: '2026-12-01', kcal: 2000, protein: 100 }, { date: '2026-12-02', kcal: null, protein: null }], '2026-12-01', '2026-12-02', 2500, 120);
  assert.equal(s.srKcal, 2000);
  assert.equal(s.srB, 100);
});
