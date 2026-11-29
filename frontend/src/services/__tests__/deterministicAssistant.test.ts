import { describe, expect, it } from "vitest";
import type { ClimateContext } from "../../types/ai";
import type { CityRiskResponse, RiskLevel } from "../../types/climate";
import {
  DETERMINISTIC_MODEL_ID,
  generateDeterministicSafetyReply,
} from "../deterministicAssistant";

function makeRiskAssessment(levels: {
  wind?: RiskLevel;
  rain?: RiskLevel;
  heat?: RiskLevel;
  frost?: RiskLevel;
  assessedAt?: string;
}): CityRiskResponse {
  const windLevel = levels.wind ?? "low";
  const rainLevel = levels.rain ?? "low";
  const heatLevel = levels.heat ?? "low";
  const frostLevel = levels.frost ?? "low";
  const assessedAt = levels.assessedAt ?? "2026-11-26T02:00:00Z";

  const order: Record<RiskLevel, number> = { low: 0, moderate: 1, high: 2 };
  const allLevels: RiskLevel[] = [windLevel, rainLevel, heatLevel, frostLevel];
  const overall = allLevels.reduce<RiskLevel>(
    (acc, cur) => (order[cur] > order[acc] ? cur : acc),
    "low",
  );

  const windVal = windLevel === "high" ? 78 : windLevel === "moderate" ? 56 : 14;
  const rainVal = rainLevel === "high" ? 55 : rainLevel === "moderate" ? 26 : 0;
  const tempVal =
    heatLevel === "high"
      ? 44.5
      : heatLevel === "moderate"
        ? 39.5
        : frostLevel === "high"
          ? -1.5
          : frostLevel === "moderate"
            ? 1.0
            : 21.0;

  return {
    city: {
      slug: "tangier",
      name: "Tangier",
      region: "Tanger-Tétouan-Al Hoceïma",
      latitude: 35.7595,
      longitude: -5.834,
    },
    overall_risk: overall,
    weather_summary: {
      temperature_c: tempVal,
      apparent_temperature_c: tempVal,
      precipitation_mm: rainVal,
      wind_speed_kmh: windVal,
      relative_humidity_percent: 62,
      weather_code: rainVal > 0 ? 63 : 1,
      condition: rainVal > 0 ? "Moderate rain" : "Mainly clear",
      observed_at: "2026-11-26T02:00",
    },
    risks: [
      {
        risk_type: "wind",
        risk_level: windLevel,
        measured_value: windVal,
        unit: "km/h",
        thresholds: { direction: "upper", moderate: 50, high: 70 },
        explanation: `Wind speed is ${windVal} km/h.`,
        timestamp: assessedAt,
      },
      {
        risk_type: "rain",
        risk_level: rainLevel,
        measured_value: rainVal,
        unit: "mm",
        thresholds: { direction: "upper", moderate: 20, high: 50 },
        explanation: `Precipitation is ${rainVal} mm.`,
        timestamp: assessedAt,
      },
      {
        risk_type: "heat",
        risk_level: heatLevel,
        measured_value: tempVal,
        unit: "°C",
        thresholds: { direction: "upper", moderate: 38, high: 43 },
        explanation: `Air temperature is ${tempVal} °C.`,
        timestamp: assessedAt,
      },
      {
        risk_type: "frost",
        risk_level: frostLevel,
        measured_value: tempVal,
        unit: "°C",
        thresholds: { direction: "lower", moderate: 2, high: 0 },
        explanation: `Air temperature is ${tempVal} °C.`,
        timestamp: assessedAt,
      },
    ],
    assessed_at: assessedAt,
    source: "open-meteo",
    is_mock: false,
    is_official_warning: false,
    disclaimer:
      "Experimental prototype thresholds, not official Moroccan warning thresholds.",
  };
}

