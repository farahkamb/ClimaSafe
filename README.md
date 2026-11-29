# ClimaSafe

**ClimaSafe** est une application web progressive (**PWA Offline-First**) de surveillance météorologique, d'évaluation déterministe des risques climatiques et d'accompagnement sécurité **Hybrid AI** conçue pour le Maroc.

> [!IMPORTANT]
> **Avertissement Prototype & Sécurité**
> - ClimaSafe est un prototype expérimental utilisant des seuils indicatifs : il ne constitue **pas** un système officiel d'alerte d'urgence ni un substitut aux bulletins météorologiques officiels.
> - Les niveaux de risque (`low`, `moderate`, `high`) sont calculés **exclusivement et de façon déterministe** par le **Risk Engine Python** du backend à partir des mesures Open-Meteo réelles. L'IA générative ne calcule ni ne modifie jamais ces niveaux.
> - La prédiction des séismes est scientifiquement impossible et strictement exclue du périmètre.
> - En cas d'indisponibilité réseau ou backend, ClimaSafe affiche explicitement la provenance (`cache` ou `unavailable`) et n'invente jamais de mesures météorologiques ni de niveaux de risque.

---

## 1. Problème et solution proposée

### Le problème
Lors d'épisodes climatiques marqués au Maroc (vagues de chaleur, vents violents, pluies intenses, gel en altitude), les citoyens ont besoin d'une lecture claire des dangers locaux et de recommandations pratiques adaptées à leur situation — même lorsque la connectivité mobile est instable ou coupée. De plus, déléguer l'évaluation d'un niveau de risque à un modèle génératif expose à des erreurs de calcul ou à des hallucinations.

### La solution ClimaSafe
ClimaSafe associe :
1. **Des observations météorologiques réelles** issues d'Open-Meteo, validées côté backend par FastAPI et Pydantic (`is_mock: false`).
2. **Un Risk Engine Python déterministe** évaluant quatre aléas indépendants (`wind`, `rain`, `heat`, `frost`) avec des seuils transparents et configurables.
3. **Un Assistant Sécurité Hybrid AI à trois niveaux** (`Gemini Cloud` $\rightarrow$ `Gemini Nano local` $\rightarrow$ `Moteur déterministe local`) avec badge de provenance explicite.
4. **Une architecture Offline-First + PWA** : persistance locale validée dans **IndexedDB**, Service Worker **Workbox**, détection réseau temps réel et indicateur d'ancienneté des données.

---

## 2. Utilisateurs ciblés

- **Voyageurs** (`traveler`) : préparation d'itinéraires routiers ou maritimes, vigilance face aux rafales, aux routes inondables, au verglas en altitude et à la chaleur en déplacement.
- **Familles** (`family`) : protection des enfants, nourrissons et proches vulnérables (hydratation, activités intérieures, ventilation sécurisée du chauffage par temps de gel).
- **Agriculteurs** (`farmer`) : sécurisation des serres et bâches, dégagement des fossés de drainage, irrigation raisonnée hors pics thermiques, protection des cultures sensibles au gel et mise à l'abri du bétail.

---

## 3. Fonctionnalités principales

