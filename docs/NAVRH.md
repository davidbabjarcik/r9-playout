# R9 Playout: návrh na odsúhlasenie

Stav: návrh, žiadny kód zatiaľ nevznikol. Čaká na schválenie podľa [ZADANIE.md](ZADANIE.md).

## 1. Základné rozhodnutia

| Téma | Rozhodnutie | Dôvod |
| --- | --- | --- |
| Repo | pnpm monorepo, TypeScript všade | spoločné typy protokolu medzi engine a UI |
| Engine | Electron (main proces) + Node | podľa zadania, jedna inštalácia na štúdiovom PC |
| Audio | skrytý renderer „audio host“ s Web Audio API a `setSinkId` | podľa zadania, výstup na viac zariadení |
| MIDI | Web MIDI v tom istom audio hoste | MIDI správa a štart zvuku bežia v jednom procese bez IPC, cieľ pod 20 ms |
| DB | SQLite cez `better-sqlite3`, režim WAL, migrácie v SQL súboroch | rýchle, synchrónne, funguje na Windows aj macOS |
| Sieť | HTTP + WebSocket na jednom porte (Fastify + `ws`) | engine servuje aj zbuildované UI |
| UI | React + Vite, stav cez `zustand`, docking cez `dockview` | dockview vie ukotvenie, plávajúce okná aj popout na druhý monitor |
| Validácia | `zod` schémy v balíku `protocol`, spoločné pre server aj klienta | jeden zdroj pravdy |
| ffmpeg | priložený binár (`ffmpeg-static`, `ffprobe-static`) pre oba systémy | používateľ nič neinštaluje |
| Testy | `vitest` na čistú logiku (časovanie, prepočet playlistu, pravidlá plánovača) | tam je riziko najväčšie |

Audio sa klientom nestreamuje. Klient hrá iba odposluch v editore (z HTTP s range requestami, vo vlastných slúchadlách). Vysielanie hrá vždy iba engine.

## 2. Štruktúra projektu

```
r9-playout/
  docs/                 ZADANIE.md, NAVRH.md, protokol, screenshoty
  CHANGELOG.md  README.md
  packages/
    protocol/           zod schémy správ, typy entít, kódy chýb (spoločné)
    core/               čistá logika bez I/O: hodiny a časovanie, prepočet playlistu,
                        skracovanie pred pevný čas, pravidlá plánovača (testovateľné)
  apps/
    engine/             Electron
      src/main/         okno, životný cyklus, tray, sprístupnenie UI v LAN
      src/server/       HTTP + WebSocket, relácie, práva, rozposielanie zmien
      src/db/           migrácie, repozitáre, zápis histórie
      src/media/        import, ffmpeg (dekódovanie, EBU R128, nahrávanie), peaks
      src/services/     playlist, as-run, now playing, import z Google Sheets, SMTP
      src/audio-host/   skrytý renderer: AudioContext, prehrávače A–D, mixér, MIDI
    web/                React UI
      src/shell/        prihlásenie, WebSocket klient, synchronizácia času, docking
      src/modules/      library, on-air, playlist, jingles, clock, planning, program, admin
      src/ui/           vlastné komponenty a tokeny dizajnu (tmavá téma)
  resources/            logo, ikony, fonty (JetBrains Mono), ffmpeg binárky
```

Pravidlo závislostí: `core` a `protocol` nezávisia na ničom, `engine` a `web` závisia na nich, `web` nikdy nezávisí na `engine`.

## 3. Časovanie (kritická časť)

