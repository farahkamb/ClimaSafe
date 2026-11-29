# Guide d'installation, Configuration Firebase & Exploitation

## 1. Prérequis

- **Python** : `3.11` ou supérieur (vérifié avec `Python 3.11.9`).
- **Node.js** : `20+` et **npm** (vérifiés avec `Node v24.22.3` et `npm 11.1.0`).
- Accès Internet vers `api.open-meteo.com` pour les observations météorologiques en direct (et vers Firebase / Google AI si Gemini Cloud est configuré).

---

## 2. Installation du Backend (FastAPI)

```powershell
cd backend
python -m venv .venv
.\.venv\Scripts\Activate.ps1
pip install -r requirements.txt
Copy-Item .env.example .env
```

Sous macOS / Linux :

```bash
cd backend
python3 -m venv .venv
source .venv/bin/activate
pip install -r requirements.txt
cp .env.example .env
```

Variables principales dans [backend/.env.example](../backend/.env.example) :
- `CORS_ORIGINS=http://localhost:5173,http://127.0.0.1:5173`
- `WEATHER_API_TIMEOUT_SECONDS=10.0`
- `WEATHER_CACHE_TTL_SECONDS=120`
- Seuils expérimentaux configurables : `RISK_WIND_*`, `RISK_RAIN_*`, `RISK_HEAT_*`, `RISK_FROST_*`.

---

## 3. Installation du Frontend (React + Vite + PWA)

```powershell
cd frontend
npm install
Copy-Item .env.example .env
```

Exemple de configuration ([frontend/.env.example](../frontend/.env.example), sans aucune vraie clé) :

```env
VITE_API_BASE_URL=http://localhost:8000

VITE_FIREBASE_API_KEY=
VITE_FIREBASE_AUTH_DOMAIN=
VITE_FIREBASE_PROJECT_ID=your-firebase-project-id
VITE_FIREBASE_STORAGE_BUCKET=
VITE_FIREBASE_MESSAGING_SENDER_ID=
VITE_FIREBASE_APP_ID=

VITE_FIREBASE_AI_MODEL=gemini-3.8-flash
VITE_FIREBASE_APPCHECK_RECAPTCHA_SITE_KEY=
```

---

## 4. Configuration Firebase, App Check et Sécurité

### 4.1 Firebase AI Logic & Gemini Developer API
1. Dans **Firebase Console**, sélectionner ou créer votre projet.
2. Ouvrir **AI Logic** (anciennement Vertex AI in Firebase) et activer le fournisseur **Gemini Developer API** (utilisé via `GoogleAIBackend` dans [aiService.ts](../frontend/src/services/aiService.ts)).
3. Enregistrer une **Web App** dans *Project Settings $\rightarrow$ General $\rightarrow$ Your apps* et reporter les valeurs de configuration Web dans `frontend/.env` (`VITE_FIREBASE_API_KEY`, `VITE_FIREBASE_AUTH_DOMAIN`, `VITE_FIREBASE_PROJECT_ID`, `VITE_FIREBASE_STORAGE_BUCKET`, `VITE_FIREBASE_MESSAGING_SENDER_ID`, `VITE_FIREBASE_APP_ID`).
4. Renseigner `VITE_FIREBASE_AI_MODEL=gemini-3.8-flash` (ou le modèle supporté activé dans votre projet).

### 4.2 Firebase App Check en développement (`localhost`)
- Dans [firebase.ts](../frontend/src/config/firebase.ts), lorsque `import.meta.env.DEV` est vrai, ClimaSafe active automatiquement `self.FIREBASE_APPCHECK_DEBUG_TOKEN = true` avant le premier appel à `initializeAppCheck()`.
- Au premier lancement local, le SDK génère un jeton de débogage UUID dans la console navigateur (`Firebase App Check debug token: ...`).
- **Étapes manuelles requises dans Firebase Console lorsque App Check est activé sur Firebase AI Logic** :
  1. Ouvrir **Firebase Console $\rightarrow$ App Check $\rightarrow$ Apps $\rightarrow$ [Web App] $\rightarrow$ Manage debug tokens**.
  2. Cliquer sur **Add debug token**, coller l'UUID affiché dans la console navigateur locale (sans jamais l'enregistrer dans le dépôt).
  3. Révoquer ce jeton temporaire après vos tests locaux.

### 4.3 Firebase App Check en production (`reCAPTCHA v3`)
- En production (`import.meta.env.DEV === false`), ClimaSafe utilise `ReCaptchaV3Provider` uniquement si `VITE_FIREBASE_APPCHECK_RECAPTCHA_SITE_KEY` est renseignée ; sinon, un avertissement console est journalisé et App Check n'est pas initialisé.
- **Ne jamais désactiver App Check** pour faire passer artificiellement Gemini Cloud :
  1. Créer une paire de clés **reCAPTCHA v3** dans Google Cloud / reCAPTCHA Admin Console en autorisant vos domaines de production (ex. `votre-domaine.web.app`, `localhost` si nécessaire).
  2. Dans **Firebase Console $\rightarrow$ App Check $\rightarrow$ Apps $\rightarrow$ [Web App]**, sélectionner **reCAPTCHA v3** et enregistrer la **clé secrète** reCAPTCHA (côté serveur Firebase uniquement).
  3. Copier uniquement la **clé de site publique** dans `VITE_FIREBASE_APPCHECK_RECAPTCHA_SITE_KEY` avant d'exécuter `npm run build`.
  4. Vérifier sous **Firebase Console $\rightarrow$ App Check $\rightarrow$ APIs** que **Firebase AI Logic API** (et **Generative Language API** si applicable) est bien protégée.