- **Dashboard national** (`/`) : vue synthétique des **10 villes marocaines** supportées (`rabat`, `casablanca`, `marrakech`, `fes` / Fès, `tangier` / Tanger, `agadir`, `ifrane`, `oujda`, `errachidia`, `laayoune` / Laâyoune), recherche avec résolution d'alias (`fez`, `tanger`, `marrakesh`), filtrage par niveau de risque et indicateurs de fraîcheur/cache.
- **Carte interactive des risques** (`/map`) : carte Leaflet centrée sur le Maroc géolocalisant les 10 villes avec code couleur lié uniquement aux évaluations vérifiées (`live` ou `cache`) et marqueurs gris ardoise lorsqu'aucune donnée n'est disponible.
- **Détails par ville** (`/cities/:citySlug`, redirection `/cities` $\rightarrow$ `/cities/rabat`) : conditions instantanées, décomposition des 4 risques avec seuils expérimentaux, graphiques horaires sur 24 h (Recharts) et tableau de prévisions sur 3 jours (issu du jeu Open-Meteo 5 jours).
- **Assistant Sécurité Hybrid AI** (`/assistant`) : sélection de ville (ou mode explicite sans données locales), sélection de profil (`Voyageur`, `Famille`, `Agriculteur`), statut en temps réel des moteurs IA, initialisation manuelle de Gemini Nano, historique borné et assaini (prévention de prompt injection), annulation (`AbortSignal`) et persistance Firestore de l'historique de conversation (`/users/{uid}/conversations`).
- **Rapports climatiques personnels** (`/reports`) : création, consultation, modification de notes personnelles et de checklists de sécurité, suppression, instantanés historiques des risques et de la météo (évaluation Risk Engine Python figée dans le temps, `isOfficialWarning: false`), gestion mode invité local (`localStorage`) et synchronisation Firestore sécurisée (`/users/{uid}/reports/{reportId}`).
- **Compte & Préférences** (`/profile`) : gestion de l'authentification Firebase (e-mail/mot de passe, Google, session anonyme convertible sans perte de données, mode invité local public), configuration des préférences utilisateur (profil par défaut, ville par défaut, langue, activation de la synchronisation Firestore, villes favorites).

---

## 4. Architecture technique et technologies utilisées

| Couche | Technologies | Rôle |
| :--- | :--- | :--- |
| **Backend API** | Python 3.11+, FastAPI, Uvicorn, Pydantic v2, `pydantic-settings`, `httpx` | Ingestion Open-Meteo, validation stricte, cache mémoire court TTL (`120 s`), **Risk Engine** déterministe |
| **Frontend UI** | React 19, TypeScript 5.8, Vite 7, Tailwind CSS 4, React Router 7, Lucide, Leaflet, Recharts | Interface responsive, visualisation météo/risques, gestion réseau et interface Hybrid AI |
| **Hybrid AI & Sécurité** | Firebase JS SDK (`firebase/app`, `firebase/ai`, `firebase/app-check`), Chrome `window.LanguageModel`, `aiPromptGuard`, `deterministicAssistant` | Cascade Cloud $\rightarrow$ Nano $\rightarrow$ Déterministe, isolation du contexte et immutabilité du Risk Engine |
| **Offline-First & PWA** | IndexedDB (`climasafe-climate-cache` v2), `vite-plugin-pwa` (`generateSW`), Workbox | Cache local validé (rétention 24 h), précachage des assets statiques, `NetworkOnly` strict sur `/api/` et Google/Firebase |
| **Tests** | `pytest`, `pytest-asyncio`, Vitest, React Testing Library, `jsdom`, `fake-indexeddb` | Tests unitaires, d'intégration, de sécurité et de non-régression (83 tests backend, 210 tests frontend sur 21 fichiers, 12 tests de règles Firestore) |

---

## 5. Les trois niveaux Hybrid AI

L'orchestrateur [hybridAiService.ts](frontend/src/services/hybridAiService.ts) exécute strictement l'ordre `cloud` $\rightarrow$ `local` $\rightarrow$ `deterministic` tout en conservant `riskSnapshot` immuable depuis le backend Python :

1. **Niveau 1 — Gemini Cloud (`firebase/ai`, `GoogleAIBackend`, `gemini-3.8-flash`)** : actif uniquement lorsque le navigateur est en ligne et que les variables `VITE_FIREBASE_*` sont configurées, avec Firebase App Check initialisé au préalable, timeout global par défaut de `25 s` et retries bornés sur `429`/`500`/`503`.
2. **Niveau 2 — Gemini Nano local (`window.LanguageModel`)** : utilise la Prompt API intégrée de Chrome Desktop uniquement lorsque le modèle est déjà `"available"` pour le français (`fr`). Aucun téléchargement automatique n'est déclenché : le téléchargement requiert un clic explicite sur **Initialiser Gemini Nano**.
3. **Niveau 3 — Moteur déterministe local (`climasafe-deterministic-v1`)** : repli garanti 100 % hors ligne sur tout navigateur, produisant des consignes structurées selon les 4 aléas, les 3 profils et l'état réel des données (`live`, `cache`, `unavailable`, `stale`).