1. Engine je jediná autorita času. Všetky časy v protokole sú epoch milisekundy času enginu (`Date.now()` na štúdiovom PC), nikdy relatívne „zostáva 5 s“.
2. Klient si pri pripojení a potom každých 10 s zmeria posun hodín (výmena `sys.ping` / `sys.pong`, berie sa vzorka s najkratším RTT, medián z posledných 8). Odpočty počíta lokálne z absolútneho času konca položky, nie počítaním tikov, preto nedriftujú.
3. V engine sa pozícia prehrávača odvodzuje z `AudioContext`: pri štarte sa zaznamená dvojica (`audioContext.getOutputTimestamp()`, `performance.now()`, `Date.now()`). Zvuk sa vždy plánuje na `AudioContext.currentTime`, nie cez `setTimeout`. Pri dlhých položkách sa kotva obnoví každých 5 s a pošle klientom, takže ani rozdiel medzi audio a systémovými hodinami nenarastie.
4. Štart z MIDI: `MIDIMessageEvent` príde v audio hoste, tam sa hneď volá `source.start(0)` na predpripravenom (už dekódovanom) zdroji. Do 20 ms sa počíta od prijatia správy po `start`. Overí sa meraním (pozri overenie nižšie). Rovnaká cesta pre klávesovú skratku z okna na štúdiovom PC. Klávesová skratka zo vzdialeného klienta ide cez WebSocket, takže je pomalšia o sieť, čo je prijateľné a v UI sa nepovažuje za fader start.
5. Predpríprava: najbližšia položka pre každý prehrávač je dekódovaná do `AudioBuffer` vopred (dlhé súbory sa čítajú po častiach cez `MediaElementAudioSourceNode`, ale prvých 30 s je vždy v pamäti, aby bol štart okamžitý).
6. Zmena od jedného klienta sa u ostatných zobrazí do 200 ms: príkaz sa spracuje synchrónne v SQLite transakcii a zmena sa rozošle ešte v tom istom behu slučky udalostí. Rozpočet: sieť menej ako 20 ms, spracovanie menej ako 30 ms, vykreslenie menej ako 100 ms. Meria sa v teste s niekoľkými simulovanými klientmi.
7. Playlist sa prepočítava v `core` ako čistá funkcia (zoznam položiek, aktuálny čas, stav prehrávača) → plánované časy. Beží v engine pri každej zmene a rovnaká funkcia je v klientovi na plynulé zobrazenie medzi správami.

## 4. Dátový model (SQLite)

Všetky časy sú INTEGER epoch ms (UTC), dátumy relácií sú TEXT `YYYY-MM-DD` v lokálnom čase štúdia. Primárne kľúče INTEGER. Tabuľky s úpravami používajú `updated_at`, `updated_by`.

### Používatelia a história

- `users(id, name UNIQUE, pin_hash, role, active)`; roly: `admin`, `music_director`, `program_editor`, `host`, `news_reader`, `assistant`. PIN sa ukladá ako `scrypt` s náhodnou soľou.
- `sessions(token_hash, user_id, created_at, last_seen_at)`
- `user_profiles(user_id, name, layout_json, output_mode, midi_map_json, shortcuts_json)`; viac profilov na používateľa, jeden aktívny.
- `history(id, ts, user_id, entity, entity_id, action, field, old_value, new_value)`. Zapisuje ju jediná pomocná funkcia `write()` v databázovej vrstve, ktorá v jednej transakcii urobí zmenu aj záznam histórie. Žiadny kód mimo nej nemení tabuľky s dátami. Na dotaz „kto naposledy menil intro v skladbe“ stačí `entity='asset', field='intro_end_ms'`.
- `settings(key, value_json)` (SMTP, výstupné zariadenia, cesty, now playing, Google Sheets).

### Knižnica

- `assets(id, kind, title, artist, album, year, genre, isrc, composer, publisher, file_path, file_hash, format, bitrate_kbps, sample_rate, channels, duration_ms, loudness_lufs, gain_db_auto, gain_db_manual, cover_path, lyrics, lyrics_source, mb_recording_id, cd_id, cd_track, advertiser, ad_author, category_id, tempo_bpm, energy, vocal, era, mood, output_override, added_at, ...)`
  - `kind`: `song`, `jingle`, `ad`, `promo`, `news`, `voice` (moderátorský vstup).
  - `vocal`: `male`, `female`, `group`, `none`. `energy` 1–5. `era` je desaťročie.
  - Skladateľ a vydavateľ sú tu kvôli výkazom pre SOZA.
- `markers(asset_id PK, cue_in_ms, intro_end_ms, outro_start_ms, mix_start_ms, mix_end_ms, fade_in_ms, fade_out_ms, loop_start_ms, loop_end_ms, loop_default_count)`
- `hooks(id, asset_id, name, start_ms, end_ms)` (viac hookov na skladbu)
- `asset_links(id, asset_id, kind, target_asset_id, note)`; `kind`: `play_after` (po tejto skladbe vždy tento jingel), `sibling` (iná verzia).
- `categories(id, name, color, kind)`; `kind`: `music` alebo `graphics`.
- `cds(id, title, barcode, shelf_code, note)`; skladba odkazuje cez `assets.cd_id`, `cd_track`.
- `saved_filters(id, name, owner_id, shared, query_json)`; `query_json` je strom podmienok nad poľami, ktorý sa prekladá do parametrizovaného SQL (žiadne SQL od klienta).
- `assets_fts` (FTS5) na hľadanie podľa interpreta, názvu a textu.

