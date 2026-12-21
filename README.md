# Zen‑Garten

Ein entspannendes Web‑Spiel nach dem Prinzip von *PowerWash Simulator*: Statt Dreck wegzuspritzen,
harkst du mit dem Finger unordentlichen Sand in einem Becken glatt – bis alles sauber geharkt ist.

**Stack:** Bun · TypeScript · Three.js · Lit

## Starten

```bash
bun install
bun run dev          # Dev-Server mit Hot Reload (http://localhost:3000)
bun run build        # Produktions-Build nach ./dist
bun run build:single # Alles in einer HTML-Datei nach ./dist-single
bun run typecheck
```

Zum Testen auf dem Handy: `bun run dev` und im selben WLAN die IP des Rechners öffnen
(z. B. `http://192.168.0.10:3000`), oder `dist/` auf einen beliebigen statischen Host legen.

## GitHub Pages

Jeder Push auf `main` baut das Spiel über `.github/workflows/deploy.yml` und veröffentlicht `dist/`
unter `https://heartcoders.github.io/zen-garden/`. Das muss einmalig im Repo eingestellt werden:
**Settings → Pages → Source: GitHub Actions**.

### Meta-Daten und Teilen

Titel, Beschreibung, Open Graph und Twitter-Card sind auf Englisch (`index.html`). Dazu kommen JSON-LD (`VideoGame`),
Favicon und Apple-Icon (`src/assets/meta/`, werden von Bun gebündelt) sowie in `public/` das Vorschaubild
`og-image.jpg` (1200×630), App-Icons, `site.webmanifest`, `robots.txt` und `sitemap.xml`.
`bun run build` kopiert `public/` unverändert nach `dist/`, weil Vorschaubild und Manifest feste URLs brauchen.

## Spielprinzip

- Es gibt kein Ende: **Runde für Runde** wird ein neues Becken **prozedural** aus Rundennummer + Spieler‑Seed
  erzeugt – Form (rechteckig, abgerundet, oval), Seitenverhältnis, Hügel, Kuhlen, Fußspuren, runde Kiesel,
  Steintürme und manchmal ein Bonsai. Die Schwierigkeit steigt langsam und nähert sich einem Maximum an.
- Mit dem Finger ziehst du den Rechen durch den Sand. Hohe Hügel und tiefe Kuhlen brauchen
  **mehrere Züge**. Geglätteter Sand wird hell und bekommt Rechenrillen.
- Ab 98,5 % wird der Rest automatisch geglättet (wie bei PowerWash). Dein Rechenmuster bleibt dabei unverändert.
- **Zeit** läuft ab der ersten Berührung. **Punkte**: 1.000 für die Fläche + Zeitbonus
  (10 Punkte pro Sekunde unter der Zielzeit) + 100 × Runde − 150 je umgestoßenem Steinturm.
  **Becken** zählt alle geschafften.

## Home-Bildschirm und Fotoalbum

- Der **Home-Bildschirm** zeigt gespielte Runden, Gesamtpunkte und die Zahl der Fotos und führt
  ins Spiel zurück. Im Spiel öffnet ihn das Haus-Symbol; die laufende Runde ruht so lange (die Zeit steht).
- Nach jeder geschafften Runde wird das Becken **fotografiert** (Blitz): flacher Blick mit dem Fenster
  im Hintergrund, als Polaroid mit Runde, Zeit, Punkten und Datum. Die Fotos liegen in IndexedDB in
  diesem Browser (max. 80) und lassen sich ansehen, teilen/speichern und löschen.

## Raum

- Die Becken stehen auf **Tatami** vor einer Lehmwand mit großem **Shoji-Fenster** (Kumiko-Sprossen,
  Papier-Oberlicht, überstrahlter Garten draußen).
- Die flache Abendsonne scheint durchs Fenster: Das Sprossengitter zeichnet sich als Lichtmuster
  auf Sand und Boden ab, **Lichtbahnen** hängen im Raum und Staubkörnchen glitzern darin.
- Der Raum richtet sich zu Rundenbeginn so aus, dass das Fenster hinter dem Becken liegt.

## Atmosphäre

Vor dem Fenster wiegt sich ein Ahornzweig und wirft tanzende Blattschatten auf den Sand. Im Raum
stehen ein Teeservice, Sitzkissen, ein Räucherstäbchen mit Rauchfaden und ein Rollbild; nachts
fliegen Glühwürmchen. Dazu leise Geräusche: Wind, Vögel am Tag, ein Windspiel am Abend, Grillen
in der Nacht (`src/game/ambience.ts`, `audio.ts`).

