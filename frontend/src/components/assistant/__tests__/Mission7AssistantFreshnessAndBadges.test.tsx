import { describe, expect, it } from "vitest";
import { render, screen, within } from "@testing-library/react";
import {
  AssistantMessageCard,
  getSourceBadgeMeta,
  type AssistantChatMessage,
} from "../AssistantMessageCard";
import { computeCombinedClimateDataAge } from "../../../services/weatherFreshness";
import type { HybridAIResponse, InferenceSource } from "../../../types/ai";
import type { CityMetadata, CityRiskResponse, WeatherResponse } from "../../../types/climate";
import { MOROCCAN_CITIES } from "../../../constants/cities";

const RABAT: CityMetadata = MOROCCAN_CITIES.find((c) => c.slug === "rabat")!;

function makeBaseAssistantResponse(
  overrides?: Partial<HybridAIResponse>,
): HybridAIResponse {
  return {
    text: "Explications de sécurité pour Rabat.",
    inferenceSource: "cloud",
    model: "gemini-3.8-flash",
    city: RABAT,
    profile: "traveler",
    language: "fr",
    assessedAt: new Date().toISOString(),
    dataAge: {
      minutes: 5,
      label: "5 min",
      isStale: false,
      referenceTimestamp: new Date().toISOString(),
    },
    climateDataOrigin: "live",
    isFallback: false,
    warnings: [],
    respondedAt: new Date().toISOString(),
    latencyMs: 340,
    riskSnapshot: {
      overallRisk: "moderate",
      riskLevels: { wind: "moderate" },
      assessedAt: new Date().toISOString(),
      isOfficialWarning: false,
      disclaimer: "Seuils expérimentaux",
    },
    ...overrides,
  };
}

function makeMessage(
  response?: HybridAIResponse,
  overrides?: Partial<AssistantChatMessage>,
): AssistantChatMessage {
  return {
    id: "test-msg-1",
    role: "assistant",
    text: response?.text ?? "Message assistant",
    createdAt: new Date().toISOString(),
    profile: "traveler",
    cityName: "Rabat",
    response,
    ...overrides,
  };
}

