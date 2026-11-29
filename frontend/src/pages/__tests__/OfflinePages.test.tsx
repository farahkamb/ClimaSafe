import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import {
  cleanup,
  fireEvent,
  render,
  screen,
  waitFor,
  within,
} from "@testing-library/react";
import { MemoryRouter, Route, Routes } from "react-router-dom";
import { IDBFactory as FakeIDBFactory } from "fake-indexeddb";
import { MOROCCAN_CITIES } from "../../constants/cities";
import type {
  CityClimateSnapshot,
  CityRiskResponse,
  WeatherResponse,
} from "../../types/climate";

const {
  fetchCityWeatherMock,
  fetchCityRiskMock,
  fetchHealthMock,
  firebaseConfiguredMock,
} = vi.hoisted(() => ({
  fetchCityWeatherMock: vi.fn(),
  fetchCityRiskMock: vi.fn(),
  fetchHealthMock: vi.fn(),
  firebaseConfiguredMock: vi.fn(() => false),
}));

vi.mock("../../config/firebase", () => ({
  isFirebaseConfigured: firebaseConfiguredMock,
  getFirebaseApp: vi.fn(),
  getMissingFirebaseEnvKeys: vi.fn(() => ["VITE_FIREBASE_API_KEY"]),
  initializeFirebaseAppCheck: vi.fn(),
  initializeFirebaseIfConfigured: vi.fn(() => null),
}));

vi.mock("../../services/api", async () => {
  const actual = await vi.importActual<typeof import("../../services/api")>(
    "../../services/api",
  );
  return {
    ...actual,
    fetchCityWeather: fetchCityWeatherMock,
    fetchCityRisk: fetchCityRiskMock,
    fetchHealth: fetchHealthMock,
  };
});

vi.mock("../../components/MoroccoRiskMap", () => ({
  MoroccoRiskMap: () => <div data-testid="mock-morocco-map">Morocco Map</div>,
}));

vi.mock("../../components/ForecastCharts", () => ({
  ForecastCharts: () => <div data-testid="mock-forecast-charts">Charts</div>,
}));

import { App } from "../../App";
import { NetworkStatusBanner } from "../../components/NetworkStatusBanner";
import { AuthProvider } from "../../contexts/AuthContext";
import {
  resetClimateCacheDbConnection,
  saveCityRiskSnapshot,
} from "../../services/climateCacheDb";
import { resetHybridAiOrchestratorState } from "../../services/hybridAiService";
import { resetLocalAiServiceState } from "../../services/localAiService";
import {
  registerClimaSafePwa,
  subscribePwaInstallPrompt,
} from "../../services/pwaService";
import { AssistantPage } from "../AssistantPage";
import { CityDetailsPage } from "../CityDetailsPage";
import { DashboardPage } from "../DashboardPage";
import { RiskMapPage } from "../RiskMapPage";