**Hintergrundmusik:** Japanische Garten-Ambience (`src/assets/zen-garden-music.m4a`, AAC 96 kbit/s, Schleife).
Sie startet nach der ersten Berührung, blendet sanft ein und pausiert, wenn der Tab im Hintergrund ist.
Die Lautstärke stellt man auf dem Home-Bildschirm ein und im Spiel über den Noten-Button unten rechts
(0 = aus). Der Wert wird gespeichert. „Ton aus“ schaltet auch die Musik stumm.

## Rendering

Die Szene wird in ein HDR-Ziel mit MSAA gerendert und dann zusammengesetzt (`src/game/post.ts`):

- **Volumetrische Lichtstrahlen:** Für jeden Bildpunkt wird der Sehstrahl in 14 Schritten abgetastet.
  Ob ein Punkt im Licht liegt, wird analytisch aus Sonnenrichtung und Fenstergitter berechnet – ohne
  Zugriff auf die Schattenkarte, deshalb sehr billig. Derselbe Test lässt die Staubkörnchen nur im
  Lichtkegel aufleuchten.
- **Ambient Occlusion** (8 Proben, Normalen aus der Tiefe) und Lichtstrahlen laufen in halber Auflösung.
- **Bloom** (⅛ Auflösung), leichte **Tiefenunschärfe** (¼ Auflösung, scharf auf dem Becken),
  **ACES-Tonemapping**, Vignette.
- **Sand:** Die Rillen liegen als Höhenfeld (64 Texel pro Einheit) vor. Der Shader leitet daraus Normalen
  ab und wirft in Sonnenrichtung **Mikroschatten** (5 Proben), sodass Rillen und Wülste bei flacher Sonne
  echte Schatten werfen. An den Enden des Rechens entstehen kleine Wülste.
- **Leistung:** Schattenkarte 2048 px auf Touch-Geräten, MSAA 2×, Pixelverhältnis höchstens 2. Fällt die
  Bildrate unter ca. 40 fps, wird schrittweise die Auflösung gesenkt (`adaptQuality` in `game.ts`) –
  die Effekte bleiben an.

## Raum

Teezimmer mit cremefarbenem Putz, hellem Hinoki-Holz und Tatami in Grün-Gold. Fast raumhohes
Shoji-Fenster mit tiefem Rahmen, vier Schiebeflügeln und echtem Sprossengitter, darüber ein
Papier-Oberlicht. Daneben eine **Tokonoma** mit Rollbild und Ikebana. Draußen Veranda, Moosgarten,
Bambus und Ahorn (durch die Tiefenunschärfe weich). Die Kamera schaut flacher als früher, damit
Fenster und Wand über dem Becken zu sehen sind, und dreht höchstens 60° nach links oder rechts.

## Geschlossener Raum

Das Zimmer hat vier Wände mit Holzständern und umlaufendem Riegel. Die Wände sind höher, als die
Kamera je kommt, und die Kamera lässt sich höchstens 60° nach links oder rechts um das Becken
drehen – sie bleibt also immer im Zimmer und kann nie hinter die Fensterwand oder über eine Wand
schauen. Wände, durch die die Kamera von außen blickt, werden ausgeblendet (`AZ_LIMIT` in `game.ts`).

## Tageszeiten

Jede Runde rückt der Tag weiter: **Morgen** (kühles, tiefes Licht, viel Staub in den Strahlen),
**Mittag** (hohe, weiße Sonne – nur ein schmaler Lichtstreifen fällt herein), **Abend** (goldene,
flache Sonne) und **Nacht** (Mondlicht, flackernde Papierlaterne). Sonne/Mond, Licht, Umgebung,
Fensterblick, Papier-Oberlicht und Lichtbahnen ändern sich mit (`src/game/daytime.ts`).

## Web-Adresse auf den Fotos

Unten auf jedem Foto steht die Adresse des Spiels. Standard: automatisch die Domain, auf der das
Spiel läuft (im Claude-Artifact dessen Link). Eine feste Adresse setzt du in `src/config.ts`:

```ts
export const PHOTO_URL = "zen-garten.de";
```

## Micro-Animationen

Hochzählende Zahlen (Punkte, Statistik, Summe), federnde Knöpfe, Symbol-Animationen (Haus hüpft,
Auge blinzelt, Pfeile drehen), Glanz auf dem Fortschrittsbalken mit Meilensteinen bei 25/50/75 %,
wackelnde Tempo-Anzeige bei zu hohem Tempo, eingleitende HUD-Leisten, Enso-Pinselstrich und
gestaffeltes Einblenden auf dem Home-Bildschirm, Stempel für Bestzeit, „Entwickeln“ des Fotos.
Bei „Bewegung reduzieren“ im System sind alle Animationen aus.

