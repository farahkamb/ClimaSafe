import { Link } from "react-router-dom";
import {
  AlertTriangle,
  ArrowUpRight,
  CheckCircle2,
  Clock,
  CloudRain,
  Database,
  Thermometer,
  Wind,
} from "lucide-react";
import { computeClimateDataAge } from "../services/aiPromptGuard";
import type { CityClimateSnapshot } from "../types/climate";
import { RiskBadge, formatClimateNumber } from "./RiskBadge";

interface CityWeatherCardProps {
  snapshot: CityClimateSnapshot;
}

export function CityWeatherCard({ snapshot }: CityWeatherCardProps) {
  const { city, riskData, loading, error, origin, cachedAt, isStale } = snapshot;
  const isCached = Boolean(riskData && origin === "cache");
  const isUnavailable = !loading && (Boolean(error) || !riskData);

  const referenceTs = riskData?.assessed_at ?? cachedAt ?? null;
  const dataAge =
    riskData && referenceTs
      ? computeClimateDataAge({ assessedAt: referenceTs }, Date.now(), "fr")
      : null;
  const effectiveIsStale = Boolean(isStale || dataAge?.isStale);

  const cardBorderClass = isUnavailable
    ? "border-red-200/80"
    : isCached || effectiveIsStale
      ? "border-amber-200 hover:border-amber-400"
      : "border-slate-200 hover:border-sky-300";

  return (
    <Link
      to={`/cities/${city.slug}`}
      className={`group flex flex-col justify-between rounded-2xl border bg-white p-5 shadow-xs transition-all hover:-translate-y-0.5 hover:shadow-md ${cardBorderClass}`}
    >
      <div>
        <div className="flex items-start justify-between gap-3">
          <div>
            <h3 className="text-base font-bold text-[#0F2744] group-hover:text-sky-700">
              {city.name}
            </h3>
            <p className="text-xs text-slate-500">{city.region}</p>
          </div>
          <RiskBadge level={riskData?.overall_risk ?? null} size="sm" />
        </div>

        {loading ? (
          <div className="mt-5 space-y-2.5 animate-pulse">
            <div className="h-7 w-24 rounded-md bg-slate-100" />
            <div className="grid grid-cols-2 gap-2">
              <div className="h-10 rounded-lg bg-slate-100" />
              <div className="h-10 rounded-lg bg-slate-100" />
            </div>
          </div>
        ) : error ? (
          <div className="mt-4 rounded-xl border border-red-200 bg-red-50/70 p-3 text-xs text-red-700">
            <div className="flex items-center gap-1.5 font-semibold">
              <AlertTriangle className="h-3.5 w-3.5 shrink-0" />
              <span>Données indisponibles</span>
            </div>
            <p className="mt-1 line-clamp-2 text-red-600">{error}</p>
          </div>
        ) : riskData ? (
          <div className="mt-4">
            <div className="flex items-baseline justify-between">
              <div className="flex items-center gap-2">
                <Thermometer className="h-5 w-5 text-slate-400" />
                <span className="text-2xl font-bold text-slate-900">
                  {formatClimateNumber(riskData.weather_summary.temperature_c)}°C
                </span>
              </div>
              <span className="text-xs font-medium text-slate-600">
                {riskData.weather_summary.condition}
              </span>
            </div>

            <div className="mt-4 grid grid-cols-2 gap-2.5">
              <div className="rounded-xl bg-slate-50 px-3 py-2">
                <div className="flex items-center gap-1.5 text-[11px] font-medium text-slate-500">
                  <Wind className="h-3.5 w-3.5 text-sky-600" />
                  Wind
                </div>
                <div className="mt-0.5 text-sm font-semibold text-slate-900">
                  {formatClimateNumber(riskData.weather_summary.wind_speed_kmh)} km/h
                </div>
              </div>

              <div className="rounded-xl bg-slate-50 px-3 py-2">
                <div className="flex items-center gap-1.5 text-[11px] font-medium text-slate-500">
                  <CloudRain className="h-3.5 w-3.5 text-blue-600" />
                  Precipitation
                </div>
                <div className="mt-0.5 text-sm font-semibold text-slate-900">
                  {formatClimateNumber(riskData.weather_summary.precipitation_mm)} mm
                </div>
              </div>
            </div>
          </div>
        ) : null}
      </div>

      <div className="mt-4 flex flex-wrap items-center justify-between gap-2 border-t border-slate-100 pt-3 text-xs">
        {loading ? (
          <span className="text-slate-400">Chargement...</span>
        ) : isUnavailable ? (
          <span className="inline-flex items-center gap-1 font-medium text-red-700">
            <AlertTriangle className="h-3.5 w-3.5" />
            Indisponible
          </span>
        ) : effectiveIsStale ? (
          <span className="inline-flex items-center gap-1 font-semibold text-amber-800">
            <Clock className="h-3.5 w-3.5" />
            {isCached ? "Cache ancien" : "Données anciennes"}
            {dataAge ? ` · ${dataAge.label}` : ""}
          </span>
        ) : isCached ? (
          <span className="inline-flex items-center gap-1 font-semibold text-amber-700">
            <Database className="h-3.5 w-3.5" />
            En cache{dataAge ? ` · ${dataAge.label}` : ""}
          </span>
        ) : (
          <span className="inline-flex items-center gap-1 font-medium text-emerald-700">
            <CheckCircle2 className="h-3.5 w-3.5" />
            Actualisé{dataAge ? ` · ${dataAge.label}` : ""}
          </span>
        )}
        <span className="inline-flex items-center gap-1 font-semibold text-[#0F2744] group-hover:text-sky-700">
          Inspect
          <ArrowUpRight className="h-3.5 w-3.5" />
        </span>
      </div>
    </Link>
  );
}
