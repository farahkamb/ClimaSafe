# Architecture Technique de ClimaSafe

## 1. Vue d'ensemble globale

ClimaSafe repose sur une architecture découplée **Offline-First + Hybrid AI** où le backend Python détient l'autorité exclusive sur les mesures météorologiques et le calcul des risques, tandis que le frontend React/Vite assure la visualisation, la persistance locale IndexedDB, la PWA et l'orchestration IA à trois niveaux.

```text
┌───────────────────────────────────────────────────────────────────────────┐
│                      Frontend React + TypeScript + Vite (PWA)             │
│                                                                           │
│  Pages : Dashboard (/) · Risk Map (/map) · City Details (/cities/:slug)   │
│          AI Assistant (/assistant) · Reports & Profile (aperçus Phase 4+) │
│                                                                           │
│  ┌──────────────────────┐   ┌───────────────────────┐   ┌──────────────┐  │
│  │  useClimateData      │   │  Hybrid AI Orchestr.  │   │  Workbox SW  │  │
│  │  + climateCacheDb    │   │  1. Gemini Cloud      │   │  (dist/sw.js)│  │
│  │  (IndexedDB v2, 24h) │   │  2. Gemini Nano local │   │  Assets only │  │
│  └──────────┬───────────┘   │  3. Déterministe      │   │  NetworkOnly │  │
│             │               └───────────┬───────────┘   │  sur /api/   │  │
└─────────────┼───────────────────────────┼───────────────┴──────────────┘
              │ HTTP / JSON               │ HTTPS (Firebase AI Logic + App Check)
              ▼                           ▼
┌───────────────────────────────┐   ┌───────────────────────────────────────┐
│   Backend FastAPI (Python)    │   │  Firebase AI Logic (Gemini Developer) │
│   • /api/health               │   │  • Modèle : gemini-3.8-flash          │
│   • /api/weather/{city}       │   │  • Protégé par Firebase App Check     │
│   • /api/risk/{city}          │   └───────────────────────────────────────┘
│   • WeatherService (httpx)    │
│   • RiskEngine (déterministe) │
└──────────────┬────────────────┘
               │ HTTPS (Open-Meteo Forecast API)
               ▼
┌─────────────────────────────────┐
│ api.open-meteo.com/v1/forecast  │
└─────────────────────────────────┘
```

---

## 2. Communication Frontend / Backend

- **Client HTTP centralisé** ([api.ts](../frontend/src/services/api.ts)) configuré via `VITE_API_BASE_URL` (par défaut `http://localhost:8000`) avec timeout de `15 s` et support `AbortSignal`.
- **CORS** configuré côté FastAPI ([main.py](../backend/app/main.py)) via `CORS_ORIGINS` (méthodes autorisées : `GET`, `OPTIONS`).
- **Endpoints exposés et consommation frontend** :
  - `GET /api/health` : statut du service, version, environnement et nombre de villes supportées (`10`), consommé par `useBackendHealth()` dans [Layout.tsx](../frontend/src/components/Layout.tsx).
  - `GET /api/risk/{city}` : évaluation déterministe des 4 aléas (`wind`, `rain`, `heat`, `frost`) et `overall_risk`. Utilisé par `useAllCitiesClimate()` (pour Dashboard `/` et Risk Map `/map` avec `FETCH_CONCURRENCY = 4`) et par `useCityDetails()`.
  - `GET /api/weather/{city}` : observation actuelle, série horaire sur 24 h et prévisions journalières sur 5 jours. Consommé en parallèle avec `/api/risk/{city}` par `useCityDetails()` pour [CityDetailsPage.tsx](../frontend/src/pages/CityDetailsPage.tsx) (graphiques 24 h Recharts + affichage des 3 prochains jours via `weather.daily.slice(0, 3)`) et pour [AssistantPage.tsx](../frontend/src/pages/AssistantPage.tsx).
- **Registre des villes et alias** : synchronisé entre [config.py](../backend/app/core/config.py) et [cities.ts](../frontend/src/constants/cities.ts) (`rabat`, `casablanca`, `marrakech`, `fes`, `tangier`, `agadir`, `ifrane`, `oujda`, `errachidia`, `laayoune`, avec normalisation Unicode et les alias `fez` $\rightarrow$ `fes`, `tanger` $\rightarrow$ `tangier`, `marrakesh` $\rightarrow$ `marrakech`).

---

## 3. Flux météo et calcul déterministe des risques