Voir le détail complet dans [docs/hybrid-ai.md](docs/hybrid-ai.md).

---

## 6. Fonctionnement Offline-First

- **Persistance locale validée** ([climateCacheDb.ts](frontend/src/services/climateCacheDb.ts)) : chaque réponse Open-Meteo et Risk Engine validée (`source === "open-meteo"`, `is_mock === false`) est stockée dans IndexedDB (`climasafe-climate-cache` v2) pour une rétention de `24 h`.
- **Détection réseau & reconnexion** ([useNetworkStatus.ts](frontend/src/hooks/useNetworkStatus.ts), [useClimateData.ts](frontend/src/hooks/useClimateData.ts)) : passage automatique sur le cache local en mode hors ligne ou lors d'une panne backend, avec actualisation unique au retour de la connexion.
- **Transparence de provenance et d'ancienneté** : affichage explicite des états `Actualisé` (`live`), `En cache` (`cache`) et `Indisponible` (`unavailable`), avec avertissement automatique dès que les données dépassent `60 minutes` (`STALE_DATA_THRESHOLD_MINUTES`).

---

## 7. Application Web Progressive (PWA)

- Générée en production via `vite-plugin-pwa` (`generateSW`) dans [vite.config.ts](frontend/vite.config.ts) (`dist/sw.js`, `dist/manifest.webmanifest`, `dist/offline.html`).
- **Précachage statique** : shell applicatif, scripts, CSS, icônes (`192x192`, `512x512`, `maskable`, `apple-touch-icon`, `favicon.svg`) et page de secours statique `/offline.html`.
- **`NetworkOnly` strict** : le Service Worker ne met jamais les réponses `/api/` ni les requêtes Google/Firebase en Cache Storage.
- **Cycle d'installation et de mise à jour** : écoute `beforeinstallprompt` pour afficher le bouton **Installer ClimaSafe** et expose les bannières de disponibilité hors ligne / mise à jour (`SKIP_WAITING`).

Voir le détail complet dans [docs/offline-pwa.md](docs/offline-pwa.md).

---

## 8. Sécurité et configuration Firebase

- **Firebase App Check** ([firebase.ts](frontend/src/config/firebase.ts)) : utilise le Debug Provider uniquement en développement Vite (`import.meta.env.DEV`) et `ReCaptchaV3Provider` (`VITE_FIREBASE_APPCHECK_RECAPTCHA_SITE_KEY`) en production. App Check n'est jamais désactivé pour masquer une erreur `401`/`403`.
- **Protection anti-injection** ([aiPromptGuard.ts](frontend/src/services/aiPromptGuard.ts)) : validation de longueur (`1 500` caractères max), historique borné (`6` tours), isolation stricte entre `[TRUSTED_BACKEND_CLIMATE_CONTEXT]` et `[UNTRUSTED_USER_MESSAGE]`, neutralisation des balises usurpées (`[filtered-tag]`) et refus explicite des prédictions sismiques.
- **Assainissement des erreurs** : masquage des URLs internes, IDs de projet et clés avant tout affichage dans l'UI.
- **Hygiène des secrets** : `.env`, `.env.*` (hors `!.env.example`) et `.history/` sont exclus par [.gitignore](.gitignore). Aucune vraie clé n'est fournie dans le dépôt.
- **Auth & Firestore (Phase 4)** :
  - **Cloisonnement strict par UID** : toutes les données utilisateur sont isolées sous `/users/{uid}`, `/users/{uid}/conversations/{conversationId}`, `/users/{uid}/conversations/{conversationId}/messages/{messageId}`, et `/users/{uid}/reports/{reportId}`.
  - **Règles Firestore exhaustives** ([firestore.rules](firestore.rules)) : refus des lectures/écritures non authentifiées, validation des types et longueurs de chaînes, validation des villes supportées (10 villes canoniques), validation des profils et langues, immutabilité des messages d'historique et des instantanés `riskSnapshot`, et interdiction absolue de toute valeur `isOfficialWarning: true`.
  - **Mode invité local sécurisé** : aucune écriture distante en mode invité (stockage local `localStorage` pour les rapports, non-synchronisation si `syncEnabled: false`).
  - **Gestion par lots** : suppressions Firestore découpées en lots de 500 opérations maximum (`FIRESTORE_BATCH_LIMIT`).

