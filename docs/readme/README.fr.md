# sgrinder

[English](../../README.md) | [한국어](README.ko.md) | [日本語](README.ja.md) | [简体中文](README.zh-CN.md) | [Español](README.es.md) | [Português](README.pt-BR.md) | **Français** | [Deutsch](README.de.md)

[![CI](https://github.com/seongmincho33/sgrinder/actions/workflows/ci.yml/badge.svg)](https://github.com/seongmincho33/sgrinder/actions/workflows/ci.yml)

**Des tests de charge HTTP distribués, avec des chiffres fiables, sur le matériel que vous avez déjà.**

sgrinder est un outil de test de charge écrit en Rust. Vous écrivez vos tests en Lua, vous les lancez avec un seul binaire ou depuis une interface web avec plusieurs agents, et vous suivez les résultats en direct. Il s'inspire de [nGrinder](https://github.com/naver/ngrinder).

![Rapport d'un test terminé dans l'interface web : tous les objectifs atteints, 2 595 requêtes par seconde en moyenne, p95 de 74,2 ms](../images/report.png)

## Pourquoi sgrinder

- **Précis.** Dans nos tests, toutes les requêtes et erreurs signalées par sgrinder correspondaient au décompte du serveur lui-même. La latence est restée à environ 0,3 ms de celle mesurée par le serveur, même avec 400 utilisateurs virtuels envoyant des requêtes sans pause.
- **Léger.** Avec 100 utilisateurs virtuels à pleine vitesse sur un seul cœur, il a utilisé 26 Mo de mémoire. Aucune JVM à installer ni à régler.
- **Un test se termine toujours.** Ni un serveur qui ne répond pas, ni un script bloqué dans une boucle ne peuvent maintenir un test ouvert. Un agent qui perd la connexion avec son contrôleur cesse d'envoyer de la charge.
- **Il échoue vite et clairement.** Un test dont la préparation échoue en boucle s'arrête aussitôt. Les erreurs de connexion, les délais dépassés, les erreurs HTTP et les erreurs de script sont comptés séparément.
- **De vrais percentiles.** Les agents envoient des histogrammes complets et le contrôleur les fusionne : p95 et p99 ne sont jamais des moyennes de moyennes.

## Comparaison avec d'autres outils

Le 2026-12-18, nous avons exécuté le même scénario avec cinq outils sur la même machine à 4 cœurs. Pour les requêtes par seconde, plus c'est élevé, mieux c'est ; pour p99, la valeur la plus proche de la réalité l'emporte ; pour le reste, plus c'est bas, mieux c'est.

| | sgrinder | Gatling | k6 | JMeter | Locust |
|---|---|---|---|---|---|
| Latence p99 avec 400 utilisateurs (valeur réelle : 100 ms) | **100,35 ms** | 103 ms | 115,16 ms | 104 ms | **100 ms** |
| Temps CPU, 2 000 utilisateurs pendant 60 s | **13,3 s** | 18,7 s | 19,9 s | 28,5 s | 19,4 s |
| Mémoire, 100 utilisateurs à pleine vitesse | **26 Mo** | 260 Mo | 217 Mo | 789 Mo | 57 Mo |
| Requêtes par seconde sur un cœur | 24 345 | **60 819** | 12 627 | 12 636 | 8 920 |
| Mémoire, 10 000 utilisateurs | 1 609 Mo | **429 Mo** | 2 586 Mo | 2 196 Mo | 445 Mo |

Gatling est devant pour le débit par cœur et pour la mémoire avec 10 000 utilisateurs. Ces chiffres correspondent au commit `f27a022` de sgrinder. Depuis, la mémoire utilisée avec 10 000 utilisateurs a diminué d'environ la moitié, et nous continuons d'améliorer le moteur. [Détails et limites des mesures (en anglais)](../benchmarks.md)

## Démarrage rapide

### Interface web avec Docker

Il vous faut Docker avec Compose.

```bash
git clone https://github.com/seongmincho33/sgrinder.git
cd sgrinder
docker compose --profile demo up -d --build --scale agent=3
```

Ouvrez <http://localhost:7777>, créez un test avec le script `examples/basic.lua` et lancez-le. Le profil demo comprend un serveur d'entraînement : vous pouvez tout essayer sans toucher à un vrai système.

Premier test de charge ? Cliquez sur **Commencer le tutoriel** sur la page d'accueil. Il vous guide en 5 minutes environ, sans clé API.

Le contrôleur n'a pas encore d'authentification. N'ouvrez le port 7777 que sur un réseau de confiance.

### Ligne de commande

Il vous faut [Rust](https://rustup.rs) et un compilateur C. Dans cet exemple, le premier terminal lance un serveur d'entraînement et le second le teste avec 200 utilisateurs virtuels pendant une minute.

```bash
cargo build --release

# Terminal 1: a practice server
./target/release/sgrinder target

# Terminal 2: 200 virtual users for one minute
./target/release/sgrinder run examples/basic.lua -u 200 -d 1m --ramp-up 10s --out report.json
```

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
./target/release/sgrinder run login.lua -e BASE_URL=https://staging.example.com
```

Ajoutez `--rate 500` pour démarrer 500 itérations par seconde, même si le serveur ralentit. Voir la [référence des scripts (en anglais)](../guide.md#scripts-lua-54).

## Fonctionnalités

- **Interface web :** éditeur de scripts avec révisions, graphiques en direct, rapports, exécutions planifiées et comparaison d'exécutions côte à côte.
- **Réussite ou échec :** fixez des objectifs de taux d'erreur et de p95, et arrêtez automatiquement le test s'ils ne sont pas tenus.
- **Import de scripts :** partez d'une URL, d'une commande `curl` ou d'un fichier HAR.
- **Agents simples :** les agents n'ouvrent que des connexions sortantes vers le contrôleur. Ils fonctionnent donc derrière un NAT ou un pare-feu, sans port ouvert.
- **De l'IA, si vous le souhaitez :** un assistant qui utilise votre clé d'API Claude, et un serveur MCP pour des outils comme Claude Code et Cursor. Toute action qui envoie du trafic doit être approuvée par une personne.

## État du projet

sgrinder est un projet jeune (version 0.1.0) : essayez-le d'abord sur un environnement de préproduction. Ne sont pas encore disponibles :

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
