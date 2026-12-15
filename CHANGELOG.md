# Zoznam zmien

Formát podľa Keep a Changelog, verzie podľa SemVer.

## [Nevydané]

### Pridané
- Fáza 5: semestre, vysielacia štruktúra, plán vysielania so záskokmi, záznamami a zrušeniami, relácie s programovými prvkami a príprava playlistu, prehľady, súťaže s odoslaním nahrávky e-mailom, import z Google Sheets.
- Fáza 4: vlastnosti skladieb (tempo, energia, vokál, obdobie, nálada), formátové hodiny, pravidlá výberu, generátor plánu na deň až týždeň s ručnou úpravou a vyznačením porušení, prenos do playlistu, štatistiky odohraní, výkaz SOZA v CSV a XLSX.
- Fáza 3: filtre knižnice (hotové a uložené, zdieľané), online metadáta z MusicBrainz s obalom a textom, kategórie, hooky, linky s automatickým vložením do playlistu, katalóg CD, nahrávanie zo vstupu zvukovej karty.
- Fáza 2: správa používateľov a rolí, zmena PIN-u, zoznam pripojených klientov, okno História s filtrami, dokovanie panelov (dockview) s profilmi rozloženia na používateľa, panel do samostatného okna.
- Obrazovka pre televízor (`/#/tv`).
- Vlastné logo (`resources/logo.svg`, ikona okna a odkazu na ploche).
- Zadanie (`docs/ZADANIE.md`) a návrh architektúry (`docs/NAVRH.md`).
- Fáza 1: engine (Electron + Node + TypeScript) so SQLite databázou, WebSocket protokolom a prenosom zmien v reálnom čase.
- Knižnica: import súborov, tagy cez ffprobe, hlasitosť EBU R128 (LUFS) s automatickým vyrovnaním, priebeh vlny, editor značiek (začiatok zvuku, intro, outro, prechod, slučka, fade).
- Vysielanie: štyri prehrávače, playlist s pevnými časmi a upozorneniami na ticho, režimy Live assist, Auto a Manuál, prechody podľa značiek, jingle panel, presné hodiny a odpočty.
- Fader start cez MIDI vrátane MIDI learn, výstup do jedného alebo samostatných výstupov.
- As-run záznam s exportom do CSV a `now playing` ako JSON a text.
- Prihlásenie menom a PIN-om, role, história každej zmeny v databáze.
- Webové UI v tmavom režime s vlastným logom.
- Skript na vytvorenie odkazu na ploche (`scripts/create-shortcut.ps1`).

### Zmenené oproti návrhu
- Monorepo používa npm workspaces (pnpm nie je nainštalovaný).
- Databáza používa vstavaný `node:sqlite` namiesto `better-sqlite3`, aby nebolo treba prekladať natívne moduly.
- Jingle panel má 12 miest na stranu.

### Opravené
- Zreťazenie položiek v Auto režime nabieha na koniec predchádzajúcej s odchýlkou niekoľko milisekúnd.
- Ručné načítanie do obsadeného prehrávača prepíše pôvodnú položku a ponechá konzistentný stav.
