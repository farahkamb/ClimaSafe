import { useMemo, useState } from "react";
import {
  CloudRain,
  RefreshCw,
  Search,
  ShieldAlert,
  Thermometer,
  Wind,
} from "lucide-react";
import { CityWeatherCard } from "../components/CityWeatherCard";
import { NetworkStatusBanner } from "../components/NetworkStatusBanner";
import { RiskBadge, formatClimateNumber } from "../components/RiskBadge";
import {
  EmptyState,
  ErrorState,
  LoadingState,
  PartialErrorBanner,
} from "../components/StateBanner";
import { SummaryCard } from "../components/SummaryCard";
import { matchesCitySearch } from "../constants/cities";
import { useNetworkStatus } from "../hooks/useNetworkStatus";
import type {
  CityClimateSnapshot,
  DataOrigin,
  RiskLevel,
} from "../types/climate";

export interface DashboardPageProps {
  snapshots: CityClimateSnapshot[];
  isLoadingAny: boolean;
  loadedCount: number;
  errorCount: number;
  cachedCount?: number;
  fleetOrigin?: DataOrigin;
  oldestTimestamp?: string | null;
  isOnline?: boolean;
  isReconnecting?: boolean;
  reconnectedAt?: string | null;
  onRefresh: () => void;
}

const RISK_PRIORITY: Record<RiskLevel, number> = {
  low: 0,
  moderate: 1,
  high: 2,
};

type RiskFilter = "all" | RiskLevel;

