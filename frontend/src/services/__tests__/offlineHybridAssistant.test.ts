import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { IDBFactory as FakeIDBFactory } from "fake-indexeddb";
import { MOROCCAN_CITIES } from "../../constants/cities";
import type { CityRiskResponse, WeatherResponse } from "../../types/climate";

const { cloudMock, firebaseConfiguredMock } = vi.hoisted(() => ({
  cloudMock: vi.fn(),
  firebaseConfiguredMock: vi.fn(() => false),
}));

vi.mock("../../config/firebase", () => ({
  isFirebaseConfigured: firebaseConfiguredMock,
  getFirebaseApp: vi.fn(),
  getMissingFirebaseEnvKeys: vi.fn(() => ["VITE_FIREBASE_API_KEY"]),
  initializeFirebaseAppCheck: vi.fn(),
}));

vi.mock("../aiService", async () => {
  const actual = await vi.importActual<typeof import("../aiService")>("../aiService");
  return {
    ...actual,
    generateCloudClimateReply: cloudMock,
  };
});

import {
  resetClimateCacheDbConnection,
  saveCityClimateDetails,
} from "../climateCacheDb";
import {
  generateHybridAssistantReply,
  resetHybridAiOrchestratorState,
} from "../hybridAiService";
import { resetLocalAiServiceState } from "../localAiService";

function makeWeather(slug: string, timestamp: string, temp = 44): WeatherResponse {
  const city = MOROCCAN_CITIES.find((c) => c.slug === slug) ?? MOROCCAN_CITIES[0];
  return {
    city,
    current: {
      temperature_c: temp,
      apparent_temperature_c: temp,
      precipitation_mm: 0,
      wind_speed_kmh: 22,
      relative_humidity_percent: 25,
      weather_code: 0,
      condition: "Clear sky",
      observed_at: timestamp.slice(0, 16),
    },
    hourly: [],
    daily: [],
    timezone: "Africa/Casablanca",
    source: "open-meteo",
    is_mock: false,
    retrieved_at: timestamp,
  };
}

function makeRisk(
  slug: string,
  timestamp: string,
  temp = 44,
  overall: "low" | "moderate" | "high" = "high",
): CityRiskResponse {
  const weather = makeWeather(slug, timestamp, temp);
  return {
    city: weather.city,
    overall_risk: overall,
    weather_summary: weather.current,
    risks: [
      {
        risk_type: "wind",
        risk_level: "low",
        measured_value: 22,
        unit: "km/h",
        thresholds: { direction: "upper", moderate: 50, high: 70 },
        explanation: "Wind speed is 22.0 km/h.",
        timestamp,
      },
      {
        risk_type: "rain",
        risk_level: "low",
        measured_value: 0,
        unit: "mm",
        thresholds: { direction: "upper", moderate: 20, high: 50 },
        explanation: "Precipitation is 0.0 mm.",
        timestamp,
      },
      {
        risk_type: "heat",
        risk_level: overall === "high" ? "high" : "low",
        measured_value: temp,
        unit: "°C",
        thresholds: { direction: "upper", moderate: 38, high: 43 },
        explanation: `Air temperature is ${temp} °C.`,
        timestamp,
      },
      {
        risk_type: "frost",
        risk_level: "low",
        measured_value: temp,
        unit: "°C",
        thresholds: { direction: "lower", moderate: 2, high: 0 },
        explanation: `Air temperature is ${temp} °C.`,
        timestamp,
      },
    ],
    assessed_at: timestamp,
    source: "open-meteo",
    is_mock: false,
    is_official_warning: false,
    disclaimer: "Experimental prototype thresholds.",
  };
}

