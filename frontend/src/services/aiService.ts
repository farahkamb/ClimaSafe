import {
  AIError,
  AIErrorCode,
  GoogleAIBackend,
  ThinkingLevel,
  getAI,
  getGenerativeModel,
  type AI,
  type GenerativeModel,
  type SingleRequestOptions,
} from "firebase/ai";
import {
  getFirebaseApp,
  getMissingFirebaseEnvKeys,
  initializeFirebaseAppCheck,
} from "../config/firebase";
import type {
  AiErrorCategory,
  AssistantLanguage,
  ClimateContext,
  ConversationTurn,
  HybridAIResponse,
  UserProfile,
} from "../types/ai";
import {
  CLIMASAFE_SYSTEM_INSTRUCTION,
  PromptValidationError,
  type SanitizedPromptResult,
  buildGroundedModelPrompt,
  enforceOutputSafety,
  extractRiskSnapshot,
  resolveClimateContext,
  sanitizeUserPrompt,
} from "./aiPromptGuard";

const DEFAULT_GEMINI_MODEL = "gemini-3.8-flash";
export const DEFAULT_GEMINI_REQUEST_TIMEOUT_MS = 25_000; // Global budget: 25 seconds
export const GEMINI_REQUEST_TIMEOUT_MS = DEFAULT_GEMINI_REQUEST_TIMEOUT_MS;
export const GEMINI_MAX_OUTPUT_TOKENS = 1_536;

export function getConfiguredGeminiTimeoutMs(): number {
  const envVal = Number(import.meta.env.VITE_FIREBASE_AI_TIMEOUT_MS);
  if (!Number.isNaN(envVal) && envVal > 0) {
    return envVal;
  }
  return DEFAULT_GEMINI_REQUEST_TIMEOUT_MS;
}

export const MAX_GEMINI_RETRIES = 1;
export const RETRYABLE_HTTP_STATUSES = new Set([429, 500, 503]);

const NETWORK_ERROR_PATTERNS: readonly RegExp[] = [
  /error\s+fetching\s+from/i,
  /failed\s+to\s+fetch/i,
  /networkerror/i,
  /network\s+request\s+failed/i,
  /load\s+failed/i,
  /internet\s+disconnected/i,
  /err_internet_disconnected/i,
  /err_network/i,
  /econnrefused/i,
  /enotfound/i,
  /offline/i,
];

let cachedAiInstance: AI | null = null;
let cachedModelInstance: GenerativeModel | null = null;
let cachedModelName: string | null = null;

export interface AiServiceErrorOptions {
  code?: string;
  category?: AiErrorCategory;
  statusCode?: number;
  retryable?: boolean;
}

export class AiServiceError extends Error {
  readonly code?: string;
  readonly category: AiErrorCategory;
  readonly statusCode?: number;
  readonly retryable: boolean;

  constructor(
    message: string,
    codeOrOptions?: string | AiServiceErrorOptions,
    category: AiErrorCategory = "UNKNOWN_ERROR",
  ) {
    super(message);
    this.name = "AiServiceError";
    if (typeof codeOrOptions === "string" || codeOrOptions === undefined) {
      this.code = codeOrOptions;
      this.category = category;
      this.retryable = false;
    } else {
      this.code = codeOrOptions.code;
      this.category = codeOrOptions.category ?? category;
      this.statusCode = codeOrOptions.statusCode;
      this.retryable = codeOrOptions.retryable ?? false;
    }
  }
}

export interface GeminiPromptResponse {
  text: string;
  model: string;
  respondedAt: string;
  latencyMs: number;
}

export interface GenerateSafetyAssistantOptions {
  signal?: AbortSignal;
  timeoutMs?: number;
  modelName?: string;
}

export interface CloudClimateReplyRequest {
  prompt: string;
  sanitizedPrompt?: SanitizedPromptResult;
  history?: ConversationTurn[];
  profile?: UserProfile;
  language?: AssistantLanguage;
  climateContext?: ClimateContext | null;
  signal?: AbortSignal;
  timeoutMs?: number;
  nowMs?: number;
  modelName?: string;
}

export function resetAiServiceCache(): void {
  cachedAiInstance = null;
  cachedModelInstance = null;
  cachedModelName = null;
}

