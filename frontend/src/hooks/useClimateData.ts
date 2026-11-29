import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { MOROCCAN_CITIES, resolveCity } from "../constants/cities";
import { computeClimateDataAge } from "../services/aiPromptGuard";
import {
  fetchCityRisk,
  fetchCityWeather,
  fetchHealth,
} from "../services/api";
import {
  getAllCachedCitiesClimate,
  getCachedCityClimate,
  isValidRiskPayload,
  isValidWeatherPayload,
  saveCityClimateDetails,
  saveCityRiskSnapshot,
} from "../services/climateCacheDb";
import type {
  CityClimateSnapshot,
  CityRiskResponse,
  DataOrigin,
  HealthResponse,
  WeatherResponse,
} from "../types/climate";
import { useNetworkStatus } from "./useNetworkStatus";

const FETCH_CONCURRENCY = 4;

function buildInitialSnapshots(loading: boolean = true): CityClimateSnapshot[] {
  return MOROCCAN_CITIES.map((city) => ({
    city,
    riskData: null,
    loading,
    error: null,
    origin: "unavailable",
    cachedAt: null,
    fetchedAt: null,
    lastRefreshedAt: null,
    isStale: false,
  }));
}

export function useBackendHealth() {
  const [health, setHealth] = useState<HealthResponse | null>(null);
  const [loading, setLoading] = useState<boolean>(true);
  const [error, setError] = useState<string | null>(null);
  const [reloadTick, setReloadTick] = useState<number>(0);

  const refresh = useCallback(() => {
    setReloadTick((prev) => prev + 1);
  }, []);

  const { isOnline } = useNetworkStatus();

  useEffect(() => {
    const controller = new AbortController();

    if (!isOnline) {
      setHealth(null);
      setLoading(false);
      setError("Offline mode");
      return () => controller.abort();
    }

    setLoading(true);
    setError(null);

    fetchHealth(controller.signal)
      .then((data) => {
        if (!controller.signal.aborted) {
          setHealth(data);
          setLoading(false);
        }
      })
      .catch((err: unknown) => {
        if (!controller.signal.aborted) {
          setHealth(null);
          setError(err instanceof Error ? err.message : "Health check failed.");
          setLoading(false);
        }
      });

    return () => controller.abort();
  }, [reloadTick, isOnline]);

  return { health, loading, error, isOnline, refresh };
}

