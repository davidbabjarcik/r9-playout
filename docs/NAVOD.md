# R9 Playout: návod na používanie

Made by Lampa for Radio9 2026

Návod je pre moderátorov, hudobného dramaturga, programového redaktora a administrátora. Každá kapitola ukazuje, kde čo nájdeš a čo sa stane po kliknutí. Obrázky sú z ukážkových dát, nie z reálneho vysielania.

## 1. Spustenie a prihlásenie

1. Na štúdiovom PC spusti R9 Playout odkazom na ploche. Tým sa spustí engine, ktorý prehráva zvuk. Kým je okno zatvorené, nehrá nič.
2. Pri úplne prvom spustení sa vytvorí administrátor: zadáš meno a PIN (4 až 12 číslic) a klikneš na Vytvoriť administrátora.
3. Ďalší používatelia sa prihlasujú menom a PINom, ktorý im vytvorí administrátor v záložke Používatelia.
4. Na ďalších počítačoch v štúdiu otvor v prehliadači adresu enginu. Zobrazí ju záložka Nastavenia, v časti Pripojenie klientov, kde je aj tlačidlo Kopírovať adresy. Adresa vyzerá ako `http://192.168.1.20:8650`.

![Prihlásenie](screenshots/prihlasenie.png)

Čas určuje vždy engine na štúdiovom PC. Aj keď sa klient odpojí, vysielanie ide ďalej. V hornej lište vidíš stav spojenia, stav vysielania (ON AIR alebo MIMO VYSIELANIA), svoje meno a rolu.

### Roly

| Rola | Čo môže |
| --- | --- |
| Administrátor | všetko, vrátane nastavení, používateľov a mazania semestrov |
| Hudobný dramaturg | knižnica, hudobné plánovanie, história, playlist |
| Programový redaktor | knižnica, program (semestre, štruktúra, plán, relácie, súťaže, import), história, playlist |
| Moderátor / DJ | vysielanie (prehrávače, jingle panel), playlist, súťaže: účastníci, výherca, odoslanie nahrávky |
| Hlásateľ správ | vysielanie (prehrávače, jingle panel), playlist, pridávanie prvkov do súťaží |
| Asistent | playlist a knižnica |

Čo nemôžeš meniť, je v aplikácii sivé alebo sa po pokuse zobrazí upozornenie.

## 2. Vysielanie

Záložka Vysielanie je hlavná pracovná plocha. Je zložená z panelov, ktoré môžeš presúvať, meniť ich veľkosť, zatvoriť alebo otvoriť do nového okna.

![Vysielanie](screenshots/vysielanie.png)

### Prehrávače A až D

Každý prehrávač ukazuje stav (Prázdny, Pripravený, Hrá), názov, interpreta, zostávajúci čas a vlnu skladby.

- **Štart** spustí položku v prehrávači.
- **Vybrať** otvorí výber položky z knižnice.
- **Načítať ďalšiu** vloží do prehrávača ďalšiu položku z playlistu.
- Položku nahraješ aj pretiahnutím z playlistu alebo z knižnice na prehrávač.
- Posledných 10 sekúnd skladby sa odpočet zafarbí a text to zároveň hovorí, takže to rozoznáš aj bez farieb.

### Playlist

Playlist je poradie, v akom sa položky načítavajú. Má tri režimy:

- **Live assist**: ty spúšťaš štart, systém ti pripraví ďalšiu položku.
- **Auto**: položky nadväzujú samy podľa značiek prechodu.
- **Manuál**: nič sa nenačíta samo.

V riadku vidíš čas začiatku, typ (Pesnička, Správy, Jingel), názov, dĺžku a poznámku. Poznámka ukazuje, že položka má pevný čas (napríklad Pevne 00:54:07) alebo že pred ňou treba ticho. Tlačidlo Odstrániť vyhodí položku, Načítať ju dá do prehrávača, Vyčistiť odohrané zmaže už odohrané riadky.

Položky pridáš tlačidlom Zaradiť v paneli Hľadať vpravo dole, alebo ich pretiahneš z knižnice. Poradie meníš ťahaním.

### Pevný čas (správy)

Položka s pevným časom, napríklad správy o celej, sa spustí presne vo svoj čas. Ak by predošlá skladba presiahla tento čas, zapne sa skracovanie poslednej položky, keď je v Nastaveniach povolené Automaticky skracovať poslednú položku pred presným pevným časom. Hodiny v pravom hornom paneli ukazujú čas do najbližších správ.

### Jingle panel