export function getConfiguredGeminiModelName(overrideModel?: string): string {
  if (overrideModel && overrideModel.trim().length > 0) {
    return overrideModel.trim();
  }
  const configured = import.meta.env.VITE_FIREBASE_AI_MODEL;
  if (typeof configured === "string" && configured.trim().length > 0) {
    return configured.trim();
  }
  return DEFAULT_GEMINI_MODEL;
}

function getGeminiModel(overrideModel?: string): { model: GenerativeModel; modelName: string } {
  const missingKeys = getMissingFirebaseEnvKeys();
  if (missingKeys.length > 0) {
    throw new AiServiceError(
      `Firebase Web configuration is incomplete. Set ${missingKeys.join(", ")} in frontend/.env before querying Gemini.`,
      {
        code: "configuration-missing",
        category: "CONFIGURATION_ERROR",
      },
    );
  }

  const modelName = getConfiguredGeminiModelName(overrideModel);

  if (!cachedAiInstance) {
    const firebaseApp = getFirebaseApp();
    // Ensure App Check is activated before getAI() resolves internal app-check providers.
    initializeFirebaseAppCheck(firebaseApp);
    cachedAiInstance = getAI(firebaseApp, {
      backend: new GoogleAIBackend(),
    });
  }

  if (!cachedModelInstance || cachedModelName !== modelName) {
    const enableThinking = import.meta.env.VITE_FIREBASE_AI_THINKING === "true";
    cachedModelInstance = getGenerativeModel(
      cachedAiInstance,
      {
        model: modelName,
        systemInstruction: CLIMASAFE_SYSTEM_INSTRUCTION,
        generationConfig: {
          maxOutputTokens: GEMINI_MAX_OUTPUT_TOKENS,
          ...(enableThinking
            ? {
                thinkingConfig: {
                  thinkingLevel: ThinkingLevel.LOW,
                },
              }
            : {}),
        },
      },
      {
        timeout: getConfiguredGeminiTimeoutMs(),
      },
    );
    cachedModelName = modelName;
  }

  return { model: cachedModelInstance, modelName };
}

function isAbortError(error: unknown): boolean {
  if (typeof DOMException !== "undefined" && error instanceof DOMException) {
    return error.name === "AbortError" || error.name === "TimeoutError";
  }
  return (
    error instanceof Error &&
    (error.name === "AbortError" || error.name === "TimeoutError")
  );
}

function isTimeoutLikeError(error: unknown): boolean {
  if (isAbortError(error)) {
    return true;
  }
  if (error instanceof AIError && error.code === AIErrorCode.ERROR) {
    return /timeout\s+has\s+expired|request\s+timed\s*out/i.test(error.message);
  }
  return false;
}

function isNetworkFailureError(error: unknown): boolean {
  if (error instanceof TypeError) {
    return true;
  }

  if (error instanceof AIError) {
    if (error.code === AIErrorCode.FETCH_ERROR && error.customErrorData?.status == null) {
      return true;
    }
    if (error.code === AIErrorCode.ERROR) {
      if (typeof navigator !== "undefined" && navigator.onLine === false) {
        return true;
      }
      return NETWORK_ERROR_PATTERNS.some((pattern) => pattern.test(error.message));
    }
    return false;
  }

  if (error instanceof Error) {
    return NETWORK_ERROR_PATTERNS.some((pattern) => pattern.test(error.message));
  }

  return false;
}

function sanitizeInternalDetails(message: string): string {
  return message
    .replace(/https?:\/\/[^\s)]+/gi, "[redacted-endpoint]")
    .replace(/projects\/[^\s/]+/gi, "projects/[redacted]")
    .replace(/AIza[0-9A-Za-z_-]+/g, "[redacted-key]")
    .trim();
}

function getRetryableHttpStatus(error: unknown): number | undefined {
  if (error instanceof AIError && error.code === AIErrorCode.FETCH_ERROR) {
    const status = error.customErrorData?.status;
    if (status != null && RETRYABLE_HTTP_STATUSES.has(status)) {
      return status;
    }
  }
  return undefined;
}

function createCancelledError(): AiServiceError {
  return new AiServiceError("The Gemini request was cancelled.", {
    code: "aborted",
    category: "CANCELLED",
  });
}