export function useAllCitiesClimate() {
  const [snapshots, setSnapshots] = useState<CityClimateSnapshot[]>(() =>
    buildInitialSnapshots(true),
  );
  const [reloadTick, setReloadTick] = useState<number>(0);
  const isFetchingRef = useRef<boolean>(false);

  const refresh = useCallback(() => {
    if (isFetchingRef.current) {
      return;
    }
    setReloadTick((prev) => prev + 1);
  }, []);

  const network = useNetworkStatus();

  useEffect(() => {
    const controller = new AbortController();

    if (!network.isOnline) {
      isFetchingRef.current = false;
      setSnapshots(buildInitialSnapshots(true));

      void getAllCachedCitiesClimate()
        .then((cachedMap) => {
          if (controller.signal.aborted) return;
          setSnapshots(
            MOROCCAN_CITIES.map((city) => {
              const entry = cachedMap.get(city.slug);
              if (entry?.record?.risk) {
                return {
                  city,
                  riskData: entry.record.risk,
                  loading: false,
                  error: null,
                  origin: "cache" as const,
                  cachedAt:
                    entry.record.receivedAt ??
                    entry.record.riskFetchedAt ??
                    entry.record.updatedAt,
                  fetchedAt: entry.record.riskFetchedAt,
                  lastRefreshedAt: entry.record.lastRefreshedAt,
                  isStale: entry.isStale,
                };
              }
              return {
                city,
                riskData: null,
                loading: false,
                error:
                  "Mode hors ligne : aucune donnée en cache disponible pour cette ville.",
                origin: "unavailable" as const,
                cachedAt: null,
                fetchedAt: null,
                lastRefreshedAt: null,
                isStale: false,
              };
            }),
          );
        })
        .catch(() => {
          if (controller.signal.aborted) return;
          setSnapshots(
            MOROCCAN_CITIES.map((city) => ({
              city,
              riskData: null,
              loading: false,
              error: "Mode hors ligne : cache local indisponible.",
              origin: "unavailable" as const,
              cachedAt: null,
              fetchedAt: null,
              lastRefreshedAt: null,
              isStale: false,
            })),
          );
        });

      return () => controller.abort();
    }

    isFetchingRef.current = true;
    setSnapshots(buildInitialSnapshots(true));
    let cursor = 0;

    async function runWorker(): Promise<void> {
      while (cursor < MOROCCAN_CITIES.length && !controller.signal.aborted) {
        const index = cursor;
        cursor += 1;
        const city = MOROCCAN_CITIES[index];

        try {
          const riskData = await fetchCityRisk(city.slug, controller.signal);
          if (controller.signal.aborted) return;

          if (!isValidRiskPayload(riskData) || riskData.city.slug !== city.slug) {
            throw new Error(`Invalid or mismatched risk payload for "${city.slug}".`);
          }

          const nowMs = Date.now();
          const nowIso = new Date(nowMs).toISOString();
          const liveAge = computeClimateDataAge(
            {
              city,
              riskAssessment: riskData,
              assessedAt: riskData.assessed_at,
            },
            nowMs,
          );

          setSnapshots((prev) =>
            prev.map((item) =>
              item.city.slug === city.slug
                ? {
                    ...item,
                    riskData,
                    loading: false,
                    error: null,
                    origin: "live",
                    cachedAt: null,
                    fetchedAt: nowIso,
                    lastRefreshedAt: nowIso,
                    isStale: liveAge?.isStale ?? false,
                  }
                : item,
            ),
          );

          await saveCityRiskSnapshot(riskData, nowMs).catch(() => false);
        } catch (err: unknown) {
          if (controller.signal.aborted) return;

          const message =
            err instanceof Error ? err.message : "Failed to load city data.";
          const cached = await getCachedCityClimate(city.slug);
          if (controller.signal.aborted) return;

          if (cached.record?.risk) {
            setSnapshots((prev) =>
              prev.map((item) =>
                item.city.slug === city.slug
                  ? {
                      ...item,
                      riskData: cached.record!.risk,
                      loading: false,
                      error: null,
                      origin: "cache",
                      cachedAt:
                        cached.record!.receivedAt ??
                        cached.record!.riskFetchedAt ??
                        cached.record!.updatedAt,
                      fetchedAt: cached.record!.riskFetchedAt,
                      lastRefreshedAt: cached.record!.lastRefreshedAt,
                      isStale: cached.isStale,
                    }
                  : item,
              ),
            );
          } else {
            setSnapshots((prev) =>
              prev.map((item) =>
                item.city.slug === city.slug
                  ? {
                      ...item,
                      riskData: null,
                      loading: false,
                      error: message,
                      origin: "unavailable",
                      cachedAt: null,
                      fetchedAt: null,
                      lastRefreshedAt: null,
                      isStale: false,
                    }
                  : item,
              ),
            );
          }
        }
      }
    }

    const workers = Array.from(
      { length: Math.min(FETCH_CONCURRENCY, MOROCCAN_CITIES.length) },
      () => runWorker(),
    );
    void Promise.all(workers).finally(() => {
      if (!controller.signal.aborted) {
        isFetchingRef.current = false;
      }
    });

    return () => {
      isFetchingRef.current = false;
      controller.abort();
    };
  }, [reloadTick, network.isOnline]);

  const metrics = useMemo(() => {
    const isLoadingAny = snapshots.some((item) => item.loading);
    const withRisk = snapshots.filter((item) => item.riskData !== null);
    const loadedCount = withRisk.length;
    const errorCount = snapshots.filter((item) => item.error !== null).length;
    const cachedItems = withRisk.filter((item) => item.origin === "cache");
    const cachedCount = cachedItems.length;
    const liveCount = withRisk.length - cachedCount;
    const staleCount = withRisk.filter((item) => item.isStale === true).length;

    let fleetOrigin: DataOrigin = "unavailable";
    if (cachedCount > 0) {
      fleetOrigin = "cache";
    } else if (liveCount > 0) {
      fleetOrigin = "live";
    }

    const referenceSource = cachedCount > 0 ? cachedItems : withRisk;
    let oldestTimestamp: string | null = null;
    let oldestMs = Infinity;
    for (const item of referenceSource) {
      const ts = item.riskData?.assessed_at ?? item.cachedAt ?? null;
      if (!ts) continue;
      const ms = Date.parse(ts);
      if (!Number.isNaN(ms) && ms < oldestMs) {
        oldestMs = ms;
        oldestTimestamp = ts;
      }
    }

    return {
      isLoadingAny,
      loadedCount,
      errorCount,
      liveCount,
      cachedCount,
      staleCount,
      fleetOrigin,
      oldestTimestamp,
    };
  }, [snapshots]);

  return {
    snapshots,
    ...metrics,
    isOnline: network.isOnline,
    isReconnecting: network.isReconnecting,
    reconnectedAt: network.reconnectedAt,
    refresh,
  };
}

