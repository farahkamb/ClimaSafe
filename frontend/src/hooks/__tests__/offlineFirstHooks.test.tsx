import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { act, cleanup, renderHook, waitFor } from "@testing-library/react";
import { IDBFactory as FakeIDBFactory } from "fake-indexeddb";
import { MOROCCAN_CITIES } from "../../constants/cities";
import type { CityRiskResponse, WeatherResponse } from "../../types/climate";

const { fetchCityWeatherMock, fetchCityRiskMock, fetchHealthMock } = vi.hoisted(() => ({
  fetchCityWeatherMock: vi.fn(),
  fetchCityRiskMock: vi.fn(),
  fetchHealthMock: vi.fn(),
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

import { resetClimateCacheDbConnection } from "../../services/climateCacheDb";
import { useAllCitiesClimate, useCityDetails } from "../useClimateData";
import { useNetworkStatus } from "../useNetworkStatus";

function setNavigatorOnline(online: boolean) {
  Object.defineProperty(navigator, "onLine", {
    configurable: true,
    value: online,
  });
}

function makeWeather(slug: string, temp = 23): WeatherResponse {
  const city = MOROCCAN_CITIES.find((c) => c.slug === slug) ?? MOROCCAN_CITIES[0];
  const ts = new Date().toISOString();
  return {
    city,
    current: {
      temperature_c: temp,
      apparent_temperature_c: temp,
      precipitation_mm: 0,
      wind_speed_kmh: 16,
      relative_humidity_percent: 58,
      weather_code: 0,
      condition: "Clear sky",
      observed_at: ts.slice(0, 16),
    },
    hourly: [],
    daily: [],
    timezone: "Africa/Casablanca",
    source: "open-meteo",
    is_mock: false,
    retrieved_at: ts,
  };
}

function makeRisk(slug: string, temp = 23, overall: "low" | "moderate" | "high" = "low"): CityRiskResponse {
  const weather = makeWeather(slug, temp);
  const ts = weather.retrieved_at;
  return {
    city: weather.city,
    overall_risk: overall,
    weather_summary: weather.current,
    risks: [
      {
        risk_type: "wind",
        risk_level: "low",
        measured_value: 16,
        unit: "km/h",
        thresholds: { direction: "upper", moderate: 50, high: 70 },
        explanation: "Wind speed is 16.0 km/h.",
        timestamp: ts,
      },
      {
        risk_type: "rain",
        risk_level: "low",
        measured_value: 0,
        unit: "mm",
        thresholds: { direction: "upper", moderate: 20, high: 50 },
        explanation: "Precipitation is 0.0 mm.",
        timestamp: ts,
      },
      {
        risk_type: "heat",
        risk_level: overall === "high" ? "high" : "low",
        measured_value: temp,
        unit: "°C",
        thresholds: { direction: "upper", moderate: 38, high: 43 },
        explanation: `Air temperature is ${temp} °C.`,
        timestamp: ts,
      },
      {
        risk_type: "frost",
        risk_level: "low",
        measured_value: temp,
        unit: "°C",
        thresholds: { direction: "lower", moderate: 2, high: 0 },
        explanation: `Air temperature is ${temp} °C.`,
        timestamp: ts,
      },
    ],
    assessed_at: ts,
    source: "open-meteo",
    is_mock: false,
    is_official_warning: false,
    disclaimer: "Experimental prototype thresholds.",
  };
}

describe("useNetworkStatus & Offline-First climate hooks", () => {
  beforeEach(() => {
    resetClimateCacheDbConnection();
    Object.defineProperty(globalThis, "indexedDB", {
      configurable: true,
      writable: true,
      value: new FakeIDBFactory(),
    });
    setNavigatorOnline(true);
    fetchCityWeatherMock.mockReset();
    fetchCityRiskMock.mockReset();
    fetchHealthMock.mockReset();
  });

  afterEach(() => {
    vi.useRealTimers();
    cleanup();
    resetClimateCacheDbConnection();
    setNavigatorOnline(true);
  });

  it("detects initial state, Online -> Offline -> Online transitions, throttles reconnect callbacks, and cleans up listeners", async () => {
    vi.useFakeTimers();
    const addSpy = vi.spyOn(window, "addEventListener");
    const removeSpy = vi.spyOn(window, "removeEventListener");
    const onReconnect = vi.fn();

    const { result, unmount } = renderHook(() =>
      useNetworkStatus({
        onReconnect,
        reconnectCooldownMs: 1_500,
        reconnectBannerDurationMs: 5_000,
      }),
    );

    expect(result.current.isOnline).toBe(true);
    expect(result.current.wasOffline).toBe(false);
    expect(addSpy).toHaveBeenCalledWith("online", expect.any(Function));
    expect(addSpy).toHaveBeenCalledWith("offline", expect.any(Function));

    // Online -> Offline
    act(() => {
      setNavigatorOnline(false);
      window.dispatchEvent(new Event("offline"));
    });
    expect(result.current.isOnline).toBe(false);
    expect(result.current.wasOffline).toBe(true);
    expect(result.current.reconnectedAt).toBeNull();

    // Offline -> Online triggers reconnect once and shows temporary banner
    await act(async () => {
      setNavigatorOnline(true);
      window.dispatchEvent(new Event("online"));
      await Promise.resolve();
    });

    expect(result.current.isOnline).toBe(true);
    expect(result.current.reconnectedAt).not.toBeNull();
    expect(onReconnect).toHaveBeenCalledTimes(1);

    // Rapid flap within cooldown does not multiply reconnect calls
    act(() => {
      window.dispatchEvent(new Event("offline"));
      window.dispatchEvent(new Event("online"));
    });
    expect(onReconnect).toHaveBeenCalledTimes(1);

    // Temporary reconnect banner disappears cleanly after duration
    act(() => {
      vi.advanceTimersByTime(5_100);
    });
    expect(result.current.reconnectedAt).toBeNull();

    unmount();
    expect(removeSpy).toHaveBeenCalledWith("online", expect.any(Function));
    expect(removeSpy).toHaveBeenCalledWith("offline", expect.any(Function));
  });

  it("persists live data to IndexedDB, restores cache on offline reload, and refreshes once upon reconnection", async () => {
    fetchCityRiskMock.mockImplementation(async (slug: string) =>
      makeRisk(slug, slug === "marrakech" ? 44 : 22, slug === "marrakech" ? "high" : "low"),
    );

    // First visit online: loads all 10 cities and saves to IndexedDB
    const firstVisit = renderHook(() => useAllCitiesClimate());
    await waitFor(() => {
      expect(firstVisit.result.current.isLoadingAny).toBe(false);
      expect(firstVisit.result.current.loadedCount).toBe(10);
    });
    expect(firstVisit.result.current.fleetOrigin).toBe("live");
    expect(firstVisit.result.current.cachedCount).toBe(0);
    expect(fetchCityRiskMock).toHaveBeenCalledTimes(10);

    // Unmount to simulate closing the app
    firstVisit.unmount();

    // Simulate browser reload while offline
    fetchCityRiskMock.mockReset();
    fetchCityRiskMock.mockRejectedValue(new Error("Offline network failure"));
    setNavigatorOnline(false);

    const offlineReload = renderHook(() => useAllCitiesClimate());
    await waitFor(() => {
      expect(offlineReload.result.current.isLoadingAny).toBe(false);
      expect(offlineReload.result.current.loadedCount).toBe(10);
    });

    expect(fetchCityRiskMock).not.toHaveBeenCalled();
    expect(offlineReload.result.current.isOnline).toBe(false);
    expect(offlineReload.result.current.fleetOrigin).toBe("cache");
    expect(offlineReload.result.current.cachedCount).toBe(10);
    const marrakechSnap = offlineReload.result.current.snapshots.find(
      (s) => s.city.slug === "marrakech",
    );
    expect(marrakechSnap?.origin).toBe("cache");
    expect(marrakechSnap?.cachedAt).toBeTruthy();
    expect(marrakechSnap?.riskData?.overall_risk).toBe("high");

    // Reconnection online triggers exactly 1 refresh per city (10 calls, not 20!)
    fetchCityRiskMock.mockImplementation(async (slug: string) => makeRisk(slug, 26, "low"));
    act(() => {
      setNavigatorOnline(true);
      window.dispatchEvent(new Event("online"));
    });

    await waitFor(() => {
      expect(offlineReload.result.current.isLoadingAny).toBe(false);
      expect(offlineReload.result.current.fleetOrigin).toBe("live");
    });

    expect(fetchCityRiskMock).toHaveBeenCalledTimes(10);
    expect(offlineReload.result.current.cachedCount).toBe(0);
    offlineReload.unmount();
  });

  it("handles useCityDetails online failure -> IndexedDB fallback -> offline reload -> single reconnect refresh", async () => {
    fetchCityWeatherMock.mockResolvedValue(makeWeather("rabat", 21));
    fetchCityRiskMock.mockResolvedValue(makeRisk("rabat", 21, "low"));

    const { result, unmount } = renderHook(() => useCityDetails("rabat"));
    await waitFor(() => {
      expect(result.current.loading).toBe(false);
    });
    expect(result.current.origin).toBe("live");
    expect(result.current.weather?.current.temperature_c).toBe(21);
    expect(fetchCityWeatherMock).toHaveBeenCalledTimes(1);
    expect(fetchCityRiskMock).toHaveBeenCalledTimes(1);

    // Online backend failure falls back to IndexedDB cache without fabricating data
    fetchCityWeatherMock.mockRejectedValueOnce(new Error("Backend down"));
    fetchCityRiskMock.mockRejectedValueOnce(new Error("Backend down"));
    act(() => {
      result.current.refresh();
    });

    await waitFor(() => {
      expect(result.current.loading).toBe(false);
      expect(result.current.origin).toBe("cache");
    });
    expect(result.current.error).toBeNull();
    expect(result.current.weather?.current.temperature_c).toBe(21);
    expect(result.current.cachedAt).toBeTruthy();

    // Unmount and reload offline -> still recovers from IndexedDB
    unmount();
    fetchCityWeatherMock.mockReset();
    fetchCityRiskMock.mockReset();
    setNavigatorOnline(false);

    const offlineCity = renderHook(() => useCityDetails("rabat"));
    await waitFor(() => {
      expect(offlineCity.result.current.loading).toBe(false);
    });
    expect(offlineCity.result.current.origin).toBe("cache");
    expect(offlineCity.result.current.risk?.city.slug).toBe("rabat");
    expect(fetchCityWeatherMock).not.toHaveBeenCalled();

    // Back online -> fetches once (not twice!)
    fetchCityWeatherMock.mockResolvedValue(makeWeather("rabat", 24));
    fetchCityRiskMock.mockResolvedValue(makeRisk("rabat", 24, "low"));
    act(() => {
      setNavigatorOnline(true);
      window.dispatchEvent(new Event("online"));
    });

    await waitFor(() => {
      expect(offlineCity.result.current.loading).toBe(false);
      expect(offlineCity.result.current.origin).toBe("live");
    });
    expect(offlineCity.result.current.weather?.current.temperature_c).toBe(24);
    expect(fetchCityWeatherMock).toHaveBeenCalledTimes(1);
    expect(fetchCityRiskMock).toHaveBeenCalledTimes(1);
    offlineCity.unmount();
  });

  it("reports unavailable state cleanly when offline with empty cache", async () => {
    setNavigatorOnline(false);

    const { result, unmount } = renderHook(() => useCityDetails("ifrane"));
    await waitFor(() => {
      expect(result.current.loading).toBe(false);
    });

    expect(result.current.origin).toBe("unavailable");
    expect(result.current.weather).toBeNull();
    expect(result.current.risk).toBeNull();
    expect(result.current.error).toContain("Mode hors ligne");
    expect(fetchCityWeatherMock).not.toHaveBeenCalled();
    unmount();
  });
});