export function DashboardPage({
  snapshots,
  isLoadingAny,
  loadedCount,
  errorCount,
  cachedCount,
  fleetOrigin,
  oldestTimestamp,
  isOnline,
  isReconnecting,
  reconnectedAt,
  onRefresh,
}: DashboardPageProps) {
  const [searchQuery, setSearchQuery] = useState("");
  const [riskFilter, setRiskFilter] = useState<RiskFilter>("all");
  const network = useNetworkStatus();

  const effectiveIsOnline = isOnline ?? network.isOnline;
  const effectiveIsReconnecting = isReconnecting ?? network.isReconnecting;
  const effectiveReconnectedAt = reconnectedAt ?? network.reconnectedAt;

  const derivedMeta = useMemo(() => {
    const withRisk = snapshots.filter((s) => s.riskData !== null);
    const cachedItems = withRisk.filter((s) => s.origin === "cache");
    const derivedCachedCount = cachedCount ?? cachedItems.length;

    let derivedOrigin: DataOrigin = fleetOrigin ?? "unavailable";
    if (!fleetOrigin) {
      if (derivedCachedCount > 0) {
        derivedOrigin = "cache";
      } else if (withRisk.length > 0) {
        derivedOrigin = "live";
      }
    }

    let derivedOldest = oldestTimestamp ?? null;
    if (!derivedOldest) {
      let oldestMs = Infinity;
      const source = cachedItems.length > 0 ? cachedItems : withRisk;
      for (const item of source) {
        const ts = item.riskData?.assessed_at ?? item.cachedAt ?? null;
        if (!ts) continue;
        const ms = Date.parse(ts);
        if (!Number.isNaN(ms) && ms < oldestMs) {
          oldestMs = ms;
          derivedOldest = ts;
        }
      }
    }

    let latestRefresh: string | null = null;
    let latestRefreshMs = -Infinity;
    for (const item of withRisk) {
      const ts = item.lastRefreshedAt ?? item.cachedAt ?? item.fetchedAt ?? null;
      if (!ts) continue;
      const ms = Date.parse(ts);
      if (!Number.isNaN(ms) && ms > latestRefreshMs) {
        latestRefreshMs = ms;
        latestRefresh = ts;
      }
    }

    return {
      cachedCount: derivedCachedCount,
      origin: derivedOrigin,
      oldestTimestamp: derivedOldest,
      latestRefresh,
      staleCount: withRisk.filter((s) => s.isStale === true).length,
    };
  }, [snapshots, cachedCount, fleetOrigin, oldestTimestamp]);

  const summary = useMemo(() => {
    const loaded = snapshots.filter((s) => s.riskData !== null);
    if (loaded.length === 0) {
      return null;
    }

    const temps = loaded.map((s) => s.riskData!.weather_summary.temperature_c);
    const avgTemp = temps.reduce((acc, v) => acc + v, 0) / temps.length;
    const minTemp = Math.min(...temps);
    const maxTemp = Math.max(...temps);

    const peakWindCity = loaded.reduce((best, curr) =>
      curr.riskData!.weather_summary.wind_speed_kmh >
      best.riskData!.weather_summary.wind_speed_kmh
        ? curr
        : best,
    );

    const rainyCities = loaded.filter(
      (s) => s.riskData!.weather_summary.precipitation_mm > 0,
    );
    const peakRainCity =
      rainyCities.length > 0
        ? rainyCities.reduce((best, curr) =>
            curr.riskData!.weather_summary.precipitation_mm >
            best.riskData!.weather_summary.precipitation_mm
              ? curr
              : best,
          )
        : null;

    const highestRisk = loaded.reduce<RiskLevel>(
      (highest, curr) =>
        RISK_PRIORITY[curr.riskData!.overall_risk] > RISK_PRIORITY[highest]
          ? curr.riskData!.overall_risk
          : highest,
      "low",
    );

    const riskCounts = loaded.reduce(
      (counts, curr) => {
        counts[curr.riskData!.overall_risk] += 1;
        return counts;
      },
      { low: 0, moderate: 0, high: 0 },
    );

    return {
      avgTemp,
      minTemp,
      maxTemp,
      peakWindValue: peakWindCity.riskData!.weather_summary.wind_speed_kmh,
      peakWindCityName: peakWindCity.city.name,
      peakRainValue: peakRainCity
        ? peakRainCity.riskData!.weather_summary.precipitation_mm
        : 0,
      peakRainCityName: peakRainCity ? peakRainCity.city.name : null,
      rainyCitiesCount: rainyCities.length,
      highestRisk,
      riskCounts,
    };
  }, [snapshots]);

  const filteredSnapshots = useMemo(() => {
    return snapshots.filter((snapshot) => {
      const matchesQuery = matchesCitySearch(snapshot.city, searchQuery);

      const matchesRisk =
        riskFilter === "all" ||
        snapshot.riskData?.overall_risk === riskFilter;

      return matchesQuery && matchesRisk;
    });
  }, [snapshots, searchQuery, riskFilter]);

  const allFailed =
    !isLoadingAny && loadedCount === 0 && errorCount === snapshots.length;

  return (
    <div className="space-y-6">
      {/* Global Network & Cache Provenance Banner */}
      <NetworkStatusBanner
        isOnline={effectiveIsOnline}
        isReconnecting={effectiveIsReconnecting}
        reconnectedAt={effectiveReconnectedAt}
        origin={derivedMeta.origin}
        referenceTimestamp={derivedMeta.oldestTimestamp}
        lastRefreshedAt={derivedMeta.latestRefresh}
        cachedCount={derivedMeta.cachedCount}
        totalCount={snapshots.length}
        isLoading={isLoadingAny}
        onRefresh={onRefresh}
        language="fr"
      />

      {/* Top Toolbar */}
      <div className="flex flex-col gap-4 rounded-2xl border border-slate-200 bg-white p-5 shadow-xs sm:flex-row sm:items-center sm:justify-between">
        <div>
          <h2 className="text-base font-bold text-[#0F2744]">
            National Overview — 10 Moroccan Cities
          </h2>
          <p className="mt-0.5 text-xs text-slate-500">
            {derivedMeta.cachedCount > 0
              ? `${loadedCount} of ${snapshots.length} cities loaded (${derivedMeta.cachedCount} from local IndexedDB cache${derivedMeta.staleCount > 0 ? `, ${derivedMeta.staleCount} stale` : ""})`
              : `${loadedCount} of ${snapshots.length} cities reporting live Open-Meteo observations`}
            {errorCount > 0 ? ` · ${errorCount} unavailable` : ""}
          </p>
        </div>

        <button
          type="button"
          onClick={onRefresh}
          disabled={isLoadingAny || !effectiveIsOnline}
          className="inline-flex items-center justify-center gap-2 rounded-xl bg-[#0F2744] px-4 py-2.5 text-sm font-semibold text-white transition hover:bg-[#163a63] disabled:cursor-not-allowed disabled:opacity-60"
        >
          <RefreshCw
            className={`h-4 w-4 ${isLoadingAny ? "animate-spin" : ""}`}
          />
          {!effectiveIsOnline
            ? "Offline (Cache)"
            : isLoadingAny
              ? "Refreshing..."
              : "Refresh Live Data"}
        </button>
      </div>

      {/* Summary KPI Cards */}
      <section aria-label="Climate summary metrics" className="grid grid-cols-1 gap-4 sm:grid-cols-2 xl:grid-cols-4">
        <SummaryCard
          title="Temperature"
          value={
            summary
              ? `${summary.avgTemp.toFixed(1)}°C`
              : isLoadingAny
                ? "..."
                : "—"
          }
          subtitle={
            summary
              ? `Range across loaded cities: ${summary.minTemp.toFixed(1)}°C to ${summary.maxTemp.toFixed(1)}°C`
              : "Awaiting climate observations"
          }
          Icon={Thermometer}
          iconBgClass="bg-amber-50"
          iconTextClass="text-amber-700"
        />

        <SummaryCard
          title="Wind"
          value={
            summary
              ? `${summary.peakWindValue.toFixed(1)} km/h`
              : isLoadingAny
                ? "..."
                : "—"
          }
          subtitle={
            summary
              ? `Peak measured wind in ${summary.peakWindCityName}`
              : "Awaiting wind measurements"
          }
          Icon={Wind}
          iconBgClass="bg-sky-50"
          iconTextClass="text-sky-700"
        />

        <SummaryCard
          title="Rain"
          value={
            summary
              ? `${formatClimateNumber(summary.peakRainValue)} mm`
              : isLoadingAny
                ? "..."
                : "—"
          }
          subtitle={
            summary
              ? summary.rainyCitiesCount > 0 && summary.peakRainCityName
                ? `Highest in ${summary.peakRainCityName} (${summary.rainyCitiesCount} ${summary.rainyCitiesCount === 1 ? "city" : "cities"} > 0 mm)`
                : "No active precipitation (> 0 mm)"
              : "Awaiting precipitation measurements"
          }
          Icon={CloudRain}
          iconBgClass="bg-blue-50"
          iconTextClass="text-blue-700"
        />

        <SummaryCard
          title="Overall Risk"
          value={
            summary
              ? summary.highestRisk.toUpperCase()
              : isLoadingAny
                ? "..."
                : "—"
          }
          subtitle={
            summary
              ? `${summary.riskCounts.high} High · ${summary.riskCounts.moderate} Moderate · ${summary.riskCounts.low} Low`
              : "Deterministic assessment unavailable"
          }
          Icon={ShieldAlert}
          iconBgClass="bg-slate-100"
          iconTextClass="text-[#0F2744]"
          badge={
            summary ? <RiskBadge level={summary.highestRisk} size="sm" /> : undefined
          }
        />
      </section>

      {/* Filter & Search Bar */}
      <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
        <div className="relative w-full sm:max-w-xs">
          <Search className="pointer-events-none absolute top-1/2 left-3.5 h-4 w-4 -translate-y-1/2 text-slate-400" />
          <input
            type="text"
            value={searchQuery}
            onChange={(e) => setSearchQuery(e.target.value)}
            placeholder="Search city or region..."
            className="w-full rounded-xl border border-slate-200 bg-white py-2 pr-3.5 pl-10 text-sm text-slate-800 placeholder:text-slate-400 focus:border-sky-500 focus:outline-none"
          />
        </div>

        <div className="flex flex-wrap items-center gap-1.5">
          {(["all", "high", "moderate", "low"] as const).map((filter) => (
            <button
              key={filter}
              type="button"
              onClick={() => setRiskFilter(filter)}
              className={`rounded-lg px-3 py-1.5 text-xs font-semibold capitalize transition ${
                riskFilter === filter
                  ? "bg-[#0F2744] text-white"
                  : "border border-slate-200 bg-white text-slate-600 hover:bg-slate-100"
              }`}
            >
              {filter === "all" ? "All Risks" : `${filter} Risk`}
            </button>
          ))}
        </div>
      </div>

      {/* Partial Error Warning */}
      <PartialErrorBanner errorCount={errorCount} loadedCount={loadedCount} />

      {/* Main City Grid States */}
      {isLoadingAny && loadedCount === 0 && errorCount === 0 ? (
        <LoadingState message="Fetching live weather and deterministic risks for 10 Moroccan cities..." />
      ) : allFailed ? (
        <ErrorState
          title={
            effectiveIsOnline
              ? "Backend or Open-Meteo data unavailable"
              : "Aucune donnée en cache disponible hors ligne"
          }
          message={
            snapshots[0]?.error ||
            "Could not load weather or risk data for any Moroccan city. Confirm the FastAPI server is running on port 8000 and Open-Meteo is reachable."
          }
          onRetry={effectiveIsOnline ? onRefresh : undefined}
        />
      ) : filteredSnapshots.length === 0 ? (
        <EmptyState
          title="No cities match the current filters"
          description="Try clearing your search query or switching the risk filter back to All Risks."
          actionLabel="Reset Filters"
          onAction={() => {
            setSearchQuery("");
            setRiskFilter("all");
          }}
        />
      ) : (
        <section
          aria-label="Moroccan cities climate status"
          className="grid grid-cols-1 gap-4 sm:grid-cols-2 lg:grid-cols-3 xl:grid-cols-4"
        >
          {filteredSnapshots.map((snapshot) => (
            <CityWeatherCard key={snapshot.city.slug} snapshot={snapshot} />
          ))}
        </section>
      )}
    </div>
  );
}
