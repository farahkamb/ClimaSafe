import { isFirebaseConfigured } from "../config/firebase";
import { resolveCity } from "../constants/cities";
import type {
  AssistantLanguage,
  ClimateContext,
  HybridAIRequest,
  HybridAIResponse,
  HybridAIStatus,
  HybridGenerationStage,
  InferenceSource,
  UserProfile,
} from "../types/ai";
import {
  PromptValidationError,
  type SanitizedPromptResult,
  extractRiskSnapshot,
  resolveClimateContext,
  sanitizeConversationHistory,
  sanitizeUserPrompt,
} from "./aiPromptGuard";
import { AiServiceError, generateCloudClimateReply } from "./aiService";
import { getCachedCityClimate } from "./climateCacheDb";
import { generateDeterministicSafetyReply, DETERMINISTIC_MODEL_ID } from "./deterministicAssistant";
import {
  detectPureConversationalIntent,
  generateConversationalReply,
} from "./conversationalIntent";
import {
  LocalAiError,
  generateLocalClimateReply,
  getLocalModelStatus,
} from "./localAiService";

interface InFlightRequestEntry {
  controller: AbortController;
  activeCallers: number;
  promise: Promise<HybridAIResponse>;
  currentStage: HybridGenerationStage;
  stageListeners: Set<(stage: HybridGenerationStage) => void>;
}

const inFlightRequests = new Map<string, InFlightRequestEntry>();

export function resetHybridAiOrchestratorState(): void {
  for (const entry of inFlightRequests.values()) {
    entry.controller.abort();
    entry.stageListeners.clear();
  }
  inFlightRequests.clear();
}

export function isNetworkOnline(): boolean {
  if (typeof navigator === "undefined") {
    return true;
  }
  return navigator.onLine !== false;
}

function createCancelledServiceError(): AiServiceError {
  return new AiServiceError("The Hybrid AI request was cancelled.", {
    code: "aborted",
    category: "CANCELLED",
  });
}

function isAbortSignalError(error: unknown): boolean {
  if (error instanceof AiServiceError && error.category === "CANCELLED") {
    return true;
  }
  if (error instanceof LocalAiError && error.category === "CANCELLED") {
    return true;
  }
  if (typeof DOMException !== "undefined" && error instanceof DOMException) {
    return error.name === "AbortError";
  }
  return error instanceof Error && error.name === "AbortError";
}

function buildDeduplicationKey(params: {
  sanitizedPrompt: string;
  historySignature: string;
  profile: UserProfile;
  language: AssistantLanguage;
  citySlug: string | null;
  assessedAt: string | null;
  observedAt: string | null;
  dataOrigin: string;
  allowLocalFallback: boolean;
}): string {
  return JSON.stringify(params);
}

async function hydrateClimateContextFromLocalCache(
  climateContext: ClimateContext | null | undefined,
  nowMs: number,
  language: AssistantLanguage,
  useCacheFallback: boolean,
): Promise<ClimateContext | null | undefined> {
  if (!climateContext || !useCacheFallback) {
    return climateContext;
  }
  if (climateContext.weather || climateContext.riskAssessment) {
    return climateContext;
  }

  const citySlug = climateContext.city?.slug
    ? resolveCity(climateContext.city.slug)?.slug
    : undefined;
  if (!citySlug) {
    return climateContext;
  }

  const cached = await getCachedCityClimate(citySlug, nowMs, language);
  if (!cached.record || (!cached.record.weather && !cached.record.risk)) {
    return {
      ...climateContext,
      dataOrigin: "unavailable",
    };
  }

  return {
    city: cached.record.city,
    weather: cached.record.weather,
    riskAssessment: cached.record.risk,
    assessedAt: cached.record.assessedAt,
    retrievedAt:
      cached.record.weatherFetchedAt ??
      cached.record.riskFetchedAt ??
      cached.record.receivedAt,
    isStale: cached.isStale,
    dataOrigin: "cache",
    cachedAt: cached.record.receivedAt,
    lastRefreshedAt: cached.record.lastRefreshedAt,
  };
}

/**
 * Inspect current availability across all three Hybrid AI tiers without triggering downloads
 * or network inference calls.
 */
export async function getHybridAIStatus(
  language: AssistantLanguage = "fr",
): Promise<HybridAIStatus> {
  const networkOnline = isNetworkOnline();
  const cloudConfigured = isFirebaseConfigured();
  const cloudEligible = networkOnline && cloudConfigured;
  const localStatus = await getLocalModelStatus(language);

  return {
    networkOnline,
    cloudConfigured,
    cloudEligible,
    localStatus,
    deterministicReady: true,
    preferredOrder: ["cloud", "local", "deterministic"] as const,
  };
}

