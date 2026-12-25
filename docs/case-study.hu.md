# Synth KB – esettanulmány

[English version](../README.md)

A Synth KB szintetizátorokról és Eurorack modulokról szóló kérdésekre válaszol, és minden válasz mellett megmutatja a kézikönyv oldalát és a pontos idézetet. Ha a kézikönyvekben nincs válasz, ezt is megmondja.

**Technológiák:** Next.js, TypeScript, Python, FastAPI, LlamaIndex, PostgreSQL és pgvector, MCP, Docker, GitHub Actions.

## A probléma

A hangszerek adatai több száz PDF-kézikönyvben vannak szétszórva. Egy chatbot emlékezetből válaszol, és a rossz válasz ugyanolyan meggyőző, mint a jó. Ez komoly gond, ha valaki azt számolja, elég-e a tápegysége a moduljaihoz.

Az egyszerű vektoros keresés sem elég. A terméknevek rövidek és hasonlók (mk3 és mk4), az adatok táblázatokban vannak, a vektoros keresés pedig akkor is talál valamit, ha egyik kézikönyvben sincs válasz.

## A megoldás

**A modell javasol, a kód ellenőriz, és ember dönti el, mi jelenik meg.**

1. A felhasználó feltölt egy kézikönyvet, az adminisztrátor pedig jóváhagyja vagy elutasítja.
2. Egy háttérfolyamat feldolgozza a PDF-et, és kereshetővé teszi.
3. A modell kigyűjti a műszaki adatokat. Ezek vázlatok maradnak, amíg az adminisztrátor meg nem erősíti őket.
4. A kérdésekre egy LlamaIndex workflow válaszol: keres, megírja a választ, majd a kód ellenőrzi. A hibás választ a modell egyszer kijavíthatja.
5. Az AI-asszisztensek MCP-n keresztül, csak olvasásra érik el ugyanezt a tudást.

| Döntés | Indok |
|---|---|
| Minden idézetet és számot kód ellenőriz | A prompt csak kérheti a modellt a pontosságra, kikényszeríteni nem tudja |
| A válaszokat rögzített workflow írja, nem agent | A lépések mindig ugyanazok, így olcsóbb, gyorsabb és könnyebben tesztelhető |
| Egyetlen Postgres adatbázis tárolja a vektorokat, a szövegeket, a jogosultságokat és a feladatokat | A visszavont kézikönyv azonnal eltűnik a keresésből |
| A kigyűjtött adatokat ember erősíti meg | A hibás áramfelvételi adat rosszabb, mint a hiányzó |
| A számolást Python-kód végzi | A `check_rack` a hiányzó adatot nem veszi nullának, hanem jelzi, hogy az eredmény bizonytalan |
| A PDF-eket külön, korlátozott folyamat olvassa be | A feltöltött fájlok ismeretlenektől származnak |

## Kutató agent

A többlépéses kérdésekre LangGraph-alapú agent válaszol. Ilyen például: „Elfér ez a három modul 42 HP-ben, és elég hozzájuk 200 mA a +12 V-os ágon?” Az agent maga választja ki az eszközöket. Ha olyan adatra van szüksége, amelyet adminisztrátor még nem erősített meg, megáll, és jóváhagyást kér.

- A javasolt értékhez pontos idézet kell a termék saját kézikönyvéből. A számot és a mértékegységet kód ellenőrzi, mielőtt bárkit megkérdezne.
- Azt, hogy a modulok elférnek-e, kód dönti el, nem a modell.
- A jóváhagyás csak az adott kérdésre érvényes, az érték nem kerül a megerősített adatok közé.
- A `/research` oldalon követhetők a lépések, és ott lehet az értékeket jóváhagyni, javítani vagy elutasítani.
- Minden lépés Postgresbe kerül, mielőtt a következő pénzbe kerülne. Így a futás napokig várhat a jóváhagyásra, és hiba vagy újraindítás után onnan folytatható, ahol megállt.
- Legfeljebb 15 lépést tehet, és minden lépés a napi költségkeretet terheli.

A rögzített lépésekből álló válaszadás LlamaIndex workflow maradt. LangGraph ott kell, ahol a folyamatnak meg kell állnia egy emberi döntésnél, majd folytatódnia.

## Eredmények

45 kérdés nyolc kézikönyvről, mindegyik háromszor feltéve:

| | Eredmény |
|---|---|
| Helyes válasz a megválaszolható kérdésekre | 90-ből 90 |
| Helyes elutasítás, ha nincs válasz a kézikönyvekben | 45-ből 45 |
| A válasz megírásának medián ideje, keresés nélkül | 1,0 s |
| Átlagos modellköltség válaszonként | 0,00012 USD |

Ugyanezekkel a kérdésekkel hangoltam a promptot is, ezért az eredmény nem bizonyítja, hogy új kérdéseken is ilyen jól teljesít. A következő lépés egy elkülönített tesztkészlet.

## Mi romlott el, és mi javította meg?

- **Valódi idézet, hamis következtetés.** A modell pontosan idézett, majd nemmel válaszolt, mert a kézikönyv nem említett valamit. Ezt az idézetek ellenőrzése nem veszi észre. Most a modellnek először meg kell mondania, hogy a forrás tényleg kimondja-e a választ.
- **Jó szám, rossz mértékegység.** A „20 mm” állítást egy „20HP” értéket tartalmazó forrás is igazolhatta. Az ellenőrzés már a mértékegységet is nézi.
- **A jó oldal túl hátul volt.** A keresés gyakran a 30. hely mögé sorolta. Most egy reranker 100 találatból választja ki a legjobbakat.
- **A reranker összekeverte a termékeket.** Előrébb sorolta egy másik termék oldalát, ha azon szerepelt a keresett adat. Ha a kérdés megnevez egy terméket, a többi kézikönyv találatai már nem kerülnek a reranker elé.

## Költség, adatvédelem és biztonság

- A válaszoknak és az adatkigyűjtésnek közös napi költségkerete van, amelyből a rendszer minden hívás előtt lefoglalja a várható összeget.
- A nyelvi modelleket csak olyan szolgáltatók futtatják, amelyek nem gyűjtik az adatokat. Az embedding és a reranking közvetlenül a Voyage-nál fut, erre ez a szabály nem vonatkozik.
- A látogatók hálózati címét csak kulcsolt hash formájában tárolja a rendszer, és egy nap után törli.
- A kézikönyvek szerzői jogi védelem alatt állnak, ezért a fájlok nem nyilvánosak. A válaszokban csak rövid idézetek jelennek meg, oldalszámmal.

## Korlátok és következő lépések

- Az oldal még nem érhető el nyilvánosan. A telepítés elő van készítve, az éles image-eket a CI építi és indítja el.
- A kutató agent használatához fiók kell, mert drágább egy sima válasznál. Egyszerre egy kérdésre válaszol: ha a kérdésnek két része van, az egyik válasz nélkül maradhat.
- A szkennelt kézikönyveket nem kezeli, mert nincs benne OCR.
- Prompt injection elleni automatikus teszt még nincs.
- Az értékelés pénzbe kerül, ezért kézzel indítom, nem a CI futtatja.

Ezután a Langfuse-alapú tracing következik, majd az elkülönített tesztkészlet.