Pod hodinami je mriežka tlačidiel s jinglami a zvučkami. Kliknutím alebo dotykom sa jingel spustí hneď. Tlačidlo Upraviť umožní priradiť tlačidlám položky z knižnice. Na tlačidle môže byť aj označenie skratky, napríklad F1. Tlačidlom Pridať stranu pribudne ďalšia strana tlačidiel.

### Rozloženie plochy

Úplne hore nad panelmi je Rozloženie. Vyber si uložené rozloženie, alebo si svoje ulož tlačidlom Uložiť ako nové. Tlačidlom Obnoviť predvolené sa vrátiš k pôvodnému. Tlačidlo Panel do nového okna vyberie jeden panel do vlastného okna, užitočné pre druhý monitor. Rozloženia sa ukladajú na engine k tvojmu účtu.

### Obrazovka pre televízor

Tlačidlo Obrazovka pre TV v hornej lište otvorí veľké zobrazenie pre štúdio: čas, stav vysielania, hrajúcu skladbu so zostávajúcim časom, zoznam Ďalej a odpočet do najbližšej položky s pevným časom. Otvor ju na počítači pripojenom k televízoru a daj ju na celú obrazovku.

![Obrazovka pre televízor](screenshots/tv.png)

## 3. Výstupy zvuku (zvukový pult)

Nastavuje administrátor v záložke Nastavenia, časť Výstup zvuku.

![Výstupy zvuku](screenshots/nastavenia-vystupy.png)

1. **Mix do jedného výstupu**: všetko ide jedným stereo výstupom. Engine robí prechody medzi skladbami sám podľa značiek.
2. **Samostatné výstupy**: každý prehrávač ide na vlastný kanál pultu. Až v tomto režime sa zobrazia voľby Prehrávač A, B, C a D.
3. V režime samostatných výstupov vyber pre každý prehrávač iný výstup. Voľba Ako hlavný výstup znamená, že prehrávač ide na hlavný výstup. Výstupy ponúka zvuková karta štúdiového PC, napríklad rôzne dvojice kanálov viackanálovej karty.
4. Zmena platí hneď. Ak je zoznam výstupov prázdny, engine beží bez zvukovej karty a nehrá nič, to je vývojový režim.

Ďalšie voľby v tejto časti:

- **Cieľová hlasitosť (LUFS)**: skladby sa pri importe merajú podľa normy EBU R128 a pri prehrávaní sa vyrovnajú na túto hodnotu. Štandard je -23.
- **Automaticky skracovať poslednú položku**: pred pevným časom skráti poslednú skladbu, aby sa stihol začať správny čas.

## 4. Fader start

Fader start spúšťa prehrávač otvorením fadera na mixpulte. Funguje cez MIDI, napríklad z Arduina, ktoré sa tvári ako USB MIDI zariadenie, a v režime Samostatné výstupy.

![Nastavenie fader startu](screenshots/nastavenia-fader.png)

1. V časti Fader start vyber Vstup MIDI. Ak ponechaš Všetky vstupy, počúva sa každé pripojené zariadenie.
2. Pri každom prehrávači sú tri akcie: **Štart (fader otvorený)**, **Stop** a **Načítať ďalšiu**.
3. Pri akcii stlač **MIDI learn**. Zobrazí sa výzva „Čakám na signál pre prehrávač…“. Otvor príslušný fader alebo stlač tlačidlo na zariadení. Signál sa uloží a namiesto slova „nepriradené“ sa pri akcii zobrazí jeho označenie. Tlačidlo Zrušiť pri akcii priradenie zmaže.
4. Ak chceš učenie prerušiť, stlač Zrušiť vo výzve.
5. Voľba **Pri zatvorení fadera zastaviť prehrávač a načítať ďalšiu položku** pridá bežné správanie pultu: zatvoríš fader, prehrávač sa zastaví a pripraví sa ďalšia položka.

Poznámka: latenciu MIDI štartu pod 20 ms treba zmerať na štúdiovej zostave s reálnym fader pultom. Bez zariadenia sa dá nastavenie vyskúšať len po zadaní signálu ručne.

## 5. Knižnica

Záložka Knižnica obsahuje všetky zvukové položky: skladby, jingle, správy, upútavky, nahrávky.

![Knižnica](screenshots/kniznica.png)

