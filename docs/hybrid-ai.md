# Architecture Hybrid AI de ClimaSafe

## 1. Principe fondamental : séparation Risk Engine / IA

Dans ClimaSafe, **le `RiskEngine` Python reste l'unique autorité** pour l'évaluation des quatre risques climatiques (`wind`, `rain`, `heat`, `frost`) et du niveau global (`overall_risk`).

- Les modèles IA (Gemini Cloud et Gemini Nano) **ne calculent jamais** les seuils et **ne peuvent pas modifier** `overall_risk` ou `RiskItem[]`.
- La réponse normalisée `HybridAIResponse` ([ai.ts](../frontend/src/types/ai.ts)) recopie immuablement `riskSnapshot` issu de `CityRiskResponse`.
- ClimaSafe est un prototype expérimental (`is_official_warning = false`) qui n'émet jamais d'alerte officielle et refuse toute prédiction sismique.

---

## 2. Les trois niveaux d'inférence

L'orchestrateur [hybridAiService.ts](../frontend/src/services/hybridAiService.ts) exécute l'ordre fixe `["cloud", "local", "deterministic"]` via `generateHybridAssistantReply()` et expose l'état courant sans effet de bord via `getHybridAIStatus()` :

### Niveau 1 — Gemini Cloud (`firebase/ai`, `GoogleAIBackend`, `gemini-3.8-flash`)
- Implémenté dans [aiService.ts](../frontend/src/services/aiService.ts).
- Éligible uniquement si `navigator.onLine !== false` et `isFirebaseConfigured()` (`VITE_FIREBASE_API_KEY`, `VITE_FIREBASE_PROJECT_ID`, `VITE_FIREBASE_APP_ID` présents).
- Initialise Firebase App Check via `initializeFirebaseAppCheck()` avant `getAI(firebaseApp, { backend: new GoogleAIBackend() })`.
- Paramètres modèle : `systemInstruction: CLIMASAFE_SYSTEM_INSTRUCTION`, `maxOutputTokens: 1536` (`GEMINI_MAX_OUTPUT_TOKENS`), `thinkingLevel: ThinkingLevel.LOW`.
- Résilience : budget global de timeout par défaut de `25 000 ms` (`DEFAULT_GEMINI_REQUEST_TIMEOUT_MS`), retries bornés (`1000 ms`, `2000 ms`) uniquement sur `429`, `500` et `503` (jamais sur `400`/`401`/`403`/`404`), annulation coopérative via `AbortSignal` et nettoyage de toute URL/clé/projet interne via `sanitizeInternalDetails()`.

### Niveau 2 — Gemini Nano local (`window.LanguageModel`)
- Implémenté dans [localAiService.ts](../frontend/src/services/localAiService.ts) (`model: "gemini-nano-local"`).
- Vérifie `window.LanguageModel.availability({ expectedInputs, expectedOutputs })` pour la langue demandée (`fr` ou `en`).
- **Aucun téléchargement automatique** : si l'état vaut `"downloadable"` ou `"downloading"`, l'appel automatique est refusé (`local-download-required` / `local-downloading`) et l'orchestrateur bascule vers le niveau 3. Le téléchargement passe exclusivement par `initializeLocalModel()` lors d'un clic utilisateur sur **Initialiser Gemini Nano**.
- Injecte `CLIMASAFE_SYSTEM_INSTRUCTION` dans `initialPrompts` lors de `LanguageModel.create()`, sérialise les générations locales (`runSerializedLocalTask`) pour éviter la saturation mémoire/GPU et détruit systématiquement chaque session dans un bloc `finally`.

### Niveau 3 — Moteur déterministe local (`climasafe-deterministic-v1`)
- Implémenté dans [deterministicAssistant.ts](../frontend/src/services/deterministicAssistant.ts).
- Fonctionne **100 % hors ligne** sur tout navigateur (desktop ou mobile), sans dépendance Cloud ni API expérimentale.
- Produit des consignes structurées selon :
  - les 4 risques (`wind`, `rain`, `heat`, `frost`) et leur gravité (`low`, `moderate`, `high`) ;
  - les 3 profils utilisateur (`traveler` / Voyageur, `family` / Famille, `farmer` / Agriculteur) ;
  - l'absence de `RiskEngine` ou de mesures climatiques sans rien inventer ;
  - la provenance (`live`, `cache`, `unavailable`) et l'ancienneté des données (`STALE_DATA_THRESHOLD_MINUTES = 60` min).

---

## 3. Stratégie de basculement (Scénarios A à E)

