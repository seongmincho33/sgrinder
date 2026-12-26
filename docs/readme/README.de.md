# sgrinder

[English](../../README.md) | [한국어](README.ko.md) | [日本語](README.ja.md) | [简体中文](README.zh-CN.md) | [Español](README.es.md) | [Português](README.pt-BR.md) | [Français](README.fr.md) | **Deutsch**

[![CI](https://github.com/seongmincho33/sgrinder/actions/workflows/ci.yml/badge.svg)](https://github.com/seongmincho33/sgrinder/actions/workflows/ci.yml)

**Verteilte HTTP-Lasttests mit verlässlichen Zahlen, auf der Hardware, die Sie schon haben.**

sgrinder ist ein in Rust geschriebenes Werkzeug für Lasttests. Sie schreiben Tests in Lua, starten sie mit einer einzigen Programmdatei oder über eine Weboberfläche mit mehreren Agenten und verfolgen die Ergebnisse live. Vorbild ist [nGrinder](https://github.com/naver/ngrinder).

![Bericht eines abgeschlossenen Tests in der Weboberfläche: alle Ziele erreicht, im Schnitt 2.595 Anfragen pro Sekunde, p95 von 74,2 ms](../images/report.png)

## Warum sgrinder

- **Genau.** In unseren Tests stimmten alle von sgrinder gemeldeten Anfragen und Fehler mit der Zählung des Zielservers überein. Die Latenz lag nur etwa 0,3 ms über der eigenen Messung des Servers, selbst bei 400 virtuellen Nutzern ohne Pause.
- **Sparsam.** 100 virtuelle Nutzer mit voller Geschwindigkeit auf einem Kern brauchten 26 MB Arbeitsspeicher. Es gibt keine JVM, die installiert oder abgestimmt werden muss.
- **Tests enden immer.** Weder ein Server, der nicht antwortet, noch ein Skript in einer Endlosschleife kann einen Test offen halten. Verliert ein Agent die Verbindung zum Controller, sendet er keine Last mehr.
- **Fehler zeigen sich früh und deutlich.** Schlägt die Vorbereitung eines Tests immer wieder fehl, stoppt er sofort. Verbindungsfehler, Zeitüberschreitungen, HTTP-Fehler und Skriptfehler werden getrennt gezählt.
- **Echte Perzentile.** Die Agenten senden vollständige Histogramme, die der Controller zusammenführt. p95 und p99 sind also nie Durchschnitte von Durchschnitten.

## Vergleich mit anderen Werkzeugen

Am 2026-12-18 haben wir mit fünf Werkzeugen dasselbe Szenario auf derselben Maschine mit 4 Kernen ausgeführt. Bei Anfragen pro Sekunde ist mehr besser, bei p99 gewinnt der Wert, der dem wahren am nächsten kommt, und sonst ist weniger besser.

| | sgrinder | Gatling | k6 | JMeter | Locust |
|---|---|---|---|---|---|
| p99-Latenz bei 400 Nutzern (wahrer Wert: 100 ms) | **100,35 ms** | 103 ms | 115,16 ms | 104 ms | **100 ms** |
| CPU-Zeit, 2.000 Nutzer für 60 s | **13,3 s** | 18,7 s | 19,9 s | 28,5 s | 19,4 s |
| Arbeitsspeicher, 100 Nutzer mit voller Geschwindigkeit | **26 MB** | 260 MB | 217 MB | 789 MB | 57 MB |
| Anfragen pro Sekunde auf einem Kern | 24.345 | **60.819** | 12.627 | 12.636 | 8.920 |
| Arbeitsspeicher, 10.000 Nutzer | 1.609 MB | **429 MB** | 2.586 MB | 2.196 MB | 445 MB |

Gatling liegt beim Durchsatz pro Kern und beim Arbeitsspeicher mit 10.000 Nutzern vorn. Die Zahlen gelten für den sgrinder-Commit `f27a022`. Seitdem ist der Speicherbedarf bei 10.000 Nutzern auf etwa die Hälfte gesunken, und wir arbeiten weiter an der Engine. [Details und Grenzen der Messungen (Englisch)](../benchmarks.md)

## Schnellstart

### Weboberfläche mit Docker

Sie brauchen Docker mit Compose.

```bash
git clone https://github.com/seongmincho33/sgrinder.git
cd sgrinder
docker compose --profile demo up -d --build --scale agent=3
```

Öffnen Sie <http://localhost:7777>, legen Sie einen Test mit dem Skript `examples/basic.lua` an und starten Sie ihn. Das Profil demo enthält einen Übungsserver, sodass Sie alles ausprobieren können, ohne ein echtes System zu berühren.

Neu bei Lasttests? Klicken Sie auf der Startseite auf **Tutorial starten**. Es führt Sie in etwa 5 Minuten durch den ersten Test, ganz ohne API-Schlüssel.

Der Controller hat noch keine Anmeldung. Geben Sie Port 7777 nur in einem vertrauenswürdigen Netzwerk frei.

### Kommandozeile

Sie brauchen [Rust](https://rustup.rs) und einen C-Compiler. In diesem Beispiel startet das erste Terminal einen Übungsserver, und das zweite testet ihn eine Minute lang mit 200 virtuellen Nutzern.

```bash
cargo build --release

# Terminal 1: a practice server
./target/release/sgrinder target

# Terminal 2: 200 virtual users for one minute
./target/release/sgrinder run examples/basic.lua -u 200 -d 1m --ramp-up 10s --out report.json
```

## Einen Test schreiben

`init` läuft einmal pro virtuellem Nutzer, `run` wiederholt sich bis zum Ende des Tests. Wenn Sie `check` die Antwort übergeben, werden fehlgeschlagene Antworten als Beispiele gespeichert.

```lua
options = { vusers = 50, duration = "30s", ramp_up = "5s" }

local users = data.csv("users.csv")          -- columns: id,password

function init(vu)                            -- once per virtual user
  vu.user = users:for_vu(vu)
end

function run(vu)                             -- repeated until the test ends
  local res = http.post(env.BASE_URL .. "/login", json.encode(vu.user), {
    name = "login",
    headers = { ["content-type"] = "application/json" },
  })
  check(res.status == 200, "login ok", res)  -- failed responses are kept as samples
  sleep(1)
end
```

```bash
./target/release/sgrinder run login.lua -e BASE_URL=https://staging.example.com
```

Mit `--rate 500` starten pro Sekunde 500 Durchläufe, egal wie langsam der Server wird. Mehr dazu in der [Skriptreferenz (Englisch)](../guide.md#scripts-lua-54).

## Was Sie bekommen

- **Weboberfläche:** Skripteditor mit Revisionen, Live-Diagramme, Berichte, geplante Läufe und der direkte Vergleich mehrerer Läufe.
- **Bestanden oder nicht:** Legen Sie Ziele für Fehlerrate und p95 fest und stoppen Sie einen Test automatisch, wenn er sie verfehlt.
- **Skripte importieren:** Beginnen Sie mit einer URL, einem `curl`-Befehl oder einer HAR-Datei.
- **Einfache Agenten:** Agenten bauen nur ausgehende Verbindungen zum Controller auf. Sie funktionieren daher hinter NAT und Firewalls ohne offene Ports.
- **KI, wenn Sie möchten:** ein Assistent, der Ihren Claude-API-Schlüssel nutzt, und ein MCP-Server für Werkzeuge wie Claude Code und Cursor. Jede Aktion, die Datenverkehr sendet, muss ein Mensch freigeben.

## Stand des Projekts

sgrinder ist noch jung (Version 0.1.0). Probieren Sie es zuerst auf einem Staging-System aus. Noch nicht verfügbar sind:

- andere Protokolle als HTTP/1.1 (etwa HTTP/2, gRPC und WebSocket)
- Benutzerkonten und Berechtigungen
- Überwachung des Zielservers
- Export nach Prometheus

## Mehr erfahren

- [Anleitung (Englisch)](../guide.md): Bereitstellung, Einstellungen, Skriptreferenz, KI und MCP
- [Messungen (Englisch)](../benchmarks.md): Methode, alle Ergebnisse und wo andere Werkzeuge gewinnen

Haben Sie einen Fehler, eine falsche Zahl oder eine holprige Übersetzung gefunden? [Eröffnen Sie ein Issue](https://github.com/seongmincho33/sgrinder/issues), gern in jeder Sprache.

Möchten Sie mithelfen? Alle sind willkommen: siehe [CONTRIBUTING.md](../../CONTRIBUTING.md) (auf Englisch). Sicherheitsprobleme bitte [vertraulich melden](../../SECURITY.md).

Testen Sie nur Systeme, die Ihnen gehören oder für die Sie eine Erlaubnis haben.

## Lizenz

[Apache License 2.0](../../LICENSE)
