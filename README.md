# Dart Voice 🎯🎙️

Darts-App für **iOS und Android**: X01 (301/501/701) und Cricket, auch gegen den Computer. Die Ergebnisse trägst du per Sprache ein.
Gebaut mit Capacitor 8: Web-Oberfläche in `www/`, native Projekte in `ios/` und `android/`.

## Funktionen
- Spielmodi **301, 501, 701**
- **Single In / Double In / Master In** und **Single Out / Double Out / Master Out**
- **Cricket** (Standard und Cut Throat) mit Marks-Tafel und MPR-Statistik
- **Computergegner** in 5 Stärken: Anfänger (Ø ≈ 25), Hobby (≈ 40), Vereinsspieler (≈ 55), Profi (≈ 80), Weltklasse (≈ 95).
  Er wirft simuliert auf eine maßstabsgetreue Scheibe mit Streuung, spielt Checkout-Wege und Cricket-Taktik.
- 1–8 Spieler (Menschen und Computer gemischt), **Sets und Legs** („First to N“)
- Aufbau wie bekannte Zähl-Apps: Tab-Leiste (Spielen · Statistik · Einstellungen), Modus-Kacheln, Setup-Seite je Modus,
  großes Zahlenfeld mit Schnell-Scores, Abfrage „Darts zum Checkout“ und „Darts aufs Doppel“
- **Statistik**: 3-Dart-Average, First 9, Checkout-Quote, 180er/140+/100+/60+, High Finish, bestes Leg,
  Spielverlauf mit Detailansicht und Average-Trend (gespeichert auf dem Gerät)
- **Spracheingabe** (Deutsch) mit nativer Spracherkennung (iOS Speech Framework / Android SpeechRecognizer)
  - Freihand-Modus: Das Mikrofon bleibt an, du musst das Handy nicht anfassen.
  - Sprachausgabe sagt Score und Rest an („Einhundertachtzig! Spieler 2, du brauchst 121“).
- Checkout-Vorschläge je nach Out-Regel, Überworfen-Erkennung, unbegrenztes Rückgängig
- Tastenfeld als Alternative (Einzel-Darts oder Summe)
- Der Spielstand wird automatisch gespeichert, das Display bleibt während des Spiels an.

- **Online-Turniere** (wie bei vernetzten Dartsystemen): Turnier erstellen, Code oder Link teilen, K.-o.-System
  (zufällige Auslosung, Freilose) oder Liga (Jeder gegen jeden, Tabelle). Jeder spielt an seinem eigenen Handy,
  Eingaben und Ansagen des Gegners kommen live an, laufende Matches kann man als Zuschauer verfolgen.

## Online-Turniere einrichten (einmalig)
Die Online-Funktion nutzt Firebase (kostenloser Spark-Tarif) – Realtime Database und anonyme Anmeldung, kein eigener Server.
1. Auf https://console.firebase.google.com ein Projekt anlegen (Google Analytics kann aus bleiben).
2. **Authentication** → Jetzt starten → Anbieter **Anonym** aktivieren.
3. **Realtime Database** → Datenbank erstellen → Standort *europe-west1* → im gesperrten Modus starten.
   Unter **Regeln** den Inhalt von [`firebase-rules.json`](firebase-rules.json) einfügen und veröffentlichen.
4. Projekteinstellungen → Allgemein → „Meine Apps“ → Web-App (`</>`) hinzufügen → den angezeigten `firebaseConfig`-Block
   in [`www/js/firebase-config.js`](www/js/firebase-config.js) eintragen (die Werte sind öffentlich, geschützt wird über die Regeln).

## Sprachbefehle
| Was | Beispiele |
|---|---|
| Ganze Aufnahme | „hundertvierzig“, „180“, „sechsundzwanzig Punkte“, „kein Score“ |
| Einzelne Darts | „Triple 20, Doppel 16, Single 5“, „T20 T19 D12“, „zwanzig zwanzig fünf“ |
| Bull | „Bull“ / „Bullseye“ = 50 · „Single Bull“ / „25“ = 25 |
| Fehlwurf | „daneben“, „Miss“, „drei daneben“ |
| Korrektur | „rückgängig“, „zurück“, „Korrektur“ |
| Aufnahme beenden | „weiter“, „nächster“ |
| Überworfen | „überworfen“, „Bust“ |
| Cricket | Darts einzeln: „Triple 20, Doppel 19, daneben“ · eine Zahl allein = Single („zwanzig“ = S20) |

Wenn du nur eine Zahl sagst, gilt sie als Summe der Aufnahme. Sagst du zwei oder drei Zahlen ohne Zusatz, zählt jede als Single-Dart.
Bei Double/Master Out wertet die App eine Summe nur dann als Finish, wenn sie mit der Out-Regel überhaupt möglich ist.
Wer das Finish genau festhalten will, sagt die Darts einzeln an.

## Bauen

Voraussetzungen: Node 20 oder neuer. Für iOS: macOS mit Xcode 16 oder neuer und CocoaPods bzw. SPM. Für Android: Android Studio.

```bash
npm install
npm test            # Parser- und Regel-Tests
npx cap sync        # Web-Code in die nativen Projekte kopieren

npx cap open ios      # Xcode öffnen → Team/Signing wählen → auf iPhone starten
npx cap open android  # Android Studio öffnen → Run / Build APK
```

Berechtigungen sind schon eingetragen:
- iOS (`ios/App/App/Info.plist`): `NSMicrophoneUsageDescription`, `NSSpeechRecognitionUsageDescription`
- Android (`AndroidManifest.xml`): `RECORD_AUDIO` sowie Queries für Spracherkennung und TTS

Für den Store: Bundle-ID `de.dartvoice.app` in `capacitor.config.json` (und in Xcode/Gradle) auf deine eigene ID ändern.

### Schnell im Browser testen
`www/index.html` über einen lokalen Webserver öffnen (z. B. `npx serve www`).
Die Spracherkennung klappt dort in Chrome (Desktop/Android) und Safari. Am Handy brauchst du dafür HTTPS.

## Aufbau
- `www/js/parser.js`: wandelt gesprochenen deutschen Text in Darts bzw. Punkte um (Zahlwörter wie „hunderteinundvierzig“)
- `www/js/engine.js`: X01-Regeln (In/Out, Bust, Legs, Statistik, Undo)
- `www/js/cricket.js`: Cricket-Regeln (Standard, Cut Throat)
- `www/js/ai.js`: Computergegner (Wurf-Simulation und Taktik)
- `www/js/checkout.js`: Finish-Wege
- `www/js/speech.js`: Spracherkennung und Sprachausgabe (nativ über Capacitor-Plugins, im Browser über die Web Speech API)
- `www/js/stats.js`: Match-Protokolle und Statistik-Auswertung
- `www/js/caller.js`: Ansagen (Deutsch/Englisch)
- `www/js/tournament.js`: Turnier-Logik (K.-o.-Baum, Liga, Tabelle, Spiel aus dem Eingabeprotokoll)
- `www/js/net.js`, `www/js/online.js`: Firebase-Anbindung und Online-Oberfläche
- `www/js/app.js`: Oberfläche (Navigation, Setup, Spiel, Statistik, Einstellungen)