## Steuerung

| Eingabe | Wirkung |
| --- | --- |
| 1 Finger / linke Maustaste ziehen | rechen |
| 2 Finger drehen | Kamera drehen |
| 2 Finger auseinander/zusammen | zoomen |
| 2 Finger verschieben | Ansicht verschieben (wenn hineingezoomt) |
| Knöpfe ⟲ ⟳, Tasten Q/E oder ←/→ | um 45° drehen |
| rechte Maustaste / Shift + ziehen, Mausrad | drehen, zoomen |

## Steine und Bonsai

- **Kiesel** sind runde, polierte Flusssteine (Schiefer, Basalt, Sandstein, Granit, teils mit Quarzader).
- **Steintürme** aus 2–5 gestapelten Kieseln: Mit mittlerem Tempo daneben wackeln sie (Warnung),
  bei zu hohem Tempo fallen sie um. Die Steine fliegen, rollen und kippen mit einfacher Physik,
  hinterlassen Krater und Schleifspuren, und wo sie liegen bleiben, werden sie zu neuen Hindernissen.
- **Bonsai** (Wacholder-Stil) in glasiertem Topf mit Moos: Stamm mit S-Kurve und Wurzelansatz,
  Äste im goldenen Winkel, Laubpolster, die sich leicht im Wind wiegen.
- „Hinweis“ lässt unfertige Stellen kurz aufleuchten. Fortschritt wird in `localStorage` gespeichert.

## Teich

Ab Runde 2 hat etwa jedes dritte Becken einen **Mini-Teich**. Er hat einen eigenen Zufallsgenerator, darum bleiben
Becken ohne Teich in bestehenden Spielständen unverändert. Der Teich zählt nicht zur Harkfläche.

- **Form:** nierenförmiger Umriss aus Rauschen, flache Uferböschung, nasser Sandstreifen und ein paar Uferkiesel.
  Am Grund liegen Schlamm, Kies und Moos.
- **Wasser** (`src/game/pond.ts`): planare Spiegelung des Raums (eigener Render-Pass mit halber Auflösung,
  auf Touch-Geräten ~⅓, mit schräger Clip-Ebene). Dazu Fresnel, Trübung nach Wassertiefe, ruhige Kräuselwellen und
  Sonnenglitzern nur dort, wo das Fensterlicht auf das Wasser fällt.
- **Wellen:** Höhenfeld-Simulation (96×96). Rechen, Koi, Tropfen und Sandspritzer stoßen Wellen an,
  das Ufer wirft sie zurück.
- **Kaustiken** tanzen auf dem Teichgrund, nur im Lichtmuster des Shoji-Gitters.
- **Dunst:** Im volumetrischen Pass (`post.ts`) liegt über dem Wasser ein feiner Schleier, in dem die Lichtbahnen sichtbar werden.
- **Leben:** 1–3 Koi (Kohaku, Showa, Ogon, Tancho) schwimmen mit Schwanzschlag, weichen dem Rechen aus und kommen
  ab und zu an die Oberfläche. Dazu Seerosen, manchmal mit Blüte, und Ahornblätter, die auf den Wellen treiben.
- **Ton:** leises Plätschern und Tropfen, „Plopp“, wenn der Rechen eintaucht.
- Zum Testen: `?pond=1` an die URL hängen, dann hat jedes Becken einen Teich.

## Sand-Physik

- **Materialtransport:** Der Rechen nimmt Sand von Hügeln auf und schiebt ihn als Wall vor sich her.
  Mitgeführter Sand füllt Kuhlen. Das Becken enthält genau so viel Sand, dass es glatt werden kann.
- **Wülste:** Trägt der Rechen zu viel, quillt Sand an den Enden heraus. Beim Loslassen fällt der Rest
  als Häufchen vor den Rechen.
- **Abrutschen:** Zu steile Hänge (über ~32° Böschungswinkel) rutschen nach.
- **Tempo:** Die Wischgeschwindigkeit wird relativ zur Beckengröße gemessen. Wer zu schnell wischt,
  bekommt verwackelte, abreißende Rillen, unebenen Sand und Sandspritzer, die anderswo landen und
  schon fertige Stellen wieder verderben. Eine Stelle zählt nur als fertig, wenn sie glatt **und** ordentlich
  geharkt ist. Die Tempo-Anzeige unten zeigt, wie ruhig du rechst.

## Grafik