describe("Mission 7 — A. Tests des badges de source (Source Badges)", () => {
  it("displays Cloud AI badge when inferenceSource is cloud", () => {
    const resp = makeBaseAssistantResponse({ inferenceSource: "cloud" });
    const { unmount } = render(
      <AssistantMessageCard message={makeMessage(resp)} language="fr" />,
    );
    expect(screen.getByText("Gemini Cloud")).toBeTruthy();
    expect(screen.queryByText("Gemini Nano (Local)")).toBeNull();
    expect(screen.queryByText("Mode secours déterministe")).toBeNull();
    unmount();

    // In English
    render(
      <AssistantMessageCard message={makeMessage(resp)} language="en" />,
    );
    expect(screen.getByText("Cloud AI")).toBeTruthy();
    expect(screen.queryByText("Local AI")).toBeNull();
    expect(screen.queryByText("Deterministic Mode")).toBeNull();
  });

  it("displays Local AI badge when inferenceSource is local and never deterministic badge", () => {
    const resp = makeBaseAssistantResponse({
      inferenceSource: "local",
      model: "gemini-nano",
      isFallback: true,
      fallbackReason: "cloud:NETWORK_ERROR -> local",
    });
    const { unmount } = render(
      <AssistantMessageCard message={makeMessage(resp)} language="fr" />,
    );
    expect(screen.getByText("Gemini Nano (Local)")).toBeTruthy();
    expect(screen.getByText("Repli local")).toBeTruthy();
    expect(screen.queryByText("Mode secours déterministe")).toBeNull();
    unmount();

    // In English
    render(
      <AssistantMessageCard message={makeMessage(resp)} language="en" />,
    );
    expect(screen.getByText("Local AI")).toBeTruthy();
    expect(screen.getByText("Local fallback")).toBeTruthy();
    expect(screen.queryByText("Deterministic Mode")).toBeNull();
  });

  it("displays Deterministic badge when inferenceSource is deterministic and never Local/Cloud AI", () => {
    const resp = makeBaseAssistantResponse({
      inferenceSource: "deterministic",
      model: "climasafe-deterministic-safety-v1",
      isFallback: true,
      fallbackReason: "cloud:TIMEOUT -> deterministic",
    });
    const { unmount } = render(
      <AssistantMessageCard message={makeMessage(resp)} language="fr" />,
    );
    expect(screen.getByText("Mode secours déterministe")).toBeTruthy();
    expect(screen.queryByText("Gemini Cloud")).toBeNull();
    expect(screen.queryByText("Gemini Nano (Local)")).toBeNull();
    // Explains deterministic rules and available data
    expect(
      screen.getByText(/règles et des informations disponibles pour fournir une réponse de secours/i),
    ).toBeTruthy();
    unmount();

    // In English
    render(
      <AssistantMessageCard message={makeMessage(resp)} language="en" />,
    );
    expect(screen.getByText("Deterministic Mode")).toBeTruthy();
    expect(screen.queryByText("Cloud AI")).toBeNull();
    expect(screen.queryByText("Local AI")).toBeNull();
    expect(
      screen.getByText(/rules and available data to provide a fallback response/i),
    ).toBeTruthy();
  });

  it("does not produce a misleading badge when source is unknown or undefined", () => {
    const unknownResp = makeBaseAssistantResponse({
      inferenceSource: "quantum-ai" as unknown as InferenceSource,
    });
    const { unmount } = render(
      <AssistantMessageCard message={makeMessage(unknownResp)} language="fr" />,
    );
    expect(screen.getByText("Source non déterminée")).toBeTruthy();
    expect(screen.queryByText("Gemini Cloud")).toBeNull();
    expect(screen.queryByText("Gemini Nano (Local)")).toBeNull();
    expect(screen.queryByText("Mode secours déterministe")).toBeNull();
    unmount();

    render(
      <AssistantMessageCard message={makeMessage(unknownResp)} language="en" />,
    );
    expect(screen.getByText("Unknown Source")).toBeTruthy();
  });

  it("getSourceBadgeMeta helper strictly distinguishes all sources", () => {
    expect(getSourceBadgeMeta("cloud", "fr").label).toBe("Gemini Cloud");
    expect(getSourceBadgeMeta("cloud", "en").label).toBe("Cloud AI");
    expect(getSourceBadgeMeta("local", "fr").label).toBe("Gemini Nano (Local)");
    expect(getSourceBadgeMeta("local", "en").label).toBe("Local AI");
    expect(getSourceBadgeMeta("deterministic", "fr").label).toBe("Mode secours déterministe");
    expect(getSourceBadgeMeta("deterministic", "en").label).toBe("Deterministic Mode");
    expect(getSourceBadgeMeta(undefined, "fr").label).toBe("Source non déterminée");
    expect(getSourceBadgeMeta(null, "en").label).toBe("Unknown Source");
  });

  it("preserves individual real provenance across historical messages in a thread", () => {
    const msgCloud = makeMessage(
      makeBaseAssistantResponse({ inferenceSource: "cloud", text: "Réponse 1 Cloud" }),
      { id: "msg-1" },
    );
    const msgLocal = makeMessage(
      makeBaseAssistantResponse({
        inferenceSource: "local",
        model: "gemini-nano",
        isFallback: true,
        text: "Réponse 2 Local",
      }),
      { id: "msg-2" },
    );
    const msgDeterministic = makeMessage(
      makeBaseAssistantResponse({
        inferenceSource: "deterministic",
        isFallback: true,
        fallbackReason: "cloud:TIMEOUT -> local:unavailable",
        text: "Réponse 3 Secours après timeout",
      }),
      { id: "msg-3" },
    );

    const { container } = render(
      <div>
        <AssistantMessageCard message={msgCloud} language="fr" />
        <AssistantMessageCard message={msgLocal} language="fr" />
        <AssistantMessageCard message={msgDeterministic} language="fr" />
      </div>,
    );

    const cards = container.querySelectorAll("article[aria-label='Réponse assistant']");
    expect(cards).toHaveLength(3);

    // Card 1: Cloud only
    expect(within(cards[0] as HTMLElement).getByText("Gemini Cloud")).toBeTruthy();
    expect(within(cards[0] as HTMLElement).queryByText("Gemini Nano (Local)")).toBeNull();
    expect(within(cards[0] as HTMLElement).queryByText("Mode secours déterministe")).toBeNull();

    // Card 2: Local only
    expect(within(cards[1] as HTMLElement).getByText("Gemini Nano (Local)")).toBeTruthy();
    expect(within(cards[1] as HTMLElement).queryByText("Gemini Cloud")).toBeNull();
    expect(within(cards[1] as HTMLElement).queryByText("Mode secours déterministe")).toBeNull();

    // Card 3: Deterministic only (even when following a Cloud timeout)
    expect(within(cards[2] as HTMLElement).getByText("Mode secours déterministe")).toBeTruthy();
    expect(within(cards[2] as HTMLElement).queryByText("Gemini Cloud")).toBeNull();
    expect(within(cards[2] as HTMLElement).queryByText("Gemini Nano (Local)")).toBeNull();
  });
});