describe("deterministicAssistant", () => {
  it("handles all four risk categories accurately without inventing numbers", () => {
    const nowMs = Date.parse("2026-11-26T02:10:00Z");

    const windResp = generateDeterministicSafetyReply({
      climateContext: { riskAssessment: makeRiskAssessment({ wind: "high" }) },
      profile: "traveler",
      nowMs,
    });
    expect(windResp.text).toContain("78 km/h");
    expect(windResp.text.toLowerCase()).toContain("déplacements exposés");
    expect(windResp.text.toLowerCase()).toContain("sécurisez les objets légers");

    const rainResp = generateDeterministicSafetyReply({
      climateContext: { riskAssessment: makeRiskAssessment({ rain: "high" }) },
      profile: "traveler",
      nowMs,
    });
    expect(rainResp.text).toContain("55 mm");
    expect(rainResp.text.toLowerCase()).toContain("zones inondables");
    expect(rainResp.text.toLowerCase()).toContain("routes submergées");

    const heatResp = generateDeterministicSafetyReply({
      climateContext: { riskAssessment: makeRiskAssessment({ heat: "high" }) },
      profile: "family",
      nowMs,
    });
    expect(heatResp.text).toContain("44.5 °C");
    expect(heatResp.text.toLowerCase()).toContain("hydratez-vous");
    expect(heatResp.text.toLowerCase()).toContain("ombre");

    const frostResp = generateDeterministicSafetyReply({
      climateContext: { riskAssessment: makeRiskAssessment({ frost: "high" }) },
      profile: "farmer",
      nowMs,
    });
    expect(frostResp.text).toContain("-1.5 °C");
    expect(frostResp.text.toLowerCase()).toContain("protégez les cultures");
    expect(frostResp.text.toLowerCase()).toContain("bétail");
  });

  it("adapts recommendations across traveler, family, and farmer profiles", () => {
    const context: ClimateContext = {
      riskAssessment: makeRiskAssessment({ wind: "high", rain: "moderate" }),
    };
    const nowMs = Date.parse("2026-11-26T02:05:00Z");

    const traveler = generateDeterministicSafetyReply({
      climateContext: context,
      profile: "traveler",
      nowMs,
    });
    const family = generateDeterministicSafetyReply({
      climateContext: context,
      profile: "family",
      nowMs,
    });
    const farmer = generateDeterministicSafetyReply({
      climateContext: context,
      profile: "farmer",
      nowMs,
    });

    expect(traveler.profile).toBe("traveler");
    expect(traveler.text).toContain("Conseil voyageur");
    expect(family.profile).toBe("family");
    expect(family.text).toContain("Conseil famille");
    expect(farmer.profile).toBe("farmer");
    expect(farmer.text).toContain("Conseil agriculteur");
    expect(traveler.text).not.toEqual(family.text);
    expect(family.text).not.toEqual(farmer.text);
  });

  it("reports missing climate data explicitly without fabricating metrics or risk levels", () => {
    const resp = generateDeterministicSafetyReply({
      prompt: "Quel est le risque aujourd'hui ?",
      profile: "family",
      climateContext: null,
    });

    expect(resp.inferenceSource).toBe("deterministic");
    expect(resp.model).toBe(DETERMINISTIC_MODEL_ID);
    expect(resp.city).toBeNull();
    expect(resp.assessedAt).toBeNull();
    expect(resp.dataAge).toBeNull();
    expect(resp.riskSnapshot).toBeNull();
    expect(resp.isFallback).toBe(true);
    expect(resp.warnings).toContain("MISSING_CLIMATE_CONTEXT");
    expect(resp.text).toContain("Aucune évaluation fiable disponible");
    expect(resp.text).not.toContain("°C");
    expect(resp.text).not.toContain("km/h");
  });

  it("detects and warns when cached climate data is stale", () => {
    const assessedAt = "2026-11-25T20:00:00Z";
    const nowMs = Date.parse("2026-11-26T02:00:00Z"); // 6 hours old

    const resp = generateDeterministicSafetyReply({
      climateContext: {
        riskAssessment: makeRiskAssessment({ heat: "moderate", assessedAt }),
      },
      profile: "farmer",
      nowMs,
    });

    expect(resp.dataAge).not.toBeNull();
    expect(resp.dataAge?.minutes).toBe(360);
    expect(resp.dataAge?.isStale).toBe(true);
    expect(resp.warnings).toContain("STALE_CLIMATE_DATA");
    expect(resp.text).toContain("données anciennes");
    expect(resp.text).toContain("6 h");
  });

  it("returns complete structured metadata including disclaimer and RiskSnapshot", () => {
    const assessedAt = "2026-11-26T02:00:00Z";
    const nowMs = Date.parse("2026-11-26T02:15:00Z");

    const resp = generateDeterministicSafetyReply({
      climateContext: {
        riskAssessment: makeRiskAssessment({ wind: "moderate", assessedAt }),
      },
      profile: "traveler",
      isFallback: true,
      fallbackReason: "cloud:NETWORK_ERROR -> local:local-api-missing",
      nowMs,
    });

    expect(resp.inferenceSource).toBe("deterministic");
    expect(resp.city?.slug).toBe("tangier");
    expect(resp.assessedAt).toBe(assessedAt);
    expect(resp.dataAge?.minutes).toBe(15);
    expect(resp.dataAge?.isStale).toBe(false);
    expect(resp.isFallback).toBe(true);
    expect(resp.fallbackReason).toBe("cloud:NETWORK_ERROR -> local:local-api-missing");
    expect(resp.riskSnapshot?.overallRisk).toBe("moderate");
    expect(resp.riskSnapshot?.isOfficialWarning).toBe(false);
    expect(resp.text).toContain("seuils expérimentaux");
  });
});