async function runHybridPipeline(params: {
  sanitized: SanitizedPromptResult;
  request: HybridAIRequest;
  profile: UserProfile;
  language: AssistantLanguage;
  signal: AbortSignal;
  onStageChange?: (stage: HybridGenerationStage) => void;
}): Promise<HybridAIResponse> {
  const pipelineStartedAt = performance.now();
  const { sanitized, request, profile, language, signal, onStageChange } = params;
  const nowMs = request.nowMs ?? Date.now();
  const allowLocalFallback = request.allowLocalFallback ?? true;
  const useCacheFallback = request.useCacheFallback ?? true;

  if (signal.aborted) {
    throw createCancelledServiceError();
  }

  const climateContext =
    request.climateContext &&
    !request.climateContext.weather &&
    !request.climateContext.riskAssessment &&
    useCacheFallback
      ? await hydrateClimateContextFromLocalCache(
          request.climateContext,
          nowMs,
          language,
          useCacheFallback,
        )
      : request.climateContext;

  if (signal.aborted) {
    throw createCancelledServiceError();
  }

  let cloudReason: string | null = null;
  let localReason: string | null = null;

  // Tier 1: Gemini Cloud via Firebase AI Logic
  const online = isNetworkOnline();
  const firebaseReady = isFirebaseConfigured();

  if (!online) {
    cloudReason = "NETWORK_OFFLINE";
  } else if (!firebaseReady) {
    cloudReason = "FIREBASE_NOT_CONFIGURED";
  } else {
    onStageChange?.("cloud");
    try {
      return await generateCloudClimateReply({
        prompt: sanitized.prompt,
        sanitizedPrompt: sanitized,
        history: request.history,
        profile,
        language,
        climateContext,
        signal,
        timeoutMs: request.timeoutMs,
        nowMs,
      });
    } catch (error) {
      if (signal.aborted || isAbortSignalError(error)) {
        throw createCancelledServiceError();
      }
      if (error instanceof AiServiceError && error.category === "INVALID_REQUEST") {
        throw error;
      }
      cloudReason =
        error instanceof AiServiceError
          ? `${error.category}${error.statusCode ? `(${error.statusCode})` : ""}`
          : "CLOUD_ERROR";

      if (import.meta.env.DEV) {
        console.info("[ClimaSafe AI Diagnostic - Cloud Tier Failed]", {
          provider: "Firebase AI Logic",
          durationMs: Math.round(performance.now() - pipelineStartedAt),
          statusCode: error instanceof AiServiceError ? error.statusCode : undefined,
          category: error instanceof AiServiceError ? error.category : "UNKNOWN",
          fallbackNext: allowLocalFallback ? "local (Gemini Nano)" : "deterministic",
        });
      }
    }
  }

  if (signal.aborted) {
    throw createCancelledServiceError();
  }

  // Tier 2: Gemini Nano local via Chrome Built-in AI (only if already available, never auto-downloads)
  if (allowLocalFallback) {
    onStageChange?.("local");
    try {
      const localResponse = await generateLocalClimateReply({
        prompt: sanitized.prompt,
        sanitizedPrompt: sanitized,
        history: request.history,
        profile,
        language,
        climateContext,
        signal,
        nowMs,
      });
      return {
        ...localResponse,
        isFallback: true,
        fallbackReason: cloudReason ?? "CLOUD_UNAVAILABLE",
        latencyMs: Math.max(
          localResponse.latencyMs,
          Math.round(performance.now() - pipelineStartedAt),
        ),
      };
    } catch (error) {
      if (signal.aborted || isAbortSignalError(error)) {
        throw createCancelledServiceError();
      }
      if (error instanceof LocalAiError && error.category === "INVALID_REQUEST") {
        throw new AiServiceError(error.message, {
          code: error.code,
          category: "INVALID_REQUEST",
        });
      }
      localReason =
        error instanceof LocalAiError ? error.code : "LOCAL_UNAVAILABLE";
    }
  } else {
    localReason = "LOCAL_FALLBACK_DISABLED";
  }

  if (signal.aborted) {
    throw createCancelledServiceError();
  }

  // Tier 3: Deterministic safety briefing fallback (always available offline)
  onStageChange?.("deterministic");
  const fallbackReasons = [
    cloudReason ? `cloud:${cloudReason}` : null,
    localReason ? `local:${localReason}` : null,
  ].filter(Boolean);

  const deterministicResponse = generateDeterministicSafetyReply({
    prompt: sanitized.prompt,
    profile,
    language,
    climateContext,
    isFallback: true,
    fallbackReason: fallbackReasons.join(" -> ") || "FALLBACK_REQUIRED",
    nowMs,
  });

  return {
    ...deterministicResponse,
    latencyMs: Math.max(
      deterministicResponse.latencyMs,
      Math.round(performance.now() - pipelineStartedAt),
    ),
  };
}

