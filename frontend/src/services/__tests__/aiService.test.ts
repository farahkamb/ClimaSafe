import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { AIError, AIErrorCode } from "firebase/ai";

const { generateContentMock, getGenerativeModelMock, getAIMock } = vi.hoisted(() => ({
  generateContentMock: vi.fn(),
  getGenerativeModelMock: vi.fn(),
  getAIMock: vi.fn(() => ({ backend: {} })),
}));

vi.mock("firebase/ai", async () => {
  const actual = await vi.importActual<typeof import("firebase/ai")>("firebase/ai");
  return {
    ...actual,
    getAI: getAIMock,
    getGenerativeModel: getGenerativeModelMock.mockImplementation(() => ({
      generateContent: generateContentMock,
    })),
  };
});

vi.mock("../../config/firebase", () => ({
  getFirebaseApp: vi.fn(() => ({ name: "[DEFAULT]", options: {} })),
  getMissingFirebaseEnvKeys: vi.fn(() => []),
  initializeFirebaseAppCheck: vi.fn(() => null),
  isFirebaseConfigured: vi.fn(() => true),
}));

import {
  AiServiceError,
  describeCloudFailureFromError,
  describeCloudFailureFromReason,
  generateCloudClimateReply,
  generateSafetyAssistantReply,
  resetAiServiceCache,
} from "../aiService";

