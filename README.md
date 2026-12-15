# R9 Playout

<img src="resources/logo.svg" alt="R9 Playout" width="96">

Vysielací systém pre študentské Rádio 9 (rádioklub TUKE). Obsahuje knižnicu, vysielanie, hudobné plánovanie a programové plánovanie. Hotová je **fáza 1** (engine, knižnica, vysielanie) **fáza 2** (viac klientov, používatelia a roly, história zmien, dokovanie a profily rozloženia) a **fáza 3** (zvyšok knižnice: filtre, online metadáta, katalóg, nahrávanie). Ostatné fázy sú v `docs/ZADANIE.md`.

![Vysielanie](docs/screenshots/vysielanie.png)

## Ako to funguje

- **Engine** beží na štúdiovom PC (Electron + Node + TypeScript). Prehráva zvuk cez Web Audio, drží databázu SQLite, počíta časovanie a každú zmenu posiela cez WebSocket všetkým klientom.
- **Klienti** sú webové UI (React + Vite), ktoré engine sprístupňuje v lokálnej sieti. UI na štúdiovom PC používa ten istý protokol.
- Čas určuje engine. Odpočty sa počítajú z absolútnych kotiev, takže po hodine nedriftujú.
- ffmpeg slúži na dekódovanie, meranie hlasitosti a v ďalších fázach aj na nahrávanie.

Návrh je v `docs/NAVRH.md`.

## Spustenie

Potrebné: Node.js 22 alebo novší.

```powershell
npm install
npm run build
npm run start
```

Pri prvom spustení sa v prehliadači alebo v okne aplikácie nastaví administrátor (meno a PIN). Dáta sú v priečinku `data/` v tomto projekte. Odkaz na ploche vytvoríš príkazom:

```powershell
powershell -ExecutionPolicy Bypass -File scripts\create-shortcut.ps1
```

Ďalšie počítače v sieti otvoria adresu, ktorú engine ukazuje v `/api/info` (štandardne port 8650).

### Vývoj bez zvukovej karty

```powershell
npm run build:engine
node apps/engine/dist/server-only.cjs
```

Spustí engine so simulovaným zvukom. Hodí sa na vývoj UI a testy.

## Testy

```powershell
npm test
npm run typecheck
```

## Fáza 1

| Oblasť | Stav |
| --- | --- |
| Knižnica: import, hlasitosť, značky, vlna | hotové |
| Vysielanie: 4 prehrávače, playlist, prechody, jingle panel, hodiny | hotové |
| Fader start cez MIDI | hotové, overené bez hardvéru (zariadenie `DB-PC` sa nájde, ovládanie faderom nebolo skúšané) |
| As-run, now playing | hotové |

Overené v Electrone na Windows: zoznam výstupných zariadení, dekódovanie, štart a koniec skladby, zreťazenie dvoch položiek s odchýlkou niekoľko milisekúnd. Latenciu MIDI štartu pod 20 ms treba zmerať na štúdiovej zostave s reálnym faderom.

## Fáza 2

| Oblasť | Stav |
| --- | --- |
| Používatelia a roly (administrátor, hudobný dramaturg, programový redaktor, moderátor, hlásateľ správ, asistent) | hotové |
| Rola a zablokovanie platia hneď na otvorenom spojení, posledného administrátora nejde zrušiť | hotové |
| Zmena PIN-u (vlastný so starým PIN-om, cudzí iba administrátor) | hotové |
| História zmien s filtrom (čo, kto, pole, od dňa) | hotové |
| Viac klientov naraz, zoznam pripojených | hotové |
| Dokovanie panelov, profily rozloženia na používateľa | hotové |
| Panel do samostatného okna (druhý monitor) | hotové, skúšané len v prehliadači |
| Obrazovka pre televízor (`/#/tv`) | hotové |

Profil rozloženia sa ukladá na serveri pre každého používateľa. Obrazovka pre televízor je pohľad iba na čítanie: čas, čo hrá, odpočet a ďalšie položky. Otvorí sa tlačidlom `Obrazovka pre TV` alebo adresou `http://<adresa enginu>:8650/#/tv` a prihlási sa raz.

## Fáza 3

| Oblasť | Stav |
| --- | --- |
| Filtre nad knižnicou (AND a OR, polia vrátane „kto naposledy menil intro“), hotové a uložené filtre, zdieľanie | hotové |
| Online metadáta z MusicBrainz s ručným výberom polí, obal z Cover Art Archive, text z lyrics.ovh | hotové, testované s náhradou siete, na živú sieť neskúšané |
| Kategórie, viac hookov na skladbu, linky („po tejto skladbe vždy zahrať“ sa pri zaradení do playlistu vloží samo) | hotové |
| Katalóg CD: na ktorom disku je ktorá skladba, polica, čiarový kód | hotové |
| Nahrávanie zo vstupu zvukovej karty cez ffmpeg (Windows, macOS) | hotové, skúšané na Windows |
| Rozpoznanie skladby odtlačkom (AcoustID) | nie je, vyžaduje kľúč a program `fpcalc` |
| Grabovanie CD | nie je (v zadaní nízka priorita) |

Na internet sa pri online údajoch posiela iba interpret a názov skladby a len po kliknutí na tlačidlo.

## Odchýlky od návrhu

- npm workspaces namiesto pnpm.
- `node:sqlite` namiesto `better-sqlite3`.
- Jingle panel má 12 miest na stranu.

## Obrázky

| Knižnica | Nastavenia |
| --- | --- |
| ![Knižnica](docs/screenshots/kniznica.png) | ![Nastavenia](docs/screenshots/nastavenia.png) |

| História | Používatelia |
| --- | --- |
| ![História](docs/screenshots/historia.png) | ![Používatelia](docs/screenshots/pouzivatelia.png) |

| Editor s katalógom a hookmi | Filter v knižnici |
| --- | --- |
| ![Editor](docs/screenshots/kniznica-katalog.png) | ![Filter](docs/screenshots/kniznica-filter.png) |

![Katalóg CD](docs/screenshots/katalog.png)

![Obrazovka pre televízor](docs/screenshots/tv.png)
