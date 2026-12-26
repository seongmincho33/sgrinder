import type { TermTexts } from '../../types'

export const terms: TermTexts = {
  tps: {
    title: 'TPS (transactions par seconde)',
    summary: "Requêtes terminées en une seconde. La mesure la plus simple de ce qu'un serveur peut traiter",
    body: `Transactions Per Second : le nombre de [[request|requêtes]] ayant reçu une réponse complète en une seconde. Les réussites comme les échecs comptent.

Si ajouter des [[vuser|vusers]] n'augmente plus le TPS et ne fait qu'allonger les [[mtt|temps de réponse]], le serveur approche de la [[saturation|saturation]].

TPS, vusers et temps de réponse sont liés par la [[littles-law|loi de Little]].`,
  },
  'peak-tps': {
    title: 'TPS maximal',
    summary: "TPS du meilleur intervalle d'une seconde du test",
    body: `Le [[tps|TPS]] le plus élevé parmi tous les [[sampling-interval|intervalles d'échantillonnage]].

Le TPS moyen paraît souvent bas car il inclut la [[ramp-up|montée en charge]] et la fin du test. Le TPS maximal montre ce que le serveur a atteint un instant. Ce peut être un pic isolé : vérifiez sur le [[timeline|graphique chronologique]] si le TPS est resté proche de ce niveau.`,
  },
  mtt: {
    title: 'MTT (temps de réponse moyen)',
    summary: "Temps moyen entre l'envoi d'une requête et la réception de toute la réponse",
    body: `Mean Test Time : le temps moyen entre l'envoi d'une requête et la réception du dernier octet du corps de la réponse, en millisecondes (ms).

Une moyenne masque facilement quelques requêtes lentes. Les [[percentile|centiles]], surtout [[p95]] et [[p99]], décrivent mieux la lenteur ressentie par les utilisateurs.

Comparé au [[mttfb|MTTFB]], il indique si le serveur a tardé à répondre ou si la réponse était volumineuse et longue à télécharger.`,
  },
  mttfb: {
    title: "MTTFB (temps moyen jusqu'au premier octet)",
    summary: "Temps moyen entre l'envoi d'une requête et la réception du premier octet de la réponse",
    body: `Mean Time To First Byte : le temps qu'il faut au serveur pour recevoir une requête, la traiter et commencer à répondre.

[[mtt|MTT]] moins MTTFB donne le temps passé à télécharger le corps de la réponse.
• MTTFB long : le serveur traite lentement (base de données, appels externes, attente de verrous)
• MTTFB court mais MTT long : la réponse est volumineuse ou le réseau est étroit (voir les [[bandwidth|octets de réponse]])`,
  },
  percentile: {
    title: 'Centile',
    summary: 'La valeur à un certain % quand les temps de réponse sont classés du plus rapide au plus lent',
    body: `Classez 100 requêtes de la plus rapide à la plus lente : le temps de la 95e est le [[p95]]. Cela signifie que « 95 % des requêtes ont fini dans ce délai ».

Contrairement à la [[mtt|moyenne]], les centiles ne masquent pas la partie lente. C'est pourquoi les objectifs de temps de réponse (SLO) s'expriment en général ainsi, par exemple « p95 de 300 ms ou moins ».

sgrinder calcule les centiles en fusionnant des [[hdr-histogram|histogrammes HDR]]. Il ne fait jamais la moyenne des centiles de plusieurs agents, le résultat est donc exact.`,
  },
  p50: {
    title: 'p50 (médiane)',
    summary: "La moitié des requêtes a été plus rapide, l'autre moitié plus lente",
    body: `Le 50e [[percentile|centile]]. Il est proche du temps de réponse « habituel » que voient la plupart des utilisateurs.

Si p50 est bien inférieur à la [[mtt|moyenne]], quelques requêtes très lentes tirent la moyenne vers le haut.`,
  },
  p95: {
    title: 'p95',
    summary: '95 % des requêtes ont fini dans ce délai',
    body: `Le 95e [[percentile|centile]]. Une requête sur 20 a été plus lente : il montre donc la lenteur que les vrais utilisateurs rencontrent souvent.

Si p95 monte alors que [[p50|p50]] ne bouge pas quand la charge augmente, une file d'attente commence souvent à se former quelque part dans le serveur (pool de connexions, verrous, threads).`,
  },
  p99: {
    title: 'p99',
    summary: '99 % des requêtes ont fini dans ce délai',
    body: `Le 99e [[percentile|centile]]. Il montre les requêtes très lentes qui surviennent une fois sur 100, ce qu'on appelle la latence de queue.

Quand une page appelle plusieurs API, il y a de fortes chances que l'une d'elles tombe sur p99 : les utilisateurs le ressentent plus souvent qu'on ne le croit. Causes fréquentes : pauses du GC, nouvelles tentatives juste avant un délai d'attente, caches froids.`,
  },
  stddev: {
    title: 'Écart type',
    summary: 'À quel point les temps de réponse varient autour de la moyenne',
    body: `Montre la dispersion des valeurs autour du [[mtt|temps de réponse moyen]]. Un écart type supérieur à la moyenne signifie des temps très irréguliers. Dans ce cas, fiez-vous aux [[percentile|centiles]] plutôt qu'à la moyenne.`,
  },
  'hdr-histogram': {
    title: 'Histogramme HDR',
    summary: 'Structure de données qui collecte précisément les temps de réponse avec peu de mémoire',
    body: `Au lieu de stocker chaque temps de réponse, il compte combien tombent dans chacune de très nombreuses plages étroites. Il enregistre de 1 microseconde à 1 heure avec 3 chiffres significatifs.

Les histogrammes de plusieurs [[agent|agents]] s'additionnent simplement, les [[percentile|centiles]] restent donc exacts après fusion. Faire la moyenne de centiles donne des valeurs fausses, et sgrinder ne le fait jamais.`,
  },
  'error-rate': {
    title: "Taux d'erreur",
    summary: 'Part des requêtes qui ont échoué',
    body: `[[request|Requêtes]] en échec ÷ total des requêtes. Il existe [[error-kinds|plusieurs types]] d'échec.

Dans un test de charge, le moment où le taux d'erreur cesse d'être nul est important. Un [[tps|TPS]] élevé ne vaut rien si des erreurs s'y mêlent. Regardez la [[timeline|chronologie]] avec le nombre de [[vuser|vusers]] pour voir quand les erreurs ont commencé.`,
  },
  'error-kinds': {
    title: "Types d'erreur",
    summary: 'Échecs regroupés par cause : timeout, connect, http_4xx, http_5xx',
    body: `sgrinder compte les échecs séparément selon leur cause.
• timeout : pas de réponse dans le [[timeout|délai d'attente des requêtes]]. Le serveur est très lent ou bloqué
• connect : la connexion elle-même a échoué. Le serveur est arrêté, une limite de connexions est atteinte ou un pare-feu bloque
• http_4xx : le serveur juge la requête incorrecte (404, 401, 429, etc.). Souvent un problème de script ou de données de test
• http_5xx : une erreur interne du serveur (500, 502, 503). Fréquent quand il ne supporte pas la charge

Les [[script-error|erreurs de script]] viennent du script Lua et non du serveur, elles sont donc comptées à part.`,
  },
  'script-error': {
    title: 'Erreur de script',
    summary: "Une erreur pendant l'exécution du script Lua (faute de frappe, valeur nil, etc.)",
    body: `Une erreur dans le code du [[script|script]], sans rapport avec la réponse du serveur. Par exemple, utiliser une variable inexistante ou lire une réponse vide comme du [[json|JSON]].

Le test ne s'arrête pas pour autant ; seule cette [[iteration|itération]] est sautée. Les erreurs qui apparaissent pour la première fois s'affichent aussitôt. Une [[validation|validation]] avant de commencer en détecte la plupart.`,
  },
  check: {
    title: 'check',
    summary: 'Vérification, dans le script, que la réponse est bien celle attendue',
    body: `S'écrit dans le script check(condition, "nom"). Par exemple check(res.status == 200, "commande passée").

Un HTTP 200 peut très bien contenir un mauvais contenu. Les check ont leur propre taux de réussite et repèrent donc « la réponse était rapide mais fausse ». Les check en échec sont comptés à part du [[error-rate|taux d'erreur]].`,
  },
  request: {
    title: 'Requête (un « test » dans nGrinder)',
    summary: 'Une requête HTTP envoyée par le script. Les statistiques sont tenues par nom',
    body: `Un appel comme http.get ou http.post dans le script. Si vous la nommez avec l'option name, [[tps|TPS]], [[mtt|temps de réponse]] et [[error-rate|erreurs]] sont comptés par nom. nGrinder appelait cela un « test ».

Sans nom, « méthode + chemin » est utilisé. Si le chemin contient un ID, comme /users/123, le nombre de noms augmente sans fin : définissez toujours name.`,
  },
  iteration: {
    title: 'Itération',
    summary: 'Une exécution complète de la fonction run() par un vuser',
    body: `Chaque [[vuser|vuser]] répète le run() du script jusqu'à la fin du test. Un passage est une itération et peut contenir plusieurs [[request|requêtes]].

Si la [[threshold|condition d'arrêt]] est un nombre d'itérations, chaque vuser en effectue ce nombre puis s'arrête.`,
  },
  vuser: {
    title: 'vuser (utilisateur virtuel)',
    summary: 'Un utilisateur simulé qui exécute le script en même temps que les autres',
    body: `Imite un utilisateur réel en exécutant le script par [[iteration|itérations]]. Le nombre de vusers, c'est « combien de personnes l'utilisent en même temps ».

Les vusers ne sont pas le TPS. Pendant qu'un vuser attend une réponse ou marque un [[think-time|temps de réflexion]], il n'envoie rien. Voir la [[littles-law|loi de Little]] pour le lien entre les deux.

Total des vusers = nombre d'[[agent|agents]] × vusers par agent. Dans sgrinder, un vuser est une tâche asynchrone : un agent en fait tourner des milliers sans peine. Il réunit en un seul nombre les processus × threads de nGrinder.`,
  },
  'littles-law': {
    title: 'Loi de Little',
    summary: 'Utilisateurs simultanés = TPS × (temps de réponse + temps de réflexion)',
    body: `Une formule de base de la théorie des files d'attente. En test de charge, elle se lit ainsi :

[[vuser|Vusers]] occupés ≈ [[tps|TPS]] × ([[mtt|temps de réponse]] + [[think-time|temps de réflexion]])

Par exemple, 100 vusers avec une réponse de 0,1 s et 0,9 s de réflexion donnent environ 100 TPS. Si vous visez un TPS, utilisez-la à l'envers pour trouver le nombre de vusers nécessaire.

Si vous ajoutez des vusers et que le TPS ne change pas, la formule dit que le temps de réponse a augmenté : le serveur est à [[saturation|saturation]].`,
  },
  'think-time': {
    title: 'Temps de réflexion',
    summary: 'Une pause volontaire entre les requêtes. sleep() dans le script',
    body: `Les vrais utilisateurs regardent une page avant de cliquer sur le bouton suivant. Ajoutez cette pause dans le script avec sleep(secondes).

Sans elle, un vuser enchaîne les requêtes sans arrêt, et quelques [[vuser|vusers]] suffisent à produire un [[tps|TPS]] élevé. Ne la mettez pas pour mesurer le débit maximal, ajoutez-la pour imiter « N vrais utilisateurs ». Voir la [[littles-law|loi de Little]].`,
  },
  saturation: {
    title: 'Saturation',
    summary: 'Le point où le serveur ne peut plus en traiter davantage et où les files se forment',
    body: `Le point où ajouter des [[vuser|vusers]] n'augmente plus le [[tps|TPS]] et ne fait qu'allonger le [[mtt|temps de réponse]] et [[p95]]. La vraie limite du serveur est proche.

À ce moment, la [[monitoring|surveillance du serveur cible]] aide à trouver le goulot d'étranglement. Un processeur à 100 % désigne le calcul. Si c'est lent alors que le processeur est disponible, la cause est souvent une attente : base de données, verrous ou pool de connexions.`,
  },
  'ramp-up': {
    title: 'Montée en charge',
    summary: 'Ajouter les vusers par paliers plutôt que tous à la fois',
    body: `Si tous les [[vuser|vusers]] arrivent d'un coup, le serveur peut paraître pire qu'il n'est, et il est difficile de savoir à quelle charge les problèmes ont commencé. La montée en charge ajoute les vusers comme un escalier.

• Vusers initiaux : combien au départ (par agent)
• Vusers à ajouter par palier : la hauteur d'une marche
• Intervalle entre paliers : la longueur d'une marche
• Attente initiale : le délai avant de démarrer les premiers vusers

Observer l'évolution du [[tps|TPS]] et de [[p95]] à chaque palier aide à trouver le point de [[saturation|saturation]].

nGrinder augmente séparément processus et threads. Dans sgrinder, un vuser est une tâche asynchrone légère, seul le nombre de vusers augmente donc.`,
  },
  slo: {
    title: 'Objectifs (SLO)',
    summary: "Limites de taux d'erreur, de temps de réponse et de débit que le test doit respecter pour réussir",
    body: `Service Level Objective : le seuil de réussite fixé avant le test, par exemple « taux d'erreur de 1 % ou moins, [[p95]] de 300 ms ou moins, [[tps|TPS]] moyen de 1 000 ou plus ».

Le haut du rapport et la page en direct comparent ces objectifs aux valeurs réelles et affichent réussi, attention ou manqué. Les champs vides ne sont pas évalués. Les anciens tests sans objectifs utilisent un taux d'erreur de 1 % ou moins.

Si un [[check]] échoue, le résultat est « Attention » même quand tous les objectifs sont atteints.`,
  },
  threshold: {
    title: "Condition d'arrêt",
    summary: "Si le test se termine au bout d'une durée ou d'un nombre d'itérations",
    body: `• Durée : se termine après le temps fixé, comme 10m ou 1h30m. C'est le choix habituel.
• Itérations par vuser : se termine quand chaque [[vuser|vuser]] a effectué ce nombre d'[[iteration|itérations]]. Pratique pour une quantité de travail fixe, comme « créer 10 000 commandes ».

Dans les deux cas, les requêtes en cours à la fin ne sont attendues que pendant le [[graceful-stop|graceful stop]].`,
  },
  agent: {
    title: 'Agent',
    summary: 'Machine qui génère la charge (exécute les vusers)',
    body: `Un programme qui démarre les [[vuser|vusers]] et envoie des requêtes selon les ordres du [[controller|contrôleur]]. Si un seul ne suffit pas, répartissez la charge sur plusieurs.

Si l'agent lui-même est surchargé (processeur à 100 %, réseau plein), c'est lui qui devient le goulot d'étranglement et non le serveur, et les résultats sont faux. Consultez toujours la [[monitoring|surveillance des agents]] pendant un test.

Seuls les agents approuvés par un administrateur sont utilisés. Vous pouvez les regrouper par [[region|région]].`,
  },
  controller: {
    title: 'Contrôleur',
    summary: 'Serveur qui gère les tests et répartit le travail entre les agents',
    body: `Le serveur derrière cette page web. Il stocke les [[script|scripts]]. Au démarrage d'un test, il envoie le script et les paramètres aux [[agent|agents]], puis rassemble leurs statistiques en [[timeline|graphiques en direct]] et en rapports.`,
  },
  region: {
    title: 'Région',
    summary: "Groupe d'agents par lieu ou par réseau",
    body: `Par exemple, avec des [[agent|agents]] à Séoul et à Tokyo, vous pouvez choisir une région pour tester à part « des utilisateurs de Tokyo qui accèdent à un serveur à Séoul ». Laissez vide pour utiliser les agents de toutes les régions.`,
  },
  'target-host': {
    title: 'Hôte à IP fixée',
    summary: "Domaine dont les requêtes vont vers l'IP choisie",
    body: `Les requêtes vers ce domaine vont à l'IP indiquée, comme une ligne d'un fichier hosts. L'en-tête Host et la vérification du certificat TLS utilisent toujours le nom de domaine.

Pratique pour tester un serveur de préproduction, ou un seul serveur derrière un répartiteur de charge, sans changer le DNS de production.`,
  },
  monitoring: {
    title: 'Surveillance',
    summary: 'Processeur, mémoire et réseau des agents pendant le test',
    body: `Enregistre l'utilisation des ressources des [[agent|agents]] à chaque [[sampling-interval|intervalle d'échantillonnage]].
• Processeur : bloqué à 100 %, le calcul est le goulot d'étranglement
• Mémoire : une hausse continue suggère une fuite
• Réseau : octets reçus et envoyés. À la limite de la ligne, le [[mttfb|MTTFB]] reste court tandis que le [[mtt|MTT]] augmente

sgrinder ne surveille pas encore le serveur cible. Pendant le test, suivez son processeur, sa mémoire et son réseau avec votre propre outil.`,
  },
  bandwidth: {
    title: 'Octets de réponse',
    summary: 'Quantité de données de réponse reçues par seconde',
    body: `La taille totale des corps de réponse ramenée à la seconde. Quand elle approche de la limite du réseau, le [[mtt|temps de réponse]] augmente même si le serveur va bien. Le signe révélateur : le [[mttfb|MTTFB]] reste court.`,
  },
  'sampling-interval': {
    title: "Intervalle d'échantillonnage",
    summary: 'Toutes les combien de secondes les statistiques et la surveillance sont collectées',
    body: `1 seconde par défaut. Un point sur un graphique est un intervalle, et [[tps|TPS]] et [[percentile|centiles]] sont calculés par intervalle.

Pour des tests de plusieurs heures, 5 à 10 secondes réduisent les données, mais les pics courts peuvent paraître aplatis.`,
  },
  'ignore-samples': {
    title: 'Échantillons à ignorer',
    summary: 'Exclut les premiers intervalles des statistiques finales (chauffe)',
    body: `Au début d'un test, le serveur est plus lent que d'habitude : les caches sont vides, le code est en cours de compilation JIT et les pools de connexions se créent. Utilisez ceci pour exclure cette période des moyennes et des [[percentile|centiles]] du rapport.

Par exemple, 10 avec un [[sampling-interval|intervalle d'échantillonnage]] de 1 seconde exclut les 10 premières secondes. Les graphiques les affichent quand même.`,
  },
  'safe-distribution': {
    title: 'Démarrer les agents un par un (distribution sûre)',
    summary: "Démarre les agents l'un après l'autre plutôt que tous à la fois",
    body: `Si plusieurs [[agent|agents]] ouvrent des connexions au même instant, l'afflux peut causer des erreurs qui n'arriveraient pas en usage réel. Une fois activé, les agents démarrent tour à tour à quelques secondes d'écart. Associé à une [[ramp-up|montée en charge]], la charge augmente plus en douceur.`,
  },
  'too-many-errors': {
    title: 'Continuer malgré les erreurs',
    summary: "N'arrête pas le test automatiquement même si le taux d'erreur est très élevé",
    body: `Par défaut, le test s'arrête quand le [[error-rate|taux d'erreur]] reste au-dessus de 50 % pendant plus de 10 secondes, pour ne pas s'acharner sur un serveur déjà tombé. Activez cette option pour reproduire volontairement une panne ou observer un rétablissement.`,
  },
  'graceful-stop': {
    title: 'graceful stop',
    summary: "Temps d'attente des requêtes en cours quand le test se termine",
    body: `Quand le temps est écoulé ou que vous cliquez sur arrêter, aucune nouvelle [[iteration|itération]] ne démarre. Les requêtes déjà envoyées disposent de ce délai, puis elles sont coupées. Ainsi un test se termine toujours, même avec un serveur qui ne répond pas ou une boucle infinie dans le script.

Le rapport le signale quand des itérations ont été coupées. Cela signifie que les chiffres du dernier intervalle peuvent être légèrement bas.`,
  },
  timeout: {
    title: "Délai d'attente des requêtes",
    summary: "Une requête compte comme échouée s'il n'y a pas de réponse dans ce délai",
    body: `Le temps maximal d'attente pour une requête. Au-delà, une [[error-kinds|erreur timeout]] est comptée. Réglez-le comme dans votre vrai client pour mesurer exactement la fréquence des échecs que verraient les utilisateurs.`,
  },
  param: {
    title: 'param',
    summary: 'Chaîne transmise au script pour chaque test',
    body: `Sert à changer une valeur par test sans modifier le [[script|script]]. Le script la lit dans la variable globale param. Par exemple, le nom de l'environnement cible ou une plage d'ID de produits.`,
  },
  insecure: {
    title: 'Ignorer la vérification TLS',
    summary: 'Autorise les serveurs HTTPS avec un certificat auto-signé',
    body: `À activer quand un serveur de test utilise HTTPS sans vrai certificat. Laissez-le désactivé pour les serveurs de production, sinon des problèmes de certificat pourraient vous échapper.`,
  },
  script: {
    title: 'Script',
    summary: 'Code Lua qui décrit ce que fait un vuser',
    body: `Écrit en [[lua|Lua]] 5.4. La seule chose obligatoire est une fonction run(vu).
• options : nombre de [[vuser|vusers]] par défaut, durée, etc.
• init(vu) : une fois au départ pour chaque vuser (connexion, etc.)
• run(vu) : ce qu'il faut répéter à chaque [[iteration|itération]]

Envoyez des [[request|requêtes]] avec http.get/post, vérifiez les réponses avec [[check]] et ajoutez un [[think-time|temps de réflexion]] avec sleep. Chaque enregistrement crée une [[revision|révision]].`,
  },
  lua: {
    title: 'Lua',
    summary: 'Petit langage de script rapide utilisé pour les scripts sgrinder',
    body: `Sa syntaxe simple s'apprend facilement. Créez des variables avec local, fermez les blocs avec end et assemblez les chaînes avec .. .

sgrinder donne à chaque [[vuser|vuser]] son propre petit environnement Lua, ils n'interfèrent donc pas. Même une boucle infinie est arrêtée de force après le [[graceful-stop|graceful stop]].`,
  },
  json: {
    title: 'JSON',
    summary: 'Format de données texte échangé par les API',
    body: `Dans un script, json.encode(table) construit le corps d'une requête et json.decode(res.body) lit une réponse sous forme de table Lua. Si la réponse n'est pas du JSON, vous obtenez une [[script-error|erreur de script]].`,
  },
  validation: {
    title: 'Validation du script',
    summary: 'Un seul essai du script avec 1 vuser',
    body: `Exécute init et run une fois avec 1 [[vuser|vuser]] avant d'appliquer la charge, et affiche les requêtes, les états de réponse, les résultats des [[check]] et la sortie de print. Elle détecte tôt les [[script-error|erreurs de script]] comme les fautes de frappe et les mauvaises URL. Elle envoie bien de vraies requêtes au serveur cible.`,
  },
  revision: {
    title: 'Révision',
    summary: "Numéro de version ajouté à chaque enregistrement d'un script",
    body: `Augmente à chaque enregistrement : r1, r2, r3 … Un test garde la révision avec laquelle il a démarré, vous savez donc toujours exactement quel code a tourné, même si le script change ensuite. Vous pouvez aussi ouvrir une ancienne révision et la restaurer.`,
  },
  resource: {
    title: 'Ressource',
    summary: 'Fichier utilisé avec un script (comme une liste de comptes en CSV)',
    body: `Un fichier CSV, JSON ou autre importé dans le même dossier que le [[script|script]]. Par exemple, gardez des comptes de connexion dans users.csv et faites en sorte que chaque [[vuser|vuser]] en utilise un différent.`,
  },
  schedule: {
    title: 'Exécution planifiée',
    summary: 'Démarre un test automatiquement à une heure fixée',
    body: `Pour lancer un test quand personne n'est là, comme au petit matin, ou quand le trafic est faible. Les tests planifiés apparaissent sous le filtre « Planifié » de la liste et peuvent être annulés avant leur démarrage. S'il n'y a pas assez d'[[agent|agents]] à l'heure de début, le test est marqué en échec.`,
  },
  timeline: {
    title: 'Graphique chronologique',
    summary: 'TPS, temps de réponse, erreurs et vusers au fil du temps',
    body: `L'axe horizontal est le temps depuis le début du test, et un point est un [[sampling-interval|intervalle d'échantillonnage]]. Les curseurs de tous les graphiques se déplacent ensemble : vous pouvez comparer [[tps|TPS]], [[p95]], erreurs et [[vuser|vusers]] au même instant.

Faites glisser pour zoomer et double-cliquez pour tout voir. « Voir en tableau » affiche les chiffres bruts.`,
  },
  'env-var': {
    title: "Variable d'environnement (env)",
    summary: 'Valeur conservée hors du script et lue sous la forme env.BASE_URL',
    body: `Une valeur conservée dans la page des paramètres plutôt que dans le script. Le script la lit avec \`env.NOM\`.

Mettez ici ce qui diffère entre préproduction et production, comme l'adresse du serveur cible (BASE_URL). Le même [[script|script]] tourne alors sur un autre serveur sans modification. Chaque test peut la remplacer avec le même nom.

Marquez les jetons et mots de passe comme [[secret|secret]].`,
  },
  secret: {
    title: 'Secret',
    summary: 'Variable à cacher, comme un jeton ou un mot de passe. Stockée chiffrée et masquée dans les résultats',
    body: `Une [[env-var|variable d'environnement]] qui ne doit apparaître ni à l'écran ni dans les résultats.

Elle est stockée chiffrée sur le contrôleur, et l'écran n'en montre que les deux derniers caractères. Elle n'est envoyée aux [[agent|agents]] qu'au démarrage d'un test et, si la valeur apparaît dans un [[error-sample|exemple de requête en échec]] ou une [[script-error|erreur de script]], elle est remplacée par ••••. Les en-têtes comme Authorization et Cookie sont toujours masqués.`,
  },
  'data-file': {
    title: 'Fichier de données (CSV)',
    summary: 'Fichier qui donne à chaque vuser des valeurs différentes, comme une liste de comptes',
    body: `Lisez un CSV importé à côté du script avec \`data.csv("users.csv")\`. La première ligne contient les noms des colonnes.

- \`users:for_vu(vu)\` : une ligne fixe par vuser (le vuser 1 a la ligne 1). Pour ce qui ne doit pas se répéter, comme des comptes de connexion
- \`users:next()\` : la ligne suivante à chaque appel. Répartie entre les [[agent|agents]], les lignes ne se répètent donc pas
- \`users:random()\` : une ligne au hasard

Le fichier est lu une fois par processus et partagé par tous les vusers. Il est figé à sa [[revision|révision]] à l'enregistrement du test : le modifier ensuite n'affecte pas les tests terminés.`,
  },
  'load-model': {
    title: 'Modèle de charge',
    summary: "Fixer le nombre d'utilisateurs simultanés ou le nombre de requêtes par seconde",
    body: `Utilisateurs simultanés fixes (modèle fermé) : N [[vuser|vusers]] démarrent chacun leur [[iteration|itération]] suivante dès que la précédente se termine. Si le serveur ralentit, l'envoi diminue automatiquement. Convient à « Et si 1 000 personnes l'utilisent en même temps ? ».

Requêtes par seconde fixes ([[arrival-rate|taux d'arrivée]], modèle ouvert) : démarre chaque seconde le nombre fixé d'itérations, quelle que soit la lenteur du serveur. Convient aux objectifs de débit comme « Peut-il encaisser 500 par seconde ? » et évite l'illusion de résultats meilleurs parce que le serveur a ralenti ([[coordinated-omission|omission coordonnée]]).`,
  },
  'arrival-rate': {
    title: "Taux d'arrivée (itérations démarrées par seconde)",
    summary: 'Combien de fois par seconde le scénario démarre, quelle que soit la vitesse du serveur',
    body: `La valeur fixée sous « Requêtes par seconde » dans le [[load-model|modèle de charge]]. Un run() du script est une itération : avec 2 requêtes dans run(), le nombre réel de requêtes est doublé.

Les [[vuser|vusers]] sont les exécutants (au maximum) de ces itérations. Estimez combien il en faut avec la [[littles-law|loi de Little]] : itérations par seconde × secondes par itération. À 0,5 s par itération et 200 par seconde, il en faut 100, ou environ 150 avec de la marge.

Les itérations qui n'ont pas pu démarrer car tous étaient occupés sont comptées comme [[dropped-iterations|itérations abandonnées]].`,
  },
  'dropped-iterations': {
    title: 'Itérations abandonnées',
    summary: "Itérations qui n'ont pas pu démarrer dans un test à taux d'arrivée, faute de vuser libre",
    body: `Le nombre d'itérations d'un test à [[arrival-rate|taux d'arrivée]] qui n'ont pas pu démarrer car aucun [[vuser|vuser]] n'était libre au moment prévu.

Elles sont abandonnées plutôt que mises en file et envoyées en retard, car le temps de réponse d'une requête tardive cache son attente réelle ([[coordinated-omission|omission coordonnée]]).

Si ce nombre n'est pas 0, toute la charge visée n'a pas été envoyée. Ajoutez des vusers ou des [[agent|agents]]. Si c'est dû au ralentissement du serveur, c'est en soi un résultat.`,
  },
  'coordinated-omission': {
    title: 'Omission coordonnée',
    summary: 'Quand le serveur ralentit, moins de requêtes partent et le temps lent disparaît des statistiques',
    body: `Dans un test à nombre fixe de [[vuser|vusers]], si le serveur se fige une seconde, les vusers ne peuvent pas non plus envoyer de nouvelles requêtes pendant cette seconde. L'attente des requêtes qui « auraient dû partir » manque dans les statistiques, et la latence de queue comme [[p99]] paraît meilleure qu'en réalité.

Pour savoir ce que vivent les utilisateurs « à N requêtes par seconde », utilisez le modèle à [[arrival-rate|taux d'arrivée]]. sgrinder n'y met pas les requêtes tardives en file, il les compte comme [[dropped-iterations|itérations abandonnées]].`,
  },
  'auto-stop': {
    title: 'Arrêt automatique si un objectif est manqué',
    summary: "Arrête le test si le taux d'erreur ou p95 continue de manquer son objectif",
    body: `Le contrôleur arrête le test quand le [[error-rate|taux d'erreur]] ou [[p95]] des N dernières secondes manque son [[slo|objectif]]. Il regarde toute la fenêtre (au moins 20 requêtes) pour qu'une ou deux valeurs aberrantes n'arrêtent pas le test.

C'est un filet de sécurité contre l'arrêt accidentel d'un serveur de production, et cela évite d'attendre un test déjà en échec. Le TPS moyen minimal n'est pas utilisé, car il est naturellement bas pendant la [[ramp-up|montée en charge]].`,
  },
  baseline: {
    title: 'Exécution de référence',
    summary: "L'exécution à laquelle les autres exécutions du même script sont comparées",
    body: `Prenez comme référence un résultat d'avant une optimisation ou une mise en production, et les rapports des autres tests avec le même [[script|script]] montreront l'écart. Chaque script peut en avoir une.

Sans référence, une exécution est comparée à la précédente. Pour en voir plusieurs côte à côte, choisissez-en 2 à 4 dans la liste des tests et cliquez sur « Comparer ».`,
  },
  'error-sample': {
    title: 'Exemple de requête en échec',
    summary: "Conserve quelques requêtes en échec et leurs réponses pour chaque type d'erreur",
    body: `« HTTP 500, 3 000 fois » ne dit rien de la cause. Pour chaque nom de requête et type d'erreur, sgrinder conserve les en-têtes et les corps (jusqu'à 4 Ko) des 5 premières requêtes et réponses, jusqu'à 200 au total.

Si vous passez aussi la réponse à [[check]] (\`check(ok, "nom", res)\`), les réponses au statut 200 mais au contenu faux sont également conservées.

Les en-têtes Authorization et Cookie ainsi que les [[secret|secrets]] sont masqués. « Copier en curl » permet de renvoyer la même requête depuis un terminal.`,
  },
  'agent-saturation': {
    title: "Saturation de l'agent",
    summary: 'Le processeur du générateur de charge est à sa limite, les mesures ne sont pas fiables',
    body: `Quand le processeur d'un [[agent|agent]] dépasse 90 %, il ne peut plus envoyer les requêtes à temps et enregistre les réponses en retard. Les temps de réponse paraissent alors longs même si le serveur n'y est pour rien.

Ajoutez des agents ou réduisez le nombre de [[vuser|vusers]] par agent. La page en direct et le rapport affichent un avertissement.`,
  },
  cidr: {
    title: 'Plage (CIDR)',
    summary: "Façon d'écrire une plage d'adresses. 10.0.1.0/24 couvre les 256 adresses de 10.0.1.0 à 10.0.1.255",
    body: `Écrit une plage d'adresses IP sous la forme « première adresse/longueur du préfixe ». Plus le nombre après la barre est grand, plus la plage est petite. /24 fait 256 adresses et /22 en fait 1 024.

Le [[discovery|scan des serveurs proches]] ne couvre que les plages privées (10.x, 172.16–31.x, 192.168.x) ne dépassant pas /22. Les sous-réseaux VPC d'AWS, GCP et NCP utilisent en général aussi ces plages.`,
  },
  discovery: {
    title: 'Scan des serveurs proches',
    summary: 'Un agent trouve les serveurs HTTP du même réseau privé et suggère des cibles et des scripts',
    body: `Un [[agent|agent]] sonde lentement les ports web (80, 443, 8080, etc.) et quelques ports de bases de données de sa propre [[cidr|plage]] réseau, environ 50 par seconde, et lit la page d'accueil, le contrôle de santé (/health, etc.) et le [[openapi|document OpenAPI]] des serveurs qui répondent. Il n'utilise pas d'API cloud et fonctionne donc de la même façon sur AWS, GCP, NCP ou ailleurs.

Des outils de sécurité peuvent voir le sondage de ports comme une attaque : il est donc désactivé par défaut et, même activé, vous demande de confirmer la plage à chaque scan. Ne testez que les serveurs que vous êtes autorisé à charger, même si le scan les a trouvés.`,
  },
  'ip-address': {
    title: 'Adresse IP',
    summary: "Le numéro qui indique à quel ordinateur du réseau s'adresser",
    body: `Chaque ordinateur d'un réseau a une adresse, comme 192.168.0.23. C'est comme l'adresse d'un immeuble : une requête doit d'abord trouver le bon.

Les adresses qui commencent par 10, 172.16–31 ou 192.168 sont privées : elles ne fonctionnent que dans votre réseau. 127.0.0.1 désigne toujours « cet ordinateur lui-même ».`,
  },
  port: {
    title: 'port',
    summary: "Une porte numérotée de l'ordinateur. Chaque serveur attend derrière la sienne",
    body: `Un ordinateur peut faire tourner plusieurs serveurs. Le numéro de port, de 1 à 65535, indique auquel s'adresse une requête. Si l'[[ip-address|adresse IP]] est l'immeuble, le port est la porte.

Les serveurs web utilisent en général 80 (HTTP) et 443 (HTTPS), et ceux de développement 3000, 5000 ou 8080. Un port est « ouvert » quand un programme y écoute. Mieux vaut fermer avec un [[firewall|pare-feu]] les portes dont personne n'a besoin de l'extérieur.`,
  },
  tls: {
    title: 'Chiffrement (TLS)',
    summary: 'Scelle la conversation pour que personne ne puisse la lire en route. Le s de https',
    body: `Sans TLS, une requête voyage comme une carte postale : n'importe qui en chemin peut la lire, mots de passe compris. Avec TLS, elle voyage dans une enveloppe fermée. Les adresses en https:// l'utilisent.

Mettre en place TLS demande un peu de travail au serveur à chaque nouvelle connexion, ce qui se voit aussi dans un test de charge.`,
  },
  firewall: {
    title: 'Pare-feu',
    summary: 'Un gardien qui décide qui peut frapper à quelle porte',
    body: `Laisse passer ou bloque les connexions selon l'adresse et le [[port|port]]. Votre ordinateur et votre box en ont un, et dans le cloud on parle souvent de groupe de sécurité.

N'ouvrez que ce dont les autres ont besoin, par exemple le 443 d'un serveur web. Ne laissez accéder aux bases de données et aux pages d'administration que les serveurs qui les utilisent.`,
  },
  openapi: {
    title: 'Document OpenAPI (Swagger)',
    summary: "Document JSON qui liste les API d'un serveur et leurs formats d'entrée",
    body: `Documentation d'API générée automatiquement par des frameworks comme Spring avec springdoc (/v3/api-docs) ou FastAPI (/openapi.json). Le [[discovery|scan des serveurs proches]] y choisit les endpoints GET qui ne demandent aucune saisie pour construire un script suggéré.`,
  },
}