### Vysielanie

- `playlists(id, name, kind, owner_id)`; `kind`: `main` (hlavný eterový), `custom`, `template`.
- `playlist_items(id, playlist_id, order_key, asset_id NULL, type, title_snapshot, artist_snapshot, duration_ms, fixed_time_ms NULL, fixed_policy, planned_start_ms, output, pause_after, transition_json, intro_loops, status, show_date_id NULL)`
  - `order_key` je zlomkový reťazec (fractional indexing): vloženie a presun položky mení iba jeden riadok a dvaja klienti naraz sa nedostanú do konfliktu.
  - `fixed_policy`: `none`, `hard` (musí začať presne), `soft` (najskôr o tomto čase).
  - `status`: `planned`, `loaded`, `playing`, `played`, `skipped`.
  - `transition_json`: priebeh prechodu (dĺžka, krivka, ovplyvnenie hlasitosti predchádzajúcej a nasledujúcej položky).
- `jingle_pages(id, name, position)`, `jingle_buttons(id, page_id, slot, asset_id, label, color, shortcut)`
- `asrun(id, started_at, ended_at, asset_id NULL, kind, artist, title, isrc, composer, publisher, duration_played_ms, player, playlist_item_id, show_date_id NULL, user_id)`. Údaje o skladbe sa kopírujú do riadku, aby výkazy ostali správne, aj keď sa skladba neskôr upraví alebo zmaže.
- `players` nie je tabuľka, je to stav v pamäti engine, zrkadlený klientom (pozri protokol).

### Hudobné plánovanie

- `format_clocks(id, name, length_min)`, `clock_slots(id, clock_id, position, offset_s, kind, category_id NULL, graphics_kind NULL, fixed_asset_id NULL)`
- `rules(id, kind, params_json, enabled)`; `kind`: `artist_gap`, `title_gap`, `tempo_flow`, `daily_max_plays`, `category_run_max`.
- `plan_runs(id, from_date, to_date, created_by, created_at, seed)` a `plan_items(id, run_id, date, time, asset_id, slot_id, violations_json)`; po schválení sa plán prenesie do `playlist_items`.

### Plánovanie programu

- `semesters(id, name, kind ZS|LS, start_date, week_from, week_to, archived)`
- `shows(id, name, jingle_asset_id, sounder_asset_id, clock_id NULL, description)`
- `grid_slots(id, semester_id, weekday, start_min, end_min, show_id NULL, is_auto, responsible_user_id NULL)`; `slot_hosts(slot_id, user_id)`.
- `show_dates(id, slot_id, date, status, substitute_for_user_id NULL, substitute_user_id NULL, recording_asset_id NULL, note)`; `status`: `normal`, `substitute`, `recorded`, `cancelled`. Riadky sa generujú zo semestra a mriežky, ručné zásahy ich iba menia.
- `program_elements(id, show_id, kind, offset_min, order_index, asset_id NULL, note)`; `kind`: `promo`, `news`, `weather`, `traffic`, `contest`, `host_insert`.
- `contests(id, show_date_id, description, mechanism, winner_participant_id NULL)`, `contest_participants(id, contest_id, name, contact, note)`, `contest_recordings(id, contest_id, file_path, emailed_to, emailed_at)`
- Playlist relácie pre dátum nie je samostatná tabuľka: je to výber z `asrun` podľa `show_date_id`, export ide z neho.

## 5. Protokol WebSocket

Jedno spojenie `ws://<engine>:<port>/ws`. Text rámce s JSON, každá správa má pole `t` (typ). Verzia protokolu sa dohodne v `hello`. Schémy sú v `packages/protocol`.

### Obálky

```
klient → engine   { t:"cmd", id:"c17", name:"playlist.insert", args:{...} }
engine → klient   { t:"ack", id:"c17", ok:true, result:{...} }
                  { t:"ack", id:"c17", ok:false, error:{ code:"FORBIDDEN", message:"…" } }
engine → klient   { t:"evt", topic:"playlist:1", rev:4821, ops:[ ... ] }
```