describe("Mission 7 — B. Tests de fraîcheur (Data Freshness & Relative Age)", () => {
  const nowMs = 1772360000000; // Fixed reference timestamp for deterministic tests

  it("identifies live and recent weather data (< 1 min, just now)", () => {
    const justNowIso = new Date(nowMs - 20_000).toISOString(); // 20s ago
    const freshness = computeCombinedClimateDataAge(
      {
        city: RABAT,
        assessedAt: justNowIso,
        retrievedAt: justNowIso,
        dataOrigin: "live",
      },
      nowMs,
      "fr",
    );
    expect(freshness.status).toBe("live");
    expect(freshness.statusLabel).toBe("Données météo en direct");
    expect(freshness.relativeTimeLabel).toBe("Mis à jour à l'instant");
    expect(freshness.isStale).toBe(false);

    const enFreshness = computeCombinedClimateDataAge(
      {
        city: RABAT,
        assessedAt: justNowIso,
        retrievedAt: justNowIso,
        dataOrigin: "live",
      },
      nowMs,
      "en",
    );
    expect(enFreshness.statusLabel).toBe("Live weather data");
    expect(enFreshness.relativeTimeLabel).toBe("Updated just now");
  });

  it("identifies 5 min ago data in French and English", () => {
    const fiveMinAgoIso = new Date(nowMs - 5 * 60_000).toISOString();
    const freshnessFr = computeCombinedClimateDataAge(
      {
        city: RABAT,
        assessedAt: fiveMinAgoIso,
        retrievedAt: fiveMinAgoIso,
        dataOrigin: "live",
      },
      nowMs,
      "fr",
    );
    expect(freshnessFr.relativeTimeLabel).toBe("Mis à jour il y a 5 min");

    const freshnessEn = computeCombinedClimateDataAge(
      {
        city: RABAT,
        assessedAt: fiveMinAgoIso,
        retrievedAt: fiveMinAgoIso,
        dataOrigin: "live",
      },
      nowMs,
      "en",
    );
    expect(freshnessEn.relativeTimeLabel).toBe("Updated 5 min ago");
  });

  it("identifies 1 hour ago data in French and English", () => {
    const oneHourAgoIso = new Date(nowMs - 60 * 60_000).toISOString();
    const freshnessFr = computeCombinedClimateDataAge(
      {
        city: RABAT,
        assessedAt: oneHourAgoIso,
        retrievedAt: oneHourAgoIso,
        dataOrigin: "cache",
      },
      nowMs,
      "fr",
    );
    expect(freshnessFr.status).toBe("cache");
    expect(freshnessFr.statusLabel).toBe("Données météo en cache");
    expect(freshnessFr.relativeTimeLabel).toBe("Mis à jour il y a 1 h");

    const freshnessEn = computeCombinedClimateDataAge(
      {
        city: RABAT,
        assessedAt: oneHourAgoIso,
        retrievedAt: oneHourAgoIso,
        dataOrigin: "cache",
      },
      nowMs,
      "en",
    );
    expect(freshnessEn.statusLabel).toBe("Cached weather data");
    expect(freshnessEn.relativeTimeLabel).toBe("Updated 1 hour ago");
  });

  it("identifies outdated / stale data (> 60 min) with appropriate label and warning", () => {
    const fourHoursAgoIso = new Date(nowMs - 240 * 60_000).toISOString();
    const freshness = computeCombinedClimateDataAge(
      {
        city: RABAT,
        assessedAt: fourHoursAgoIso,
        retrievedAt: fourHoursAgoIso,
        dataOrigin: "live",
      },
      nowMs,
      "fr",
    );
    expect(freshness.status).toBe("outdated");
    expect(freshness.statusLabel).toBe("Données météo anciennes");
    expect(freshness.isStale).toBe(true);
    expect(freshness.relativeTimeLabel).toBe("Mis à jour il y a 4 h");

    const enFreshness = computeCombinedClimateDataAge(
      {
        city: RABAT,
        assessedAt: fourHoursAgoIso,
        retrievedAt: fourHoursAgoIso,
        dataOrigin: "live",
      },
      nowMs,
      "en",
    );
    expect(enFreshness.statusLabel).toBe("Outdated weather data");
    expect(enFreshness.relativeTimeLabel).toBe("Updated 4 hours ago");
  });

  it("returns unavailable when timestamp is missing", () => {
    const freshness = computeCombinedClimateDataAge(
      {
        city: RABAT,
        assessedAt: null,
        retrievedAt: null,
        dataOrigin: "unavailable",
      },
      nowMs,
      "fr",
    );
    expect(freshness.status).toBe("unavailable");
    expect(freshness.statusLabel).toBe("Âge des données indisponible");
    expect(freshness.relativeTimeLabel).toBe("Âge des données indisponible");
    expect(freshness.hasValidTimestamp).toBe(false);

    const enFreshness = computeCombinedClimateDataAge(
      {
        city: RABAT,
        assessedAt: null,
        retrievedAt: null,
        dataOrigin: "unavailable",
      },
      nowMs,
      "en",
    );
    expect(enFreshness.statusLabel).toBe("Data age unavailable");
    expect(enFreshness.relativeTimeLabel).toBe("Data age unavailable");
  });

  it("returns unavailable when timestamp is invalid without crashing or fabricating an age", () => {
    const freshness = computeCombinedClimateDataAge(
      {
        city: RABAT,
        assessedAt: "not-a-real-date",
        retrievedAt: "invalid-iso",
      },
      nowMs,
      "fr",
    );
    expect(freshness.status).toBe("unavailable");
    expect(freshness.statusLabel).toBe("Âge des données indisponible");
    expect(freshness.hasValidTimestamp).toBe(false);
    expect(freshness.minutes).toBeNull();
  });

  it("respects combined freshness rule: accounts for the older component when weather and risk have different dates", () => {
    const recentRiskIso = new Date(nowMs - 10 * 60_000).toISOString(); // 10 min ago
    const olderWeatherIso = new Date(nowMs - 120 * 60_000).toISOString(); // 2 hours ago (older!)

    const dummyWeather = {
      city: RABAT,
      retrieved_at: olderWeatherIso,
      current: { observed_at: olderWeatherIso },
    } as unknown as WeatherResponse;

    const dummyRisk = {
      city: RABAT,
      assessed_at: recentRiskIso,
      overall_risk: "low",
    } as unknown as CityRiskResponse;

    const freshness = computeCombinedClimateDataAge(
      {
        city: RABAT,
        weather: dummyWeather,
        riskAssessment: dummyRisk,
        assessedAt: recentRiskIso,
        retrievedAt: olderWeatherIso,
        dataOrigin: "live",
      },
      nowMs,
      "fr",
    );

    // Because both are present and needed, the older component (weather: 2 hours ago) governs!
    expect(freshness.minutes).toBe(120);
    expect(freshness.referenceTimestamp).toBe(olderWeatherIso);
    expect(freshness.isStale).toBe(true);
    expect(freshness.status).toBe("outdated");
    expect(freshness.relativeTimeLabel).toBe("Mis à jour il y a 2 h");
  });

  it("never masks stale warning behind a low risk badge in AssistantMessageCard", () => {
    const oldTimestamp = new Date(Date.now() - 3 * 3600_000).toISOString();
    const staleResp = makeBaseAssistantResponse({
      assessedAt: oldTimestamp,
      riskSnapshot: {
        overallRisk: "low", // Low risk, but stale data!
        riskLevels: {},
        assessedAt: oldTimestamp,
        isOfficialWarning: false,
        disclaimer: "Seuils expérimentaux",
      },
      dataAge: {
        minutes: 180,
        label: "3 h",
        isStale: true,
        referenceTimestamp: oldTimestamp,
      },
    });

    render(<AssistantMessageCard message={makeMessage(staleResp)} language="fr" />);

    // Low risk badge is visible
    expect(screen.getByText("Low Risk")).toBeTruthy();
    // Stale warning alert is ALSO clearly visible and not hidden
    expect(screen.getByText(/Attention : données anciennes/i)).toBeTruthy();
    expect(screen.getByText("Données météo anciennes")).toBeTruthy();
  });
});

