import type {
  AiErrorCategory,
  AssistantLanguage,
  ClimateContext,
  ConversationTurn,
  HybridAIResponse,
  LocalModelAvailability,
  LocalModelStatus,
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

export const LOCAL_NANO_MODEL_ID = "gemini-nano-local";

interface BrowserLanguageModelExpected {
  type: "text" | "image" | "audio";
  languages?: string[];
}

interface BrowserLanguageModelMessage {
  role: "system" | "user" | "assistant";
  content: Array<{
    type: "text";
    value: string;
  }>;
}

interface BrowserLanguageModelDownloadMonitor {
  addEventListener: (
    eventType: "downloadprogress",
    listener: (event: { loaded: number }) => void,
  ) => void;
  removeEventListener: (
    eventType: "downloadprogress",
    listener: (event: { loaded: number }) => void,
  ) => void;
}

interface BrowserLanguageModelSession {
  prompt: (
    input: BrowserLanguageModelMessage[] | string,
    options?: { signal?: AbortSignal },
  ) => Promise<string>;
  destroy?: () => void;
}

interface BrowserLanguageModelApi {
  availability: (options?: {
    expectedInputs?: BrowserLanguageModelExpected[];
    expectedOutputs?: BrowserLanguageModelExpected[];
  }) => Promise<string>;
  create: (options?: {
    expectedInputs?: BrowserLanguageModelExpected[];
    expectedOutputs?: BrowserLanguageModelExpected[];
    initialPrompts?: BrowserLanguageModelMessage[];
    signal?: AbortSignal;
    monitor?: (monitor: BrowserLanguageModelDownloadMonitor) => void;
  }) => Promise<BrowserLanguageModelSession>;
}

export class LocalAiError extends Error {
  readonly code: string;
  readonly category: AiErrorCategory;

  constructor(
    message: string,
    code: string,
    category: AiErrorCategory = "MODEL_UNAVAILABLE",
  ) {
    super(message);
    this.name = "LocalAiError";
    this.code = code;
    this.category = category;
  }
}

export interface InitializeLocalModelOptions {
  language?: AssistantLanguage;
  onDownloadProgress?: (progress: number) => void;
  signal?: AbortSignal;
}

export interface LocalClimateReplyRequest {
  prompt: string;
  sanitizedPrompt?: SanitizedPromptResult;
  history?: ConversationTurn[];
  profile?: UserProfile;
  language?: AssistantLanguage;
  climateContext?: ClimateContext | null;
  signal?: AbortSignal;
  nowMs?: number;
}

let activeInitializationPromise: Promise<LocalModelStatus> | null = null;
let localGenerationLock: Promise<void> = Promise.resolve();

function getBrowserLanguageModelApi(): BrowserLanguageModelApi | null {
  const scope = globalThis as {
    LanguageModel?: unknown;
    window?: { LanguageModel?: unknown };
  };
  const candidate = scope.window?.LanguageModel ?? scope.LanguageModel;
  if (!candidate || (typeof candidate !== "object" && typeof candidate !== "function")) {
    return null;
  }
  const maybeApi = candidate as Partial<BrowserLanguageModelApi>;
  if (
    typeof maybeApi.availability !== "function" ||
    typeof maybeApi.create !== "function"
  ) {
    return null;
  }
  return maybeApi as BrowserLanguageModelApi;
}

function buildLanguageConstraints(language: AssistantLanguage): {
  expectedInputs: BrowserLanguageModelExpected[];
  expectedOutputs: BrowserLanguageModelExpected[];
} {
  const textSpec: BrowserLanguageModelExpected = {
    type: "text",
    languages: [language],
  };
  return {
    expectedInputs: [textSpec],
    expectedOutputs: [textSpec],
  };
}

function normalizeAvailability(raw: unknown): LocalModelAvailability {
  switch (raw) {
    case "available":
    case "downloadable":
    case "downloading":
    case "unavailable":
      return raw;
    default:
      return "unavailable";
  }
}

function isAbortLikeError(error: unknown): boolean {
  if (typeof DOMException !== "undefined" && error instanceof DOMException) {
    return error.name === "AbortError";
  }
  return error instanceof Error && error.name === "AbortError";
}

function runSerializedLocalTask<T>(task: () => Promise<T>): Promise<T> {
  const previous = localGenerationLock;
  let release!: () => void;
  localGenerationLock = new Promise<void>((resolve) => {
    release = resolve;
  });

  return previous
    .catch(() => undefined)
    .then(task)
    .finally(() => {
      release();
    });
}

export function resetLocalAiServiceState(): void {
  activeInitializationPromise = null;
  localGenerationLock = Promise.resolve();
}

/**
 * Inspect whether Chrome Built-in AI (`window.LanguageModel`) exists and supports the requested language,
 * without triggering any model download.
 */
export async function getLocalModelStatus(
  language: AssistantLanguage = "fr",
): Promise<LocalModelStatus> {
  const api = getBrowserLanguageModelApi();
  if (!api) {
    return {
      apiSupported: false,
      availability: "unsupported",
      ready: false,
      language,
      languageSupported: false,
      reason:
        "Chrome Built-in AI (window.LanguageModel) is not available in this browser.",
    };
  }

  try {
    const constraints = buildLanguageConstraints(language);
    const rawAvailability = await api.availability(constraints);
    const availability = normalizeAvailability(rawAvailability);

    if (availability === "available") {
      return {
        apiSupported: true,
        availability,
        ready: true,
        language,
        languageSupported: true,
        reason: `On-device Gemini Nano is ready for "${language}".`,
      };
    }

    if (availability === "downloadable" || availability === "downloading") {
      return {
        apiSupported: true,
        availability,
        ready: false,
        language,
        languageSupported: true,
        reason:
          availability === "downloadable"
            ? "On-device Gemini Nano requires explicit user-triggered initialization/download before use."
            : "On-device Gemini Nano is currently downloading.",
      };
    }

    return {
      apiSupported: true,
      availability: "unavailable",
      ready: false,
      language,
      languageSupported: false,
      reason: `On-device Gemini Nano is unavailable for language "${language}" on this device/browser.`,
    };
  } catch {
    return {
      apiSupported: true,
      availability: "unavailable",
      ready: false,
      language,
      languageSupported: false,
      reason: "Unable to query Chrome Built-in AI availability safely.",
    };
  }
}

/**
 * Explicitly initialize/download Chrome's on-device Gemini Nano model.
 * Must ONLY be invoked in response to an explicit user action (e.g. button click).
 */
export async function initializeLocalModel(
  options?: InitializeLocalModelOptions,
): Promise<LocalModelStatus> {
  if (activeInitializationPromise) {
    return activeInitializationPromise;
  }

  const language: AssistantLanguage = options?.language ?? "fr";

  activeInitializationPromise = (async () => {
    if (options?.signal?.aborted) {
      throw new LocalAiError(
        "Local model initialization was cancelled.",
        "local-aborted",
        "CANCELLED",
      );
    }

    const status = await getLocalModelStatus(language);
    if (!status.apiSupported) {
      throw new LocalAiError(status.reason, "local-api-missing", "MODEL_UNAVAILABLE");
    }
    if (status.availability === "unavailable") {
      throw new LocalAiError(status.reason, "local-unavailable", "MODEL_UNAVAILABLE");
    }

    const api = getBrowserLanguageModelApi();
    if (!api) {
      throw new LocalAiError(
        "Chrome Built-in AI API disappeared before initialization.",
        "local-api-missing",
        "MODEL_UNAVAILABLE",
      );
    }

    let session: BrowserLanguageModelSession | null = null;
    try {
      const constraints = buildLanguageConstraints(language);
      session = await api.create({
        ...constraints,
        signal: options?.signal,
        ...(options?.onDownloadProgress
          ? {
              monitor: (monitor) => {
                monitor.addEventListener("downloadprogress", (event) => {
                  options.onDownloadProgress?.(event.loaded);
                });
              },
            }
          : {}),
      });
    } catch (error) {
      if (options?.signal?.aborted || isAbortLikeError(error)) {
        throw new LocalAiError(
          "Local model initialization was cancelled.",
          "local-aborted",
          "CANCELLED",
        );
      }
      throw new LocalAiError(
        "Failed to initialize on-device Gemini Nano model.",
        "local-init-failed",
        "MODEL_UNAVAILABLE",
      );
    } finally {
      try {
        session?.destroy?.();
      } catch {
        // Ignore cleanup errors on temporary probe session.
      }
    }

    return getLocalModelStatus(language);
  })().finally(() => {
    activeInitializationPromise = null;
  });

  return activeInitializationPromise;
}

/**
 * Generate a climate safety response locally using Chrome's Prompt API (`window.LanguageModel`).
 * Never triggers an automatic model download when availability is not `"available"`.
 */
export async function generateLocalClimateReply(
  request: LocalClimateReplyRequest,
): Promise<HybridAIResponse> {
  if (request.signal?.aborted) {
    throw new LocalAiError(
      "The local AI request was cancelled.",
      "local-aborted",
      "CANCELLED",
    );
  }

  let sanitized: SanitizedPromptResult;
  try {
    sanitized = request.sanitizedPrompt ?? sanitizeUserPrompt(request.prompt);
  } catch (err) {
    if (err instanceof PromptValidationError) {
      throw new LocalAiError(err.message, err.code, "INVALID_REQUEST");
    }
    throw err;
  }

  const profile: UserProfile = request.profile ?? "traveler";
  const language: AssistantLanguage = request.language ?? "fr";
  const nowMs = request.nowMs ?? Date.now();
  const resolvedContext = resolveClimateContext(
    request.climateContext,
    nowMs,
    language,
  );

  return runSerializedLocalTask(async () => {
    if (request.signal?.aborted) {
      throw new LocalAiError(
        "The local AI request was cancelled.",
        "local-aborted",
        "CANCELLED",
      );
    }

    const status = await getLocalModelStatus(language);
    if (!status.apiSupported) {
      throw new LocalAiError(
        status.reason,
        "local-api-missing",
        "MODEL_UNAVAILABLE",
      );
    }
    if (status.availability !== "available") {
      const code =
        status.availability === "downloadable"
          ? "local-download-required"
          : status.availability === "downloading"
            ? "local-downloading"
            : "local-unavailable";
      throw new LocalAiError(status.reason, code, "MODEL_UNAVAILABLE");
    }

    const api = getBrowserLanguageModelApi();
    if (!api) {
      throw new LocalAiError(
        "Chrome Built-in AI API is not available.",
        "local-api-missing",
        "MODEL_UNAVAILABLE",
      );
    }

    const startedAt = performance.now();
    const groundedPrompt = buildGroundedModelPrompt({
      sanitized,
      history: request.history,
      profile,
      language,
      resolvedContext,
    });

    let session: BrowserLanguageModelSession | null = null;
    try {
      const constraints = buildLanguageConstraints(language);
      session = await api.create({
        ...constraints,
        signal: request.signal,
        // Explicitly inject ClimaSafe safety rules into local initialPrompts because
        // Firebase's ChromeAdapterImpl omits systemInstruction on-device.
        initialPrompts: [
          {
            role: "system",
            content: [{ type: "text", value: CLIMASAFE_SYSTEM_INSTRUCTION }],
          },
        ],
      });

      if (request.signal?.aborted) {
        throw new LocalAiError(
          "The local AI request was cancelled.",
          "local-aborted",
          "CANCELLED",
        );
      }

      const rawText = await session.prompt(
        [
          {
            role: "user",
            content: [{ type: "text", value: groundedPrompt }],
          },
        ],
        request.signal ? { signal: request.signal } : undefined,
      );

      if (request.signal?.aborted) {
        throw new LocalAiError(
          "The local AI request was cancelled.",
          "local-aborted",
          "CANCELLED",
        );
      }

      const trimmed = typeof rawText === "string" ? rawText.trim() : "";
      if (!trimmed) {
        throw new LocalAiError(
          "On-device Gemini Nano returned an empty response.",
          "local-empty-response",
          "MODEL_UNAVAILABLE",
        );
      }

      const guarded = enforceOutputSafety({
        text: trimmed,
        resolvedContext,
        sanitized,
        language,
      });

      return {
        text: guarded.text,
        inferenceSource: "local",
        model: LOCAL_NANO_MODEL_ID,
        city: resolvedContext.city,
        profile,
        language,
        assessedAt: resolvedContext.assessedAt,
        dataAge: resolvedContext.dataAge,
        climateDataOrigin: resolvedContext.dataOrigin,
        isFallback: true,
        warnings: guarded.warnings,
        respondedAt: new Date().toISOString(),
        latencyMs: Math.max(0, Math.round(performance.now() - startedAt)),
        riskSnapshot: extractRiskSnapshot(resolvedContext.riskAssessment),
      };
    } catch (error) {
      if (error instanceof LocalAiError) {
        throw error;
      }
      if (request.signal?.aborted || isAbortLikeError(error)) {
        throw new LocalAiError(
          "The local AI request was cancelled.",
          "local-aborted",
          "CANCELLED",
        );
      }
      throw new LocalAiError(
        "On-device Gemini Nano failed to generate a response.",
        "local-generation-failed",
        "MODEL_UNAVAILABLE",
      );
    } finally {
      try {
        session?.destroy?.();
      } catch {
        // Ignore session teardown error to ensure fallback proceeds cleanly.
      }
    }
  });
}
