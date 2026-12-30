# sgrinder

[English](../../README.md) | [한국어](README.ko.md) | [日本語](README.ja.md) | [简体中文](README.zh-CN.md) | [Español](README.es.md) | [Português](README.pt-BR.md) | [Français](README.fr.md) | **Deutsch**

[![CI](https://github.com/seongmincho33/sgrinder/actions/workflows/ci.yml/badge.svg)](https://github.com/seongmincho33/sgrinder/actions/workflows/ci.yml)

**Verteilte HTTP-Lasttests mit verlässlichen Zahlen, auf der Hardware, die Sie schon haben.**

sgrinder ist ein in Rust geschriebenes Werkzeug für Lasttests. Sie schreiben Tests in Lua, starten sie über die Kommandozeile, eine Terminal-Oberfläche (TUI) oder eine Weboberfläche mit mehreren Agenten und verfolgen die Ergebnisse live. Vorbild ist [nGrinder](https://github.com/naver/ngrinder).

![Bericht eines abgeschlossenen Tests in der Weboberfläche: alle Ziele erreicht, im Schnitt 2.595 Anfragen pro Sekunde, p95 von 74,2 ms](../images/report.png)

Sie bleiben lieber im Terminal? `sgrinder tui` braucht keinen Browser und funktioniert daher auch über SSH:

![Ein laufender Test in der Terminal-Oberfläche: Anfragen pro Sekunde, Antwortzeiten, fehlgeschlagene Anfragen und virtuelle Nutzer, live aktualisiert](../images/tui.png)

## Warum sgrinder

- **Genau.** In unseren Tests stimmten alle von sgrinder gemeldeten Anfragen und Fehler mit der Zählung des Zielservers überein. Die Latenz lag nur etwa 0,3 ms über der eigenen Messung des Servers, selbst bei 400 virtuellen Nutzern ohne Pause.
- **Sparsam.** 100 virtuelle Nutzer mit voller Geschwindigkeit auf einem Kern brauchten 22 MB Arbeitsspeicher. Es gibt keine JVM, die installiert oder abgestimmt werden muss.
- **Tests enden immer.** Weder ein Server, der nicht antwortet, noch ein Skript in einer Endlosschleife kann einen Test offen halten. Verliert ein Agent die Verbindung zum Controller, sendet er keine Last mehr.
- **Fehler zeigen sich früh und deutlich.** Schlägt die Vorbereitung eines Tests immer wieder fehl, stoppt er sofort. Verbindungsfehler, Zeitüberschreitungen, HTTP-Fehler und Skriptfehler werden getrennt gezählt.
- **Echte Perzentile.** Die Agenten senden vollständige Histogramme, die der Controller zusammenführt. p95 und p99 sind also nie Durchschnitte von Durchschnitten.

## Vergleich mit anderen Werkzeugen

Am 2026-12-26 haben wir mit sgrinder und [Gatling](https://gatling.io) dieselben Szenarien auf derselben Maschine mit 4 Kernen ausgeführt. Beide öffneten eine Verbindung pro virtuellem Nutzer.

| | sgrinder | Gatling |
|---|---|---|
| p99-Latenz bei 400 Nutzern (eigene Messung des Servers: 100,01 ms) | **100,22 ms** | 101 ms |
| CPU-Zeit, 2.000 Nutzer für 60 s | **5,6 s** | 19,3 s |
| Arbeitsspeicher, 2.000 Nutzer | **141 MB** | 244 MB |
| CPU-Zeit, 10.000 Nutzer für 60 s | **25 s** | 41 s |
| Arbeitsspeicher, 10.000 Nutzer | 594 MB | **386 MB** |
| Anfragen pro Sekunde auf einem Kern, nach dem Aufwärmen | 75.361 | 76.613 |

Beim maximalen Durchsatz pro Kern herrscht Gleichstand: Der Unterschied liegt innerhalb der Messgenauigkeit. Wenn Nutzer wie echte Menschen zwischen den Anfragen pausieren, braucht sgrinder weniger CPU. Gatling braucht bei 10.000 Nutzern weniger Arbeitsspeicher.

Die Zahlen gelten für den sgrinder-Commit `2d35631`, gebaut mit `scripts/build-pgo.sh`, wie die Downloads für Linux und macOS nach Version 0.3.0. Mit einem einfachen `cargo build --release` ist der maximale Durchsatz etwa 10 % niedriger. Eine ältere Version haben wir auch mit k6, JMeter und Locust verglichen. [Details und Grenzen der Messungen (Englisch)](../benchmarks.md)

## Schnellstart

### Installieren und starten

Linux oder macOS:

```bash
curl -fsSL https://github.com/seongmincho33/sgrinder/releases/latest/download/install.sh | sh
sgrinder start
```

Windows (PowerShell):

```powershell
irm https://github.com/seongmincho33/sgrinder/releases/latest/download/install.ps1 | iex
sgrinder start
```

Die Weboberfläche öffnet sich unter <http://localhost:7777>, ein Agent steht sofort bereit. Nur Ihr eigener Computer hat Zugriff. Für die Installation sind keine Administratorrechte nötig. Wird `sgrinder` nicht gefunden, öffnen Sie ein neues Terminal oder folgen Sie dem Hinweis des Installationsskripts.

Neu bei Lasttests? Klicken Sie auf der Startseite auf **Tutorial starten**. Es führt Sie in etwa 5 Minuten durch den ersten Test, ganz ohne API-Schlüssel.

### Agenten auf anderen Computern

Reicht die Last eines Computers nicht aus, installieren Sie sgrinder auf weiteren Computern genauso. Tragen Sie hier die Adresse des ersten Computers ein:

```bash
sgrinder start --listen 0.0.0.0:7777                 # der erste Computer
sgrinder agent --controller http://192.168.0.10:7777 # jeder weitere Computer
```

Geben Sie danach jeden neuen Agenten in der Ansicht **Agenten** frei. Wie es mit einem gemeinsamen Schlüssel ohne Freigabe geht, steht in der [Anleitung (Englisch)](../guide.md#agents-on-other-servers).

Der Controller hat noch keine Anmeldung. Geben Sie Port 7777 nur in einem vertrauenswürdigen Netzwerk frei.

### Kommandozeile

Installieren Sie sgrinder wie oben und speichern Sie dies als `first.lua`:

```lua
function run()
  http.get("http://127.0.0.1:8080/")
end
```

Starten Sie dann in einem Terminal einen Übungsserver und testen Sie ihn von einem zweiten aus eine Minute lang mit 200 virtuellen Nutzern:

```bash
sgrinder target                                  # terminal 1
sgrinder run first.lua -u 200 -d 1m --ramp-up 10s # terminal 2
```

Lieber eine Oberfläche im Terminal? Mit `sgrinder tui` wählst du ein Skript, verfolgst die Zahlen live und liest den Bericht. Ein Übungstest ist dabei, du kannst es also ausprobieren, ohne etwas zu schreiben.

Zum Bauen aus dem Quellcode brauchen Sie [Rust](https://rustup.rs) und einen C-Compiler: `cargo build --release`.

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
sgrinder run login.lua -e BASE_URL=https://staging.example.com
```

Mit `--rate 500` starten pro Sekunde 500 Durchläufe, egal wie langsam der Server wird. Mehr dazu in der [Skriptreferenz (Englisch)](../guide.md#scripts-lua-54).

## Was Sie bekommen

- **Weboberfläche:** Skripteditor mit Revisionen, Live-Diagramme, Berichte, geplante Läufe und der direkte Vergleich mehrerer Läufe.
- **Terminal-Oberfläche (TUI):** Mit `sgrinder tui` richten Sie einen Test ein, verfolgen ihn live und lesen den Bericht. Der Test läuft auf dem Rechner, an dem Sie arbeiten, und die Oberfläche gibt es auf Englisch und Koreanisch. [Mehr im Handbuch (Englisch)](../guide.md#terminal-ui)
- **Bestanden oder nicht:** Legen Sie Ziele für Fehlerrate und p95 fest und stoppen Sie einen Test automatisch, wenn er sie verfehlt.
- **Skripte importieren:** Beginnen Sie mit einer URL, einem `curl`-Befehl oder einer HAR-Datei.
- **Einfache Agenten:** Agenten bauen nur ausgehende Verbindungen zum Controller auf. Sie funktionieren daher hinter NAT und Firewalls ohne offene Ports.
- **KI, wenn Sie möchten:** ein Assistent, der Ihren Claude-API-Schlüssel nutzt, und ein MCP-Server für Werkzeuge wie Claude Code und Cursor. Jede Aktion, die Datenverkehr sendet, muss ein Mensch freigeben.

## Stand des Projekts

sgrinder ist noch jung. Probieren Sie es zuerst auf einem Staging-System aus. Noch nicht verfügbar sind:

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
