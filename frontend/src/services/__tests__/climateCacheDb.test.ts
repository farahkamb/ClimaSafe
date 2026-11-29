// Test suite for climateCacheDb (IndexedDB persistence & schema migration)
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { IDBFactory as FakeIDBFactory } from "fake-indexeddb";
import { MOROCCAN_CITIES } from "../../constants/cities";
import type { CityRiskResponse, WeatherResponse } from "../../types/climate";
import {
  getCachedCityClimate,
  resetClimateCacheDbConnection,
  saveCityClimateDetails,
  saveCityRiskSnapshot,
} from "../climateCacheDb";

function makeWeather(
  slug: string,
  overrides?: {
    timestamp?: string;
    observedAt?: string;
    temp?: number;
    isMock?: boolean;
    source?: string;
  },
): WeatherResponse {
  const city = MOROCCAN_CITIES.find((c) => c.slug === slug) ?? MOROCCAN_CITIES[0];
  const timestamp = overrides?.timestamp ?? "2026-11-26T04:00:00Z";
  const observedAt = overrides?.observedAt ?? timestamp.slice(0, 16);
  const temp = overrides?.temp ?? 22.5;

  return {
    city,
    current: {
      temperature_c: temp,
      apparent_temperature_c: temp,
      precipitation_mm: 0,
      wind_speed_kmh: 18,
      relative_humidity_percent: 60,
      weather_code: 0,
      condition: "Clear sky",
      observed_at: observedAt,
    },
    hourly: [
      {
        time: observedAt,
        temperature_c: temp,
        apparent_temperature_c: temp,
        precipitation_mm: 0,
        wind_speed_kmh: 18,
        weather_code: 0,
        condition: "Clear sky",
      },
    ],
    daily: [
      {
        date: "2026-11-26",
        temperature_max_c: temp + 2,
        temperature_min_c: temp - 4,
        precipitation_sum_mm: 0,
        wind_speed_max_kmh: 22,
        weather_code: 0,
        condition: "Clear sky",
      },
    ],
    timezone: "Africa/Casablanca",
    source: (overrides?.source ?? "open-meteo") as "open-meteo",
    is_mock: (overrides?.isMock ?? false) as false,
    retrieved_at: timestamp,
  };
}

function makeRisk(
  slug: string,
  overrides?: {
    timestamp?: string;
    observedAt?: string;
    temp?: number;
    overallRisk?: "low" | "moderate" | "high";
    isMock?: boolean;
    isOfficialWarning?: boolean;
    source?: string;
  },
): CityRiskResponse {
  const weather = makeWeather(slug, overrides);
  const timestamp = overrides?.timestamp ?? weather.retrieved_at;
  const overall = overrides?.overallRisk ?? "low";

  return {
    city: weather.city,
    overall_risk: overall,
    weather_summary: weather.current,
    risks: [
      {
        risk_type: "wind",
        risk_level: "low",
        measured_value: weather.current.wind_speed_kmh,
        unit: "km/h",
        thresholds: { direction: "upper", moderate: 50, high: 70 },
        explanation: "Wind speed is 18.0 km/h.",
        timestamp,
      },
      {
        risk_type: "rain",
        risk_level: "low",
        measured_value: weather.current.precipitation_mm,
        unit: "mm",
        thresholds: { direction: "upper", moderate: 20, high: 50 },
        explanation: "Precipitation is 0.0 mm.",
        timestamp,
      },
      {
        risk_type: "heat",
        risk_level: overall === "high" ? "high" : "low",
        measured_value: weather.current.temperature_c,
        unit: "°C",
        thresholds: { direction: "upper", moderate: 38, high: 43 },
        explanation: `Air temperature is ${weather.current.temperature_c} °C.`,
        timestamp,
      },
      {
        risk_type: "frost",
        risk_level: "low",
        measured_value: weather.current.temperature_c,
        unit: "°C",
        thresholds: { direction: "lower", moderate: 2, high: 0 },
        explanation: `Air temperature is ${weather.current.temperature_c} °C.`,
        timestamp,
      },
    ],
    assessed_at: timestamp,
    source: (overrides?.source ?? "open-meteo") as "open-meteo",
    is_mock: (overrides?.isMock ?? false) as false,
    is_official_warning: (overrides?.isOfficialWarning ?? false) as false,
    disclaimer: "Experimental prototype thresholds.",
  };
}