- **Import**: pretiahni súbory na pole Pusti sem zvukové súbory alebo klikni na Vybrať súbory. Pred importom vyber, akého typu sú (Pesnička, Jingel, Správy a podobne). Engine ich dekóduje cez ffmpeg, zmeria hlasitosť a vytvorí vlnu.
- **Nahrať zo vstupu**: nahrá zvuk zo vstupu štúdiovej karty priamo do knižnice, napríklad dabing alebo telefonát.
- **Hľadanie a filtre**: do poľa napíš interpreta, názov alebo album. Zoznam typov zúži výber. Rozbaľovací Filter ponúka uložené filtre, tlačidlo Upraviť filter vytvorí nový, napríklad „slovenská tvorba, pop, kratšie ako 4 minúty“.
- **Editor položky**: kliknutím na riadok sa vpravo otvorí vlna a značky. Môžeš nastaviť začiatok zvuku, koniec intra, začiatok outra, prechod, slučku, fade-in a fade-out. Tlačidlá Nastaviť na kurzor a Počúť pomáhajú nastaviť značku presne. Prehrať od kurzora, Prehrať intro, Prehrať koniec a Prehrať slučku ti dajú vypočuť, ako zafunguje prechod.

### Katalóg CD a kategórie

Záložka Katalóg ukazuje kategórie a CD. Skladba môže patriť do kategórie (napríklad Slovenská tvorba, Pop, Rock) a k albumu alebo CD. Z katalógu vieš doplniť online metadáta z databázy MusicBrainz (interpret, album, rok).

![Katalóg](screenshots/katalog.png)

## 6. Hudobné plánovanie

Záložka Plánovanie je pre hudobného dramaturga. Podľa pravidiel sa z knižnice vytvorí hudobný plán na každú hodinu.

![Plánovanie, plán](screenshots/planovanie-plan.png)

- **Formátové hodiny**: kostra hodiny. Určuješ, aké miesta v hodine sú aké, napríklad Hit, Slovenská tvorba, Žena, Pomalšia skladba.

  ![Formátové hodiny](screenshots/planovanie-hodiny.png)

- **Pravidlá**: odstup interpreta, odstup tej istej skladby, striedanie tempa, energie a hlasu, kvóty slovenskej tvorby.

  ![Pravidlá](screenshots/planovanie-pravidla.png)

- **Plán**: tlačidlo vygeneruje plán na vybraný čas a upozorní na porušenie pravidiel. Každú položku môžeš zameniť, odstrániť alebo presunúť.
- **Štatistiky**: ukážu podiel kategórií, tempo, energiu a opakovanie interpretov.
- **Výkaz SOZA**: export odohraných skladieb za obdobie do CSV alebo XLSX.

  ![Výkaz SOZA](screenshots/planovanie-vykaz.png)

## 7. Program vysielania

Záložka Program je pre programového redaktora. Hore sú podzáložky a výber semestra.

![Program, prehľady](screenshots/program-prehlad.png)

### Prvý postup od nuly

1. **Semestre**: vytvor semester, zadaj názov (napríklad ZS 2026), druh, začiatok a rozsah týždňov (napríklad 2 až 13). Starý semester archivuj, dá sa kedykoľvek znova otvoriť.
2. **Relácie**: vytvor relácie. Každá má vlastnú zvučku, jingel a formátovú hodinu pre hudbu.

   ![Relácia](screenshots/program-relacie.png)

3. **Štruktúra**: nastav týždennú mriežku. Pridaj slot: deň, čas od a do, reláciu a moderátorov. Slot môže byť aj **Automat** so zodpovednou osobou, vtedy ho vyplní hudobné plánovanie.

   ![Štruktúra](screenshots/program-struktura.png)

4. **Plán vysielania**: tlačidlo Doplniť termíny zo štruktúry vytvorí konkrétne dátumy pre každý týždeň semestra.
5. **Prehľady**: skontroluj mriežku týždňa, kto dnes vysiela, rozpis moderátora a voľné miesta.

### Úpravy plánu

V záložke Plán vysielania je každý termín jeden riadok.

- **Stav**: Naživo, Záskok, Záznam alebo Zrušené. Pri stave Záskok vyber, kto zaskakuje. Pri stave Záznam vyber nahrávku, ktorá pôjde namiesto živého vysielania. Zrušený termín sa nevysiela a v prehľade je červený a napísaný slovom.
- **Poznámka**: voľný text, napríklad dôvod zrušenia.
- **Pripraviť playlist**: vytvorí playlist termínu. V ňom je zvučka, jingel relácie, programové prvky (upútavka, správy, počasie, doprava, súťaž, moderátorský vstup) a hudba z formátovej hodiny relácie. Prvky s časom dostanú pevný čas od začiatku relácie. Prvky bez zvukového súboru sa vynechajú a program ti ich vypíše.
- **Playlist z vysielania**: stiahne CSV so skutočne odohranými položkami termínu.