function createTimeoutError(timeoutMs: number): AiServiceError {
  const timeoutSeconds = Math.max(1, Math.round(timeoutMs / 1000));
  return new AiServiceError(
    `Gemini took longer than ${timeoutSeconds} seconds to respond (request timed out). Please try again.`,
    {
      code: "timeout",
      category: "TIMEOUT",
    },
  );
}

function createNetworkError(): AiServiceError {
  return new AiServiceError(
    "Unable to reach the Gemini cloud service due to a network or connectivity error. Check your internet connection or use offline guidance.",
    {
      code: "network-error",
      category: "NETWORK_ERROR",
    },
  );
}

function getRemainingBudgetMs(deadlineAt: number): number {
  return Math.max(0, Math.floor(deadlineAt - performance.now()));
}

function sleepWithAbort(delayMs: number, signal?: AbortSignal): Promise<void> {
  if (signal?.aborted) {
    return Promise.reject(createCancelledError());
  }

  return new Promise((resolve, reject) => {
    const onAbort = () => {
      globalThis.clearTimeout(timerId);
      reject(createCancelledError());
    };

    const timerId = globalThis.setTimeout(() => {
      signal?.removeEventListener("abort", onAbort);
      resolve();
    }, delayMs);

    signal?.addEventListener("abort", onAbort, { once: true });
  });
}

export function mapAiError(
  error: unknown,
  signal?: AbortSignal,
  timeoutMs: number = GEMINI_REQUEST_TIMEOUT_MS,
  attemptsMade: number = 1,
): AiServiceError {
  if (error instanceof AiServiceError) {
    return error;
  }

  if (error instanceof PromptValidationError) {
    return new AiServiceError(error.message, {
      code: error.code,
      category: "INVALID_REQUEST",
    });
  }

  // Distinguish caller-initiated cancellation (button or unmount) from the SDK timeout.
  if (signal?.aborted) {
    return createCancelledError();
  }

  if (isTimeoutLikeError(error)) {
    return createTimeoutError(timeoutMs);
  }

  if (isNetworkFailureError(error)) {
    return createNetworkError();
  }

  if (error instanceof AIError) {
    switch (error.code) {
      case AIErrorCode.API_NOT_ENABLED:
        return new AiServiceError(
          "Firebase AI Logic API is not enabled or authorized for this Firebase project.",
          {
            code: error.code,
            category: "AUTH_ERROR",
            statusCode: 403,
          },
        );
      case AIErrorCode.NO_API_KEY:
      case AIErrorCode.NO_APP_ID:
      case AIErrorCode.NO_PROJECT_ID:
        return new AiServiceError(
          `Incomplete Firebase configuration (${error.code}). Verify VITE_FIREBASE_* values in frontend/.env.`,
          {
            code: error.code,
            category: "CONFIGURATION_ERROR",
          },
        );
      case AIErrorCode.NO_MODEL:
      case AIErrorCode.INVALID_CONTENT:
      case AIErrorCode.INVALID_SCHEMA:
        return new AiServiceError(
          "Invalid AI request parameters. Please verify the prompt and model configuration.",
          {
            code: error.code,
            category: "INVALID_REQUEST",
          },
        );
      case AIErrorCode.RESPONSE_ERROR:
        return new AiServiceError(
          "Gemini could not return a response (blocked by safety filters or invalid model output). Try rephrasing your prompt.",
          {
            code: error.code,
            category: "RESPONSE_BLOCKED",
          },
        );
      case AIErrorCode.FETCH_ERROR: {
        const status = error.customErrorData?.status;
        const attemptSuffix =
          attemptsMade > 1 ? ` after ${attemptsMade} attempts` : "";

        if (status === 400) {
          return new AiServiceError(
            "Gemini rejected the request (HTTP 400). Verify the prompt or model parameters.",
            {
              code: error.code,
              category: "INVALID_REQUEST",
              statusCode: 400,
            },
          );
        }
        if (status === 401 || status === 403) {
          return new AiServiceError(
            `Firebase AI Logic rejected the request (HTTP ${status}). Verify Firebase App Check registration and API key permissions.`,
            {
              code: error.code,
              category: "AUTH_ERROR",
              statusCode: status,
            },
          );
        }
        if (status === 404) {
          return new AiServiceError(
            `Configured Gemini model "${getConfiguredGeminiModelName()}" was not found or is unavailable on Firebase AI Logic (HTTP 404).`,
            {
              code: error.code,
              category: "MODEL_UNAVAILABLE",
              statusCode: 404,
            },
          );
        }
        if (status === 429) {
          return new AiServiceError(
            `Gemini is receiving too many requests right now (HTTP 429${attemptSuffix}). Wait a few moments and try again.`,
            {
              code: error.code,
              category: "QUOTA_ERROR",
              statusCode: 429,
              retryable: true,
            },
          );
        }
        if (status === 500 || status === 503) {
          return new AiServiceError(
            `Gemini is temporarily experiencing high demand or unavailability (HTTP ${status}${attemptSuffix}). Please try again in a few moments.`,
            {
              code: error.code,
              category: "SERVER_ERROR",
              statusCode: status,
              retryable: true,
            },
          );
        }
        if (status != null) {
          return new AiServiceError(
            `Firebase AI Logic returned HTTP ${status}.`,
            {
              code: error.code,
              category: status >= 500 ? "SERVER_ERROR" : "UNKNOWN_ERROR",
              statusCode: status,
            },
          );
        }
        return createNetworkError();
      }
      default: {
        const cleaned = sanitizeInternalDetails(error.message);
        return new AiServiceError(
          cleaned || "Firebase AI Logic returned an unexpected error.",
          {
            code: error.code,
            category: "UNKNOWN_ERROR",
          },
        );
      }
    }
  }

  if (error instanceof Error) {
    const cleaned = sanitizeInternalDetails(error.message);
    return new AiServiceError(
      cleaned || "Unexpected error while querying Gemini.",
      {
        category: "UNKNOWN_ERROR",
      },
    );
  }

  return new AiServiceError("Unexpected error while querying Gemini.", {
    category: "UNKNOWN_ERROR",
  });
}

