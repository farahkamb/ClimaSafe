# Architecture Offline-First, IndexedDB et PWA

## 1. Cache local IndexedDB ([climateCacheDb.ts](../frontend/src/services/climateCacheDb.ts))

ClimaSafe persiste uniquement les données météorologiques et évaluations Risk Engine **réelles et validées** reçues du backend :

- **Base** : `climasafe-climate-cache` (`CLIMATE_CACHE_SCHEMA_VERSION = 2`)
- **Object store** : `city_climate_records` (clé : `citySlug`)
- **Index** : `by_updated_at`, `by_expires_at`, `by_last_refreshed_at`
- **Durée de rétention** : `24 heures` (`CLIMATE_CACHE_RETENTION_MS = 24 * 60 * 60 * 1000`)
- **Validation stricte avant lecture et écriture** :
  - `isValidWeatherPayload()` : vérifie la ville canonique, `source === "open-meteo"`, `is_mock === false`, les tableaux `hourly`/`daily` et `retrieved_at`.
  - `isValidRiskPayload()` : vérifie `source === "open-meteo"`, `is_mock === false`, `is_official_warning === false`, les 4 risques (`wind`, `rain`, `heat`, `frost`), `assessed_at` et la cohérence de ville.
  - Les entrées v1 expirées, corrompues ou incohérentes entre villes sont purgées automatiquement (`migrateLegacyRecordsToV2()`, `pruneExpiredClimateCache()`).
- **Préservation cohérente** : `saveCityRiskSnapshot()` (utilisé par le Dashboard et la carte) ne conserve un `WeatherResponse` détaillé existant que si `observed_at` correspond à la nouvelle évaluation ; sinon, la vue détails indique explicitement l'absence de courbes horaires en cache sans inventer de prévisions.

---

## 2. Service Worker & configuration VitePWA ([vite.config.ts](../frontend/vite.config.ts))

- **Mode** : `generateSW` via `vite-plugin-pwa` (`registerType: "prompt"`).
- **Isolement test / production** : `disable: Boolean(process.env.VITEST)` désactive le plugin uniquement sous Vitest ; en build de production (`npm run build`), le plugin est actif (`dist/sw.js` + `dist/workbox-*.js`), tandis que `devOptions.enabled` reste `false` en développement.
- **Enregistrement navigateur** ([pwaService.ts](../frontend/src/services/pwaService.ts)) :
  - `registerClimaSafePwa()` s'exécute sans bloquer le rendu et retourne `null` en SSR, en tests (`import.meta.env.MODE === "test"`) ou si `serviceWorker` est absent.
  - Expose `onOfflineReady()` (bannière `"Interface ClimaSafe prête pour l'ouverture hors ligne (PWA)."` dans [Layout.tsx](../frontend/src/components/Layout.tsx)) et `onNeedRefresh()` (bouton `"Mettre à jour"` déclenchant `SKIP_WAITING`).

---

## 3. Stratégie de cache Workbox

1. **Précachage statique (`precacheAndRoute`)** :
   - Assets applicatifs (`**/*.{js,css,html,ico,png,svg,woff,woff2,webmanifest}`), `offline.html`, `manifest.webmanifest`, `index.html` et icônes (`31` entrées, `1815.11 KiB` vérifiées au build actuel).
   - `cleanupOutdatedCaches: true`.
2. **Navigation SPA (`NavigationRoute`)** :
   - Redirige les navigations hors ligne vers `/index.html`, avec `navigateFallbackDenylist: [/^\/api\//, /^\/manifest\.webmanifest$/]`.
3. **`NetworkOnly` strict sur les API dynamiques** :
   - Routes `/api/...` : **`NetworkOnly`** — le Service Worker ne stocke jamais de réponse météo ou Risk Engine en Cache Storage afin d'éviter toute confusion avec des mesures en direct.
   - Domaines Google / Firebase (`googleapis.com`, `gstatic.com`, `google.com`, `firebaseio.com`, `firebaseapp.com`) : **`NetworkOnly`** — aucune mise en cache de jetons ou réponses Cloud.
4. **Page de secours statique** ([offline.html](../frontend/public/offline.html)) : précachée et accessible hors ligne si une ressource statique échoue, rappelant que ClimaSafe n'invente aucune mesure.

---