function makeWeather(slug: string, timestamp: string, temp = 24): WeatherResponse {
  const city = MOROCCAN_CITIES.find((c) => c.slug === slug) ?? MOROCCAN_CITIES[0];
  return {
    city,
    current: {
      temperature_c: temp,
      apparent_temperature_c: temp,
      precipitation_mm: 0,
      wind_speed_kmh: 19,
      relative_humidity_percent: 55,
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
  temp = 24,
  overall: "low" | "moderate" | "high" = "low",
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
        measured_value: 19,
        unit: "km/h",
        thresholds: { direction: "upper", moderate: 50, high: 70 },
        explanation: "Wind speed is 19.0 km/h.",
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

describe("Offline-First UI states, Assistant offline reload, and PWA utilities", () => {
  beforeEach(() => {
    resetClimateCacheDbConnection();
    resetHybridAiOrchestratorState();
    resetLocalAiServiceState();
    Object.defineProperty(globalThis, "indexedDB", {
      configurable: true,
      writable: true,
      value: new FakeIDBFactory(),
    });
    Object.defineProperty(navigator, "onLine", {
      configurable: true,
      value: true,
    });
    delete (globalThis as { LanguageModel?: unknown }).LanguageModel;
    delete (window as unknown as { LanguageModel?: unknown }).LanguageModel;
    fetchCityWeatherMock.mockReset();
    fetchCityRiskMock.mockReset();
    fetchHealthMock.mockReset();
  });

  afterEach(() => {
    cleanup();
    resetClimateCacheDbConnection();
    resetHybridAiOrchestratorState();
    resetLocalAiServiceState();
  });

  it("renders NetworkStatusBanner distinctly across online, offline-cached, stale, reconnected, and unavailable states", () => {
    const recentIso = new Date(Date.now() - 8 * 60_000).toISOString();
    const staleIso = new Date(Date.now() - 3 * 60 * 60_000).toISOString();

    const { rerender } = render(
      <NetworkStatusBanner
        isOnline={true}
        origin="live"
        referenceTimestamp={recentIso}
      />,
    );
    expect(screen.getByText("En ligne — données actualisées")).toBeTruthy();
    expect(screen.getByText("Actualisé")).toBeTruthy();

    rerender(
      <NetworkStatusBanner
        isOnline={false}
        origin="cache"
        referenceTimestamp={recentIso}
        cachedCount={10}
        totalCount={10}
      />,
    );
    expect(screen.getByText("Vous êtes hors ligne")).toBeTruthy();
    expect(screen.getByText("Cache local")).toBeTruthy();
    expect(screen.getByText(/Ancienneté :/)).toBeTruthy();
    expect(screen.getByText(/10\/10 villes/)).toBeTruthy();

    rerender(
      <NetworkStatusBanner
        isOnline={false}
        origin="cache"
        referenceTimestamp={staleIso}
        cachedCount={10}
        totalCount={10}
      />,
    );
    expect(screen.getByText(/\(données anciennes\)/)).toBeTruthy();

    rerender(
      <NetworkStatusBanner
        isOnline={true}
        reconnectedAt={new Date().toISOString()}
        isReconnecting={true}
        origin="cache"
        referenceTimestamp={recentIso}
      />,
    );
    expect(
      screen.getByText("Connexion rétablie — mise à jour des données en cours..."),
    ).toBeTruthy();

    rerender(
      <NetworkStatusBanner
        isOnline={false}
        origin="unavailable"
      />,
    );
    expect(screen.getByText("Indisponible")).toBeTruthy();
  });

  it("distinguishes live, cached, stale, and unavailable cities on DashboardPage and RiskMapPage", async () => {
    const recentTs = new Date(Date.now() - 5 * 60_000).toISOString();
    const staleTs = new Date(Date.now() - 3 * 60 * 60_000).toISOString();

    const mixedSnapshots: CityClimateSnapshot[] = [
      {
        city: MOROCCAN_CITIES[0],
        riskData: makeRisk("rabat", recentTs, 22, "low"),
        loading: false,
        error: null,
        origin: "live",
        isStale: false,
      },
      {
        city: MOROCCAN_CITIES[1],
        riskData: makeRisk("casablanca", recentTs, 23, "low"),
        loading: false,
        error: null,
        origin: "cache",
        cachedAt: recentTs,
        isStale: false,
      },
      {
        city: MOROCCAN_CITIES[2],
        riskData: makeRisk("marrakech", staleTs, 44, "high"),
        loading: false,
        error: null,
        origin: "cache",
        cachedAt: staleTs,
        isStale: true,
      },
      {
        city: MOROCCAN_CITIES[3],
        riskData: null,
        loading: false,
        error: "Mode hors ligne : aucune donnée en cache disponible pour cette ville.",
        origin: "unavailable",
        isStale: false,
      },
    ];

    render(
      <MemoryRouter>
        <DashboardPage
          snapshots={mixedSnapshots}
          isLoadingAny={false}
          loadedCount={3}
          errorCount={1}
          cachedCount={2}
          fleetOrigin="cache"
          oldestTimestamp={staleTs}
          isOnline={false}
          onRefresh={vi.fn()}
        />
      </MemoryRouter>,
    );

    expect(screen.getByText("Vous êtes hors ligne")).toBeTruthy();
    expect(screen.getByText(/Actualisé/)).toBeTruthy();
    expect(screen.getByText(/En cache/)).toBeTruthy();
    expect(screen.getByText(/Cache ancien/)).toBeTruthy();
    expect(screen.getByText("Données indisponibles")).toBeTruthy();

    cleanup();

    render(
      <MemoryRouter>
        <RiskMapPage
          snapshots={mixedSnapshots}
          isLoadingAny={false}
          loadedCount={3}
          errorCount={1}
          cachedCount={2}
          fleetOrigin="cache"
          oldestTimestamp={staleTs}
          isOnline={false}
          onRefresh={vi.fn()}
        />
      </MemoryRouter>,
    );

    expect(screen.getByText("Vous êtes hors ligne")).toBeTruthy();
    expect(screen.getByText(/Fond de carte OpenStreetMap limité hors ligne/i)).toBeTruthy();
    expect(screen.getAllByText("Cache").length).toBeGreaterThanOrEqual(2);
    expect(screen.getByText("Ancien")).toBeTruthy();
  });

  it("renders CityDetailsPage from Dashboard risk-only cache offline without fabricating forecasts", async () => {
    const recentTs = new Date(Date.now() - 10 * 60_000).toISOString();
    await saveCityRiskSnapshot(makeRisk("agadir", recentTs, 44.2, "high"));

    Object.defineProperty(navigator, "onLine", {
      configurable: true,
      value: false,
    });

    render(
      <MemoryRouter initialEntries={["/cities/agadir"]}>
        <Routes>
          <Route path="/cities/:citySlug" element={<CityDetailsPage />} />
        </Routes>
      </MemoryRouter>,
    );

    await waitFor(() => {
      expect(screen.getByText("Données en cache (IndexedDB)")).toBeTruthy();
    });

    expect(screen.getByText("Vous êtes hors ligne")).toBeTruthy();
    expect(screen.getAllByText(/44\.2°C/).length).toBeGreaterThanOrEqual(1);
    expect(screen.getAllByText("High Risk").length).toBeGreaterThanOrEqual(2);
    expect(
      screen.getByText(/Prévisions horaires détaillées non enregistrées en cache local/i),
    ).toBeTruthy();
    expect(fetchCityWeatherMock).not.toHaveBeenCalled();
  });

  it("supports reloading AssistantPage offline after a first online visit and answers deterministically from cache", async () => {
    const ts = new Date().toISOString();
    fetchCityWeatherMock.mockResolvedValue(makeWeather("rabat", ts, 27.5));
    fetchCityRiskMock.mockResolvedValue(makeRisk("rabat", ts, 27.5, "low"));

    // 1. First visit online -> fetches & persists Rabat in IndexedDB
    const firstRender = render(<AuthProvider><AssistantPage /></AuthProvider>);
    await waitFor(() => {
      expect(screen.getByText("Données actualisées")).toBeTruthy();
      expect(screen.getAllByText(/27\.5 °C/).length).toBeGreaterThan(0);
    });
    firstRender.unmount();

    // 2. Reload offline (no network, no Firebase, no Gemini Nano)
    fetchCityWeatherMock.mockReset();
    fetchCityRiskMock.mockReset();
    Object.defineProperty(navigator, "onLine", {
      configurable: true,
      value: false,
    });

    render(<AuthProvider><AssistantPage /></AuthProvider>);
    await waitFor(() => {
      expect(screen.getByText("Vous êtes hors ligne")).toBeTruthy();
      expect(screen.getByText("Cache local (IndexedDB)")).toBeTruthy();
      expect(screen.getAllByText(/27\.5 °C/).length).toBeGreaterThan(0);
    });
    expect(fetchCityWeatherMock).not.toHaveBeenCalled();

    fireEvent.change(screen.getByLabelText("Votre question climatique"), {
      target: { value: "Quelles précautions prendre à Rabat avec ce risque ?" },
    });
    fireEvent.click(screen.getByRole("button", { name: /Envoyer/i }));

    await waitFor(() => {
      const card = screen.getByLabelText("Réponse assistant");
      expect(within(card).getByText("Mode secours déterministe")).toBeTruthy();
      expect(within(card).getByText("Données en cache")).toBeTruthy();
      expect(card.textContent).toContain("27.5 °C");
      expect(card.textContent).toContain("Ancienneté");
    });
  });

  it("handles PWA registration safely in test mode and manages beforeinstallprompt lifecycle", async () => {
    const handle = await registerClimaSafePwa();
    expect(handle).toBeNull();

    const received: Array<unknown> = [];
    const unsubscribe = subscribePwaInstallPrompt((ev) => received.push(ev));

    const promptEvent = new Event("beforeinstallprompt");
    Object.assign(promptEvent, {
      prompt: vi.fn().mockResolvedValue(undefined),
      userChoice: Promise.resolve({ outcome: "accepted", platform: "web" }),
    });
    window.dispatchEvent(promptEvent);
    expect(received).toHaveLength(1);
    expect(received[0]).toBe(promptEvent);

    window.dispatchEvent(new Event("appinstalled"));
    expect(received).toHaveLength(2);
    expect(received[1]).toBeNull();

    unsubscribe();
  });

  it("reloads full App offline after a first online visit without network calls or fabricated data", async () => {
    const ts = new Date().toISOString();
    window.history.replaceState({}, "", "/");
    fetchHealthMock.mockResolvedValue({
      status: "ok",
      service: "ClimaSafe",
      version: "0.1.0",
      environment: "test",
      supported_cities: 10,
      timestamp: ts,
    });
    fetchCityRiskMock.mockImplementation(async (slug: string) =>
      makeRisk(slug, ts, slug === "oujda" ? 43.5 : 22, slug === "oujda" ? "high" : "low"),
    );

    const onlineApp = render(<App />);
    await waitFor(
      () => {
        expect(
          screen.getByText("10 of 10 cities reporting live Open-Meteo observations"),
        ).toBeTruthy();
        expect(screen.getByText("API OK")).toBeTruthy();
      },
      { timeout: 5000 },
    );
    onlineApp.unmount();

    // Simulate reload while offline
    fetchCityRiskMock.mockReset();
    fetchHealthMock.mockReset();
    fetchCityRiskMock.mockRejectedValue(new Error("Network offline"));
    fetchHealthMock.mockRejectedValue(new Error("Network offline"));
    Object.defineProperty(navigator, "onLine", {
      configurable: true,
      value: false,
    });

    const offlineApp = render(<App />);
    await waitFor(
      () => {
        expect(
          screen.getAllByText("Vous êtes hors ligne").length,
        ).toBeGreaterThanOrEqual(1);
        expect(
          screen.getByText(/10 of 10 cities loaded \(10 from local IndexedDB cache\)/),
        ).toBeTruthy();
      },
      { timeout: 5000 },
    );

    expect(fetchCityRiskMock).not.toHaveBeenCalled();
    expect(fetchHealthMock).not.toHaveBeenCalled();
    expect(screen.getAllByText(/43\.5°C/).length).toBeGreaterThanOrEqual(1);
    expect(screen.getAllByText("High Risk").length).toBeGreaterThanOrEqual(1);
    offlineApp.unmount();
  }, 15_000);
});