async function executeGeminiRequest(
  formattedPrompt: string,
  options?: GenerateSafetyAssistantOptions,
): Promise<GeminiPromptResponse> {
  if (options?.signal?.aborted) {
    throw createCancelledError();
  }

  const timeoutMs =
    options?.timeoutMs != null && options.timeoutMs > 0
      ? options.timeoutMs
      : getConfiguredGeminiTimeoutMs();

  const startedAt = performance.now();
  const deadlineAt = startedAt + timeoutMs;
  // Maximum of 1 additional retry for transient errors (maxAttempts = 2)
  const maxAttempts = 1 + MAX_GEMINI_RETRIES;

  let attemptsMade = 0;

  try {
    const { model, modelName } = getGeminiModel(options?.modelName);

    for (let attemptIndex = 0; attemptIndex < maxAttempts; attemptIndex++) {
      if (options?.signal?.aborted) {
        throw createCancelledError();
      }

      const remainingMs = getRemainingBudgetMs(deadlineAt);
      if (remainingMs <= 0) {
        throw createTimeoutError(timeoutMs);
      }

      const requestOptions: SingleRequestOptions = {
        timeout: remainingMs,
        ...(options?.signal ? { signal: options.signal } : {}),
      };

      attemptsMade = attemptIndex + 1;

      try {
        const result = await model.generateContent(formattedPrompt, requestOptions);

        if (options?.signal?.aborted) {
          throw createCancelledError();
        }

        const text = result.response.text().trim();
        const latencyMs = Math.max(0, Math.round(performance.now() - startedAt));

        if (!text) {
          throw new AiServiceError(
            "Gemini returned an empty response. Try rephrasing your question.",
            {
              code: "empty-response",
              category: "RESPONSE_BLOCKED",
            },
          );
        }

        if (import.meta.env.DEV) {
          console.info("[ClimaSafe AI Diagnostic - Gemini Cloud OK]", {
            provider: "Firebase AI Logic (GoogleAIBackend)",
            model: modelName,
            latencyMs,
            attempts: attemptsMade,
          });
        }

        return {
          text,
          model: modelName,
          respondedAt: new Date().toISOString(),
          latencyMs,
        };
      } catch (attemptError) {
        if (options?.signal?.aborted) {
          throw createCancelledError();
        }

        // Never retry timeouts, cancellations, or aborted signals
        if (isTimeoutLikeError(attemptError)) {
          throw attemptError;
        }

        // Only allow up to 1 retry for transient errors (attemptIndex < MAX_GEMINI_RETRIES)
        if (attemptIndex >= MAX_GEMINI_RETRIES) {
          throw attemptError;
        }

        const retryableStatus = getRetryableHttpStatus(attemptError);

        // Never retry permanent 4xx errors (400, 401, 403, 404), network cuts, or config failures.
        // Retry only temporary server errors (503, 429, 500).
        if (retryableStatus == null) {
          throw attemptError;
        }

        const remainingAfterFailureMs = getRemainingBudgetMs(deadlineAt);
        if (remainingAfterFailureMs <= 0) {
          throw createTimeoutError(timeoutMs);
        }

        // Short exponential backoff with jitter: 500ms * 2^attemptIndex + jitter (0-250ms)
        const jitter = Math.floor(Math.random() * 250);
        const retryDelayMs = Math.round(500 * Math.pow(2, attemptIndex) + jitter);

        if (remainingAfterFailureMs <= retryDelayMs) {
          throw attemptError;
        }

        await sleepWithAbort(retryDelayMs, options?.signal);
      }
    }

    throw createTimeoutError(timeoutMs);
  } catch (error) {
    throw mapAiError(error, options?.signal, timeoutMs, Math.max(1, attemptsMade));
  }
}

