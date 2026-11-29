import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { ClimateContext } from "../../types/ai";
import type { CityRiskResponse } from "../../types/climate";

const cloudMock = vi.hoisted(() => vi.fn());
const localMock = vi.hoisted(() => vi.fn());
const localStatusMock = vi.hoisted(() => vi.fn());
const firebaseConfiguredMock = vi.hoisted(() => vi.fn(() => true));

vi.mock("../../config/firebase", () => ({
  isFirebaseConfigured: firebaseConfiguredMock,
  getFirebaseApp: vi.fn(),
  getMissingFirebaseEnvKeys: vi.fn(() => []),
  initializeFirebaseAppCheck: vi.fn(),
}));

vi.mock("../aiService", async () => {
  const actual = await vi.importActual<typeof import("../aiService")>("../aiService");
  return {
    ...actual,
    generateCloudClimateReply: cloudMock,
  };
});

vi.mock("../localAiService", async () => {
  const actual = await vi.importActual<typeof import("../localAiService")>(
    "../localAiService",
  );
  return {
    ...actual,
    generateLocalClimateReply: localMock,
    getLocalModelStatus: localStatusMock,
  };
});

import { AiServiceError } from "../aiService";
import { LocalAiError } from "../localAiService";
import {
  generateHybridAssistantReply,
  getHybridAIStatus,
  resetHybridAiOrchestratorState,
} from "../hybridAiService";

function sampleRiskAssessment(): CityRiskResponse {
  return {
    city: {
      slug: "rabat",
      name: "Rabat",
      region: "Rabat-Salé-Kénitra",
      latitude: 34.0209,
      longitude: -6.8416,
    },
    overall_risk: "high",
    weather_summary: {
      temperature_c: 22.0,
      apparent_temperature_c: 21.0,
      precipitation_mm: 52.0,
      wind_speed_kmh: 45.0,
      relative_humidity_percent: 88,
      weather_code: 65,
      condition: "Heavy rain",
      observed_at: "2026-11-26T02:00",
    },
    risks: [
      {
        risk_type: "wind",
        risk_level: "low",
        measured_value: 45,
        unit: "km/h",
        thresholds: { direction: "upper", moderate: 50, high: 70 },
        explanation: "Wind speed is 45.0 km/h.",
        timestamp: "2026-11-26T02:00:00Z",
      },
      {
        risk_type: "rain",
        risk_level: "high",
        measured_value: 52,
        unit: "mm",
        thresholds: { direction: "upper", moderate: 20, high: 50 },
        explanation: "Precipitation is 52.0 mm.",
        timestamp: "2026-11-26T02:00:00Z",
      },
      {
        risk_type: "heat",
        risk_level: "low",
        measured_value: 22,
        unit: "°C",
        thresholds: { direction: "upper", moderate: 38, high: 43 },
        explanation: "Air temperature is 22.0 °C.",
        timestamp: "2026-11-26T02:00:00Z",
      },
      {
        risk_type: "frost",
        risk_level: "low",
        measured_value: 22,
        unit: "°C",
        thresholds: { direction: "lower", moderate: 2, high: 0 },
        explanation: "Air temperature is 22.0 °C.",
        timestamp: "2026-11-26T02:00:00Z",
      },
    ],
    assessed_at: "2026-11-26T02:00:00Z",
    source: "open-meteo",
    is_mock: false,
    is_official_warning: false,
    disclaimer: "Experimental prototype thresholds.",
  };
}

