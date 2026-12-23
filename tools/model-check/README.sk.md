# Kontrola 3D modelu

Zmeria STL alebo 3MF a povie, čo môže robiť problém pri tlači. Treba len Python 3 (bez knižníc).

```
python3 tools/model-check/check.py diel.stl
python3 tools/model-check/check.py diel.3mf --json --wall 1.6 --overhang 50 --bed 256x256x256
python3 tools/model-check/check.py --help
```

## Čo hľadá

| `kind` | Čo to je |
|---|---|
| `open_edges`, `non_manifold` | diery v sieti, hrany s viac ako dvoma stenami |
| `flipped_normals` | steny otočené naopak |
| `bodies`, `internal_body`, `floating` | viac telies, teleso v telese, časť visiaca nad podložkou |
| `size` | či sa zmestí na podložku |
| `thin_wall`, `small_detail` | zvislá stena tenšia ako `--wall`, detail tenší ako `--nozzle` |
| `thin_floor` | vodorovné dno alebo strecha z menej než 3 vrstiev (`--layer`); pod 1 vrstvu je to `small_detail` |
| `sharp_edge` | ostré hrany, kde hrúbka klesá k nule; len jeden informačný riadok |
| `overhang` | previs strmší ako `--overhang` stupňov od zvislice |
| `contact_area`, `tipping` | dosadacia plocha a riziko prevrátenia |
| `degenerate` | steny s nulovou hranou |

## Výstup `--json`

Každý nález má `kind`, `severity` (`error`, `warning`, `info`), `value`, `unit`, `threshold`,
`position` (mm v súradniciach modelu), `in_box` (poloha v obrysovom kvádri, 0 až 1),
`view` (`from`: front, back, left, right, top, bottom; `direction` je smer od miesta ku kamere;
`hidden` znamená, že zvonku ho nevidno) a slovenský `message`.
Os Z smeruje hore, pohľad `front` sa díva v smere +Y.

Ukončovací kód: 0 zmerané, 2 zlý súbor alebo zadanie, 3 chyba nástroja.

## Čo treba vedieť

- Meria geometriu. Pevnosť nepočíta: nepozná materiál, smer tlače ani zaťaženie.
- STL nemá jednotky, berú sa milimetre (`--units`). 3MF si jednotky nesie so sebou.
- Telesá, ktorých obrysové kvádre sa prekrývajú, sa pri stabilite rátajú ako jeden kus.
- Hrúbka sa meria na vzorkách povrchu (`--samples`). Za stenu sa rátajú plochy, ktoré sú voči sebe
  do 10° rovnobežné; od 10° do 25° je to ostrá hrana, nad 25° sa nehlási. Miesta pod 0,5 mm² sa len spočítajú.
- Kde sa telesá prekrývajú, plochy vnútri iného telesa sa nerátajú (slicer ich zlúči).
- Úzke štrbiny a pretínajúce sa steny neskúša.
- Predvolene odmietne modely nad 500 000 trojuholníkov (`--max-triangles`) a rozpadnuté siete.
- Kópie v 3MF sa spočítajú skôr, než sa postavia: najviac 20 000 kópií súčiastok, 16 úrovní,
  `--max-triangles` trojuholníkov a trikrát toľko vrcholov.
- Textové STL smie mať najviac 400 bajtov a 10 riadkov na povolený trojuholník (predvolene asi 190 MB);
  väčšie ulož ako binárne.
- Keď je na jednom mieste viac ako 8 telies, hľadanie plôch vnútri materiálu má strop a správa to povie.

## Skúška na skutočných súboroch

Zoznam 28 súborov z oficiálnych repozitárov aj s odkazmi je v [real-files.md](real-files.md).
Súbory z internetu spúšťaj cez `python3 -I`.

## Testy a rýchlosť

```
python3 -m unittest discover -s tools/model-check
python3 tools/model-check/bench.py sphere          # jeden prípad naraz; pozri CASES v bench.py
```