Zmeny prvkov relácie (čas správ, poradie, zvučka) sa pri ďalšej príprave playlistu prejavia hneď. Každá zmena v pláne ide do histórie.

![Plán vysielania](screenshots/program-plan.png)

### Súťaže

V podzáložke Súťaže vytvor súťaž (názov, popis mechanizmu, relácia, dátum, stav) a pridaj účastníkov.

![Súťaže](screenshots/program-sutaze.png)

- **Nahrať hovor**: spustí nahrávanie zo vstupu a po Ukončiť nahrávanie sa nahrávka priradí účastníkovi.
- **Odoslať e-mailom**: pošle nahrávku na adresu nastavenú v Nastaveniach, v časti Odosielanie e-mailov. Pošta sa odosiela len po tvojom kliknutí.
- **Určiť za výhercu**: označí jedného výhercu súťaže.

### Import z Google Sheets

Podzáložka Import načíta štruktúru a plán z tabuľky Vysielanie Radio 9. Postup: v Google Sheets vyber Súbor, Stiahnuť, CSV, potom otvor Import, vyber druh tabuľky (štruktúra alebo plán), vlož CSV a stlač **Náhľad**. Náhľad nič nezapíše, len ukáže, čo by sa stalo. Ak je všetko v poriadku, stlač **Importovať**. Namiesto CSV môžeš vložiť odkaz na tabuľku zdieľanú na čítanie. Opakovaný import nevytvára duplicity.

Tabuľka štruktúry má v prvom riadku dni (Po, Ut, St, Št, Pi, So, Ne), v prvom stĺpci časy a v bunkách reláciu a moderátorov, napríklad „Ranná káva (Anna, Peter)“ alebo „Automat (Jana)“. Tabuľka plánu má stĺpce Dátum, Čas, Relácia, Moderátori, Poznámka. Moderátori sa párujú podľa mena používateľa, preto ich najprv vytvor v záložke Používatelia.

## 8. As-run, história a používatelia

- **As-run**: zoznam všetkého, čo sa naozaj odohralo, s časom a dĺžkou. Z neho sa robia playlisty termínov aj výkazy.

  ![As-run](screenshots/as-run.png)

- **História**: každá zmena v databáze: kto, čo, kedy, stará a nová hodnota. Dá sa hľadať a filtrovať.

  ![História](screenshots/historia.png)

- **Používatelia**: administrátor vytvára používateľov, nastavuje role, PINy a vypína účty.

  ![Používatelia](screenshots/pouzivatelia.png)

## 9. Nastavenia

Nastavenia môže meniť iba administrátor, ostatní ich len vidia.

- **Výstup zvuku**: viď kapitolu 3.
- **Fader start**: viď kapitolu 4.
- **Now playing**: aktuálna skladba je dostupná ako JSON na adrese `/api/now-playing` a ako text na `/api/now-playing.txt` pre RDS, stream alebo web. Súbor, do ktorého sa text zapisuje, môžeš nastaviť v tej istej časti.
- **Pripojenie klientov**: zoznam adries s tlačidlom Kopírovať adresy.
- **Odosielanie e-mailov**: server SMTP, port, šifrovanie, používateľ, heslo, odosielateľ a príjemca nahrávok. Heslo sa uloží len na štúdiovom PC a už sa nezobrazí. Tlačidlo Poslať skúšobný e-mail overí nastavenie.
- **O aplikácii**: autor programu.

![O aplikácii](screenshots/nastavenia-o-aplikacii.png)

## 10. Čo robiť, keď niečo nejde

| Problém | Riešenie |
| --- | --- |
| Neozýva sa zvuk | Skontroluj výstup v Nastaveniach. Ak je zoznam výstupov prázdny, engine beží bez zvukovej karty. |
| Prehrávač hlási chybu | Položku vymeň za inú a skontroluj, či súbor v knižnici ešte existuje. |
| Klient hlási „Pripájam sa k enginu“ | Skontroluj, či beží aplikácia na štúdiovom PC a či si v rovnakej sieti. |
| Fader nespustí prehrávač | Skontroluj režim Samostatné výstupy, vstup MIDI a znova stlač MIDI learn pri danej akcii. |
| Import hlási neznámych moderátorov | Vytvor ich v záložke Používatelia a import zopakuj. |
| E-mail sa neodošle | Použi Poslať skúšobný e-mail a skontroluj server, port, TLS a heslo. |

Ak sa nič z toho nepodarí, napíš administrátorovi a pošli mu čas a text hlásenia. Všetky zmeny sú v Histórii a všetko odohraté v As-run.
