# Buduje tabelę produktów (na 100 g) z USDA FoodData Central (Foundation), wynik: JSON do produkty-odzywcze.js
import json, sys
fs = []
for p in (1, 2, 3):
    fs += json.load(open(f'usda/f{p}.json', encoding='utf-8'))['foods']
for n in ('sr','sr1','sr2','sr3'):
    fs += json.load(open(f'usda/{n}.json', encoding='utf-8'))['foods']
byid = {f['fdcId']: f for f in fs}

def wart(f, *ids):
    for i in ids:
        for n in f.get('foodNutrients', []):
            if n.get('nutrientId') == i and n.get('value') is not None:
                return n['value']
    return None

# klucz: (rdzenie po polsku, wzorzec opisu USDA, waga sztuki w g lub None, gęstość g/ml lub None)
P = json.load(open('usda/produkty.json', encoding='utf-8'))
wynik, braki = [], []
for p in P:
    wz = p['usda'].lower().split('+')
    f = byid.get(p['fdc']) if p.get('fdc') else next((f for f in fs if all(w in f['description'].lower() for w in wz)), None)
    if not f:
        braki.append(p['nazwa']); continue
    kcal = wart(f, 1008, 2048, 2047)
    b, t = wart(f, 1003), wart(f, 1004)
    w = wart(f, 1005, 1050)
    if kcal is None and None not in (b, t, w):
        kcal = round(4 * b + 9 * t + 4 * w)
    wynik.append({k: v for k, v in {**{x: p[x] for x in p if x not in ('usda', 'fdc')}, 'kcal': round(kcal) if kcal is not None else None, 'b': round(b, 1) if b is not None else None, 'w': round(w, 1) if w is not None else None, 't': round(t, 1) if t is not None else None, 'fdc': f['fdcId'], 'opis': f['description']}.items()})
json.dump(wynik, open('usda/wynik.json', 'w', encoding='utf-8'), ensure_ascii=False, indent=0)
for r in wynik:
    print(r['nazwa'][:14], r['kcal'], r['b'], r['w'], r['t'], r['opis'][:34], sep='|')
print('BRAKI:', braki)