describe("hybridAiService orchestrator", () => {
  beforeEach(() => {
    resetHybridAiOrchestratorState();
    cloudMock.mockReset();
    localMock.mockReset();
    localStatusMock.mockReset();
    firebaseConfiguredMock.mockReturnValue(true);
    Object.defineProperty(navigator, "onLine", {
      configurable: true,
      value: true,
    });
  });

  afterEach(() => {
    resetHybridAiOrchestratorState();
    Object.defineProperty(navigator, "onLine", {
      configurable: true,
      value: true,
    });
  });

  it("uses Tier 1 (cloud) when online and Firebase succeeds", async () => {
    const context: ClimateContext = { riskAssessment: sampleRiskAssessment() };
    cloudMock.mockResolvedValueOnce({
      text: "Évitez les zones inondables à Rabat.",
      inferenceSource: "cloud",
      model: "gemini-3.8-flash",
      city: context.riskAssessment!.city,
      profile: "traveler",
      language: "fr",
      assessedAt: context.riskAssessment!.assessed_at,
      dataAge: {
        minutes: 2,
        label: "2 min",
        isStale: false,
        referenceTimestamp: context.riskAssessment!.assessed_at,
      },
      isFallback: false,
      warnings: [],
      respondedAt: "2026-11-26T02:02:00Z",
      latencyMs: 320,
      riskSnapshot: {
        overallRisk: "high",
        riskLevels: { wind: "low", rain: "high", heat: "low", frost: "low" },
        assessedAt: context.riskAssessment!.assessed_at,
        isOfficialWarning: false,
        disclaimer: context.riskAssessment!.disclaimer,
      },
    });

    const response = await generateHybridAssistantReply({
      prompt: "Puis-je voyager vers Rabat ?",
      profile: "traveler",
      language: "fr",
      climateContext: context,
    });

    expect(response.inferenceSource).toBe("cloud");
    expect(response.isFallback).toBe(false);
    expect(cloudMock).toHaveBeenCalledTimes(1);
    expect(localMock).not.toHaveBeenCalled();
  });

  it("falls back to Tier 2 (local) when cloud fails and local is available", async () => {
    const context: ClimateContext = { riskAssessment: sampleRiskAssessment() };
    cloudMock.mockRejectedValueOnce(
      new AiServiceError("Network error", {
        code: "network-error",
        category: "NETWORK_ERROR",
      }),
    );
    localMock.mockResolvedValueOnce({
      text: "Conseil local Gemini Nano : évitez les routes submergées à Rabat.",
      inferenceSource: "local",
      model: "gemini-nano-local",
      city: context.riskAssessment!.city,
      profile: "traveler",
      language: "fr",
      assessedAt: context.riskAssessment!.assessed_at,
      dataAge: {
        minutes: 2,
        label: "2 min",
        isStale: false,
        referenceTimestamp: context.riskAssessment!.assessed_at,
      },
      isFallback: true,
      warnings: [],
      respondedAt: "2026-11-26T02:02:00Z",
      latencyMs: 180,
      riskSnapshot: {
        overallRisk: "high",
        riskLevels: { wind: "low", rain: "high", heat: "low", frost: "low" },
        assessedAt: context.riskAssessment!.assessed_at,
        isOfficialWarning: false,
        disclaimer: context.riskAssessment!.disclaimer,
      },
    });

    const response = await generateHybridAssistantReply({
      prompt: "Puis-je voyager vers Rabat ?",
      profile: "traveler",
      language: "fr",
      climateContext: context,
    });

    expect(response.inferenceSource).toBe("local");
    expect(response.isFallback).toBe(true);
    expect(response.fallbackReason).toBe("NETWORK_ERROR");
    expect(cloudMock).toHaveBeenCalledTimes(1);
    expect(localMock).toHaveBeenCalledTimes(1);
  });

  it("falls back to Tier 3 (deterministic) when both cloud and local fail or are offline", async () => {
    Object.defineProperty(navigator, "onLine", {
      configurable: true,
      value: false,
    });
    localMock.mockRejectedValueOnce(
      new LocalAiError("Unavailable", "local-api-missing", "MODEL_UNAVAILABLE"),
    );

    const response = await generateHybridAssistantReply({
      prompt: "Conseils pour Rabat",
      profile: "family",
      language: "fr",
      climateContext: { riskAssessment: sampleRiskAssessment() },
      nowMs: Date.parse("2026-11-26T02:10:00Z"),
    });

    expect(cloudMock).not.toHaveBeenCalled();
    expect(localMock).toHaveBeenCalledTimes(1);
    expect(response.inferenceSource).toBe("deterministic");
    expect(response.isFallback).toBe(true);
    expect(response.fallbackReason).toContain("NETWORK_OFFLINE");
    expect(response.fallbackReason).toContain("local-api-missing");
    expect(response.text).toContain("zones inondables");
    expect(response.riskSnapshot?.overallRisk).toBe("high");
  });

  it("propagates cancellation via AbortSignal without falling back", async () => {
    const controller = new AbortController();
    cloudMock.mockImplementationOnce(
      async ({ signal }: { signal?: AbortSignal }) => {
        controller.abort();
        if (signal?.aborted) {
          throw new AiServiceError("Cancelled", {
            code: "aborted",
            category: "CANCELLED",
          });
        }
        throw new Error("Should have aborted");
      },
    );

    await expect(
      generateHybridAssistantReply({
        prompt: "Conseils Rabat",
        climateContext: { riskAssessment: sampleRiskAssessment() },
        signal: controller.signal,
      }),
    ).rejects.toMatchObject({
      category: "CANCELLED",
      code: "aborted",
    });

    expect(localMock).not.toHaveBeenCalled();
  });

  it("returns prudent missing-data guidance when no climate context is available", async () => {
    Object.defineProperty(navigator, "onLine", {
      configurable: true,
      value: false,
    });
    localMock.mockRejectedValueOnce(
      new LocalAiError("Unavailable", "local-unavailable", "MODEL_UNAVAILABLE"),
    );

    const response = await generateHybridAssistantReply({
      prompt: "Quel est le risque météo actuel ?",
      profile: "farmer",
      language: "fr",
      climateContext: null,
    });

    expect(response.inferenceSource).toBe("deterministic");
    expect(response.city).toBeNull();
    expect(response.assessedAt).toBeNull();
    expect(response.riskSnapshot).toBeNull();
    expect(response.warnings).toContain("MISSING_CLIMATE_CONTEXT");
    expect(response.text).toContain("Aucune évaluation fiable disponible");
  });

  it("deduplicates concurrent identical calls and isolates individual cancellation", async () => {
    let resolveCloud!: (value: unknown) => void;
    cloudMock.mockImplementationOnce(
      () =>
        new Promise((resolve) => {
          resolveCloud = resolve;
        }),
    );

    const context: ClimateContext = { riskAssessment: sampleRiskAssessment() };
    const controller1 = new AbortController();

    const p1 = generateHybridAssistantReply({
      prompt: "Conseils pluie Rabat",
      profile: "traveler",
      language: "fr",
      climateContext: context,
      signal: controller1.signal,
    });
    const p2 = generateHybridAssistantReply({
      prompt: "Conseils pluie Rabat",
      profile: "traveler",
      language: "fr",
      climateContext: context,
    });

    expect(cloudMock).toHaveBeenCalledTimes(1);

    // Cancel caller 1 only; caller 2 must still receive the shared response.
    controller1.abort();
    await expect(p1).rejects.toMatchObject({ category: "CANCELLED" });

    resolveCloud({
      text: "Réponse partagée pour Rabat.",
      inferenceSource: "cloud",
      model: "gemini-3.8-flash",
      city: context.riskAssessment!.city,
      profile: "traveler",
      language: "fr",
      assessedAt: context.riskAssessment!.assessed_at,
      dataAge: null,
      isFallback: false,
      warnings: [],
      respondedAt: "2026-11-26T02:02:00Z",
      latencyMs: 120,
      riskSnapshot: {
        overallRisk: "high",
        riskLevels: { wind: "low", rain: "high", heat: "low", frost: "low" },
        assessedAt: context.riskAssessment!.assessed_at,
        isOfficialWarning: false,
        disclaimer: context.riskAssessment!.disclaimer,
      },
    });

    const res2 = await p2;
    expect(res2.text).toBe("Réponse partagée pour Rabat.");
    expect(res2.inferenceSource).toBe("cloud");
    expect(cloudMock).toHaveBeenCalledTimes(1);
  });

  it("exposes Hybrid AI status without initiating network calls or downloads", async () => {
    localStatusMock.mockResolvedValueOnce({
      apiSupported: true,
      availability: "downloadable",
      ready: false,
      language: "fr",
      languageSupported: true,
      reason: "User action required",
    });

    const status = await getHybridAIStatus("fr");

    expect(status.networkOnline).toBe(true);
    expect(status.cloudConfigured).toBe(true);
    expect(status.cloudEligible).toBe(true);
    expect(status.localStatus.availability).toBe("downloadable");
    expect(status.deterministicReady).toBe(true);
    expect(status.preferredOrder).toEqual(["cloud", "local", "deterministic"]);
    expect(cloudMock).not.toHaveBeenCalled();
    expect(localMock).not.toHaveBeenCalled();
  });

  it("operates cleanly without crashing when Firebase is not configured", async () => {
    firebaseConfiguredMock.mockReturnValue(false);
    localStatusMock.mockResolvedValueOnce({
      apiSupported: false,
      availability: "unsupported",
      ready: false,
      language: "fr",
      languageSupported: false,
      reason: "Unsupported",
    });
    localMock.mockRejectedValueOnce(
      new LocalAiError("Unsupported", "local-api-missing", "MODEL_UNAVAILABLE"),
    );

    const status = await getHybridAIStatus("fr");
    expect(status.cloudConfigured).toBe(false);
    expect(status.cloudEligible).toBe(false);
    expect(status.deterministicReady).toBe(true);

    const response = await generateHybridAssistantReply({
      prompt: "Conseils pluie à Rabat",
      profile: "traveler",
      language: "fr",
      climateContext: { riskAssessment: sampleRiskAssessment() },
      nowMs: Date.parse("2026-11-26T02:10:00Z"),
    });

    expect(cloudMock).not.toHaveBeenCalled();
    expect(response.inferenceSource).toBe("deterministic");
    expect(response.fallbackReason).toContain("FIREBASE_NOT_CONFIGURED");
    expect(response.text).toContain("Rabat");
  });

  it("falls back cleanly to deterministic mode when Cloud times out (180s) without confusing TIMEOUT with user cancellation", async () => {
    const context: ClimateContext = { riskAssessment: sampleRiskAssessment() };
    cloudMock.mockRejectedValueOnce(
      new AiServiceError(
        "Gemini took longer than 180 seconds to respond (request timed out). Please try again.",
        {
          code: "timeout",
          category: "TIMEOUT",
        },
      ),
    );
    localMock.mockRejectedValueOnce(
      new LocalAiError("Unavailable", "local-api-missing", "MODEL_UNAVAILABLE"),
    );

    const response = await generateHybridAssistantReply({
      prompt: "Conseils pluie à Rabat",
      profile: "traveler",
      language: "fr",
      climateContext: context,
      nowMs: Date.parse("2026-11-26T02:10:00Z"),
    });

    expect(cloudMock).toHaveBeenCalledTimes(1);
    expect(localMock).toHaveBeenCalledTimes(1);
    expect(response.inferenceSource).toBe("deterministic");
    expect(response.isFallback).toBe(true);
    expect(response.fallbackReason).toBe("cloud:TIMEOUT -> local:local-api-missing");
    expect(response.riskSnapshot?.overallRisk).toBe("high");
  });

  it("responds immediately to 'Bonjour' without invoking Cloud or Local AI", async () => {
    const context: ClimateContext = { riskAssessment: sampleRiskAssessment() };
    const response = await generateHybridAssistantReply({
      prompt: "Bonjour",
      profile: "traveler",
      language: "fr",
      climateContext: context,
    });

    expect(cloudMock).not.toHaveBeenCalled();
    expect(localMock).not.toHaveBeenCalled();
    expect(response.inferenceSource).toBe("deterministic");
    expect(response.model).toBe("climasafe-conversational-v1");
    expect(response.isFallback).toBe(false);
    expect(response.text).toContain("Bonjour !");
    expect(response.text).toContain("ClimaSafe");
    // Does not dump weather briefing
    expect(response.text).not.toContain("Briefing sécurité déterministe");
    // Preserves Python risk snapshot
    expect(response.riskSnapshot?.overallRisk).toBe("high");
  });

  it("responds immediately to 'Salut' and 'Merci' in French", async () => {
    const salutReply = await generateHybridAssistantReply({
      prompt: "Salut",
      language: "fr",
    });
    expect(cloudMock).not.toHaveBeenCalled();
    expect(salutReply.text).toContain("Bonjour ! Je suis l'assistant ClimaSafe");

    const merciReply = await generateHybridAssistantReply({
      prompt: "Merci beaucoup !",
      language: "fr",
    });
    expect(cloudMock).not.toHaveBeenCalled();
    expect(merciReply.text).toContain("Je vous en prie !");
  });

  it("responds immediately to 'Hello' and 'Thank you' in English", async () => {
    const helloReply = await generateHybridAssistantReply({
      prompt: "Hello",
      language: "en",
    });
    expect(cloudMock).not.toHaveBeenCalled();
    expect(helloReply.text).toContain("Hello!");
    expect(helloReply.text).toContain("ClimaSafe");

    const thanksReply = await generateHybridAssistantReply({
      prompt: "Thank you",
      language: "en",
    });
    expect(cloudMock).not.toHaveBeenCalled();
    expect(thanksReply.text).toContain("You're very welcome!");
  });

  it("routes weather queries like 'Quel temps à Rabat ?' through the normal pipeline", async () => {
    cloudMock.mockResolvedValueOnce({
      text: "Le temps est ensoleillé à Rabat.",
      inferenceSource: "cloud",
      model: "gemini-3.8-flash",
      profile: "traveler",
      language: "fr",
      city: sampleRiskAssessment().city,
      climateDataOrigin: "live",
      isFallback: false,
      warnings: [],
      respondedAt: new Date().toISOString(),
      latencyMs: 120,
      riskSnapshot: {
        overallRisk: "low",
        assessedAt: "2026-11-26T02:00:00Z",
        risks: [],
      },
    });

    const response = await generateHybridAssistantReply({
      prompt: "Quel temps à Rabat ?",
      language: "fr",
      climateContext: { riskAssessment: sampleRiskAssessment() },
    });

    expect(cloudMock).toHaveBeenCalledTimes(1);
    expect(response.inferenceSource).toBe("cloud");
    expect(response.text).toContain("Rabat");
  });

  it("handles Cloud 503 UNAVAILABLE with fast fallback to deterministic without hanging", async () => {
    cloudMock.mockRejectedValueOnce(
      new AiServiceError(
        "Gemini is temporarily experiencing issues (HTTP 503): Deadline expired before operation could complete.",
        {
          code: "503",
          category: "SERVER_ERROR",
          statusCode: 503,
        },
      ),
    );
    localMock.mockRejectedValueOnce(
      new LocalAiError("Unavailable", "local-api-missing", "MODEL_UNAVAILABLE"),
    );

    const response = await generateHybridAssistantReply({
      prompt: "Risque vent et pluie à Rabat",
      climateContext: { riskAssessment: sampleRiskAssessment() },
      language: "fr",
    });

    expect(cloudMock).toHaveBeenCalledTimes(1);
    expect(localMock).toHaveBeenCalledTimes(1);
    expect(response.inferenceSource).toBe("deterministic");
    expect(response.isFallback).toBe(true);
    expect(response.fallbackReason).toBe("cloud:SERVER_ERROR(503) -> local:local-api-missing");
    expect(response.model).not.toContain("gemini");
    expect(response.riskSnapshot?.overallRisk).toBe("high");
  });
});