### 4.4 Firebase Authentication (Phase 4)
- **Firebase Authentication est pleinement intégrée en Phase 4** (`/profile`, `/assistant`, `/reports`).
- Fournisseurs supportés : **Email/Password**, **Google Sign-In**, et **Session Anonyme (Guest)**.
- En mode Invité / Guest (non connecté ou session anonyme avec `syncEnabled: false`), aucune écriture distante n'est tentée : toutes les données (préférences, historique de conversations, rapports climatiques) sont gérées localement dans `localStorage` / `IndexedDB`.
- Dès qu'un utilisateur se connecte ou active la synchronisation dans `/profile`, les données locales sont migrées vers Cloud Firestore sous son UID unique.

### 4.5 Cloud Firestore et règles de sécurité (Phase 4)
- Firestore stocke les données utilisateur sous une arborescence strictement cloisonnée par UID :
  - `/users/{userId}` : Profil utilisateur et préférences (`defaultProfile`, `preferredLanguage`, `defaultCitySlug`, `favoriteCities`, `dashboardRiskFilter`, `syncEnabled`, `schemaVersion`).
  - `/users/{userId}/conversations/{conversationId}` : Métadonnées de conversation.
  - `/users/{userId}/conversations/{conversationId}/messages/{messageId}` : Messages de l'assistant (avec isolation des rôles et contrôle de taille : `1500` caractères max pour l'utilisateur, `6000` max pour l'assistant).
  - `/users/{userId}/reports/{reportId}` : Rapports climatiques personnels (avec invariant strict `isOfficialWarning: false` et `riskSnapshot` immuable).
- Les règles de sécurité sont définies dans [firestore.rules](../firestore.rules) :
  - Strict contrôle d'accès : `request.auth != null && request.auth.uid == userId`.
  - Aucune lecture/écriture transverse entre utilisateurs.
  - Validation de schéma, des types et limitations de taille (notes personnelles `userNotes` $\le 1500$ caractères, titre $\le 140$ caractères, `advisoryText` $\le 6000$ caractères).
- **Tests unitaires des règles Firestore** :
  - Définis dans `frontend/rules-tests/firestore.rules.test.ts` (`12` tests).
  - Prérequis : Java `21+` (vérifié avec OpenJDK `21.0.13.1`) pour l'émulateur Firestore (`firebase-tools@15.37.0`).
  - Commande reproductible depuis la racine du projet (démarre et arrête automatiquement l'émulateur Firestore sur `127.0.0.1:8085`) :
    ```powershell
    npx --yes firebase-tools@15.37.0 emulators:exec --only firestore --project climasafe-866ea "npm --prefix frontend run test:rules"
    ```
  - *(Si un émulateur Firestore tourne déjà sur `127.0.0.1:8085`, `npm --prefix frontend run test:rules` s'y connecte directement.)*

### 4.6 Hygiène des secrets, `.gitignore` et Git
- [.gitignore](../.gitignore) exclut `.env`, `.env.*` (tout en conservant `!.env.example`), `.env.local`, `.env.*.local`, `.history/`, `.venv/`, `node_modules/` et `dist/`.
- Vérifier que les fichiers `.env` locaux et l'historique d'éditeur `.history/` ne sont jamais suivis par Git (`git status` / `git ls-files`) avant tout commit ou partage du dépôt.

---

## 5. Démarrage local

> [!NOTE]
> Lancer le serveur backend depuis le dossier `backend/` afin que `pydantic-settings` charge automatiquement `backend/.env`.

### Terminal 1 — Backend FastAPI (port `8000`)
```powershell
cd backend
.\.venv\Scripts\python.exe -m uvicorn app.main:app --host 0.0.0.0 --port 8000 --reload
```

### Terminal 2 — Frontend Vite Dev (port `5173`)
```powershell
cd frontend
npm run dev
```

Application accessible sur `http://localhost:5173` (et API sur `http://localhost:8000/api/health`).

---

## 6. Exécution des tests

### Backend (`pytest`)
```powershell
cd backend
.\.venv\Scripts\python.exe -m pytest -v
```
*(Utiliser `python -m pytest` sous Windows afin que `backend/` soit résolu dans `sys.path`.)*

### Frontend (`TypeScript` + `Vitest`)
```powershell
cd frontend
npx tsc -b
npx vitest run
```

---

## 7. Build de production et vérification PWA

```powershell
cd frontend
npm run build
```

Le build exécute `tsc -b && vite build` et génère dans `frontend/dist/` :
- `dist/manifest.webmanifest`
- `dist/sw.js` et `dist/workbox-*.js`
- `dist/offline.html`
- `dist/index.html` et `dist/assets/*`
- Les icônes PWA (`pwa-192x192.png`, `pwa-512x512.png`, `pwa-maskable-512x512.png`, `apple-touch-icon.png`, `favicon.svg`).

Pour servir le build de production localement avec le Service Worker actif (en respectant `CORS_ORIGINS` sur le port `5173`) :

```powershell
cd frontend
npx vite preview --port 5173
```
