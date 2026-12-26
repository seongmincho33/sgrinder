import type { TermTexts } from '../../types'

export const terms: TermTexts = {
  tps: {
    title: 'TPS (Transaktionen pro Sekunde)',
    summary: 'In einer Sekunde abgeschlossene Anfragen. Das grundlegendste Maß dafür, was ein Server schafft',
    body: `Transactions Per Second: die Anzahl der [[request|Anfragen]], die innerhalb einer Sekunde vollständig beantwortet wurden. Erfolge und Fehlschläge zählen beide.

Wenn zusätzliche [[vuser|Vusers]] die TPS nicht mehr erhöhen und nur die [[mtt|Antwortzeiten]] verlängern, ist der Server nahe an der [[saturation|Sättigung]].

TPS, Vusers und Antwortzeit hängen über das [[littles-law|Gesetz von Little]] zusammen.`,
  },
  'peak-tps': {
    title: 'Spitzen-TPS',
    summary: 'TPS im besten Ein-Sekunden-Intervall des Tests',
    body: `Die höchsten [[tps|TPS]] aller [[sampling-interval|Abtastintervalle]].

Die mittleren TPS wirken oft niedrig, weil sie den [[ramp-up|Ramp-up]] und das Testende enthalten. Die Spitzen-TPS zeigen, was der Server kurz geschafft hat. Das kann ein einzelner Ausschlag sein. Prüfe daher im [[timeline|Zeitverlaufsdiagramm]], ob die TPS in der Nähe dieses Werts blieben.`,
  },
  mtt: {
    title: 'MTT (mittlere Antwortzeit)',
    summary: 'Mittlere Zeit vom Senden einer Anfrage bis zum Empfang der ganzen Antwort',
    body: `Mean Test Time: die mittlere Zeit vom Senden einer Anfrage bis zum Empfang des letzten Bytes des Antwort-Bodys, in Millisekunden (ms).

Ein Mittelwert verdeckt leicht einige langsame Anfragen. [[percentile|Perzentile]], vor allem [[p95]] und [[p99]], beschreiben genauer, wie langsam es sich für Nutzer anfühlt.

Im Vergleich mit der [[mttfb|MTTFB]] erkennst du, ob der Server spät zu antworten begann oder ob die Antwort groß war und lange zum Laden brauchte.`,
  },
  mttfb: {
    title: 'MTTFB (mittlere Zeit bis zum ersten Byte)',
    summary: 'Mittlere Zeit vom Senden einer Anfrage bis zum ersten Byte der Antwort',
    body: `Mean Time To First Byte: wie lange der Server braucht, um eine Anfrage zu empfangen, zu verarbeiten und mit der Antwort zu beginnen.

[[mtt|MTT]] minus MTTFB ist die Zeit für das Herunterladen des Antwort-Bodys.
• Lange MTTFB: Der Server verarbeitet langsam (Datenbank, externe Aufrufe, Warten auf Sperren)
• Kurze MTTFB, aber lange MTT: Die Antwort ist groß oder das Netzwerk ist eng (siehe [[bandwidth|Antwort-Bytes]])`,
  },
  percentile: {
    title: 'Perzentil',
    summary: 'Der Wert an einer bestimmten %-Stelle, wenn Antwortzeiten von schnell nach langsam sortiert sind',
    body: `Sortiere 100 Anfragen von der schnellsten zur langsamsten: Die Zeit der 95. ist [[p95]]. Das bedeutet „95 % der Anfragen waren innerhalb dieser Zeit fertig“.

Anders als der [[mtt|Mittelwert]] verdecken Perzentile die langsamen Anfragen nicht. Ziele für Antwortzeiten (SLO) werden deshalb meist damit festgelegt, zum Beispiel „p95 höchstens 300 ms“.

sgrinder berechnet Perzentile durch Zusammenführen von [[hdr-histogram|HDR-Histogrammen]]. Es mittelt nie die Perzentile verschiedener Agenten, das Ergebnis ist also genau.`,
  },
  p50: {
    title: 'p50 (Median)',
    summary: 'Die Hälfte der Anfragen war schneller, die andere Hälfte langsamer',
    body: `Das 50-%-[[percentile|Perzentil]]. Es liegt nahe an der „üblichen“ Antwortzeit, die die meisten Nutzer erleben.

Ist p50 viel niedriger als der [[mtt|Mittelwert]], ziehen einige sehr langsame Anfragen den Mittelwert nach oben.`,
  },
  p95: {
    title: 'p95',
    summary: '95 % der Anfragen waren innerhalb dieser Zeit fertig',
    body: `Das 95-%-[[percentile|Perzentil]]. Eine von 20 Anfragen war langsamer. Es zeigt also, was echte Nutzer häufig als langsam erleben.

Steigt p95 bei wachsender Last, während [[p50|p50]] gleich bleibt, bildet sich oft irgendwo im Server eine Warteschlange (Verbindungspool, Sperren, Threads).`,
  },
  p99: {
    title: 'p99',
    summary: '99 % der Anfragen waren innerhalb dieser Zeit fertig',
    body: `Das 99-%-[[percentile|Perzentil]]. Es zeigt die sehr langsamen Anfragen, die einmal unter 100 vorkommen, auch Tail-Latenz genannt.

Ruft eine Seite mehrere APIs auf, trifft wahrscheinlich eine davon p99. Nutzer spüren es daher öfter, als man denkt. Häufige Ursachen sind GC-Pausen, Wiederholungen kurz vor einem Timeout und kalte Caches.`,
  },
  stddev: {
    title: 'Standardabweichung',
    summary: 'Wie stark die Antwortzeiten um den Mittelwert schwanken',
    body: `Zeigt, wie weit die Werte um die [[mtt|mittlere Antwortzeit]] streuen. Ist die Standardabweichung größer als der Mittelwert, sind die Antwortzeiten sehr ungleichmäßig. Vertraue dann den [[percentile|Perzentilen]] statt dem Mittelwert.`,
  },
  'hdr-histogram': {
    title: 'HDR-Histogramm',
    summary: 'Datenstruktur, die Antwortzeiten mit wenig Speicher genau erfasst',
    body: `Statt jede Antwortzeit zu speichern, zählt es, wie viele in jeden von sehr vielen schmalen Bereichen fallen. Es erfasst 1 Mikrosekunde bis 1 Stunde mit 3 signifikanten Stellen.

Histogramme mehrerer [[agent|Agenten]] lassen sich einfach addieren, daher sind [[percentile|Perzentile]] auch nach dem Zusammenführen genau. Perzentile zu mitteln ergibt falsche Werte, und das macht sgrinder nie.`,
  },
  'error-rate': {
    title: 'Fehlerrate',
    summary: 'Anteil aller Anfragen, die fehlgeschlagen sind',
    body: `Fehlgeschlagene [[request|Anfragen]] ÷ alle Anfragen. Es gibt [[error-kinds|mehrere Arten]] von Fehlern.

In einem Lasttest ist der Moment wichtig, ab dem die Fehlerrate nicht mehr 0 ist. Hohe [[tps|TPS]] bedeuten nichts, wenn Fehler darunter sind. Sieh dir den [[timeline|Zeitverlauf]] zusammen mit der Anzahl der [[vuser|Vusers]] an, um zu erkennen, wann die Fehler begannen.`,
  },
  'error-kinds': {
    title: 'Fehlerarten',
    summary: 'Fehlschläge nach Ursache: timeout, connect, http_4xx, http_5xx',
    body: `sgrinder zählt Fehlschläge getrennt nach Ursache.
• timeout: keine Antwort innerhalb des [[timeout|Anfrage-Timeouts]]. Der Server ist sehr langsam oder hängt
• connect: Die Verbindung selbst schlug fehl. Der Server ist aus, ein Verbindungslimit ist erreicht oder eine Firewall blockiert
• http_4xx: Der Server hält die Anfrage für falsch (404, 401, 429 usw.). Oft ein Problem im Skript oder in den Testdaten
• http_5xx: ein Fehler im Server (500, 502, 503). Häufig, wenn er die Last nicht verkraftet

[[script-error|Skriptfehler]] stammen aus dem Lua-Skript und nicht vom Server, deshalb werden sie getrennt gezählt.`,
  },
  'script-error': {
    title: 'Skriptfehler',
    summary: 'Ein Fehler beim Ausführen des Lua-Skripts (Tippfehler, nil-Wert usw.)',
    body: `Ein Fehler im Code des [[script|Skripts]], unabhängig von der Antwort des Servers. Zum Beispiel eine nicht vorhandene Variable oder eine leere Antwort, die als [[json|JSON]] gelesen wird.

Der Test stoppt dabei nicht, nur diese [[iteration|Iteration]] wird übersprungen. Erstmals auftretende Fehler erscheinen sofort auf dem Bildschirm. Eine [[validation|Prüfung]] vor dem Start findet die meisten.`,
  },
  check: {
    title: 'check',
    summary: 'Prüfung im Skript, ob die Antwort wie erwartet ist',
    body: `Wird im Skript als check(Bedingung, "Name") geschrieben, zum Beispiel check(res.status == 200, "Bestellung angelegt").

Auch ein HTTP 200 kann falschen Inhalt haben. Checks haben eine eigene Erfolgsquote und finden daher Fälle wie „die Antwort war schnell, aber falsch“. Fehlgeschlagene Checks zählen getrennt von der [[error-rate|Fehlerrate]].`,
  },
  request: {
    title: 'Anfrage (in nGrinder ein „Test“)',
    summary: 'Eine HTTP-Anfrage des Skripts. Die Statistik wird pro Name geführt',
    body: `Ein Aufruf wie http.get oder http.post im Skript. Gibst du ihm mit der Option name einen Namen, werden [[tps|TPS]], [[mtt|Antwortzeit]] und [[error-rate|Fehler]] pro Name gezählt. In nGrinder hieß das „Test“.

Ohne Namen wird „Methode + Pfad“ verwendet. Enthält der Pfad eine ID wie /users/123, wächst die Zahl der Namen endlos. Setze daher immer name.`,
  },
  iteration: {
    title: 'Iteration',
    summary: 'Ein vollständiger Durchlauf der Funktion run() durch einen Vuser',
    body: `Jeder [[vuser|Vuser]] wiederholt das run() des Skripts, bis der Test endet. Ein Durchlauf ist eine Iteration und kann mehrere [[request|Anfragen]] enthalten.

Ist die [[threshold|Endbedingung]] eine Anzahl von Iterationen, führt jeder Vuser so viele aus und ist dann fertig.`,
  },
  vuser: {
    title: 'Vuser (virtueller Nutzer)',
    summary: 'Ein simulierter Nutzer, der das Skript gleichzeitig mit den anderen ausführt',
    body: `Ahmt einen echten Nutzer nach, indem er das Skript in [[iteration|Iterationen]] ausführt. Die Anzahl der Vusers ist „wie viele Personen es gleichzeitig nutzen“.

Vusers sind nicht dasselbe wie TPS. Während ein Vuser auf eine Antwort wartet oder eine [[think-time|Denkzeit]] einlegt, sendet er nichts. Den Zusammenhang erklärt das [[littles-law|Gesetz von Little]].

Vusers gesamt = Anzahl der [[agent|Agenten]] × Vusers pro Agent. Ein Vuser ist in sgrinder eine asynchrone Aufgabe, ein Agent führt daher problemlos Tausende aus. Er fasst Prozesse × Threads aus nGrinder in einer Zahl zusammen.`,
  },
  'littles-law': {
    title: 'Gesetz von Little',
    summary: 'Gleichzeitige Nutzer = TPS × (Antwortzeit + Denkzeit)',
    body: `Eine Grundformel der Warteschlangentheorie. Bei Lasttests lautet sie:

Beschäftigte [[vuser|Vusers]] ≈ [[tps|TPS]] × ([[mtt|Antwortzeit]] + [[think-time|Denkzeit]])

Zum Beispiel ergeben 100 Vusers mit 0,1 s Antwortzeit und 0,9 s Denkzeit etwa 100 TPS. Hast du ein TPS-Ziel, rechne rückwärts, um die nötige Zahl der Vusers zu finden.

Fügst du Vusers hinzu und die TPS bleiben gleich, muss laut Formel die Antwortzeit gestiegen sein: Der Server hat die [[saturation|Sättigung]] erreicht.`,
  },
  'think-time': {
    title: 'Denkzeit',
    summary: 'Eine bewusste Pause zwischen Anfragen. sleep() im Skript',
    body: `Echte Nutzer sehen sich eine Seite an, bevor sie den nächsten Knopf drücken. Im Skript fügst du das mit sleep(Sekunden) ein.

Ohne Denkzeit sendet ein Vuser pausenlos Anfragen, sodass schon wenige [[vuser|Vusers]] hohe [[tps|TPS]] erzeugen. Lass sie weg, um den maximalen Durchsatz zu messen, und füge sie ein, um „N echte Nutzer“ nachzuahmen. Siehe [[littles-law|Gesetz von Little]].`,
  },
  saturation: {
    title: 'Sättigung',
    summary: 'Der Punkt, an dem der Server nicht mehr verarbeiten kann und Warteschlangen entstehen',
    body: `Der Punkt, an dem zusätzliche [[vuser|Vusers]] die [[tps|TPS]] nicht mehr erhöhen und nur [[mtt|Antwortzeit]] und [[p95]] verlängern. Die wahre Grenze des Servers liegt in der Nähe.

Das [[monitoring|Monitoring des Zielservers]] hilft an dieser Stelle, den Engpass zu finden. 100 % CPU deuten auf Rechenarbeit hin. Ist er trotz freier CPU langsam, liegt es oft am Warten: auf Datenbank, Sperren oder Verbindungspool.`,
  },
  'ramp-up': {
    title: 'Ramp-up',
    summary: 'Vusers stufenweise statt alle auf einmal hinzufügen',
    body: `Kommen alle [[vuser|Vusers]] auf einmal, kann der Server schlechter wirken, als er ist, und es ist schwer zu sagen, bei welcher Last die Probleme begannen. Ein Ramp-up fügt Vusers wie eine Treppe hinzu.

• Anfängliche Vusers: mit wie vielen gestartet wird (pro Agent)
• Zusätzliche Vusers pro Stufe: die Höhe einer Stufe
• Stufenabstand: die Länge einer Stufe
• Anfängliche Wartezeit: wie lange vor den ersten Vusers gewartet wird

Beobachtest du, wie sich [[tps|TPS]] und [[p95]] auf jeder Stufe ändern, findest du den Punkt der [[saturation|Sättigung]] leicht.

nGrinder steigert Prozesse und Threads getrennt. In sgrinder ist ein Vuser eine leichte asynchrone Aufgabe, daher steigt nur die Zahl der Vusers.`,
  },
  slo: {
    title: 'Ziele (SLO)',
    summary: 'Grenzen für Fehlerrate, Antwortzeit und Durchsatz, die der Test einhalten muss',
    body: `Service Level Objective: die Messlatte, die du vor dem Test festlegst, etwa „Fehlerrate höchstens 1 %, [[p95]] höchstens 300 ms, mittlere [[tps|TPS]] mindestens 1.000“.

Der Kopf des Berichts und die Live-Seite vergleichen diese Ziele mit den tatsächlichen Werten und zeigen bestanden, Warnung oder verfehlt. Leere Felder werden nicht bewertet. Ältere Tests ohne Ziele werden an einer Fehlerrate von höchstens 1 % gemessen.

Schlägt ein [[check]] fehl, lautet das Ergebnis „Warnung“, auch wenn alle Ziele erreicht sind.`,
  },
  threshold: {
    title: 'Endbedingung',
    summary: 'Ob der Test nach Zeit oder nach Anzahl der Iterationen endet',
    body: `• Zeit: endet nach der festgelegten Zeit, etwa 10m oder 1h30m. Das ist die übliche Wahl.
• Iterationen pro Vuser: endet, wenn jeder [[vuser|Vuser]] so viele [[iteration|Iterationen]] ausgeführt hat. Gut für eine feste Arbeitsmenge wie „10.000 Bestellungen anlegen“.

In beiden Fällen wird auf laufende Anfragen am Ende nur während des [[graceful-stop|graceful stop]] gewartet.`,
  },
  agent: {
    title: 'Agent',
    summary: 'Rechner, der die Last erzeugt (Vusers ausführt)',
    body: `Ein Programm, das auf Anweisung des [[controller|Controllers]] [[vuser|Vusers]] startet und Anfragen sendet. Reicht einer nicht, verteile die Last auf mehrere.

Ist der Agent selbst überlastet (CPU bei 100 %, Netzwerk voll), wird er statt des Servers zum Engpass und die Ergebnisse sind falsch. Prüfe während eines Tests immer das [[monitoring|Monitoring der Agenten]].

Es werden nur Agenten verwendet, die ein Administrator freigegeben hat. Du kannst sie nach [[region|Region]] gruppieren.`,
  },
  controller: {
    title: 'Controller',
    summary: 'Server, der Tests verwaltet und Arbeit an Agenten verteilt',
    body: `Der Server hinter dieser Webseite. Er speichert die [[script|Skripte]]. Startet ein Test, sendet er Skript und Einstellungen an die [[agent|Agenten]] und fasst ihre Statistik in [[timeline|Live-Diagrammen]] und Berichten zusammen.`,
  },
  region: {
    title: 'Region',
    summary: 'Gruppe von Agenten nach Standort oder Netzwerk',
    body: `Hast du zum Beispiel [[agent|Agenten]] in Seoul und Tokio, kannst du über die Region gezielt „Nutzer in Tokio greifen auf einen Server in Seoul zu“ testen. Leer gelassen, werden Agenten aller Regionen verwendet.`,
  },
  'target-host': {
    title: 'Host mit fester IP',
    summary: 'Domain, deren Anfragen an eine gewählte IP gehen',
    body: `Anfragen an diese Domain gehen an die angegebene IP, wie eine Zeile in einer hosts-Datei. Host-Header und TLS-Zertifikatsprüfung verwenden weiterhin den Domainnamen.

So testest du einen Staging-Server oder einen einzelnen Server hinter einem Load Balancer, ohne den produktiven DNS zu ändern.`,
  },
  monitoring: {
    title: 'Monitoring',
    summary: 'CPU, Arbeitsspeicher und Netzwerk der Agenten während des Tests',
    body: `Zeichnet die Ressourcennutzung der [[agent|Agenten]] in jedem [[sampling-interval|Abtastintervall]] auf.
• CPU: dauerhaft 100 % heißt, Rechenarbeit ist der Engpass
• Arbeitsspeicher: ein stetiger Anstieg deutet auf ein Leck hin
• Netzwerk: empfangene und gesendete Bytes. An der Leitungsgrenze bleibt die [[mttfb|MTTFB]] kurz, während die [[mtt|MTT]] wächst

sgrinder überwacht den Zielserver noch nicht. Beobachte dessen CPU, Arbeitsspeicher und Netzwerk während des Tests mit deinem eigenen Werkzeug.`,
  },
  bandwidth: {
    title: 'Antwort-Bytes',
    summary: 'Menge der pro Sekunde empfangenen Antwortdaten',
    body: `Die Gesamtgröße der Antwort-Bodys pro Sekunde. Nähert sie sich der Netzwerkgrenze, wächst die [[mtt|Antwortzeit]], auch wenn der Server in Ordnung ist. Das typische Zeichen: Die [[mttfb|MTTFB]] bleibt kurz.`,
  },
  'sampling-interval': {
    title: 'Abtastintervall',
    summary: 'In welchem Sekundenabstand Statistik- und Monitoringwerte erfasst werden',
    body: `Standardmäßig 1 Sekunde. Ein Punkt im Diagramm ist ein Intervall, und [[tps|TPS]] und [[percentile|Perzentile]] werden pro Intervall berechnet.

Bei stundenlangen Tests ergeben 5 bis 10 Sekunden weniger Daten, kurze Spitzen können dann aber flach wirken.`,
  },
  'ignore-samples': {
    title: 'Zu ignorierende Samples',
    summary: 'Lässt die ersten Intervalle aus der Endstatistik heraus (Aufwärmphase)',
    body: `Zu Beginn eines Tests ist der Server langsamer als sonst: Caches sind leer, Code wird per JIT kompiliert und Verbindungspools entstehen erst. Damit lässt du diese Phase aus den Mittelwerten und [[percentile|Perzentilen]] des Berichts heraus.

Der Wert 10 bei einem [[sampling-interval|Abtastintervall]] von 1 Sekunde lässt zum Beispiel die ersten 10 Sekunden weg. Die Diagramme zeigen sie weiterhin.`,
  },
  'safe-distribution': {
    title: 'Agenten nacheinander starten (sichere Verteilung)',
    summary: 'Startet Agenten der Reihe nach statt alle gleichzeitig',
    body: `Öffnen mehrere [[agent|Agenten]] im selben Moment Verbindungen, kann der Ansturm Fehler verursachen, die im echten Betrieb nicht vorkämen. Eingeschaltet starten die Agenten im Abstand einiger Sekunden. Zusammen mit einem [[ramp-up|Ramp-up]] steigt die Last gleichmäßiger.`,
  },
  'too-many-errors': {
    title: 'Trotz Fehlern weitermachen',
    summary: 'Stoppt den Test auch bei sehr hoher Fehlerrate nicht automatisch',
    body: `Standardmäßig stoppt der Test, wenn die [[error-rate|Fehlerrate]] länger als 10 Sekunden über 50 % liegt, damit ein bereits ausgefallener Server nicht weiter belastet wird. Schalte das ein, um einen Ausfall gezielt nachzustellen oder eine Erholung zu beobachten.`,
  },
  'graceful-stop': {
    title: 'graceful stop',
    summary: 'Wie lange am Testende auf laufende Anfragen gewartet wird',
    body: `Ist die Zeit um oder klickst du auf Stopp, beginnt keine neue [[iteration|Iteration]] mehr. Bereits gesendete Anfragen haben noch diese Zeit, dann werden sie abgebrochen. So endet ein Test immer, auch wenn der Server nicht antwortet oder das Skript in einer Endlosschleife steckt.

Der Bericht weist darauf hin, wenn Iterationen abgebrochen wurden. Die Zahlen des letzten Intervalls können dann etwas zu niedrig sein.`,
  },
  timeout: {
    title: 'Anfrage-Timeout',
    summary: 'Eine Anfrage gilt als fehlgeschlagen, wenn in dieser Zeit keine Antwort kommt',
    body: `Die längste Wartezeit für eine Anfrage. Danach wird ein [[error-kinds|timeout-Fehler]] gezählt. Stelle denselben Wert wie in deinem echten Client ein, um genau zu messen, wie oft Nutzer einen Fehler sehen würden.`,
  },
  param: {
    title: 'param',
    summary: 'Zeichenkette, die dem Skript bei jedem Test übergeben wird',
    body: `Damit änderst du pro Test einen Wert, ohne das [[script|Skript]] zu bearbeiten. Das Skript liest ihn aus der globalen Variable param. Zum Beispiel den Namen der Zielumgebung oder einen Bereich von Produkt-IDs.`,
  },
  insecure: {
    title: 'TLS-Prüfung überspringen',
    summary: 'Erlaubt HTTPS-Server mit selbstsigniertem Zertifikat',
    body: `Schalte das ein, wenn ein Testserver HTTPS ohne richtiges Zertifikat nutzt. Lass es bei produktiven Servern aus, sonst übersiehst du womöglich Zertifikatsprobleme.`,
  },
  script: {
    title: 'Skript',
    summary: 'Lua-Code, der beschreibt, was ein Vuser tut',
    body: `Geschrieben in [[lua|Lua]] 5.4. Zwingend nötig ist nur eine Funktion run(vu).
• options: Standardzahl der [[vuser|Vusers]], Dauer usw.
• init(vu): einmal am Anfang für jeden Vuser (Anmeldung usw.)
• run(vu): was in jeder [[iteration|Iteration]] wiederholt wird

Sende [[request|Anfragen]] mit http.get/post, prüfe Antworten mit [[check]] und füge mit sleep eine [[think-time|Denkzeit]] ein. Jedes Speichern erzeugt eine [[revision|Revision]].`,
  },
  lua: {
    title: 'Lua',
    summary: 'Kleine, schnelle Skriptsprache für sgrinder-Skripte',
    body: `Die einfache Syntax ist leicht zu lernen. Variablen erzeugst du mit local, Blöcke schließt du mit end, und Zeichenketten verbindest du mit .. .

sgrinder gibt jedem [[vuser|Vuser]] eine eigene kleine Lua-Umgebung, sie stören sich also nicht. Selbst eine Endlosschleife wird nach dem [[graceful-stop|graceful stop]] zwangsweise beendet.`,
  },
  json: {
    title: 'JSON',
    summary: 'Das Textformat, in dem APIs Daten austauschen',
    body: `Im Skript erzeugt json.encode(Tabelle) einen Anfrage-Body, und json.decode(res.body) liest eine Antwort als Lua-Tabelle. Ist die Antwort kein JSON, erhältst du einen [[script-error|Skriptfehler]].`,
  },
  validation: {
    title: 'Skriptprüfung',
    summary: 'Ein einzelner Probelauf des Skripts mit 1 Vuser',
    body: `Führt init und run einmal mit 1 [[vuser|Vuser]] aus, bevor du Last erzeugst, und zeigt Anfragen, Antwortstatus, [[check]]-Ergebnisse und die Ausgabe von print. So findest du [[script-error|Skriptfehler]] wie Tippfehler und falsche URLs früh. Dabei gehen echte Anfragen an den Zielserver.`,
  },
  revision: {
    title: 'Revision',
    summary: 'Versionsnummer, die bei jedem Speichern eines Skripts hinzukommt',
    body: `Steigt mit jedem Speichern: r1, r2, r3 … Ein Test hält die Revision fest, mit der er gestartet ist. So weißt du immer genau, welcher Code lief, auch wenn sich das Skript später ändert. Du kannst auch eine alte Revision öffnen und wiederherstellen.`,
  },
  resource: {
    title: 'Ressource',
    summary: 'Datei, die zusammen mit einem Skript verwendet wird (etwa eine CSV-Liste mit Konten)',
    body: `Eine CSV-, JSON- oder andere Datei im selben Ordner wie das [[script|Skript]]. Lege zum Beispiel Anmeldekonten in users.csv ab und lass jeden [[vuser|Vuser]] ein anderes verwenden.`,
  },
  schedule: {
    title: 'Geplanter Lauf',
    summary: 'Startet einen Test automatisch zu einer festgelegten Zeit',
    body: `Für Läufe, wenn niemand da ist, etwa am frühen Morgen, oder bei wenig Traffic. Geplante Tests stehen in der Liste unter dem Filter „Geplant“ und lassen sich vor dem Start aufheben. Sind zur Startzeit nicht genug [[agent|Agenten]] da, gilt der Test als fehlgeschlagen.`,
  },
  timeline: {
    title: 'Zeitverlaufsdiagramm',
    summary: 'TPS, Antwortzeit, Fehler und Vusers über die Zeit',
    body: `Die waagerechte Achse ist die Zeit seit Teststart, ein Punkt ist ein [[sampling-interval|Abtastintervall]]. Die Cursor aller Diagramme bewegen sich gemeinsam, so vergleichst du [[tps|TPS]], [[p95]], Fehler und [[vuser|Vusers]] im selben Moment.

Zum Vergrößern ziehen, für die Gesamtansicht doppelklicken. „Als Tabelle anzeigen“ zeigt die Rohwerte.`,
  },
  'env-var': {
    title: 'Umgebungsvariable (env)',
    summary: 'Wert, der außerhalb des Skripts liegt und wie env.BASE_URL gelesen wird',
    body: `Ein Wert, der auf der Einstellungsseite statt im Skript liegt. Das Skript liest ihn als \`env.NAME\`.

Lege hier ab, was sich zwischen Staging und Produktion unterscheidet, etwa die Adresse des Zielservers (BASE_URL). Dann läuft dasselbe [[script|Skript]] ohne Änderung gegen einen anderen Server. Jeder Test kann den Wert unter demselben Namen überschreiben.

Markiere Tokens und Passwörter als [[secret|Geheimnis]].`,
  },
  secret: {
    title: 'Geheimnis',
    summary: 'Zu verbergende Variable wie ein Token oder Passwort. Verschlüsselt gespeichert, in Ergebnissen maskiert',
    body: `Eine [[env-var|Umgebungsvariable]], die weder auf dem Bildschirm noch in Ergebnissen auftauchen darf.

Sie wird verschlüsselt auf dem Controller gespeichert, angezeigt werden nur die letzten zwei Zeichen. An [[agent|Agenten]] geht sie erst beim Teststart. Taucht der Wert in einem [[error-sample|Beispiel einer fehlgeschlagenen Anfrage]] oder einem [[script-error|Skriptfehler]] auf, wird er durch •••• ersetzt. Header wie Authorization und Cookie werden immer maskiert.`,
  },
  'data-file': {
    title: 'Datendatei (CSV)',
    summary: 'Datei, die jedem Vuser andere Werte gibt, etwa eine Liste mit Konten',
    body: `Lies eine neben dem Skript hochgeladene CSV-Datei mit \`data.csv("users.csv")\`. Die erste Zeile enthält die Spaltennamen.

- \`users:for_vu(vu)\`: eine feste Zeile pro Vuser (Vuser 1 bekommt Zeile 1). Für alles, was sich nicht überschneiden darf, etwa Anmeldekonten
- \`users:next()\`: bei jedem Aufruf die nächste Zeile. Auf die [[agent|Agenten]] aufgeteilt, daher überschneiden sich Zeilen nicht
- \`users:random()\`: eine beliebige Zeile

Die Datei wird pro Prozess einmal gelesen und von allen Vusers geteilt. Beim Speichern des Tests wird sie auf ihre [[revision|Revision]] festgelegt. Spätere Änderungen betreffen beendete Tests also nicht.`,
  },
  'load-model': {
    title: 'Lastmodell',
    summary: 'Ob die Zahl gleichzeitiger Nutzer oder die Anfragen pro Sekunde fest sind',
    body: `Feste Zahl gleichzeitiger Nutzer (geschlossenes Modell): N [[vuser|Vusers]] beginnen ihre nächste [[iteration|Iteration]], sobald die letzte endet. Wird der Server langsamer, wird automatisch weniger gesendet. Passt zu „Was, wenn 1.000 Personen es gleichzeitig nutzen?“.

Feste Anfragen pro Sekunde ([[arrival-rate|Ankunftsrate]], offenes Modell): startet jede Sekunde die festgelegte Zahl von Iterationen, egal wie langsam der Server wird. Passt zu Durchsatzzielen wie „Schafft er 500 pro Sekunde?“ und vermeidet die Täuschung, dass Ergebnisse besser wirken, weil der Server langsamer wurde ([[coordinated-omission|Coordinated Omission]]).`,
  },
  'arrival-rate': {
    title: 'Ankunftsrate (pro Sekunde gestartete Iterationen)',
    summary: 'Wie oft pro Sekunde das Szenario startet, unabhängig vom Tempo des Servers',
    body: `Der Wert unter „Anfragen pro Sekunde“ im [[load-model|Lastmodell]]. Ein run() im Skript ist eine Iteration. Mit 2 Anfragen in run() verdoppelt sich also die tatsächliche Zahl der Anfragen.

[[vuser|Vusers]] sind die (maximalen) Arbeiter für diese Iterationen. Schätze den Bedarf mit dem [[littles-law|Gesetz von Little]]: Iterationen pro Sekunde × Sekunden pro Iteration. Bei 0,5 s pro Iteration und 200 pro Sekunde sind das 100, mit etwas Reserve rund 150.

Iterationen, die nicht starten konnten, weil alle Arbeiter beschäftigt waren, zählen als [[dropped-iterations|verworfene Iterationen]].`,
  },
  'dropped-iterations': {
    title: 'Verworfene Iterationen',
    summary: 'Iterationen, die im Test mit Ankunftsrate nicht starten konnten, weil kein Vuser frei war',
    body: `Die Zahl der Iterationen in einem Test mit [[arrival-rate|Ankunftsrate]], die nicht starten konnten, weil zum geplanten Zeitpunkt kein [[vuser|Vuser]] frei war.

Sie werden verworfen statt eingereiht und verspätet gesendet, denn die Antwortzeit einer verspäteten Anfrage verdeckt, wie lange sie wirklich gewartet hat ([[coordinated-omission|Coordinated Omission]]).

Ist der Wert nicht 0, wurde nicht die ganze Ziellast gesendet. Füge Vusers oder [[agent|Agenten]] hinzu. Lag es daran, dass der Server langsamer wurde, ist das selbst schon ein Ergebnis.`,
  },
  'coordinated-omission': {
    title: 'Coordinated Omission',
    summary: 'Wird der Server langsamer, werden weniger Anfragen gesendet, und die langsame Zeit fehlt in der Statistik',
    body: `In einem Test mit fester Zahl von [[vuser|Vusers]] können diese keine neuen Anfragen senden, solange der Server eine Sekunde lang hängt. Die Wartezeit der Anfragen, die „hätten gesendet werden sollen“, fehlt in der Statistik. Die Tail-Latenz wie [[p99]] wirkt dadurch besser, als sie ist.

Willst du wissen, was Nutzer „bei N Anfragen pro Sekunde“ erleben, verwende das Modell mit [[arrival-rate|Ankunftsrate]]. Dort reiht sgrinder verspätete Anfragen nicht ein, sondern zählt sie als [[dropped-iterations|verworfene Iterationen]].`,
  },
  'auto-stop': {
    title: 'Auto-Stopp bei verfehltem Ziel',
    summary: 'Stoppt den Test, wenn Fehlerrate oder p95 ihr Ziel anhaltend verfehlen',
    body: `Der Controller stoppt den Test, wenn [[error-rate|Fehlerrate]] oder [[p95]] der letzten N Sekunden das [[slo|Ziel]] verfehlt. Er betrachtet das ganze Fenster (mindestens 20 Anfragen), damit ein oder zwei Ausreißer den Test nicht stoppen.

Das ist ein Sicherheitsnetz, damit du nicht versehentlich einen produktiven Server lahmlegst, und erspart das Warten auf einen bereits gescheiterten Test. Die minimalen mittleren TPS werden nicht verwendet, weil sie während des [[ramp-up|Ramp-ups]] naturgemäß niedrig sind.`,
  },
  baseline: {
    title: 'Referenzlauf',
    summary: 'Der Lauf, mit dem andere Läufe desselben Skripts verglichen werden',
    body: `Lege ein Ergebnis von vor einer Optimierung oder einem Release als Referenz fest. Berichte anderer Tests mit demselben [[script|Skript]] zeigen dann die Änderung dazu. Jedes Skript kann eine haben.

Ohne Referenz wird ein Lauf mit dem direkt vorherigen verglichen. Um mehrere nebeneinander zu sehen, wähle in der Testliste 2 bis 4 aus und klicke auf „Vergleichen“.`,
  },
  'error-sample': {
    title: 'Beispiel einer fehlgeschlagenen Anfrage',
    summary: 'Bewahrt je Fehlerart einige fehlgeschlagene Anfragen samt Antwort-Body auf',
    body: `„HTTP 500, 3.000-mal“ verrät nicht die Ursache. Für jeden Anfragenamen und jede Fehlerart bewahrt sgrinder Header und Bodys (bis 4 KB) der ersten 5 Anfragen und Antworten auf, insgesamt bis zu 200.

Übergibst du [[check]] auch die Antwort (\`check(ok, "Name", res)\`), werden auch Antworten mit Status 200, aber falschem Inhalt aufbewahrt.

Die Header Authorization und Cookie sowie [[secret|Geheimnisse]] werden maskiert. Mit „Als curl kopieren“ kannst du dieselbe Anfrage im Terminal erneut senden.`,
  },
  'agent-saturation': {
    title: 'Agent ausgelastet',
    summary: 'Die CPU des Lastgenerators ist am Limit, den Messwerten ist nicht zu trauen',
    body: `Steigt die CPU eines [[agent|Agenten]] über 90 %, kann er Anfragen nicht rechtzeitig senden und erfasst Antworten verspätet. Antwortzeiten wirken dann lang, obwohl der Server nichts dafür kann.

Füge Agenten hinzu oder verringere die [[vuser|Vusers]] pro Agent. Live-Seite und Bericht zeigen eine Warnung.`,
  },
  cidr: {
    title: 'Bereich (CIDR)',
    summary: 'Schreibweise für einen Adressbereich. 10.0.1.0/24 sind die 256 Adressen von 10.0.1.0 bis 10.0.1.255',
    body: `Schreibt einen Bereich von IP-Adressen als „erste Adresse/Präfixlänge“. Je größer die Zahl nach dem Schrägstrich, desto kleiner der Bereich. /24 sind 256 Adressen, /22 sind 1.024.

Die [[discovery|Suche nach Servern in der Nähe]] umfasst nur private Bereiche (10.x, 172.16–31.x, 192.168.x) von höchstens /22. VPC-Subnetze bei AWS, GCP und NCP nutzen meist ebenfalls diese Bereiche.`,
  },
  discovery: {
    title: 'Suche nach Servern in der Nähe',
    summary: 'Ein Agent findet HTTP-Server im selben privaten Netzwerk und schlägt Ziele und Skripte vor',
    body: `Ein [[agent|Agent]] prüft langsam die Web-Ports (80, 443, 8080 usw.) und einige Datenbank-Ports in seinem eigenen Netzwerk-[[cidr|Bereich]], etwa 50 pro Sekunde, und liest Startseite, Health-Check (/health usw.) und [[openapi|OpenAPI-Dokument]] der antwortenden Server. Es werden keine Cloud-APIs verwendet, daher funktioniert es auf AWS, GCP, NCP oder anderswo gleich.

Sicherheitstools können Portprüfungen als Angriff werten. Deshalb ist die Suche standardmäßig aus, und auch eingeschaltet musst du den Bereich bei jeder Suche bestätigen. Teste nur Server, die du belasten darfst, auch wenn die Suche sie gefunden hat.`,
  },
  'ip-address': {
    title: 'IP-Adresse',
    summary: 'Die Nummer, die sagt, mit welchem Computer im Netzwerk gesprochen wird',
    body: `Jeder Computer in einem Netzwerk hat eine Adresse, zum Beispiel 192.168.0.23. Stell sie dir wie die Adresse eines Gebäudes vor: Eine Anfrage muss zuerst das richtige finden.

Adressen, die mit 10, 172.16–31 oder 192.168 beginnen, sind privat und funktionieren nur in deinem eigenen Netzwerk. 127.0.0.1 bedeutet immer „dieser Computer selbst“.`,
  },
  port: {
    title: 'Port',
    summary: 'Eine nummerierte Tür des Computers. Jeder Server wartet hinter seiner eigenen',
    body: `Auf einem Computer können viele Server laufen. Die Portnummer von 1 bis 65535 sagt, für welchen eine Anfrage ist. Ist die [[ip-address|IP-Adresse]] das Gebäude, dann ist der Port die Tür.

Webserver nutzen meist 80 (HTTP) und 443 (HTTPS), Entwicklungsserver 3000, 5000 oder 8080. Ein Port ist „offen“, wenn ein Programm dort lauscht. Türen, die von außen niemand braucht, hältst du am besten mit einer [[firewall|Firewall]] geschlossen.`,
  },
  tls: {
    title: 'Verschlüsselung (TLS)',
    summary: 'Versiegelt das Gespräch, damit unterwegs niemand mitliest. Das s in https',
    body: `Ohne TLS reist eine Anfrage wie eine Postkarte: Jeder unterwegs kann sie lesen, auch Passwörter. Mit TLS reist sie in einem verschlossenen Umschlag. Adressen mit https:// nutzen es.

TLS kostet den Server bei jeder neuen Verbindung etwas Arbeit, deshalb zeigt es sich auch in einem Lasttest.`,
  },
  firewall: {
    title: 'Firewall',
    summary: 'Ein Wächter, der entscheidet, wer an welche Tür klopfen darf',
    body: `Lässt Verbindungen je nach Adresse und [[port|Port]] durch oder blockiert sie. Dein Computer und dein Router haben eine, in der Cloud heißt sie oft Sicherheitsgruppe.

Öffne nur, was andere brauchen, zum Beispiel 443 bei einem Webserver. Datenbanken und Verwaltungsseiten sollten nur die Server erreichen, die sie benutzen.`,
  },
  openapi: {
    title: 'OpenAPI-Dokument (Swagger)',
    summary: 'JSON-Dokument, das die APIs eines Servers und ihre Eingabeformate auflistet',
    body: `API-Dokumentation, die Frameworks wie Spring mit springdoc (/v3/api-docs) oder FastAPI (/openapi.json) automatisch erzeugen. Die [[discovery|Suche nach Servern in der Nähe]] wählt daraus GET-Endpunkte ohne nötige Eingabe, um ein vorgeschlagenes Skript zu erstellen.`,
  },
}