1. **Ingestion Open-Meteo** ([weather_service.py](../backend/app/services/weather_service.py)) :
   - Interroge `api.open-meteo.com/v1/forecast` avec `timezone=Africa/Casablanca` et `forecast_days=5`.
   - Verrou par ville (`asyncio.Lock`) et cache mémoire court TTL (`WEATHER_CACHE_TTL_SECONDS`, `120 s` par défaut) pour dédupliquer les appels simultanés (`/weather` et `/risk`) sans servir de données périmées.
   - Validation stricte via Pydantic (`OpenMeteoRawResponse`, `WeatherResponse` dans [weather.py](../backend/app/models/weather.py)) garantissant `source="open-meteo"` et `is_mock=false`.
   - Aucune donnée synthétique de secours en cas d'erreur : les pannes réseau, timeouts ou schémas invalides remontent en HTTP `502`, `503` ou `504` (et `404` pour une ville inconnue).
2. **Risk Engine Python** ([risk_engine.py](../backend/app/engines/risk_engine.py), modèles dans [risk.py](../backend/app/models/risk.py)) :
   - Évalue quatre aléas indépendants à partir de seuils configurables (`RiskThresholds`) :
     - **Vent (`km/h`)** : `low` $< 50$, `moderate` $50\text{–}69.9$, `high` $\ge 70$
     - **Pluie (`mm`)** : `low` $< 20$, `moderate` $20\text{–}49.9$, `high` $\ge 50$
     - **Chaleur (`°C`)** : `low` $< 38$, `moderate` $38\text{–}42.9$, `high` $\ge 43$
     - **Gel (`°C`)** : `low` $> 2$, `moderate` $0\text{–}2$, `high` $< 0$
   - Calcule `overall_risk` comme le maximum de sévérité (`high > moderate > low`) et retourne `is_official_warning=false` ainsi que le disclaimer prototype.

---

## 4. Flux Hybrid AI

L'orchestrateur [hybridAiService.ts](../frontend/src/services/hybridAiService.ts) traite chaque requête utilisateur issue d'[AssistantPage.tsx](../frontend/src/pages/AssistantPage.tsx) selon la chaîne suivante :

1. **Validation & assainissement** ([aiPromptGuard.ts](../frontend/src/services/aiPromptGuard.ts)) : blocage des prompts vides ou $> 1500$ caractères, neutralisation des balises contextuelles usurpées, détection des tentatives d'injection et requêtes sismiques, bornage de l'historique (`6` tours max, `600` caractères par tour).
2. **Hydratation du contexte** : si le contexte transmis est vide et `useCacheFallback=true`, lecture depuis IndexedDB (`getCachedCityClimate`).
3. **Exécution hiérarchique** :
   - **Niveau 1 (`cloud`)** : si en ligne et Firebase configuré $\rightarrow$ [aiService.ts](../frontend/src/services/aiService.ts) (App Check + Firebase AI Logic).
   - **Niveau 2 (`local`)** : si le Cloud échoue (hors annulation/requête invalide) $\rightarrow$ [localAiService.ts](../frontend/src/services/localAiService.ts) uniquement si `LanguageModel.availability()` vaut `"available"`.
   - **Niveau 3 (`deterministic`)** : repli final garanti via [deterministicAssistant.ts](../frontend/src/services/deterministicAssistant.ts).
4. **Invariance du risque** : chaque réponse `HybridAIResponse` recopie `riskSnapshot` tel qu'émis par le backend ; aucun texte généré par l'IA ne peut modifier les badges ou niveaux de risque.

---

## 5. Gestion du cache, réseau et mode hors ligne

- **Concurrence maîtrisée** : [useClimateData.ts](../frontend/src/hooks/useClimateData.ts) charge les 10 villes avec une file limitée à `FETCH_CONCURRENCY = 4`.
- **Persistance IndexedDB** ([climateCacheDb.ts](../frontend/src/services/climateCacheDb.ts)) : chaque payload valide (`isValidWeatherPayload`, `isValidRiskPayload`) est enregistré dans `climasafe-climate-cache` (version 2, rétention 24 h). En cas d'échec réseau ou de mode hors ligne, les hooks basculent sur le cache local en exposant `origin: "cache"` et `isStale` (`> 60 min`).
- **Détection réseau** ([useNetworkStatus.ts](../frontend/src/hooks/useNetworkStatus.ts)) : écoute les événements `online`/`offline` et déclenche une actualisation unique (avec cooldown de `1500 ms`) au retour de la connexion.
- **PWA & Service Worker** ([vite.config.ts](../frontend/vite.config.ts), [pwaService.ts](../frontend/src/services/pwaService.ts)) : génère `dist/sw.js` en production (`NetworkOnly` sur `/api/` et domaines Google/Firebase ; plugin désactivé sous `process.env.VITEST`).