---

## 9. Démarrage rapide et validation

```powershell
# 1. Backend FastAPI (depuis backend/)
cd backend
.\.venv\Scripts\python.exe -m uvicorn app.main:app --host 0.0.0.0 --port 8000 --reload

# 2. Frontend Vite (depuis frontend/)
cd frontend
npm run dev

# 3. Validation automatisée complète
cd backend; .\.venv\Scripts\python.exe -m pytest -v
cd frontend; npx tsc -b; npm test --silent; npm run build
```

Les exemples d'environnement sans secrets sont fournis dans [backend/.env.example](backend/.env.example) et [frontend/.env.example](frontend/.env.example). Voir la procédure complète dans [docs/setup.md](docs/setup.md).

---

## 10. État de validation et limites actuelles

- **Opérationnel et vérifié en conditions réelles** :
  - Backend FastAPI + Open-Meteo + Risk Engine sur les 10 villes et 3 alias (`/api/health`, `/api/weather/{city}`, `/api/risk/{city}`).
  - 83 tests unitaires et de validation backend (`pytest`), 100% de réussite.
  - Frontend SPA complet (Dashboard, Risk Map, City Details, Assistant Hybrid AI, Reports, Profile/Auth).
  - 210 tests unitaires et d'intégration frontend (`vitest`) répartis sur 21 fichiers, 100% de réussite.
  - Compilation TypeScript stricte (`npx tsc -b`) sans aucune erreur.
  - Build de production Vite (`npm run build`) générant les chunks de code partagés, lazy-loading, service worker et manifest PWA.
- **Partiellement validé / limites connues et transparentes** :
  - **Gemini Cloud (Firebase AI Logic)** : l'intégration SDK, App Check et la classification d'erreurs sont implémentées et vérifiées via mocks (`Vitest`), mais aucun appel Cloud réel réussi n'a encore été observé dans cet environnement (`HTTP 401/403` tant que le jeton de débogage App Check n'est pas enregistré dans Firebase Console en dev et que `VITE_FIREBASE_APPCHECK_RECAPTCHA_SITE_KEY` n'est pas configurée pour la production).
  - **Gemini Nano local** : adaptateur et garde-fous validés sous mocks ; l'exécution réelle requiert Chrome Desktop compatible avec modèle téléchargé.
  - **Mode hors ligne & installation PWA** : comportement hors ligne vérifié par tests automatisés (`jsdom` + `fake-indexeddb`) et artefacts `dist/` vérifiés ; la coupure réseau interactive et l'invite d'installation navigateur restent à démontrer en direct dans un navigateur Desktop/Android compatible.
  - **Firestore Emulator & Rules** : les 12 tests de règles de sécurité ([firestore.rules](firestore.rules)) passent contre l'émulateur Firestore local (Java `21+` disponible dans l'environnement) via `npx --yes firebase-tools@15.37.0 emulators:exec --only firestore --project climasafe-866ea "npm --prefix frontend run test:rules"`. La connexion en direct au projet Firebase réel (Auth, Firestore) reste à valider manuellement avant démonstration.
  - **Portée fonctionnelle** : seuils expérimentaux (`is_official_warning: false`), aucune prédiction sismique. Les rapports constituent des instantanés historiques ne devant jamais être présentés comme des conditions actuelles.

---

## 11. Documentation du projet

- [docs/architecture.md](docs/architecture.md) — Architecture globale, flux Frontend/Backend, Risk Engine et orchestration.
- [docs/hybrid-ai.md](docs/hybrid-ai.md) — Détail des 3 niveaux Hybrid AI, provenance, garde-fous et limites.
- [docs/setup.md](docs/setup.md) — Installation, configuration Firebase / App Check / Auth / Firestore, démarrage local, tests et build.
- [docs/offline-pwa.md](docs/offline-pwa.md) — IndexedDB, Service Worker Workbox, stratégie de cache et ancienneté des données.
- [docs/demo-script.md](docs/demo-script.md) — Scénario de démonstration hackathon (Plan A / Plan B honnête) et plan de présentation en 9 diapositives.
