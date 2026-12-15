# Zadanie: R9 Playout

Vysielací systém pre študentské Rádio 9 (rádioklub TUKE). Funkčne sa má podobať profesionálnym systémom, aké používajú slovenské rádiá: správa audia, vysielanie, hudobné plánovanie a plánovanie programu. Vzhľad, názov aj kód musia byť naše vlastné, nepoužívať názvy, logá ani texty iných produktov. Pracovný názov: „R9 Playout".

Toto zadanie je záväzné, drž sa ho.

## Architektúra

- Server a klienti v lokálnej sieti štúdia:
  - Engine na štúdiovom PC (Electron + Node + TypeScript): prehráva audio, drží databázu (SQLite), počíta časovanie a cez WebSocket posiela všetky zmeny v reálnom čase všetkým pripojeným.
  - Klienti: webové UI (React + TypeScript + Vite), ktoré engine servuje v LAN. Každý pracuje vo vlastnom prehliadači na svojom počítači (Windows aj macOS). Aj UI na štúdiovom PC používa ten istý protokol.
- Všetko musí bežať na Windows aj macOS, žiadne riešenia iba pre Windows.
- Audio v engine cez Web Audio API. ffmpeg slúži na dekódovanie, meranie hlasitosti (EBU R128) a nahrávanie.
- Používatelia s rolami (admin, hudobný dramaturg, programový redaktor, moderátor/DJ, hlásateľ správ, asistent), prihlásenie menom a PIN-om. Každá zmena v databáze ide do histórie: kto, čo, kedy, stará a nová hodnota.

## Modul 1: Knižnica (import a úprava audia)

- Import súborov v ľubovoľnom formáte, nahrávanie zo vstupu zvukovej karty, grabovanie CD s metadátami (nízka priorita).
- Editor na waveforme s okamžitým odposluchom: intro, outro, mixovacie značky (začiatok a koniec prechodu, fade), hooky, slučky, linky. Prehratie prechodu medzi dvoma položkami na kontrolu mixu.
- Automaticky vypočítaná hlasitosť s možnosťou ručnej korekcie.
- Automatické dohľadanie metadát (MusicBrainz + AcoustID, obal z Cover Art Archive, text pesničky) s ručnou úpravou.
- Katalóg médií: na ktorom fyzickom CD je ktorá skladba.
- Typy položiek: pesnička, jingel, reklama (so zadávateľom a autorom), upútavka, správy, moderátorský vstup.
- Uložené filtre, napr.: bitrate pod 128 kbps, reklamy bez autora, kto naposledy menil intro v skladbe, na ktorom CD je skladba.

## Modul 2: Vysielanie

- Prehrávače A–D: interpret a názov, veľký odpočet zostávajúceho času, odpočet intra, outro, waveform, stav (pripravený / hrá / končí). Ďalšia položka je vopred dekódovaná, štart je okamžitý.
- Dva režimy výstupu, nastaviteľné v profile aj pri položke:
  - Samostatné výstupy: každý prehrávač na svoj kanál pultu (setSinkId), funguje fader start.
  - Mix do jedného výstupu: engine mixuje prechody sám podľa mixovacích značiek, odpadá striedanie výstupov.
- Fader start zo Sonifex S2: signál príde do PC ako MIDI (napr. Arduino ako USB MIDI) alebo ako klávesová skratka. MIDI learn pre každý prehrávač: štart, stop, cue ďalšej položky. Pri zatvorení fadera voliteľne stop a načítanie ďalšej položky.
- Playlist: plánované časy, dĺžky, typy, drag & drop, pevné časy (napr. správy o :00), prepočet v reálnom čase.
- Operácie v playliste: jingel medzi dve pesničky s nastavením priebehu prechodu, presun pesničky pred reklamný blok, skrátenie pesničky tak, aby správy začali presne o celej (návrh aj automatika), dlhšie intro cez zvolený počet opakovaní slučky, výber výstupu pre položku, pauza po položke, vlastné playlisty, vyhľadanie v databáze a zaradenie.
- Režimy: Live assist, Auto, Manuál.
- Jingle panel: mriežka okamžitých tlačidiel, viac strán, farby, klávesové skratky.
- Hodiny: veľké hodiny, odpočet do najbližšej pevnej udalosti, indikátor ON AIR.
- Detail položky s metadátami a textom pesničky.
- Moduly sa dajú ukotviť (docking) v okne, rozloženie sa ukladá ako profil používateľa. Podpora jedného aj dvoch monitorov.
- As-run log so skutočným časom odvysielania každej položky.
- Now playing do textového súboru a JSON/HTTP endpointu (RDS, stream, web).

## Modul 3: Hudobné plánovanie

- Vlastnosti pesničky pre výber: kategória, tempo, energia, vokál (muž / žena / skupina), obdobie, nálada, dĺžka intra.
- Formátové hodiny: pozície s priradenou hudobnou kategóriou alebo typom zvukovej grafiky.
- Pravidlá: rozostup interpreta aj skladby, plynulosť tempa, maximum odohraní za deň, maximum rovnakej kategórie za sebou.
- Generátor playlistu na deň alebo týždeň, prehľad s ručnou úpravou a vyznačením porušených pravidiel.
- Plánovanie zvukovej grafiky (jingle, sweepre, zvučky).
- Štatistiky: počty odohraní, rotácia kategórií, najhranejšie skladby.
- Výkazy odohraných diel pre autorské zväzy (SOZA): export CSV/XLSX z as-run logu.