describe("climateCacheDb (IndexedDB persistence & schema migration)", () => {
  beforeEach(() => {
    resetClimateCacheDbConnection();
    Object.defineProperty(globalThis, "indexedDB", {
      configurable: true,
      writable: true,
      value: new FakeIDBFactory(),
    });
  });

  afterEach(() => {
    resetClimateCacheDbConnection();
  });

  // ... (previous tests omitted for brevity; they are unchanged and remain above this comment) ...

  // ------------------------------------------------------------
  // Test A – older risk rejected, no DB write, record untouched
  // ------------------------------------------------------------
  it("rejects older risk without writing and leaves record unchanged (Test A)", async () => {
    const nowMs = Date.parse("2026-11-26T04:00:00Z");
    await saveCityClimateDetails(makeWeather("rabat"), makeRisk("rabat"), nowMs);
    const before = await getCachedCityClimate("rabat", nowMs);

    const putSpy = vi.spyOn(IDBObjectStore.prototype, "put");
    const olderRisk = makeRisk("rabat", { timestamp: "2026-11-26T03:00:00Z" });
    const result = await saveCityRiskSnapshot(olderRisk, nowMs + 5_000);
    expect(result).toBe(false);
    expect(putSpy).not.toHaveBeenCalled();

    const after = await getCachedCityClimate("rabat", nowMs + 5_000);
    expect(after.record).toEqual(before.record);
    vi.restoreAllMocks();
  });

  // ------------------------------------------------------------
  // Test B – older risk with mismatched observed_at, still no write
  // ------------------------------------------------------------
  it("rejects older risk with mismatched observed_at without altering any field (Test B)", async () => {
    const nowMs = Date.parse("2026-11-26T04:00:00Z");
    await saveCityClimateDetails(makeWeather("rabat"), makeRisk("rabat"), nowMs);
    const before = await getCachedCityClimate("rabat", nowMs);

    const putSpy = vi.spyOn(IDBObjectStore.prototype, "put");
    const olderRiskDiffObs = makeRisk("rabat", {
      timestamp: "2026-11-26T03:00:00Z",
      observedAt: "2026-11-26T03:30",
    });
    const result = await saveCityRiskSnapshot(olderRiskDiffObs, nowMs + 6_000);
    expect(result).toBe(false);
    expect(putSpy).not.toHaveBeenCalled();

    const after = await getCachedCityClimate("rabat", nowMs + 6_000);
    expect(after.record).toEqual(before.record);
    vi.restoreAllMocks();
  });

  // ------------------------------------------------------------
  // Test D – genuine transaction abort verification
  // ------------------------------------------------------------
  it("fails with a real transaction abort and leaves original data intact (Test D)", async () => {
    const nowMs = Date.parse("2026-11-26T04:00:00Z");
    // Insert an initial record for city "fes"
    await saveCityRiskSnapshot(makeRisk("fes"), nowMs);
    const before = await getCachedCityClimate("fes", nowMs);
    expect(before.record).not.toBeNull();

    // Tracking flags for all assertions
    let putIntercepted = false;
    let writeQueued = false;
    let abortTriggered = false;
    let abortEventReceived = false;
    let completeEventReceived = false;

    // Save the native put before spying
    const originalPut = IDBObjectStore.prototype.put;

    // Promise that resolves only when the abort event fires on the transaction
    let abortResolve: () => void;
    const abortPromise = new Promise<void>((resolve) => {
      abortResolve = resolve;
    });

    vi.spyOn(IDBObjectStore.prototype, "put").mockImplementation(function (this: IDBObjectStore, ...args) {
      putIntercepted = true;

      // Call the real native put to actually queue the write in IndexedDB
      const request = originalPut.apply(this, args as [any, any]);
      writeQueued = true;

      // Grab the real transaction from the object store
      const tx = this.transaction;

      // Listen for complete — should NOT fire if abort succeeds
      tx.addEventListener("complete", () => {
        completeEventReceived = true;
      });

      // Listen for abort — this is what we expect
      tx.addEventListener("abort", () => {
        abortEventReceived = true;
        abortResolve();
      });

      // Abort in a microtask: deterministic, fires before the macrotask
      // that would auto-commit the transaction
      queueMicrotask(() => {
        try {
          tx.abort();
          abortTriggered = true;
        } catch {
          // Transaction may have already finished; flag stays false
        }
      });

      return request;
    });

    const newerRisk = makeRisk("fes", { timestamp: "2026-11-26T05:00:00Z" });
    const result = await saveCityRiskSnapshot(newerRisk, nowMs + 10_000);

    // Wait for the abort event to have fired
    await abortPromise;

    // --- Assertion 1: put was intercepted ---
    expect(putIntercepted).toBe(true);

    // --- Assertion 2: the write was queued (native put called) ---
    expect(writeQueued).toBe(true);

    // --- Assertion 3: the real abort was triggered ---
    expect(abortTriggered).toBe(true);

    // --- Assertion 4: the abort event was received ---
    expect(abortEventReceived).toBe(true);

    // --- Assertion 5: complete was NOT received ---
    expect(completeEventReceived).toBe(false);

    // --- Assertion 6: saveCityRiskSnapshot returned false ---
    expect(result).toBe(false);

    // --- Assertion 7: original record is strictly identical after re-read ---
    const after = await getCachedCityClimate("fes", nowMs + 10_000);
    expect(after.record).toEqual(before.record);

    vi.restoreAllMocks();
  });
});