export async function generateSafetyAssistantReply(
  prompt: string,
  options?: GenerateSafetyAssistantOptions,
): Promise<GeminiPromptResponse> {
  const sanitized = sanitizeUserPrompt(prompt);
  const resolvedContext = resolveClimateContext(null);
  const groundedPrompt = buildGroundedModelPrompt({
    sanitized,
    profile: "traveler",
    language: "en",
    resolvedContext,
  });

  const rawReply = await executeGeminiRequest(groundedPrompt, options);
  const guarded = enforceOutputSafety({
    text: rawReply.text,
    resolvedContext,
    sanitized,
    language: "en",
  });

  return {
    ...rawReply,
    text: guarded.text,
  };
}

export async function generateCloudClimateReply(
  request: CloudClimateReplyRequest,
): Promise<HybridAIResponse> {
  const profile: UserProfile = request.profile ?? "traveler";
  const language: AssistantLanguage = request.language ?? "fr";
  const nowMs = request.nowMs ?? Date.now();
  const sanitized = request.sanitizedPrompt ?? sanitizeUserPrompt(request.prompt);
  const resolvedContext = resolveClimateContext(
    request.climateContext,
    nowMs,
    language,
  );

  const groundedPrompt = buildGroundedModelPrompt({
    sanitized,
    history: request.history,
    profile,
    language,
    resolvedContext,
  });

  const rawReply = await executeGeminiRequest(groundedPrompt, {
    signal: request.signal,
    timeoutMs: request.timeoutMs,
    modelName: request.modelName,
  });

  const guarded = enforceOutputSafety({
    text: rawReply.text,
    resolvedContext,
    sanitized,
    language,
  });

  return {
    text: guarded.text,
    inferenceSource: "cloud",
    model: rawReply.model,
    city: resolvedContext.city,
    profile,
    language,
    assessedAt: resolvedContext.assessedAt,
    dataAge: resolvedContext.dataAge,
    climateDataOrigin: resolvedContext.dataOrigin,
    isFallback: false,
    warnings: guarded.warnings,
    respondedAt: rawReply.respondedAt,
    latencyMs: rawReply.latencyMs,
    riskSnapshot: extractRiskSnapshot(resolvedContext.riskAssessment),
  };
}

export type CloudFailureCategory =
  | Exclude<AiErrorCategory, "CANCELLED" | "INVALID_REQUEST">
  | "CLOUD_ERROR";

export interface CloudFailureInfo {
  category: CloudFailureCategory;
  statusCode?: number;
  badgeLabel: string;
  panelMessage: string;
  panelHint: string;
  cardMessage: string;
}