## Modul 4: Plánovanie programu (podľa vysielacej štruktúry Rádia 9)

- Semester (ZS/LS) s dátumom začiatku a rozsahom týždňov (napr. týždne 2–13). Staršie semestre sa archivujú a dajú sa otvoriť.
- Vysielacia štruktúra: týždenná mriežka dní (Ne–Št, nastaviteľné) a časových slotov (napr. 11:00, 18:00–19:00 … 00:00–02:30, nastaviteľné). V každom slote je relácia a jeden alebo viac moderátorov prepojených na používateľov. Slot môže byť aj Automat so zodpovednou osobou.
- Plán vysielania: z mriežky a semestra sa vygenerujú konkrétne dátumy pre každý týždeň. Pri každom dátume sa dá zadať záskok (kto namiesto koho), záznam (namiesto živého vysielania ide nahrávka) alebo zrušenie.
- Relácia má vlastnú zvučku, jingle a voliteľne formátovú hodinu. Pri štarte slotu sa podľa nej pripraví playlist. Automat sloty plní hudobné plánovanie.
- Playlist relácie ku každému dátumu sa ukladá z as-run logu (nahrádza dnešné hárky s playlistami po dátumoch) a dá sa exportovať.
- Prehľady: mriežka týždňa ako v tabuľke, čo dnes vysiela, rozpis pre konkrétneho moderátora, voľné sloty.
- Programové prvky: upútavky, správy, počasie, doprava, súťaže, moderátorské vstupy. Zmena času správ, poradie prvkov, výmena zvučky relácie a presun vstupu za ďalšiu pesničku sa hneď prejavia v playliste.
- Súťaže: popis mechanizmu, účastníci, výherca. Nahratie súťažného hovoru a odoslanie nahrávky na e-mail (SMTP v nastaveniach).
- Import aktuálnej štruktúry a plánu z Google Sheets „Vysielanie Radio 9" (hárky „Vysielacia štruktúra ZS 2026" a „Plán vysielania") cez CSV export alebo Google Sheets API.

## Fázy

1. Engine a jeden klient cez WebSocket (architektúra od začiatku), základ knižnice (import, editor značiek, hlasitosť), vysielanie (prehrávače, playlist, jingle panel, hodiny, fader start).
2. Viac klientov naraz, používatelia a roly, história zmien, docking a profily.
3. Zvyšok knižnice: online metadáta, filtre, katalóg médií, nahrávanie, CD.
4. Hudobné plánovanie.
5. Plánovanie programu, súťaže, výkazy.

> Poznámka k zadaniu: vložený blok Modulu 4 niesol aj vlastný zoznam fáz (3. fáza = plánovanie programu, 4. = zvyšok knižnice, 5. = hudobné plánovanie a SOZA). Tu platí zoznam vyššie, ktorý David napísal priamo. Ak má platiť ten druhý, treba to potvrdiť.

## Dizajn: tmavý režim

- Iba tmavá téma pre štúdio: tmavošedé pozadie (nie čisto čierne), vysoký kontrast, veľké čitateľné časy, ovládateľné aj dotykom.
- Farby nesú význam: hrá, končí (posledných 10 s), chyba. Odtiene jednej farby majú rovnaký hue. Naliehavosť vždy aj slovom („Končí o 0:08", „Správy o 1:45"), nie iba farbou.
- Časy a čísla v monospace fonte s preškrtnutou nulou (napr. JetBrains Mono), tabulárne číslice.
- Žiadny tenký ani drobný text, focus ring ponechať, nič sa neposúva do strany, okno na celú výšku cez svh/dvh, animácie aspoň 24 fps a len tam, kde majú zmysel.
- Popisky tlačidiel na jednom riadku, prvky zarovnané na čo najmenej osí, tiene na farebnom pozadí tónované do jeho farby.
- Nepoužívaj: šípky na každom tlačidle, bodky medzi slovami, eyebrow nadpisy, krémové pozadia, kurzívu na jednom slove v nadpise, ikonky iskier, všetko v kartách, pulzujúce zelené bodky, rozmazané žiary, font Instrument Serif, farebné ľavé okraje, tri karty s ikonami v rade, pills nad nadpisom, číslované sekcie, vymyslené štatistiky, fade-in pri scrollovaní, dithering.
- Celé UI po slovensky.

## Spôsob práce

- Najprv navrhni štruktúru projektu, dátový model a WebSocket protokol a počkaj na odsúhlasenie.
- Postupuj po fázach a po súboroch. Po každej fáze sa zastav, nech si to overím.
- Časovanie je kritické: štart z MIDI pod 20 ms, odpočty nedriftujú ani po hodine, zmena od jedného klienta sa u ostatných zobrazí do 200 ms.
- GitHub: README so screenshotmi aplikácie, CHANGELOG.md od začiatku, vyplnený popis repa, odkaz na web a topics.