describe("aiService error classification, retries, timeouts, and cancellation", () => {
  beforeEach(() => {
    resetAiServiceCache();
    generateContentMock.mockReset();
    getGenerativeModelMock.mockClear();
    getAIMock.mockClear();
  });

  afterEach(() => {
    vi.useRealTimers();
    resetAiServiceCache();
  });

  it("maps AIErrorCode.ERROR fetch network failures to NETWORK_ERROR without leaking internal Firebase URLs", async () => {
    const sdkNetworkError = new AIError(
      AIErrorCode.ERROR,
      "Error fetching from https://firebasevertexai.googleapis.com/v1beta/projects/fake-project-id/models/gemini-3.8-flash:generateContent: Failed to fetch",
    );
    generateContentMock.mockRejectedValueOnce(sdkNetworkError);

    let caught: unknown;
    try {
      await generateCloudClimateReply({
        prompt: "Quels conseils pour la chaleur ?",
        language: "fr",
      });
    } catch (err) {
      caught = err;
    }

    expect(caught).toBeInstanceOf(AiServiceError);
    const aiErr = caught as AiServiceError;
    expect(aiErr.category).toBe("NETWORK_ERROR");
    expect(aiErr.code).toBe("network-error");
    expect(aiErr.message).not.toContain("https://");
    expect(aiErr.message).not.toContain("firebasevertexai.googleapis.com");
    expect(aiErr.message).not.toContain("fake-project-id");
    expect(generateContentMock).toHaveBeenCalledTimes(1);
  });

  it("maps TypeError fetch errors to NETWORK_ERROR", async () => {
    generateContentMock.mockRejectedValueOnce(new TypeError("Failed to fetch"));

    await expect(
      generateSafetyAssistantReply("What precautions for strong wind?"),
    ).rejects.toMatchObject({
      category: "NETWORK_ERROR",
      code: "network-error",
    });
  });

  it("does not retry permanent HTTP errors (400, 401, 403, 404) and strips URLs", async () => {
    const cases = [
      { status: 400, expectedCategory: "INVALID_REQUEST" },
      { status: 401, expectedCategory: "AUTH_ERROR" },
      { status: 403, expectedCategory: "AUTH_ERROR" },
      { status: 404, expectedCategory: "MODEL_UNAVAILABLE" },
    ] as const;

    for (const testCase of cases) {
      generateContentMock.mockReset();
      generateContentMock.mockRejectedValueOnce(
        new AIError(
          AIErrorCode.FETCH_ERROR,
          `Error fetching from https://firebasevertexai.googleapis.com/v1beta/projects/demo/models/gemini-3.8-flash: [${testCase.status}]`,
          { status: testCase.status },
        ),
      );

      let caught: unknown;
      try {
        await generateCloudClimateReply({ prompt: "Test erreur HTTP" });
      } catch (err) {
        caught = err;
      }

      const aiErr = caught as AiServiceError;
      expect(aiErr.category).toBe(testCase.expectedCategory);
      expect(aiErr.statusCode).toBe(testCase.status);
      expect(aiErr.message).not.toContain("https://");
      expect(generateContentMock).toHaveBeenCalledTimes(1);
    }
  });

  it("retries bounded transient HTTP errors (429, 500, 503) and succeeds when recovered", async () => {
    vi.useFakeTimers();

    generateContentMock
      .mockRejectedValueOnce(
        new AIError(AIErrorCode.FETCH_ERROR, "Rate limit", { status: 429 }),
      )
      .mockResolvedValueOnce({
        response: {
          text: () =>
            "Aucune donnée météorologique en direct n'est fournie ; hydratez-vous en cas de chaleur.",
        },
      });

    const promise = generateCloudClimateReply({
      prompt: "Conseils chaleur",
      language: "fr",
    });

    await vi.advanceTimersByTimeAsync(1_000);

    const response = await promise;
    expect(generateContentMock).toHaveBeenCalledTimes(2);
    expect(response.inferenceSource).toBe("cloud");
    expect(response.text).toContain("hydratez-vous");
  });

  it("fails with QUOTA_ERROR or SERVER_ERROR after exhausting retries on 429/500/503", async () => {
    vi.useFakeTimers();

    generateContentMock.mockRejectedValue(
      new AIError(AIErrorCode.FETCH_ERROR, "Server error", { status: 500 }),
    );

    const promise = generateCloudClimateReply({
      prompt: "Conseils vent",
      language: "fr",
    });
    const assertion = expect(promise).rejects.toMatchObject({
      category: "SERVER_ERROR",
      statusCode: 500,
    });

    await vi.advanceTimersByTimeAsync(1_500);
    await assertion;
    expect(generateContentMock).toHaveBeenCalledTimes(2);
  });

  it("respects AbortSignal cancellation immediately and during retry backoff", async () => {
    vi.useFakeTimers();
    const controller = new AbortController();

    generateContentMock.mockRejectedValueOnce(
      new AIError(AIErrorCode.FETCH_ERROR, "Busy", { status: 503 }),
    );

    const promise = generateCloudClimateReply({
      prompt: "Conseils pluie",
      signal: controller.signal,
    });

    const assertion = expect(promise).rejects.toMatchObject({
      category: "CANCELLED",
      code: "aborted",
    });

    await vi.advanceTimersByTimeAsync(300);
    controller.abort();
    await assertion;
    expect(generateContentMock).toHaveBeenCalledTimes(1);
  });

  it("maps SDK AbortError without caller abort to TIMEOUT", async () => {
    generateContentMock.mockRejectedValueOnce(
      new DOMException("Timeout has expired.", "AbortError"),
    );

    await expect(
      generateCloudClimateReply({
        prompt: "Conseils vent",
        timeoutMs: 5_000,
      }),
    ).rejects.toMatchObject({
      category: "TIMEOUT",
      code: "timeout",
    });
  });

  it("maps TimeoutError DOMException and wrapped SDK timeout errors to TIMEOUT without leaking URLs", async () => {
    generateContentMock.mockRejectedValueOnce(
      new DOMException("Signal timed out.", "TimeoutError"),
    );

    await expect(
      generateCloudClimateReply({
        prompt: "Conseils pluie",
        timeoutMs: 30_000,
      }),
    ).rejects.toMatchObject({
      category: "TIMEOUT",
      code: "timeout",
    });

    generateContentMock.mockRejectedValueOnce(
      new AIError(
        AIErrorCode.ERROR,
        "Error fetching from https://firebasevertexai.googleapis.com/v1beta/projects/demo/models/gemini-3.8-flash: Timeout has expired.",
      ),
    );

    let caught: unknown;
    try {
      await generateCloudClimateReply({
        prompt: "Conseils chaleur",
        timeoutMs: 30_000,
      });
    } catch (err) {
      caught = err;
    }
    const aiErr = caught as AiServiceError;
    expect(aiErr.category).toBe("TIMEOUT");
    expect(aiErr.code).toBe("timeout");
    expect(aiErr.message).not.toContain("https://");
    expect(aiErr.message).not.toContain("firebasevertexai");
  });

  it("describes sanitized Cloud failure diagnostics across TIMEOUT, HTTP errors, and non-call reasons", () => {
    const timeoutInfo = describeCloudFailureFromReason(
      "cloud:TIMEOUT -> local:local-api-missing",
    );
    expect(timeoutInfo).toMatchObject({
      category: "TIMEOUT",
      badgeLabel: "Cloud : Délai dépassé (25 s)",
    });
    expect(timeoutInfo?.cardMessage).toContain("25 s");

    const serverInfo = describeCloudFailureFromReason(
      "cloud:SERVER_ERROR(503) -> local:local-api-missing",
    );
    expect(serverInfo).toMatchObject({
      category: "SERVER_ERROR",
      statusCode: 503,
      badgeLabel: "Cloud : Service indisponible (503)",
    });
    expect(serverInfo?.cardMessage).toContain("Gemini Cloud est temporairement indisponible");

    const localFallbackAuth = describeCloudFailureFromReason("AUTH_ERROR(401)");
    expect(localFallbackAuth).toMatchObject({
      category: "AUTH_ERROR",
      statusCode: 401,
      badgeLabel: "Cloud : App Check / Auth refusée",
    });

    const modelUnavailable = describeCloudFailureFromReason(
      "cloud:MODEL_UNAVAILABLE(404) -> local:local-unavailable",
    );
    expect(modelUnavailable).toMatchObject({
      category: "MODEL_UNAVAILABLE",
      statusCode: 404,
      badgeLabel: "Cloud : Modèle indisponible",
    });

    const fromError = describeCloudFailureFromError(
      new AiServiceError("Timed out", { code: "timeout", category: "TIMEOUT" }),
    );
    expect(fromError?.category).toBe("TIMEOUT");

    expect(
      describeCloudFailureFromReason("cloud:FIREBASE_NOT_CONFIGURED -> local:local-api-missing"),
    ).toBeNull();
    expect(
      describeCloudFailureFromReason("cloud:NETWORK_OFFLINE -> local:local-api-missing"),
    ).toBeNull();
    expect(describeCloudFailureFromReason("local:LOCAL_UNAVAILABLE")).toBeNull();
  });

  it("accepts a Gemini response received before 180 seconds (e.g. at 45s) without premature cancellation", async () => {
    vi.useFakeTimers();

    generateContentMock.mockImplementationOnce(
      () =>
        new Promise((resolve) => {
          setTimeout(() => {
            resolve({
              response: {
                text: () => "Recommandations météo reçues après 45 secondes sans annulation.",
              },
            });
          }, 45_000);
        }),
    );

    const promise = generateCloudClimateReply({
      prompt: "Conseils canicule",
      language: "fr",
      timeoutMs: 180_000,
    });

    // Advance beyond old 30s threshold (to 35s)
    await vi.advanceTimersByTimeAsync(35_000);

    // Advance to 45s completion
    await vi.advanceTimersByTimeAsync(10_000);

    const reply = await promise;
    expect(reply.inferenceSource).toBe("cloud");
    expect(reply.text).toContain("Recommandations météo");
    expect(generateContentMock).toHaveBeenCalledTimes(1);
    const passedOptions = generateContentMock.mock.calls[0][1];
    expect(passedOptions.timeout).toBe(180_000);
  });

  it("cleanly cancels with TIMEOUT when a request reaches 180 seconds", async () => {
    vi.useFakeTimers();

    generateContentMock.mockImplementationOnce(
      (_prompt: string, options?: { signal?: AbortSignal; timeout?: number }) =>
        new Promise((_resolve, reject) => {
          setTimeout(() => {
            reject(new DOMException("Timeout has expired.", "AbortError"));
          }, options?.timeout ?? 180_000);
        }),
    );

    const promise = generateCloudClimateReply({
      prompt: "Conseils froid",
      language: "fr",
      timeoutMs: 180_000,
    });

    const assertion = expect(promise).rejects.toMatchObject({
      category: "TIMEOUT",
      code: "timeout",
    });

    await vi.advanceTimersByTimeAsync(180_000);
    await assertion;
  });

  it("ensures retries do not exceed the total timeout budget", async () => {
    vi.useFakeTimers();

    // First attempt takes 10 seconds and fails with retryable 503
    generateContentMock
      .mockImplementationOnce(
        () =>
          new Promise((_resolve, reject) => {
            setTimeout(() => {
              reject(new AIError(AIErrorCode.FETCH_ERROR, "Service Unavailable", { status: 503 }));
            }, 10_000);
          }),
      )
      // Second attempt receives the remaining budget (25s - 10s - retryDelay) and times out when budget expires
      .mockImplementationOnce(
        (_prompt: string, options?: { timeout?: number }) =>
          new Promise((_resolve, reject) => {
            expect(options?.timeout).toBeLessThanOrEqual(15_000);
            setTimeout(() => {
              reject(new DOMException("Timeout has expired.", "AbortError"));
            }, options?.timeout ?? 14_000);
          }),
      );

    const promise = generateCloudClimateReply({
      prompt: "Conseils pluie",
      language: "fr",
      timeoutMs: 25_000,
    });

    const assertion = expect(promise).rejects.toMatchObject({
      category: "TIMEOUT",
      code: "timeout",
    });

    await vi.advanceTimersByTimeAsync(10_000);
    await vi.advanceTimersByTimeAsync(1_000);
    await vi.advanceTimersByTimeAsync(14_000);

    await assertion;
    expect(generateContentMock).toHaveBeenCalledTimes(2);
  });

  it("skips retries when remaining budget is insufficient for backoff to avoid exceeding timeout", async () => {
    vi.useFakeTimers();

    generateContentMock.mockImplementationOnce(
      () =>
        new Promise((_resolve, reject) => {
          setTimeout(() => {
            reject(new AIError(AIErrorCode.FETCH_ERROR, "Service Unavailable", { status: 503 }));
          }, 24_800);
        }),
    );

    const promise = generateCloudClimateReply({
      prompt: "Conseils vent",
      language: "fr",
      timeoutMs: 25_000,
    });

    const assertion = expect(promise).rejects.toMatchObject({
      category: "SERVER_ERROR",
      statusCode: 503,
    });

    await vi.advanceTimersByTimeAsync(24_800);
    await assertion;

    // Must NOT have scheduled a second attempt because remaining budget (200ms) <= retry delay
    expect(generateContentMock).toHaveBeenCalledTimes(1);
  });

  it("supports manual cancellation via caller AbortSignal before timeout", async () => {
    vi.useFakeTimers();
    const controller = new AbortController();

    generateContentMock.mockImplementationOnce(
      (_prompt: string, options?: { signal?: AbortSignal }) =>
        new Promise((_resolve, reject) => {
          options?.signal?.addEventListener("abort", () => {
            reject(new DOMException("The operation was aborted.", "AbortError"));
          });
        }),
    );

    const promise = generateCloudClimateReply({
      prompt: "Conseils vent",
      signal: controller.signal,
      timeoutMs: 180_000,
    });

    const assertion = expect(promise).rejects.toMatchObject({
      category: "CANCELLED",
      code: "aborted",
    });

    await vi.advanceTimersByTimeAsync(10_000);
    controller.abort();

    await assertion;
  });
});