describe("Mission 7 — C. Tests de la bannière Gemini et messages de secours", () => {
  it("renders the fallback explanation in AssistantMessageCard when cloud failure occurs", () => {
    const fallbackResp = makeBaseAssistantResponse({
      inferenceSource: "deterministic",
      isFallback: true,
      fallbackReason: "cloud:SERVER_ERROR(503) -> deterministic",
    });

    const { unmount } = render(
      <AssistantMessageCard message={makeMessage(fallbackResp)} language="fr" />,
    );

    expect(
      screen.getByText("Gemini Cloud est temporairement indisponible. ClimaSafe continue avec son mode de secours."),
    ).toBeTruthy();
    unmount();

    // In English
    render(
      <AssistantMessageCard message={makeMessage(fallbackResp)} language="en" />,
    );
    expect(
      screen.getByText("Gemini Cloud is temporarily unavailable. ClimaSafe is continuing in fallback mode."),
    ).toBeTruthy();
  });

  it("does not render the fallback alert for a successful Gemini Cloud response", () => {
    const cloudResp = makeBaseAssistantResponse({
      inferenceSource: "cloud",
      isFallback: false,
      fallbackReason: undefined,
    });

    render(<AssistantMessageCard message={makeMessage(cloudResp)} language="fr" />);

    expect(
      screen.queryByText("Gemini Cloud est temporairement indisponible. ClimaSafe continue avec son mode de secours."),
    ).toBeNull();
  });

  it("does not render the fallback alert when response is not linked to cloud failure", () => {
    const nonCloudFallback = makeBaseAssistantResponse({
      inferenceSource: "deterministic",
      isFallback: false,
      fallbackReason: undefined,
    });

    render(<AssistantMessageCard message={makeMessage(nonCloudFallback)} language="fr" />);

    expect(
      screen.queryByText("Gemini Cloud est temporairement indisponible. ClimaSafe continue avec son mode de secours."),
    ).toBeNull();
  });

  it("does not display duplicate fallback alerts in a single message card", () => {
    const fallbackResp = makeBaseAssistantResponse({
      inferenceSource: "deterministic",
      isFallback: true,
      fallbackReason: "cloud:SERVER_ERROR(503) -> deterministic",
    });

    render(<AssistantMessageCard message={makeMessage(fallbackResp)} language="fr" />);

    const matchingAlerts = screen.getAllByText(
      "Gemini Cloud est temporairement indisponible. ClimaSafe continue avec son mode de secours.",
    );
    expect(matchingAlerts).toHaveLength(1);
  });

  it("never presents deterministic fallback as local AI", () => {
    const deterministicResp = makeBaseAssistantResponse({
      inferenceSource: "deterministic",
      isFallback: true,
      fallbackReason: "cloud:NETWORK_ERROR -> deterministic",
    });

    render(<AssistantMessageCard message={makeMessage(deterministicResp)} language="fr" />);

    expect(screen.getByText("Mode secours déterministe")).toBeTruthy();
    expect(screen.queryByText("Gemini Nano (Local)")).toBeNull();
    expect(screen.queryByText("IA locale")).toBeNull();
    expect(screen.queryByText("Local AI")).toBeNull();
  });
});