/**
 * Execute a Hybrid AI request across Cloud -> Local -> Deterministic tiers with:
 * - Strict prompt validation & injection isolation
 * - Deduplication of concurrent identical requests
 * - Cooperative AbortSignal cancellation
 * - Guaranteed immutable backend riskSnapshot preservation
 */
export async function generateHybridAssistantReply(
  request: HybridAIRequest,
): Promise<HybridAIResponse> {
  if (request.signal?.aborted) {
    return Promise.reject(createCancelledServiceError());
  }

  let sanitized;
  try {
    sanitized = sanitizeUserPrompt(request.prompt);
  } catch (error) {
    if (error instanceof PromptValidationError) {
      return Promise.reject(
        new AiServiceError(error.message, {
          code: error.code,
          category: "INVALID_REQUEST",
        }),
      );
    }
    return Promise.reject(error);
  }

  const profile: UserProfile = request.profile ?? "traveler";
  const language: AssistantLanguage = request.language ?? "fr";
  const nowMs = request.nowMs ?? Date.now();
  const allowLocalFallback = request.allowLocalFallback ?? true;

  const resolved = resolveClimateContext(
    request.climateContext,
    nowMs,
    language,
  );

  // ----- Direct weather / risk handling (Phase 1) -----
  // Abort check already performed at the top of generateHybridAssistantReply.
  // Determine if the request is a factual weather or risk query that can be answered
  // using already‑available climate context without invoking Gemini.
  const lowerPrompt = sanitized.prompt.toLowerCase();

  const explanationKeywords = /\b(pourquoi|comment|conseil|consignes|précaution|recommandation|expliquer|explication|explications|cultures|risques?\s+pour|que\s+faire|quelles?\s+précaution|aide|danger|protéger|éviter|prévenir|prédire|prédiction)\b/i;
  const isExplanation = explanationKeywords.test(lowerPrompt);

  // Phase 1 direct routing is strictly limited to simple factual lookups:
  // "Quelle est la météo à <ville>" or "Quel est le risque à <ville>".
  // Specific risk factor queries (vent, pluie, inondation, gel, etc.), comparative questions,
  // explanatory prompts, or queries with conversation history must go through the full pipeline.
  const hasHistory = (request.history?.length ?? 0) > 0;
  const isSimpleWeatherQuery = !hasHistory
    && !sanitized.injectionDetected
    && lowerPrompt.length < 80
    && /^(?:quelle?\s+est\s+la\s+m[eé]t[eé]o|what(?:'s|\s+is)\s+the\s+weather)\b/i.test(lowerPrompt.trim());

  const isSimpleRiskQuery = !hasHistory
    && !sanitized.injectionDetected
    && lowerPrompt.length < 80
    && /^(?:quel\s+est\s+le\s+risque|what(?:'s|\s+is)\s+the\s+risk)\s+(?:global\s+|actuel\s+)?(?:[àa]|in|pour|for)\s+/i.test(lowerPrompt.trim());

  const isSimpleFactualQuery = (isSimpleWeatherQuery || isSimpleRiskQuery);

  // Helper to build a deterministic response object
  const buildDirectResponse = (text: string, hydratedContext?: ClimateContext | null) => {
    const effectiveOrigin = hydratedContext?.dataOrigin ?? resolved.dataOrigin;
    const effectiveRisk = hydratedContext?.riskAssessment ?? resolved.riskAssessment;
    const effectiveAssessedAt = hydratedContext?.assessedAt ?? resolved.assessedAt;
    const effectiveDataAge = hydratedContext
      ? (() => {
          const ts = hydratedContext.assessedAt ?? hydratedContext.retrievedAt ?? null;
          if (!ts) return resolved.dataAge;
          const parsedMs = Date.parse(ts);
          if (Number.isNaN(parsedMs)) return resolved.dataAge;
          const minutes = Math.max(0, Math.round((nowMs - parsedMs) / 60_000));
          const isStale = hydratedContext.isStale === true || minutes > 60;
          return {
            minutes,
            label: `${minutes} min`,
            isStale,
            referenceTimestamp: ts,
          };
        })()
      : resolved.dataAge;

    const warnings: string[] = [];
    if (effectiveOrigin === "cache") warnings.push("CACHED_CLIMATE_CONTEXT");
    if (effectiveDataAge?.isStale) warnings.push("STALE_CLIMATE_DATA");

    return {
      text,
      inferenceSource: "deterministic" as const,
      model: DETERMINISTIC_MODEL_ID,
      city: resolved.city,
      profile,
      language,
      assessedAt: effectiveAssessedAt ?? resolved.assessedAt,
      dataAge: effectiveDataAge,
      climateDataOrigin: effectiveOrigin,
      isFallback: false,
      warnings,
      respondedAt: new Date().toISOString(),
      latencyMs: 1,
      riskSnapshot: extractRiskSnapshot(effectiveRisk),
    };
  };

  // Only attempt direct handling for weather_or_risk intents that are not explanatory
  // AND the original request already carries live climate data (weather or risk).
  // When context must be hydrated from cache, let the full pipeline handle it so the
  // deterministic assistant can produce richer, contextually complete responses.
  const hasDirectClimateData = Boolean(
    request.climateContext?.weather || request.climateContext?.riskAssessment,
  );
  if (!isExplanation && isSimpleFactualQuery && hasDirectClimateData && (lowerPrompt.includes("météo") || lowerPrompt.includes("weather") ||
      lowerPrompt.includes("température") || lowerPrompt.includes("temperature") ||
      lowerPrompt.includes("pluie") || lowerPrompt.includes("rain") ||
      lowerPrompt.includes("vent") || lowerPrompt.includes("wind") ||
      lowerPrompt.includes("risque") || lowerPrompt.includes("risk"))) {
    // Use the already-available climate context directly (no cache hydration needed).
    const climateContext = request.climateContext!;

    const hasWeather = climateContext?.weather;
    const hasRisk = climateContext?.riskAssessment;

    // Build response based on available data and specific query type.
    if (isSimpleWeatherQuery && hasWeather) {
      const w = climateContext?.weather as any;
      const cityName = (resolved.city as any)?.display_name ?? resolved.city?.name ?? "cette ville";
      const temp = w?.temperature?.value ?? w?.current?.temperature_c;
      const feels = w?.feels_like?.value ?? w?.current?.apparent_temperature_c;
      const precip = w?.precipitation?.value ?? w?.current?.precipitation_mm;
      const wind = w?.wind_speed?.value ?? w?.current?.wind_speed_kmh;
      const unitsTemp = w?.temperature?.unit ?? "°C";
      const unitsPrecip = w?.precipitation?.unit ?? "mm";
      const unitsWind = w?.wind_speed?.unit ?? "km/h";

      const ageNote = climateContext?.isStale ? " (données légèrement anciennes)" : "";
      let text = `À ${cityName}, il fait ${temp}${unitsTemp}`;
      if (feels !== undefined && feels !== null) text += `, ressenti ${feels}${unitsTemp}`;
      if (precip !== undefined && precip !== null) text += `, précipitations ${precip}${unitsPrecip}`;
      if (wind !== undefined && wind !== null) text += `, vent ${wind}${unitsWind}`;
      text += ageNote + ".";
      return Promise.resolve(buildDirectResponse(text, climateContext));
    }

    if (isSimpleRiskQuery && hasRisk) {
      const risk = climateContext?.riskAssessment as any;
      const cityName = (resolved.city as any)?.display_name ?? resolved.city?.name ?? "cette ville";
      const level = risk?.overall?.level ?? risk?.overall_risk ?? "inconnu";
      const ageNote = climateContext?.isStale ? " (données légèrement anciennes)" : "";
      const text = `Le niveau de risque actuel à ${cityName} est ${level}.${ageNote}`;
      return Promise.resolve(buildDirectResponse(text, climateContext));
    }
    // If data missing, fall through to normal pipeline.
  }

  // Mission 2: Instant local conversational handling for pure greetings, gratitude, small talk
  // (No Cloud waiting, no Nano download, no weather briefing, no Risk Engine re-computation)
  const pureIntent = detectPureConversationalIntent(sanitized.prompt);
  if (pureIntent) {
    const text = generateConversationalReply(pureIntent, language, profile);
    request.onStageChange?.("deterministic");
    return Promise.resolve({
      text,
      inferenceSource: "deterministic",
      model: "climasafe-conversational-v1",
      city: resolved.city,
      profile,
      language,
      assessedAt: resolved.assessedAt,
      dataAge: resolved.dataAge,
      climateDataOrigin: resolved.dataOrigin,
      isFallback: false,
      warnings: [],
      respondedAt: new Date().toISOString(),
      latencyMs: 1,
      riskSnapshot: extractRiskSnapshot(resolved.riskAssessment),
    });
  }

  const sanitizedHistory = sanitizeConversationHistory(request.history);

  const dedupeKey = buildDeduplicationKey({
    sanitizedPrompt: sanitized.prompt,
    historySignature: sanitizedHistory
      .map((turn) => `${turn.role}:${turn.text}`)
      .join("|"),
    profile,
    language,
    citySlug: resolved.city?.slug ?? null,
    assessedAt: resolved.assessedAt,
    observedAt: resolved.currentWeather?.observed_at ?? null,
    dataOrigin: resolved.dataOrigin,
    allowLocalFallback,
  });

  let entry = inFlightRequests.get(dedupeKey);
  if (!entry) {
    const controller = new AbortController();
    const stageListeners = new Set<(stage: HybridGenerationStage) => void>();
    const online = isNetworkOnline();
    const firebaseReady = isFirebaseConfigured();
    const initialStage: HybridGenerationStage =
      online && firebaseReady
        ? "cloud"
        : allowLocalFallback
          ? "local"
          : "deterministic";

    const sharedPromise = runHybridPipeline({
      sanitized,
      request,
      profile,
      language,
      signal: controller.signal,
      onStageChange: (stage) => {
        const currentEntry = inFlightRequests.get(dedupeKey);
        if (currentEntry) {
          currentEntry.currentStage = stage;
          for (const listener of currentEntry.stageListeners) {
            try {
              listener(stage);
            } catch {
              // ignore callback error
            }
          }
        }
      },
    }).finally(() => {
      if (inFlightRequests.get(dedupeKey)?.promise === sharedPromise) {
        inFlightRequests.delete(dedupeKey);
      }
    });
    // Prevent unhandled rejection warnings if all callers abort before subscribing.
    sharedPromise.catch(() => undefined);

    entry = {
      controller,
      activeCallers: 0,
      promise: sharedPromise,
      currentStage: initialStage,
      stageListeners,
    };
    inFlightRequests.set(dedupeKey, entry);
  }

  if (request.onStageChange) {
    entry.stageListeners.add(request.onStageChange);
    try {
      request.onStageChange(entry.currentStage);
    } catch {
      // ignore callback error
    }
  }

  entry.activeCallers += 1;

  return new Promise<HybridAIResponse>((resolve, reject) => {
    let settled = false;
    let onCallerAbort: (() => void) | undefined;

    const releaseCaller = (shouldAbortShared: boolean) => {
      if (settled) {
        return;
      }
      settled = true;
      if (request.signal && onCallerAbort) {
        request.signal.removeEventListener("abort", onCallerAbort);
      }
      if (request.onStageChange) {
        entry.stageListeners.delete(request.onStageChange);
      }
      entry.activeCallers = Math.max(0, entry.activeCallers - 1);
      if (shouldAbortShared && entry.activeCallers === 0) {
        inFlightRequests.delete(dedupeKey);
        entry.controller.abort();
      }
    };

    onCallerAbort = () => {
      releaseCaller(true);
      reject(createCancelledServiceError());
    };

    if (request.signal) {
      if (request.signal.aborted) {
        onCallerAbort();
        return;
      }
      request.signal.addEventListener("abort", onCallerAbort, { once: true });
    }

    entry.promise.then(
      (response) => {
        if (settled) {
          return;
        }
        releaseCaller(false);
        resolve(response);
      },
      (error) => {
        if (settled) {
          return;
        }
        releaseCaller(false);
        reject(error);
      },
    );
  });
}

export function describeInferenceSource(
  source: InferenceSource,
  language: AssistantLanguage = "fr",
): string {
  if (language === "fr") {
    switch (source) {
      case "cloud":
        return "Gemini Cloud (Firebase AI Logic)";
      case "local":
        return "Gemini Nano (Local navigateur)";
      case "deterministic":
        return "Moteur déterministe local";
    }
  }
  switch (source) {
    case "cloud":
      return "Gemini Cloud (Firebase AI Logic)";
    case "local":
      return "Gemini Nano (On-device browser)";
    case "deterministic":
      return "Local deterministic engine";
  }
}