interface CloudFailureTemplate {
  badgeLabel: string;
  buildPanelMessage: (statusSuffix: string) => string;
  panelHint: string;
  buildCardMessage: (statusSuffix: string) => string;
}

const TIMEOUT_SECONDS = Math.max(1, Math.round(GEMINI_REQUEST_TIMEOUT_MS / 1000));

const NON_CALL_CLOUD_REASONS = new Set([
  "NETWORK_OFFLINE",
  "FIREBASE_NOT_CONFIGURED",
]);

const CLOUD_FAILURE_TEMPLATES: Record<CloudFailureCategory, CloudFailureTemplate> = {
  TIMEOUT: {
    badgeLabel: `Cloud : Délai dépassé (${TIMEOUT_SECONDS} s)`,
    buildPanelMessage: () =>
      `Gemini Cloud n'a pas répondu dans le délai imparti (${TIMEOUT_SECONDS} s, requête annulée côté client).`,
    panelHint:
      "Aucune réponse HTTP reçue avant expiration du délai ; vérifiez la connectivité ou la disponibilité du modèle dans Firebase AI Logic.",
    buildCardMessage: () =>
      `Délai dépassé côté Gemini Cloud : aucune réponse reçue dans le délai de ${TIMEOUT_SECONDS} s (requête annulée) ; bascule automatique active.`,
  },
  AUTH_ERROR: {
    badgeLabel: "Cloud : App Check / Auth refusée",
    buildPanelMessage: (statusSuffix) =>
      `Authentification Gemini Cloud / Firebase App Check refusée${statusSuffix}.`,
    panelHint:
      "Enregistrez le jeton de débogage App Check (dev) ou configurez reCAPTCHA v3 (prod) dans Firebase Console.",
    buildCardMessage: (statusSuffix) =>
      `Authentification Gemini Cloud / Firebase App Check refusée${statusSuffix}. Vérifiez l'enregistrement App Check dans Firebase Console (aucun jeton ou clé exposé) ; bascule automatique active.`,
  },
  MODEL_UNAVAILABLE: {
    badgeLabel: "Cloud : Modèle indisponible",
    buildPanelMessage: (statusSuffix) =>
      `Le modèle Gemini configuré est introuvable ou indisponible sur Firebase AI Logic${statusSuffix}.`,
    panelHint:
      "Vérifiez VITE_FIREBASE_AI_MODEL et l'activation du modèle dans Firebase Console (AI Logic).",
    buildCardMessage: (statusSuffix) =>
      `Modèle Gemini Cloud introuvable ou indisponible sur Firebase AI Logic${statusSuffix} ; bascule automatique active.`,
  },
  QUOTA_ERROR: {
    badgeLabel: "Cloud : Quota dépassé",
    buildPanelMessage: (statusSuffix) =>
      `Quota ou limite de débit Gemini Cloud atteint${statusSuffix}.`,
    panelHint:
      "Patientez quelques instants avant de réessayer ou vérifiez les quotas du projet Firebase.",
    buildCardMessage: (statusSuffix) =>
      `Quota ou limite de débit Gemini Cloud atteint${statusSuffix} ; bascule automatique active.`,
  },
  SERVER_ERROR: {
    badgeLabel: "Cloud : Service indisponible (503)",
    buildPanelMessage: (statusSuffix) =>
      `Gemini Cloud est temporairement indisponible${statusSuffix}. ClimaSafe continue de fonctionner avec son assistant local.`,
    panelHint:
      "Bascule de secours active ; vous pouvez continuer à discuter avec l'assistant local.",
    buildCardMessage: (statusSuffix) =>
      `Gemini Cloud est temporairement indisponible${statusSuffix}. ClimaSafe continue de fonctionner avec son assistant local.`,
  },
  NETWORK_ERROR: {
    badgeLabel: "Cloud : Erreur réseau",
    buildPanelMessage: () =>
      "Impossible de joindre Gemini Cloud (erreur réseau ou connexion bloquée).",
    panelHint:
      "Vérifiez la connexion réseau vers Firebase AI Logic ; bascule automatique active.",
    buildCardMessage: () =>
      "Impossible de joindre Gemini Cloud (erreur réseau) ; bascule automatique active.",
  },
  RESPONSE_BLOCKED: {
    badgeLabel: "Cloud : Réponse bloquée",
    buildPanelMessage: () =>
      "Gemini Cloud n'a pas retourné de réponse exploitable (filtrage sécurité ou sortie vide).",
    panelHint:
      "Essayez de reformuler la question ; bascule automatique active.",
    buildCardMessage: () =>
      "Gemini Cloud n'a pas pu fournir de réponse (filtrage sécurité ou sortie vide) ; bascule automatique active.",
  },
  CONFIGURATION_ERROR: {
    badgeLabel: "Cloud : Configuration incomplète",
    buildPanelMessage: () =>
      "La configuration Firebase Web pour Gemini Cloud est incomplète.",
    panelHint:
      "Vérifiez les variables VITE_FIREBASE_* dans frontend/.env (sans exposer de secrets).",
    buildCardMessage: () =>
      "Configuration Firebase Web incomplète pour Gemini Cloud ; bascule automatique active.",
  },
  UNKNOWN_ERROR: {
    badgeLabel: "Cloud : Échec de requête",
    buildPanelMessage: (statusSuffix) =>
      `Gemini Cloud n'a pas pu répondre${statusSuffix}.`,
    panelHint:
      "Bascule automatique active vers le mode local ou déterministe.",
    buildCardMessage: (statusSuffix) =>
      `Gemini Cloud n'a pas pu répondre${statusSuffix} ; bascule automatique active.`,
  },
  CLOUD_ERROR: {
    badgeLabel: "Cloud : Échec de requête",
    buildPanelMessage: (statusSuffix) =>
      `Gemini Cloud n'a pas pu répondre${statusSuffix}.`,
    panelHint:
      "Bascule automatique active vers le mode local ou déterministe.",
    buildCardMessage: (statusSuffix) =>
      `Gemini Cloud n'a pas pu répondre${statusSuffix} ; bascule automatique active.`,
  },
};