describe("Mission 7 — D. Tests de non-régression", () => {
  it("preserves risk assessment without modification when badges are rendered", () => {
    const highRiskResp = makeBaseAssistantResponse({
      inferenceSource: "cloud",
      riskSnapshot: {
        overallRisk: "high",
        riskLevels: { heat: "high" },
        assessedAt: new Date().toISOString(),
        isOfficialWarning: false,
        disclaimer: "Seuils expérimentaux",
      },
    });

    render(<AssistantMessageCard message={makeMessage(highRiskResp)} language="fr" />);
    expect(screen.getByText("High Risk")).toBeTruthy();
    expect(highRiskResp.riskSnapshot?.overallRisk).toBe("high");
  });

  it("handles empty or missing optional fields without errors or crashes", () => {
    const sparseMessage: AssistantChatMessage = {
      id: "sparse-1",
      role: "assistant",
      text: "Réponse sans métadonnées riches.",
      createdAt: new Date().toISOString(),
      profile: "traveler",
      cityName: null,
      response: undefined,
    };

    expect(() => {
      render(<AssistantMessageCard message={sparseMessage} language="fr" />);
    }).not.toThrow();

    expect(screen.getByText("Réponse sans métadonnées riches.")).toBeTruthy();
    expect(screen.getByText("Source non déterminée")).toBeTruthy();
  });
});
