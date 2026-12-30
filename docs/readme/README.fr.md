# sgrinder

[English](../../README.md) | [한국어](README.ko.md) | [日本語](README.ja.md) | [简体中文](README.zh-CN.md) | [Español](README.es.md) | [Português](README.pt-BR.md) | **Français** | [Deutsch](README.de.md)

[![CI](https://github.com/seongmincho33/sgrinder/actions/workflows/ci.yml/badge.svg)](https://github.com/seongmincho33/sgrinder/actions/workflows/ci.yml)

**Des tests de charge HTTP distribués, avec des chiffres fiables, sur le matériel que vous avez déjà.**

sgrinder est un outil de test de charge écrit en Rust. Vous écrivez vos tests en Lua, vous les lancez depuis la ligne de commande, une interface en terminal (TUI) ou une interface web avec plusieurs agents, et vous suivez les résultats en direct. Il s'inspire de [nGrinder](https://github.com/naver/ngrinder).

![Rapport d'un test terminé dans l'interface web : tous les objectifs atteints, 2 595 requêtes par seconde en moyenne, p95 de 74,2 ms](../images/report.png)

Vous préférez rester dans le terminal ? `sgrinder tui` n'a pas besoin de navigateur et fonctionne donc aussi via SSH :

![Un test en cours dans l'interface en terminal : requêtes par seconde, temps de réponse, requêtes en échec et utilisateurs virtuels, en direct](../images/tui.png)

## Pourquoi sgrinder

- **Précis.** Dans nos tests, toutes les requêtes et erreurs signalées par sgrinder correspondaient au décompte du serveur lui-même. La latence est restée à environ 0,3 ms de celle mesurée par le serveur, même avec 400 utilisateurs virtuels envoyant des requêtes sans pause.
- **Léger.** Avec 100 utilisateurs virtuels à pleine vitesse sur un seul cœur, il a utilisé 22 Mo de mémoire. Aucune JVM à installer ni à régler.
- **Un test se termine toujours.** Ni un serveur qui ne répond pas, ni un script bloqué dans une boucle ne peuvent maintenir un test ouvert. Un agent qui perd la connexion avec son contrôleur cesse d'envoyer de la charge.
- **Il échoue vite et clairement.** Un test dont la préparation échoue en boucle s'arrête aussitôt. Les erreurs de connexion, les délais dépassés, les erreurs HTTP et les erreurs de script sont comptés séparément.
- **De vrais percentiles.** Les agents envoient des histogrammes complets et le contrôleur les fusionne : p95 et p99 ne sont jamais des moyennes de moyennes.

## Comparaison avec d'autres outils

Le 2026-12-26, nous avons exécuté les mêmes scénarios avec sgrinder et [Gatling](https://gatling.io) sur la même machine à 4 cœurs. Les deux outils ont ouvert une connexion par utilisateur virtuel.

| | sgrinder | Gatling |
|---|---|---|
| Latence p99 avec 400 utilisateurs (mesurée par le serveur : 100,01 ms) | **100,22 ms** | 101 ms |
| Temps CPU, 2 000 utilisateurs pendant 60 s | **5,6 s** | 19,3 s |
| Mémoire, 2 000 utilisateurs | **141 Mo** | 244 Mo |
| Temps CPU, 10 000 utilisateurs pendant 60 s | **25 s** | 41 s |
| Mémoire, 10 000 utilisateurs | 594 Mo | **386 Mo** |
| Requêtes par seconde sur un cœur, après préchauffage | 75 361 | 76 613 |

Le débit maximal par cœur est à égalité : l'écart reste dans la marge d'erreur. Quand les utilisateurs font des pauses entre les requêtes, comme de vraies personnes, sgrinder consomme moins de CPU. Gatling utilise moins de mémoire avec 10 000 utilisateurs.

Ces chiffres correspondent au commit `2d35631` de sgrinder, compilé avec `scripts/build-pgo.sh`, comme les versions à télécharger pour Linux et macOS après la 0.3.0. Avec un simple `cargo build --release`, le débit maximal est inférieur d'environ 10 %. Nous avons aussi comparé une version antérieure avec k6, JMeter et Locust. [Détails et limites des mesures (en anglais)](../benchmarks.md)

## Démarrage rapide

### Installer et démarrer

Linux ou macOS :

```bash
curl -fsSL https://github.com/seongmincho33/sgrinder/releases/latest/download/install.sh | sh
sgrinder start
```

Windows (PowerShell) :

```powershell
irm https://github.com/seongmincho33/sgrinder/releases/latest/download/install.ps1 | iex
sgrinder start
```

L'interface web s'ouvre sur <http://localhost:7777> avec un agent prêt à l'emploi. Seul votre ordinateur peut y accéder. L'installation ne demande pas de droits d'administrateur. Si `sgrinder` est introuvable, ouvrez un nouveau terminal ou suivez l'indication affichée par l'installateur.

Premier test de charge ? Cliquez sur **Commencer le tutoriel** sur la page d'accueil. Il vous guide en 5 minutes environ, sans clé API.

### Des agents sur d'autres ordinateurs

Si un seul ordinateur ne produit pas assez de charge, installez sgrinder sur d'autres de la même façon. Indiquez ici l'adresse du premier ordinateur :

```bash
sgrinder start --listen 0.0.0.0:7777                 # le premier ordinateur
sgrinder agent --controller http://192.168.0.10:7777 # chacun des autres ordinateurs
```

Approuvez ensuite chaque nouvel agent sur l'écran **Agents**. Le [guide (en anglais)](../guide.md#agents-on-other-servers) explique comment s'en passer avec une clé partagée.

Le contrôleur n'a pas encore d'authentification. N'ouvrez le port 7777 que sur un réseau de confiance.

### Ligne de commande

Installez sgrinder comme ci-dessus et enregistrez ceci sous `first.lua` :

```lua
function run()
  http.get("http://127.0.0.1:8080/")
end
```

Lancez ensuite un serveur d'entraînement dans un terminal et testez-le depuis un autre avec 200 utilisateurs virtuels pendant une minute :

```bash
sgrinder target                                  # terminal 1
sgrinder run first.lua -u 200 -d 1m --ramp-up 10s # terminal 2
```

Vous préférez un écran dans le terminal ? `sgrinder tui` permet de choisir un script, de suivre les chiffres en direct et de lire le rapport. Un test d'entraînement est inclus, vous pouvez donc l'essayer sans rien écrire.

Pour compiler depuis les sources, il vous faut [Rust](https://rustup.rs) et un compilateur C : `cargo build --release`.

## Écrire un test

`init` s'exécute une fois par utilisateur virtuel, et `run` se répète jusqu'à la fin du test. Si vous passez la réponse à `check`, les réponses en échec sont conservées comme échantillons.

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

Ajoutez `--rate 500` pour démarrer 500 itérations par seconde, même si le serveur ralentit. Voir la [référence des scripts (en anglais)](../guide.md#scripts-lua-54).

## Fonctionnalités

- **Interface web :** éditeur de scripts avec révisions, graphiques en direct, rapports, exécutions planifiées et comparaison d'exécutions côte à côte.
- **Interface en terminal (TUI) :** préparez un test, suivez-le en direct et lisez le rapport avec `sgrinder tui`. Le test s'exécute sur la machine où vous êtes, et l'écran est en anglais ou en coréen. [En savoir plus (en anglais)](../guide.md#terminal-ui)
- **Réussite ou échec :** fixez des objectifs de taux d'erreur et de p95, et arrêtez automatiquement le test s'ils ne sont pas tenus.
- **Import de scripts :** partez d'une URL, d'une commande `curl` ou d'un fichier HAR.
- **Agents simples :** les agents n'ouvrent que des connexions sortantes vers le contrôleur. Ils fonctionnent donc derrière un NAT ou un pare-feu, sans port ouvert.
- **De l'IA, si vous le souhaitez :** un assistant qui utilise votre clé d'API Claude, et un serveur MCP pour des outils comme Claude Code et Cursor. Toute action qui envoie du trafic doit être approuvée par une personne.

## État du projet

sgrinder est un projet jeune : essayez-le d'abord sur un environnement de préproduction. Ne sont pas encore disponibles :

- les protocoles autres que HTTP/1.1 (comme HTTP/2, gRPC et WebSocket)
- les comptes utilisateur et les droits d'accès
- la supervision du serveur cible
- l'export vers Prometheus

## En savoir plus

- [Guide (en anglais)](../guide.md) : déploiement, réglages, référence des scripts, IA et MCP
- [Mesures (en anglais)](../benchmarks.md) : méthode, résultats complets et points où d'autres outils l'emportent

Vous avez trouvé un bug, un chiffre erroné ou une traduction maladroite ? [Ouvrez une issue](https://github.com/seongmincho33/sgrinder/issues), dans la langue de votre choix.

Envie de participer ? Tout le monde est le bienvenu : voir [CONTRIBUTING.md](../../CONTRIBUTING.md) (en anglais). Signalez les problèmes de sécurité [en privé](../../SECURITY.md).

Ne testez que des systèmes qui vous appartiennent ou que vous avez l'autorisation de tester.

## Licence

[Apache License 2.0](../../LICENSE)