Každý príkaz dostane `ack`. Zmenu stavu klient nikdy nepredpokladá lokálne, vykreslí ju až po udalosti (výnimka: drag & drop si drží optimistickú kópiu, kým nepríde potvrdenie).

### Spojenie a čas

1. `hello` (klient → engine): `{ t:"hello", proto:1, client:"web", name:"…" }`
2. `auth` : `{ t:"auth", user, pin }` alebo `{ t:"auth", token }`. Odpoveď `{ t:"welcome", user, role, token, serverTime, profile }`. Bez prihlásenia sa neprijme nič okrem `sys.*` a `auth`.
3. `sys.ping` { `c0` } → `sys.pong` { `c0`, `s` (čas enginu) }; z toho klient počíta posun.
4. `sub` { `topics:[…] }` → pre každý topic prvá správa `snap` s celým stavom a `rev`, potom `evt` s drobnými zmenami.

### Topics

| Topic | Obsah |
| --- | --- |
| `players` | stav prehrávačov A–D a režim (Live assist, Auto, Manuál) |
| `playlist:<id>` | položky a vypočítané plánované časy |
| `clock` | najbližšie pevné udalosti, ON AIR |
| `jingles` | strany a tlačidlá |
| `asrun` | nové záznamy as-run |
| `library` | zmeny v katalógu (len hlavičky, detail sa dopytuje) |
| `program` | semester, mriežka, dátumy relácií |
| `plan` | priebeh generovania hudobného plánu |
| `users` | zoznam pripojených a ich rola |

### Udalosti

`evt.ops` je pole operácií: `{ op:"upsert", entity, id, row }`, `{ op:"remove", entity, id }`, `{ op:"move", id, order_key }`. Každý topic má vlastné rastúce `rev`. Ak klient vidí medzeru v `rev`, pošle `resync` a dostane nový `snap`. Cez WebSocket netečú zvukové dáta ani peaks.

Stav prehrávača (`players`):

```
{ op:"upsert", entity:"player", id:"A", row:{
    phase:"idle|ready|playing|ending|error",
    itemId, assetId,
    startedAt,            // čas enginu, kedy sa položka reálne rozozvučala
    anchorPosMs, anchorAt, // kotva pozície, obnovuje sa každých 5 s
    durationMs, introEndMs, outroStartMs,
    output, gainDb } }
```

Klient z kotvy sám počíta zostávajúci čas v `requestAnimationFrame`. Nič sa neposiela po tikoch.

### Príkazy (výber)

- Prehrávače: `player.load`, `player.start`, `player.stop`, `player.pause`, `player.seek`, `player.cueNext`, `onair.setMode`, `onair.setOutputMode`
- Playlist: `playlist.insert`, `playlist.move`, `playlist.remove`, `playlist.update` (pevný čas, pauza, výstup, prechod, opakovania intra), `playlist.fitBeforeFixed` (návrh skrátenia) a `playlist.autoFit` (zapnutie automatiky), `playlist.insertJingleBetween`, `playlist.moveBeforeAdBlock`, `playlist.create`, `playlist.duplicate`
- Jingle panel: `jingle.fire`, `jingle.setButton`, `jingle.setPage`
- Knižnica: `asset.import` (cesta alebo nahratie po HTTP), `asset.update`, `asset.markers.set`, `asset.reanalyze`, `asset.lookupMetadata`, `asset.delete`, `asset.query` (s filtrom), `filter.save`, `cd.*`, `record.start`, `record.stop`
- Používatelia: `user.create`, `user.update`, `user.setPin`, `profile.save`, `profile.activate`
- História: `history.query`
- Plánovanie: `clock.*`, `rule.*`, `plan.generate`, `plan.apply`, `plan.fixViolation`
- Program: `semester.*`, `grid.*`, `showdate.update`, `element.*`, `contest.*`, `sheets.import`
- Systém: `settings.get`, `settings.set`, `midi.learn.start`, `midi.learn.cancel`

Práva podľa roly sa kontrolujú v engine pri každom príkaze (tabuľka v `apps/engine/src/server/permissions.ts`), UI iba skrýva ovládanie. Nesprávna rola dostane `FORBIDDEN`.

### HTTP

- `GET /` UI, `GET /api/now-playing` (JSON), `GET /api/now-playing.txt`
- `GET /media/:assetId` (audio s range requestami, na odposluch), `GET /peaks/:assetId`, `GET /cover/:assetId`
- `POST /upload` (import súborov z prehliadača), `GET /export/asrun.csv|xlsx`, `GET /export/show/:showDateId`
- Všetko okrem `/api/now-playing*` vyžaduje token zo `welcome`.

## 6. Dizajn a obrazovky (na orientáciu)

- Tokeny dizajnu v jednom súbore: pozadie tmavošedé (okolo `#1c1d20`, nie čierna), text vysoký kontrast, tri sémantické odtiene s rovnakým hue v stupňoch: hrá (zelená), končí (oranžová, posledných 10 s), chyba (červená). Naliehavosť vždy aj slovom.
- JetBrains Mono s `font-variant-numeric: tabular-nums` a preškrtnutou nulou (`zero` feature) pre všetky čísla.
- Minimálna veľkosť písma 14 px, cieľ dotyku aspoň 44 px, `100dvh`, focus ring ostáva.
- Moduly (dockview panely): Prehrávače, Playlist, Jingle panel, Hodiny, Detail položky, Knižnica, Editor, Plán programu, Hudobné plánovanie, Štatistiky, História, Nastavenia.

## 7. Otvorené body (potrebujem tvoje rozhodnutie)

1. **Poradie fáz.** V zadaní sú dva zoznamy: tvoj vlastný (3. zvyšok knižnice, 4. hudobné plánovanie, 5. program a výkazy) a ten, čo bol vložený spolu s Modulom 4 (3. program podľa štruktúry Rádia 9 a import z tabuľky, 4. zvyšok knižnice, 5. hudobné plánovanie a SOZA). Predpokladám tvoj vlastný, teda prvý. Výkazy pre SOZA sú v zadaní pri Module 3, ale vo fázach sú pri 5. fáze. Dám ich do fázy 4 spolu s hudobným plánovaním, ak nepovieš inak.
2. **Umiestnenie.** Projekt založím v `E:\CLAUDE\r9-playout`, na ploche bude iba odkaz (podľa predošlých aplikácií). Súhlasíš?
3. **GitHub.** Repo súkromné (ako pri tvojich ostatných aplikáciách)? Aký „odkaz na web“ dať do repa, keď web nemáme: napríklad stránku rádia, alebo ho nechať prázdny?
4. **Logo.** Na obrazovky aj README potrebujem logo R9 Playout. Máš logo Rádia 9 (v `E:\DATA\Logos`?), alebo mám navrhnúť vlastný znak?
5. **Linky v knižnici.** Predpokladám, že „linky“ pri skladbe sú väzby „po tejto skladbe vždy tento jingel/vstup“ (`asset_links`). Ak myslíš niečo iné (napr. odkazy na web), povedz.
6. **Audio rozhranie štúdia.** Aké zariadenia má štúdiové PC (karta s viac výstupmi, pre ktoré sa dá `setSinkId` zmerať)? Na vývoj použijem virtuálne výstupy a MIDI zariadenie nasimulujem. Skutočné meranie pod 20 ms urobím až na štúdiovom PC.
7. **Zabezpečenie.** Sieť štúdia je dôveryhodná, spojenie bude bez TLS (HTTP/WS). PIN je krátky, preto po 5 zlých pokusoch zámok na 60 s. Stačí?

## 8. Plán fázy 1 po schválení

1. Kostra monorepa, `protocol`, `core` (hodiny, prepočet playlistu) s testami.
2. Engine: DB a migrácie, WebSocket server s `hello`, `auth`, `sub`, `sys.ping`.
3. Audio host: AudioContext, prehrávač A, potom A–D, výstupy, mixér.
4. Knižnica: import (ffmpeg), peaks, EBU R128, editor značiek.
5. Playlist, jingle panel, hodiny, MIDI learn, fader start, as-run, now playing.
6. Meranie časovania a overenie, README s prvými screenshotmi, CHANGELOG.

V tejto fáze sa užívateľské účty zjednodušia na jedného administrátora, zvyšok prichádza vo fáze 2, ale tabuľky a protokol (`auth`, práva, história) budú hotové od začiatku, aby sa nič neprerábalo.