function isCloudFailureCategory(value: string): value is CloudFailureCategory {
  return Object.prototype.hasOwnProperty.call(CLOUD_FAILURE_TEMPLATES, value);
}

function buildCloudFailureInfo(
  category: CloudFailureCategory,
  statusCode?: number,
): CloudFailureInfo {
  const template = CLOUD_FAILURE_TEMPLATES[category];
  const statusSuffix = statusCode != null ? ` (HTTP ${statusCode})` : "";
  return {
    category,
    statusCode,
    badgeLabel: template.badgeLabel,
    panelMessage: template.buildPanelMessage(statusSuffix),
    panelHint: template.panelHint,
    cardMessage: template.buildCardMessage(statusSuffix),
  };
}

/**
 * Translate a sanitized Hybrid AI fallback reason into clear, secret-free UI diagnostics.
 */
export function describeCloudFailureFromReason(
  fallbackReason?: string | null,
): CloudFailureInfo | null {
  if (!fallbackReason) {
    return null;
  }

  const cloudSegment = fallbackReason
    .split("->")
    .map((part) => part.trim())
    .find((part) => part.startsWith("cloud:") || !part.includes(":"));

  if (!cloudSegment) {
    return null;
  }

  const rawCode = cloudSegment.startsWith("cloud:")
    ? cloudSegment.slice("cloud:".length).trim()
    : cloudSegment;
  const match = /^([A-Z_]+)(?:\((\d+)\))?$/.exec(rawCode);
  if (!match) {
    return null;
  }

  const category = match[1];
  if (NON_CALL_CLOUD_REASONS.has(category) || !isCloudFailureCategory(category)) {
    return null;
  }

  const statusCode = match[2] ? Number.parseInt(match[2], 10) : undefined;
  return buildCloudFailureInfo(category, statusCode);
}

/**
 * Translate a thrown AiServiceError into sanitized UI diagnostics without exposing URLs or keys.
 */
export function describeCloudFailureFromError(
  error: AiServiceError,
): CloudFailureInfo | null {
  if (error.category === "CANCELLED" || error.category === "INVALID_REQUEST") {
    return null;
  }
  const category = isCloudFailureCategory(error.category)
    ? error.category
    : "CLOUD_ERROR";
  return buildCloudFailureInfo(category, error.statusCode);
}