---

## 6. Architecture des Rapports Personnels (Étape 6)

### 6.1 Structure des données d'un rapport

Chaque rapport représente un **instantané historique figé dans le temps** d'une évaluation de risques :

```typescript
export interface ReportDocument {
  uid: string;                 // Propriétaire authentifié (ou "guest" en local)
  title: string;               // Max 140 caractères
  citySlug: SupportedCity;     // L'une des 10 villes marocaines canoniques
  profile: UserProfile;        // 'traveler' | 'family' | 'farmer'
  language: AssistantLanguage; // 'fr' | 'en'
  advisoryText: string;        // Max 6000 caractères
  userNotes?: string;          // Notes personnelles modifiables (max 1500 caractères)
  inferenceSource: InferenceSource; // 'cloud' | 'local' | 'deterministic'
  climateDataOrigin: DataOrigin;    // 'live' | 'cache'
  observedAt?: string;         // Horodatage de l'observation météo
  assessedAt?: string;         // Horodatage de l'évaluation Risk Engine
  isOfficialWarning: false;    // Toujours false — invariant strict
  riskSnapshot: RiskSnapshot;  // Immuable après création
  checklist?: ChecklistItem[]; // Tâches personnelles modifiables (max 20 items)
  schemaVersion: number;       // Version 1
  createdAt: Timestamp;
  updatedAt: Timestamp;
}
```

### 6.2 Stockage et Synchronisation

- **Mode invité (non connecté)** :
  - Les rapports sont persistés localement dans `localStorage` sous la clé `climasafe:local_reports`.
  - Aucune requête réseau ni écriture Firestore n'est déclenchée.
  - L'utilisateur peut créer, consulter, éditer (notes, checklists) et supprimer ses rapports locaux.
- **Compte connecté (Firebase)** :
  - Les rapports sont persistés dans Firestore sous `/users/{uid}/reports/{reportId}`.
  - Isolation stricte : le chemin Firestore est systématiquement construit avec le `uid` de la session authentifiée.
  - Si `syncEnabled: false`, aucune écriture distante n'est effectuée.
  - La suppression globale découpe les opérations en lots de maximum 500 documents (`FIRESTORE_BATCH_LIMIT`).

### 6.3 Invariants de Sécurité

1. **Autorité exclusive du Risk Engine** : Le niveau de risque enregistré provient directement du calcul Python déterministe. Aucune IA ne peut modifier ou fabriquer ces niveaux.
2. **Immutabilité de `riskSnapshot`** : Une fois créé, le snapshot de risque ne peut plus être modifié (`firestore.rules` vérifie `request.resource.data.riskSnapshot == resource.data.riskSnapshot`). Seuls les champs `title`, `userNotes` et `checklist` sont éditables.
3. **Interdiction d'alerte officielle** : `isOfficialWarning` est forcé à `false` côté frontend et vérifié strictement par la règle Firestore (`data.isOfficialWarning == false`).
4. **Indicateur d'ancienneté historique** : Si les données du rapport datent de plus de 24 heures (`isHistorical: true`), un badge et un message d'alerte indiquent clairement l'ancienneté (`dataAgeLabel`) et rappellent que le rapport ne décrit pas les conditions actuelles.

---

## 7. Architecture Authentification & Préférences (Étapes 4 & 5)

- **AuthContext** ([AuthContext.tsx](../frontend/src/contexts/AuthContext.tsx)) : gère l'état de session (chargement, invité local, session anonyme temporaire, compte permanent).
- **Isolation des comptes** : lors d'une déconnexion ou d'un changement de compte, l'état local de conversation et de profil est réinitialisé (`sessionRevision`), garantissant l'étanchéité entre utilisateurs distincts.
- **Profil utilisateur** (`/users/{uid}`) : préférences synchronisées (profil par défaut, ville par défaut, langue, activation de la synchronisation, villes favorites max 10).
- **Historique de conversation** (`/users/{uid}/conversations/{id}/messages/{id}`) : messages immuables après création, assainis systématiquement avant transmission au modèle IA (`sanitizeConversationHistory`).