export function useCityDetails(citySlug: string) {
  const [weather, setWeather] = useState<WeatherResponse | null>(null);
  const [risk, setRisk] = useState<CityRiskResponse | null>(null);
  const [loading, setLoading] = useState<boolean>(true);
  const [error, setError] = useState<string | null>(null);
  const [origin, setOrigin] = useState<DataOrigin>("unavailable");
  const [cachedAt, setCachedAt] = useState<string | null>(null);
  const [lastRefreshedAt, setLastRefreshedAt] = useState<string | null>(null);
  const [isStale, setIsStale] = useState<boolean>(false);
  const [reloadTick, setReloadTick] = useState<number>(0);

  const refresh = useCallback(() => {
    setReloadTick((prev) => prev + 1);
  }, []);

  const network = useNetworkStatus();

  useEffect(() => {
    const controller = new AbortController();
    const resolvedCity = resolveCity(citySlug);

    setError(null);
    setWeather(null);
    setRisk(null);
    setOrigin("unavailable");
    setCachedAt(null);
    setLastRefreshedAt(null);
    setIsStale(false);

    if (!citySlug.trim()) {
      setLoading(false);
      return () => controller.abort();
    }

    if (!resolvedCity) {
      setLoading(false);
      setError(
        `Unsupported city "${citySlug}". Select one of the 10 supported Moroccan cities.`,
      );
      return () => controller.abort();
    }

    setLoading(true);

    if (!network.isOnline) {
      void getCachedCityClimate(resolvedCity.slug)
        .then((cached) => {
          if (controller.signal.aborted) return;
          if (cached.record && (cached.record.weather || cached.record.risk)) {
            setWeather(cached.record.weather);
            setRisk(cached.record.risk);
            setOrigin("cache");
            setCachedAt(
              cached.record.receivedAt ??
                cached.record.riskFetchedAt ??
                cached.record.weatherFetchedAt ??
                cached.record.updatedAt,
            );
            setLastRefreshedAt(cached.record.lastRefreshedAt);
            setIsStale(cached.isStale);
            setError(null);
          } else {
            setOrigin("unavailable");
            setError(
              "Mode hors ligne : aucune donnée météo ou évaluation en cache disponible pour cette ville.",
            );
          }
          setLoading(false);
        })
        .catch(() => {
          if (controller.signal.aborted) return;
          setOrigin("unavailable");
          setError("Mode hors ligne : cache local inaccessible.");
          setLoading(false);
        });

      return () => controller.abort();
    }

    Promise.all([
      fetchCityWeather(resolvedCity.slug, controller.signal),
      fetchCityRisk(resolvedCity.slug, controller.signal),
    ])
      .then(async ([weatherResp, riskResp]) => {
        if (controller.signal.aborted) return;
        if (
          !isValidWeatherPayload(weatherResp) ||
          !isValidRiskPayload(riskResp) ||
          weatherResp.city.slug !== resolvedCity.slug ||
          riskResp.city.slug !== resolvedCity.slug
        ) {
          throw new Error(
            `Mismatched or invalid city payload returned for "${resolvedCity.slug}".`,
          );
        }

        const nowMs = Date.now();
        const nowIso = new Date(nowMs).toISOString();
        const liveAge = computeClimateDataAge(
          {
            city: resolvedCity,
            weather: weatherResp,
            riskAssessment: riskResp,
            assessedAt: riskResp.assessed_at,
            retrievedAt: weatherResp.retrieved_at,
          },
          nowMs,
        );

        setWeather(weatherResp);
        setRisk(riskResp);
        setOrigin("live");
        setCachedAt(null);
        setLastRefreshedAt(nowIso);
        setIsStale(liveAge?.isStale ?? false);
        setLoading(false);

        await saveCityClimateDetails(weatherResp, riskResp, nowMs).catch(() => false);
      })
      .catch(async (err: unknown) => {
        if (controller.signal.aborted) return;
        const message =
          err instanceof Error ? err.message : "Failed to load city details.";

        const cached = await getCachedCityClimate(resolvedCity.slug);
        if (controller.signal.aborted) return;

        if (cached.record && (cached.record.weather || cached.record.risk)) {
          setWeather(cached.record.weather);
          setRisk(cached.record.risk);
          setOrigin("cache");
          setCachedAt(
            cached.record.receivedAt ??
              cached.record.riskFetchedAt ??
              cached.record.weatherFetchedAt ??
              cached.record.updatedAt,
          );
          setLastRefreshedAt(cached.record.lastRefreshedAt);
          setIsStale(cached.isStale);
          setError(null);
        } else {
          setOrigin("unavailable");
          setError(message);
        }
        setLoading(false);
      });

    return () => controller.abort();
  }, [citySlug, reloadTick, network.isOnline]);

  return {
    weather,
    risk,
    loading,
    error,
    origin,
    cachedAt,
    lastRefreshedAt,
    isStale,
    isOnline: network.isOnline,
    isReconnecting: network.isReconnecting,
    reconnectedAt: network.reconnectedAt,
    refresh,
  };
}
