import { Suspense, lazy, useMemo } from "react";
import { Link } from "react-router-dom";
import { Clock, Database, RefreshCw, WifiOff } from "lucide-react";
import { NetworkStatusBanner } from "../components/NetworkStatusBanner";
import { RiskBadge, formatClimateNumber } from "../components/RiskBadge";
import {
  ErrorState,
  LoadingState,
  PartialErrorBanner,
} from "../components/StateBanner";
import { useNetworkStatus } from "../hooks/useNetworkStatus";
import type { CityClimateSnapshot, DataOrigin } from "../types/climate";

const MoroccoRiskMap = lazy(() =>
  import("../components/MoroccoRiskMap").then((module) => ({
    default: module.MoroccoRiskMap,
  })),
);

export interface RiskMapPageProps {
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

export function RiskMapPage({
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
}: RiskMapPageProps) {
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

    return {
      cachedCount: derivedCachedCount,
      origin: derivedOrigin,
      oldestTimestamp: derivedOldest,
    };
  }, [snapshots, cachedCount, fleetOrigin, oldestTimestamp]);

  const allFailed =
    !isLoadingAny && loadedCount === 0 && errorCount === snapshots.length;

  return (
    <div className="space-y-6">
      <NetworkStatusBanner
        isOnline={effectiveIsOnline}
        isReconnecting={effectiveIsReconnecting}
        reconnectedAt={effectiveReconnectedAt}
        origin={derivedMeta.origin}
        referenceTimestamp={derivedMeta.oldestTimestamp}
        cachedCount={derivedMeta.cachedCount}
        totalCount={snapshots.length}
        isLoading={isLoadingAny}
        onRefresh={onRefresh}
        language="fr"
      />

      {/* Legend & Controls */}
      <div className="flex flex-col gap-4 rounded-2xl border border-slate-200 bg-white p-5 shadow-xs lg:flex-row lg:items-center lg:justify-between">
        <div>
          <h2 className="text-base font-bold text-[#0F2744]">
            Morocco Climate Risk Map
          </h2>
          <p className="mt-0.5 text-xs text-slate-500">
            Risk marker colors are applied only when verified Open-Meteo
            measurements and deterministic Python risk checks are available
            (live or locally cached).
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-4">
          <div className="flex flex-wrap items-center gap-3 text-xs font-medium text-slate-700">
            <span className="inline-flex items-center gap-1.5">
              <span className="h-3 w-3 rounded-full bg-[#16a34a]" />
              Low
            </span>
            <span className="inline-flex items-center gap-1.5">
              <span className="h-3 w-3 rounded-full bg-[#ea580c]" />
              Moderate
            </span>
            <span className="inline-flex items-center gap-1.5">
              <span className="h-3 w-3 rounded-full bg-[#dc2626]" />
              High
            </span>
            <span className="inline-flex items-center gap-1.5">
              <span className="h-3 w-3 rounded-full bg-[#64748b]" />
              Unavailable / Loading
            </span>
          </div>

          <button
            type="button"
            onClick={onRefresh}
            disabled={isLoadingAny || !effectiveIsOnline}
            className="inline-flex items-center gap-2 rounded-xl bg-[#0F2744] px-3.5 py-2 text-xs font-semibold text-white hover:bg-[#163a63] disabled:cursor-not-allowed disabled:opacity-60"
          >
            <RefreshCw
              className={`h-3.5 w-3.5 ${isLoadingAny ? "animate-spin" : ""}`}
            />
            {effectiveIsOnline ? "Refresh Map" : "Offline (Cache)"}
          </button>
        </div>
      </div>

      {!effectiveIsOnline && (
        <div
          role="status"
          className="flex items-center gap-2 rounded-xl border border-amber-200 bg-amber-50 px-4 py-2.5 text-xs text-amber-900"
        >
          <WifiOff className="h-4 w-4 shrink-0 text-amber-700" />
          <span>
            Fond de carte OpenStreetMap limité hors ligne : les marqueurs de
            risque utilisent uniquement les dernières données valides en cache
            local.
          </span>
        </div>
      )}

      <PartialErrorBanner errorCount={errorCount} loadedCount={loadedCount} />

      {allFailed && (
        <ErrorState
          title={
            effectiveIsOnline
              ? "Live risk map data unavailable"
              : "Aucune donnée cartographique en cache hors ligne"
          }
          message={
            snapshots[0]?.error ||
            "Markers remain neutral slate because live or cached backend risk data could not be loaded."
          }
          onRetry={effectiveIsOnline ? onRefresh : undefined}
        />
      )}

      <div className="grid grid-cols-1 gap-6 lg:grid-cols-3">
        <div className="lg:col-span-2">
          <Suspense
            fallback={
              <LoadingState message="Loading interactive Morocco risk map..." />
            }
          >
            <MoroccoRiskMap snapshots={snapshots} />
          </Suspense>
        </div>

        <aside className="rounded-2xl border border-slate-200 bg-white p-4 shadow-xs">
          <h3 className="text-sm font-bold text-[#0F2744]">
            City Status Directory
          </h3>
          <p className="mt-0.5 text-xs text-slate-500">
            Select a city to view detailed hazards and forecasts.
          </p>

          <div className="mt-4 divide-y divide-slate-100">
            {snapshots.map(({ city, riskData, loading, error, origin, isStale }) => (
              <Link
                key={city.slug}
                to={`/cities/${city.slug}`}
                className="flex items-center justify-between gap-2 py-2.5 transition hover:bg-slate-50"
              >
                <div className="min-w-0">
                  <div className="flex flex-wrap items-center gap-1.5">
                    <span className="text-sm font-semibold text-slate-900">
                      {city.name}
                    </span>
                    {riskData && origin === "cache" && (
                      <span className="inline-flex items-center gap-0.5 rounded bg-amber-100 px-1.5 py-0.5 text-[10px] font-semibold text-amber-900">
                        <Database className="h-2.5 w-2.5" />
                        Cache
                      </span>
                    )}
                    {riskData && isStale && (
                      <span className="inline-flex items-center gap-0.5 rounded bg-orange-100 px-1.5 py-0.5 text-[10px] font-semibold text-orange-900">
                        <Clock className="h-2.5 w-2.5" />
                        Ancien
                      </span>
                    )}
                  </div>
                  <div className="text-xs text-slate-500">
                    {riskData && !loading && !error
                      ? `${formatClimateNumber(riskData.weather_summary.temperature_c)}°C · ${formatClimateNumber(riskData.weather_summary.wind_speed_kmh)} km/h`
                      : loading
                        ? "Loading..."
                        : error
                          ? "Indisponible"
                          : "—"}
                  </div>
                </div>
                <RiskBadge
                  level={
                    riskData && !loading && !error
                      ? riskData.overall_risk
                      : null
                  }
                  size="sm"
                />
              </Link>
            ))}
          </div>
        </aside>
      </div>
    </div>
  );
}
