import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { cleanup, render, screen, waitFor } from "@testing-library/react";
import { MemoryRouter, Route, Routes } from "react-router-dom";
import { FileBarChart2 } from "lucide-react";
import { MOROCCAN_CITIES } from "../../constants/cities";
import type { CityClimateSnapshot, CityRiskResponse, WeatherResponse } from "../../types/climate";

const { fetchCityWeatherMock, fetchCityRiskMock } = vi.hoisted(() => ({
  fetchCityWeatherMock: vi.fn(),
  fetchCityRiskMock: vi.fn(),
}));

vi.mock("../../services/api", async () => {
  const actual = await vi.importActual<typeof import("../../services/api")>(
    "../../services/api",
  );
  return {
    ...actual,
    fetchCityWeather: fetchCityWeatherMock,
    fetchCityRisk: fetchCityRiskMock,
  };
});

vi.mock("../../components/MoroccoRiskMap", () => ({
  MoroccoRiskMap: () => <div data-testid="mock-morocco-map">Morocco Map</div>,
}));

vi.mock("../../components/ForecastCharts", () => ({
  ForecastCharts: () => <div data-testid="mock-forecast-charts">Charts</div>,
}));

import { DashboardPage } from "../DashboardPage";
import { RiskMapPage } from "../RiskMapPage";
import { CityDetailsPage } from "../CityDetailsPage";
import { PlaceholderPage } from "../PlaceholderPage";

function makeRisk(slug: string): CityRiskResponse {
  const city = MOROCCAN_CITIES.find((c) => c.slug === slug) ?? MOROCCAN_CITIES[0];
  return {
    city,
    overall_risk: "low",
    weather_summary: {
      temperature_c: 22.0,
      apparent_temperature_c: 22.0,
      precipitation_mm: 0.0,
      wind_speed_kmh: 15.0,
      relative_humidity_percent: 60,
      weather_code: 0,
      condition: "Clear sky",
      observed_at: "2026-11-26T02:00",
    },
    risks: [
      {
        risk_type: "wind",
        risk_level: "low",
        measured_value: 15,
        unit: "km/h",
        thresholds: { direction: "upper", moderate: 50, high: 70 },
        explanation: "Wind speed is 15.0 km/h.",
        timestamp: "2026-11-26T02:00:00Z",
      },
      {
        risk_type: "rain",
        risk_level: "low",
        measured_value: 0,
        unit: "mm",
        thresholds: { direction: "upper", moderate: 20, high: 50 },
        explanation: "Precipitation is 0.0 mm.",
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

function makeWeather(slug: string): WeatherResponse {
  const risk = makeRisk(slug);
  return {
    city: risk.city,
    current: risk.weather_summary,
    hourly: [],
    daily: [],
    timezone: "Africa/Casablanca",
    source: "open-meteo",
    is_mock: false,
    retrieved_at: "2026-11-26T02:00:00Z",
  };
}

function makeSnapshots(): CityClimateSnapshot[] {
  return MOROCCAN_CITIES.map((city) => ({
    city,
    riskData: makeRisk(city.slug),
    loading: false,
    error: null,
  }));
}

describe("Existing ClimaSafe pages regression checks", () => {
  beforeEach(() => {
    fetchCityWeatherMock.mockResolvedValue(makeWeather("rabat"));
    fetchCityRiskMock.mockResolvedValue(makeRisk("rabat"));
  });

  afterEach(() => {
    cleanup();
  });

  it("renders DashboardPage with all 10 Moroccan cities", () => {
    render(
      <MemoryRouter>
        <DashboardPage
          snapshots={makeSnapshots()}
          isLoadingAny={false}
          loadedCount={10}
          errorCount={0}
          onRefresh={vi.fn()}
        />
      </MemoryRouter>,
    );

    expect(
      screen.getByText("National Overview — 10 Moroccan Cities"),
    ).toBeTruthy();
    expect(screen.getByText("Rabat")).toBeTruthy();
    expect(screen.getByText("Laayoune")).toBeTruthy();
  });

  it("renders RiskMapPage with map and city directory", async () => {
    render(
      <MemoryRouter>
        <RiskMapPage
          snapshots={makeSnapshots()}
          isLoadingAny={false}
          loadedCount={10}
          errorCount={0}
          onRefresh={vi.fn()}
        />
      </MemoryRouter>,
    );

    expect(screen.getByText("Morocco Climate Risk Map")).toBeTruthy();
    expect(screen.getByText("City Status Directory")).toBeTruthy();
    await waitFor(() => {
      expect(screen.getByTestId("mock-morocco-map")).toBeTruthy();
    });
  });

  it("renders CityDetailsPage with weather summary and deterministic risk cards", async () => {
    render(
      <MemoryRouter initialEntries={["/cities/rabat"]}>
        <Routes>
          <Route path="/cities/:citySlug" element={<CityDetailsPage />} />
        </Routes>
      </MemoryRouter>,
    );

    await waitFor(() => {
      expect(screen.getByText("Deterministic Hazard Assessments")).toBeTruthy();
      expect(screen.getByText("Strong Wind")).toBeTruthy();
    });
  });

  it("renders PlaceholderPage cleanly", () => {
    render(
      <MemoryRouter>
        <PlaceholderPage
          title="Climate Safety Reports"
          subtitle="Deferred scope."
          Icon={FileBarChart2}
          plannedItems={["Item 1"]}
          safetyNote="Safe note."
        />
      </MemoryRouter>,
    );

    expect(screen.getByText("Climate Safety Reports")).toBeTruthy();
  });
});