## 4. Manifeste et installation PWA

- **Manifeste** (`dist/manifest.webmanifest`) :
  - `id: "/"`, `name: "ClimaSafe"`, `short_name: "ClimaSafe"`, `start_url: "/"`, `scope: "/"`, `display: "standalone"`, `orientation: "portrait-primary"`, `lang: "fr"`, `theme_color: "#0F2744"`, `background_color: "#f4f7fb"`.
- **Icônes** ([frontend/public/](../frontend/public)) :
  - `pwa-192x192.png` (`192x192`, `any`)
  - `pwa-512x512.png` (`512x512`, `any`)
  - `pwa-maskable-512x512.png` (`512x512`, `maskable`)
  - `apple-touch-icon.png` (`180x180`)
  - `favicon.svg` (`image/svg+xml`)
- **Flux d'installation** : `subscribePwaInstallPrompt()` écoute `beforeinstallprompt` et `appinstalled` pour afficher le bouton `"Installer ClimaSafe"` dans l'en-tête lorsque le navigateur le permet.

---

## 5. Comportement hors ligne et gestion de l'ancienneté

- **Détection réseau** ([useNetworkStatus.ts](../frontend/src/hooks/useNetworkStatus.ts)) : suit `navigator.onLine`, les transitions `online`/`offline`, affiche `"Reconnexion..."` puis `"Connexion rétablie"`, et déclenche une actualisation unique au retour du réseau (`reconnectCooldownMs = 1500 ms`).
- **Provenance transparente** ([NetworkStatusBanner.tsx](../frontend/src/components/NetworkStatusBanner.tsx)) :
  - `live` $\rightarrow$ badge `Actualisé`
  - `cache` $\rightarrow$ badge `Cache local` / `En cache` avec avertissement explicite qu'il ne s'agit pas de mesures en temps réel
  - `unavailable` $\rightarrow$ état `Indisponible` sans données inventées (sur la carte `/map`, les marqueurs restent gris ardoise `#64748b`, et la bannière rappelle que les tuiles OpenStreetMap sont limitées hors ligne).
- **Gestion de l'ancienneté** (`STALE_DATA_THRESHOLD_MINUTES = 60` dans [aiPromptGuard.ts](../frontend/src/services/aiPromptGuard.ts)) :
  - `computeClimateDataAge()` calcule l'âge en minutes à partir de `assessedAt` ou `retrievedAt`.
  - Au-delà de `60 minutes`, l'UI affiche le badge `Cache ancien` / `Données anciennes` (`(données anciennes)`) et l'assistant injecte le warning `STALE_CLIMATE_DATA` dans sa réponse.

---

## 6. Persistance locale des données utilisateur et rapports (Phase 4)

- **Mode Invité (Guest)** :
  - Les préférences (`climasafe_user_profile`), les conversations et les rapports climatiques (`climasafe_guest_reports`) sont stockés dans le stockage local du navigateur (`localStorage` / `IndexedDB`).
  - Aucune écriture Firestore n'est effectuée tant que l'utilisateur n'est pas connecté ou si `syncEnabled: false`.
  - Les rapports créés en mode invité conservent un instantané immuable (`riskSnapshot`, `weatherSnapshot`), la source des données, le badge d'ancienneté et l'invariant obligatoire `isOfficialWarning: false`.
- **Résilience hors ligne et synchronisation** :
  - En cas de perte de connexion réseau, la consultation, la création et la modification des checklists/notes de rapports restent 100 % opérationnelles en local.
  - Lors d'une reconnexion ou d'une activation de synchronisation dans `/profile`, les données locales sont migrées de manière atomique vers Cloud Firestore (`/users/{uid}/reports`). En cas d'échec de la synchronisation distante, les données locales sont scrupuleusement conservées.
- **Validation** :
  - Le comportement hors ligne, le cache IndexedDB et les composants UI sont vérifiés par tests automatisés (`Vitest` + `jsdom` + `fake-indexeddb`) et le build de production génère bien les artefacts PWA (`dist/sw.js`, `dist/manifest.webmanifest`, `dist/offline.html`).
  - Le test interactif complet en coupure réseau réelle dans un navigateur (via `npx vite preview --port 5173` + DevTools `Offline`) reste à exécuter manuellement avant la démonstration.