- **Steine** werden komplett im Shader erzeugt: fünf Gesteinsarten (Basalt, Granit mit Biotit-,
  Feldspat- und Quarzkörnern, geschichteter Sandstein, grauer Kiesel mit Quarzadern, Serpentin),
  Mikrorelief über Bump-Mapping aus 3D-Simplex-Noise, variable Rauheit, Poren, Sandstaub an der
  Unterseite und Kontaktverschattung. Die Formen sind asymmetrisch wie echte Flusskiesel.
- **Bonsai**: Nadelwerk aus tausenden instanzierten Wacholder-Zweigkarten (Alpha-Textur) um einen
  dunklen Kern, Rinde mit Längsfurchen und Flechten, Topf mit Glasurverlauf, Tonfuß und Sprenkeln,
  Moosdecke.
- **Licht**: weicher, warmer Himmel als Umgebungslicht (PMREM) mit Sonnenhof, Rückstrahlung vom Sand,
  hochaufgelöste Schatten (4096 px am Desktop, 2048 px auf Touch-Geräten).

- Grobe Form als Geometrie, feine Rillen/Körnung als hochauflösende Detailtextur (64 Texel pro Einheit),
  die im Shader Normalen und Schattierung in den Rillen erzeugt.
- Glitzernde Sandkörner, Umgebungsverdeckung am Rahmen und an den Steinen, Umgebungslicht (IBL).
- Prozedurale Texturen für Holzrahmen, Granitrand und Schieferboden; Steine mit Bruchflächen.

## Aufbau

```
src/
  main.ts               Einstieg
  game/
    noise.ts            Seed-PRNG + Simplex-Noise
    basin.ts            Prozedurale Becken (Form, Höhenfeld, Steine, Maske)
    sand.ts             Sandfeld: Physik, Rillen-Detailtextur, Fortschritt, Shader
    spray.ts            Sandspritzer als Partikel, die wieder im Sand landen
    stones.ts           Kiesel-Geometrie, Steintürme mit Wackeln/Umfallen/Physik
    bonsai.ts           Prozeduraler Bonsai mit Topf
    pond.ts             Mini-Teich: Wasser-Shader, Spiegelung, Wellen, Koi, Seerosen, Blätter
    room.ts             Raum: Tatami, Shoji-Fenster, Lichtbahnen, Staub
    photos.ts           Fotoalbum (IndexedDB), Teilen/Speichern
    daytime.ts          Tageszeiten (Licht-Presets)
    world.ts            Rahmen (Holz/Stein), Steine, Boden
    rake.ts             3D-Rechen, der dem Finger folgt
    audio.ts            Prozeduraler Sand-Sound + Klangschale (WebAudio)
    storage.ts          Spielstand
    game.ts             Szene, Kamera (Fit, Drehen, Zoom), Gesten, Spielablauf, Runden
  ui/
    zen-app.ts          Root-Element, verbindet Spiel und UI
    zen-hud.ts          Zeit / Punkte / Becken / Fortschritt / Knöpfe
    zen-home.ts         Home-Bildschirm mit Statistik und Album
    zen-photo.ts        Foto-Ansicht
    zen-count.ts        Hochzählende Zahl
    icons.ts            Tageszeit-Symbole
  config.ts             Web-Adresse für die Fotos
    zen-overlay.ts      Runde-geschafft-Karte mit Foto
```

## Stellschrauben

- `sand.ts → DEFAULT_RAKE`: Breite des Rechens, Zinkenabstand, Rillentiefe
- `sand.ts → rakeStep`: Abtragrate (`b * 0.22`), Wall vor dem Rechen, Seitenwülste, Verdichtung (`load *= 0.982`)
- `game.ts → strokeTo`: Tempo-Kurve (`smoothstep(norm, 0.85, 2.8)` in Beckenlängen/s);
  Stufen: ruhig > 0,85, zügig > 0,6, schnell > 0,4, darunter zu schnell
- `stones.ts → interact`: Turm wackelt unter Ruhe 0,8, fällt unter 0,42
- `basin.ts → generateBasin`: Größe, Hügelhöhe und Anzahl der Merkmale pro Schwierigkeit
- `basin.ts → makePond`: Teich-Häufigkeit (`0.4`), Größe, Tiefe, Anzahl Koi/Seerosen/Blätter
- `pond.ts → WATER_FRAG`: Spiegelstärke (`mix(F, 1.0, 0.07)`), Trübung (`depth * 10.0`), Wasserfarben `WATER_COLORS`
- `game.ts → AUTO_FINISH_AT`, `par`: Auto-Abschluss und Zielzeit