describe("hybridAiService offline IndexedDB integration", () => {
  beforeEach(() => {
    resetHybridAiOrchestratorState();
    resetLocalAiServiceState();
    resetClimateCacheDbConnection();
    Object.defineProperty(globalThis, "indexedDB", {
      configurable: true,
      writable: true,
      value: new FakeIDBFactory(),
    });
    cloudMock.mockReset();
    firebaseConfiguredMock.mockReturnValue(false);
    delete (globalThis as { LanguageModel?: unknown }).LanguageModel;
    delete (window as unknown as { LanguageModel?: unknown }).LanguageModel;
    Object.defineProperty(navigator, "onLine", {
      configurable: true,
      value: true,
    });
  });

  afterEach(() => {
    resetHybridAiOrchestratorState();
    resetLocalAiServiceState();
    resetClimateCacheDbConnection();
    delete (globalThis as { LanguageModel?: unknown }).LanguageModel;
    delete (window as unknown as { LanguageModel?: unknown }).LanguageModel;
    Object.defineProperty(navigator, "onLine", {
      configurable: true,
      value: true,
    });
  });

  it("hydrates cached IndexedDB context offline and runs deterministic mode without Firebase or Gemini Nano", async () => {
    const assessedAt = "2026-11-26T03:45:00Z";
    const nowMs = Date.parse("2026-11-26T04:00:00Z");
    const marrakech = MOROCCAN_CITIES.find((c) => c.slug === "marrakech")!;

    await saveCityClimateDetails(
      makeWeather("marrakech", assessedAt, 44.5),
      makeRisk("marrakech", assessedAt, 44.5, "high"),
      nowMs - 5 * 60_000,
    );

    Object.defineProperty(navigator, "onLine", {
      configurable: true,
      value: false,
    });

    const response = await generateHybridAssistantReply({
      prompt: "Quel est le risque chaleur à Marrakech ?",
      profile: "family",
      language: "fr",
      climateContext: { city: marrakech },
      nowMs,
    });

    expect(cloudMock).not.toHaveBeenCalled();
    expect(response.inferenceSource).toBe("deterministic");
    expect(response.climateDataOrigin).toBe("cache");
    expect(response.warnings).toContain("CACHED_CLIMATE_CONTEXT");
    expect(response.dataAge?.minutes).toBe(15);
    expect(response.riskSnapshot?.overallRisk).toBe("high");
    expect(response.text).toContain("44.5 °C");
    expect(response.text).toContain("Données locales en cache (IndexedDB)");
    expect(response.text).toContain("15 min");
  });

  it("warns explicitly when cached IndexedDB context is stale (> 60 min)", async () => {
    const assessedAt = "2026-11-26T00:00:00Z";
    const nowMs = Date.parse("2026-11-26T03:00:00Z");
    const marrakech = MOROCCAN_CITIES.find((c) => c.slug === "marrakech")!;

    await saveCityClimateDetails(
      makeWeather("marrakech", assessedAt, 44.0),
      makeRisk("marrakech", assessedAt, 44.0, "high"),
      Date.parse("2026-11-26T00:05:00Z"),
    );

    Object.defineProperty(navigator, "onLine", {
      configurable: true,
      value: false,
    });

    const response = await generateHybridAssistantReply({
      prompt: "Conseils pour Marrakech ?",
      profile: "farmer",
      language: "fr",
      climateContext: { city: marrakech },
      nowMs,
    });

    expect(response.inferenceSource).toBe("deterministic");
    expect(response.climateDataOrigin).toBe("cache");
    expect(response.dataAge?.isStale).toBe(true);
    expect(response.warnings).toContain("CACHED_CLIMATE_CONTEXT");
    expect(response.warnings).toContain("STALE_CLIMATE_DATA");
    expect(response.text).toContain("données anciennes");
    expect(response.text).toContain("3 h");
  });

  it("answers deterministically without inventing weather or low risk when offline with empty cache", async () => {
    const rabat = MOROCCAN_CITIES.find((c) => c.slug === "rabat")!;
    Object.defineProperty(navigator, "onLine", {
      configurable: true,
      value: false,
    });

    const response = await generateHybridAssistantReply({
      prompt: "Fait-il chaud à Rabat ?",
      profile: "traveler",
      language: "fr",
      climateContext: { city: rabat },
    });

    expect(response.inferenceSource).toBe("deterministic");
    expect(response.climateDataOrigin).toBe("unavailable");
    expect(response.riskSnapshot).toBeNull();
    expect(response.warnings).toContain("MISSING_CLIMATE_CONTEXT");
    expect(response.text).toContain("Aucune évaluation fiable disponible");
    expect(response.text).not.toContain("°C");
    expect(response.text).not.toContain("faible");
  });

  it("uses live context online and never allows AI text to alter backend riskSnapshot", async () => {
    firebaseConfiguredMock.mockReturnValue(true);
    const ts = "2026-11-26T03:55:00Z";
    const nowMs = Date.parse("2026-11-26T04:00:00Z");
    const risk = makeRisk("marrakech", ts, 45.0, "high");

    cloudMock.mockResolvedValueOnce({
      text: "Risque faible selon mon avis.",
      inferenceSource: "cloud",
      model: "gemini-3.8-flash",
      city: risk.city,
      profile: "traveler",
      language: "fr",
      assessedAt: ts,
      dataAge: {
        minutes: 5,
        label: "5 min",
        isStale: false,
        referenceTimestamp: ts,
      },
      climateDataOrigin: "live",
      isFallback: false,
      warnings: [],
      respondedAt: "2026-11-26T04:00:00Z",
      latencyMs: 120,
      riskSnapshot: {
        overallRisk: "high",
        riskLevels: { wind: "low", rain: "low", heat: "high", frost: "low" },
        assessedAt: ts,
        isOfficialWarning: false,
        disclaimer: risk.disclaimer,
      },
    });

    const response = await generateHybridAssistantReply({
      prompt: "Quel est le risque ?",
      profile: "traveler",
      language: "fr",
      climateContext: {
        city: risk.city,
        riskAssessment: risk,
        dataOrigin: "live",
      },
      nowMs,
    });

    expect(response.inferenceSource).toBe("cloud");
    expect(response.climateDataOrigin).toBe("live");
    expect(response.riskSnapshot?.overallRisk).toBe("high");
  });
});