| Scénario | État réseau / moteurs | Comportement de l'orchestrateur | Provenance affichée |
| :--- | :--- | :--- | :--- |
| **A** | En ligne, Firebase configuré, App Check valide | Appel Gemini Cloud réussi | `Gemini Cloud` |
| **B** | Cloud en erreur (`401`/`403`/`404`/`429`/`5xx`/réseau) et Nano `"available"` | Repli sur `window.LanguageModel` (si `allowLocalFallback !== false`) | `Gemini Nano (Local)` + badge `Repli local` |
| **C** | Cloud indisponible/rejeté et Nano `"unsupported"` / `"unavailable"` / `"downloadable"` | Repli garanti sur le moteur déterministe avec le contexte disponible | `Mode secours déterministe` |
| **D** | Hors ligne avec données en cache IndexedDB | Hydratation depuis `climasafe-climate-cache` (`useCacheFallback`) + moteur déterministe + mention d'ancienneté | `Mode secours déterministe` + badge `Données en cache` |
| **E** | Hors ligne ou backend coupé sans données en cache | Moteur déterministe sans mesures inventées + alerte `MISSING_CLIMATE_CONTEXT` | `Mode secours déterministe` + alerte absence de données |

- **Annulation utilisateur (`AbortSignal`)** : interrompt immédiatement la requête et remonte `CANCELLED` (`Requête annulée`) sans déclencher de bascule.
- **Requête invalide (`INVALID_REQUEST`)** : les prompts vides ou dépassant `1 500` caractères sont rejetés avant tout appel réseau ou bascule.
- **Déduplication** : `generateHybridAssistantReply()` déduplique les appels concurrents identiques tout en isolant l'`AbortSignal` de chaque appelant.

---

## 4. Provenance et interface utilisateur

- Chaque réponse (`HybridAIResponse`) expose : `text`, `inferenceSource`, `model`, `city`, `profile`, `language`, `assessedAt`, `dataAge`, `climateDataOrigin`, `isFallback`, `fallbackReason`, `warnings`, `respondedAt`, `latencyMs`, `riskSnapshot`.
- [AssistantMessageCard.tsx](../frontend/src/components/assistant/AssistantMessageCard.tsx) affiche explicitement le badge moteur (`Gemini Cloud`, `Gemini Nano (Local)` ou `Mode secours déterministe`), le badge `Repli local` (pour un basculement sur Nano), la provenance cache (`Données en cache`), le `RiskBadge` immuable et les bannières d'avertissement (`MISSING_CLIMATE_CONTEXT`, `MISSING_RISK_ASSESSMENT`, `STALE_CLIMATE_DATA`, `EARTHQUAKE_OUT_OF_SCOPE`).

---

## 5. Protection contre les injections de prompt ([aiPromptGuard.ts](../frontend/src/services/aiPromptGuard.ts))

- **Bornes d'entrée** : rejet immédiat des messages vides ou $> 1500$ caractères (`MAX_USER_PROMPT_LENGTH`) ; suppression des caractères de contrôle.
- **Historique borné** : maximum `6` tours (`MAX_HISTORY_TURNS`), tronqués à `600` caractères chacun (`MAX_HISTORY_TURN_LENGTH`).
- **Isolation de contexte** : séparation stricte entre `[TRUSTED_BACKEND_CLIMATE_CONTEXT]`, `[USER_PROFILE_AND_LANGUAGE]`, `[CONVERSATION_HISTORY]` et `[UNTRUSTED_USER_MESSAGE]`. Neutralisation des balises usurpées (`[SYSTEM]`, `<system>`, `[TRUSTED_BACKEND_CLIMATE_CONTEXT]`, etc.) par `[filtered-tag]`.
- **Sanitisation de l'historique conversationnel (Phase 4)** ([sanitizeConversationHistory.ts](../frontend/src/services/sanitizeConversationHistory.ts)) :
  - Limite stricte aux derniers messages (`MAX_HISTORY_TURNS = 6`), longueur maximale par message tronquée à 600 caractères.
  - Filtrage des caractères de contrôle et neutralisation des balises réservées.
  - `riskSnapshot` est systématiquement encapsulé comme contexte de lecture seule et n'est jamais interprété ou injecté comme une instruction pour le LLM.
- **Contrôle de sortie (`enforceOutputSafety`)** : signale les tentatives d'injection (`PROMPT_INJECTION_ATTEMPT_NEUTRALIZED`), impose les avertissements d'absence ou d'ancienneté de données s'ils manquent, et bloque toute prédiction sismique affirmative (`EARTHQUAKE_OUT_OF_SCOPE`).

---

## 6. Limites techniques et état réel de validation

- **Gemini Cloud** : la chaîne SDK, les retries bornés et la classification d'erreurs ont été validés sous mocks dans Vitest ; aucun appel Cloud réel réussi n'a été observé dans cet environnement. Tant que le projet Firebase applique App Check sans jeton de débogage enregistré localement ni `VITE_FIREBASE_APPCHECK_RECAPTCHA_SITE_KEY` en production, les appels Cloud échouent (`HTTP 401/403`) et déclenchent proprement le repli déterministe sans fuite de secrets.
- **Gemini Nano** : disponible uniquement sur Chrome Desktop compatible (~20–22 Go d'espace disque libre, GPU $\ge 4$ Go VRAM ou CPU $\ge 4$ cœurs / $\ge 16$ Go RAM, avec prise en charge de la langue demandée). Indisponible dans l'environnement de validation ; aucune génération locale réelle n'a donc été exécutée.
