import { Suspense, lazy } from "react";
import { Link, useNavigate, useParams } from "react-router-dom";
import {
  AlertTriangle,
  ArrowLeft,
  Clock,
  CloudRain,
  Database,
  Droplets,
  MapPin,
  RefreshCw,
  ShieldCheck,
  Thermometer,
  Wind,
} from "lucide-react";
import { NetworkStatusBanner } from "../components/NetworkStatusBanner";
import { RiskBadge } from "../components/RiskBadge";
import { RiskBreakdownCard } from "../components/RiskBreakdownCard";
import { ErrorState, LoadingState } from "../components/StateBanner";
import { MOROCCAN_CITIES, resolveCity } from "../constants/cities";
import { useCityDetails } from "../hooks/useClimateData";
import { computeClimateDataAge } from "../services/aiPromptGuard";

const ForecastCharts = lazy(() =>
  import("../components/ForecastCharts").then((module) => ({
    default: module.ForecastCharts,
  })),
);

export function CityDetailsPage() {
  const { citySlug } = useParams<{ citySlug?: string }>();
  const navigate = useNavigate();
  const rawSlug = citySlug ?? "rabat";
  const resolvedCity = resolveCity(rawSlug);
  const selectedSlug = resolvedCity?.slug ?? "";
  const {
    weather,
    risk,
    loading,
    error,
    origin,
    cachedAt,
    lastRefreshedAt,
    isStale,
    isOnline,
    isReconnecting,
    reconnectedAt,
    refresh,
  } = useCityDetails(rawSlug);

  const currentWeather = weather?.current ?? risk?.weather_summary ?? null;
  const cityInfo = weather?.city ?? risk?.city ?? resolvedCity;
  const dailyForecast = weather ? weather.daily.slice(0, 3) : [];
  const referenceTimestamp =
    risk?.assessed_at ?? weather?.retrieved_at ?? cachedAt ?? null;
  const dataAge = referenceTimestamp
    ? computeClimateDataAge(
        {
          city: cityInfo ?? null,
          weather,
          riskAssessment: risk,
          assessedAt: risk?.assessed_at ?? null,
          retrievedAt: weather?.retrieved_at ?? cachedAt ?? null,
        },
        Date.now(),
        "fr",
      )
    : null;
  const effectiveIsStale = Boolean(isStale || dataAge?.isStale);

  return (
    <div className="space-y-6">
      <NetworkStatusBanner
        isOnline={isOnline}
        isReconnecting={isReconnecting}
        reconnectedAt={reconnectedAt}
        origin={origin}
        referenceTimestamp={referenceTimestamp}
        lastRefreshedAt={lastRefreshedAt ?? cachedAt}
        isLoading={loading}
        onRefresh={resolvedCity ? refresh : undefined}
        language="fr"
      />

      {/* City Switcher & Actions */}
      <div className="flex flex-col gap-4 rounded-2xl border border-slate-200 bg-white p-5 shadow-xs">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <Link
            to="/"
            className="inline-flex items-center gap-1.5 text-xs font-semibold text-[#0F2744] hover:text-sky-700"
          >
            <ArrowLeft className="h-4 w-4" />
            Back to Dashboard
          </Link>

          <div className="flex flex-wrap items-center gap-2.5">
            <label
              htmlFor="city-selector"
              className="text-xs font-semibold text-slate-600"
            >
              Select City:
            </label>
            <select
              id="city-selector"
              value={selectedSlug}
              onChange={(e) => {
                if (e.target.value) {
                  navigate(`/cities/${e.target.value}`);
                }
              }}
              className="rounded-xl border border-slate-200 bg-slate-50 px-3 py-1.5 text-sm font-medium text-slate-900 focus:border-sky-500 focus:outline-none"
            >
              {!resolvedCity && (
                <option value="" disabled>
                  Select a supported city...
                </option>
              )}
              {MOROCCAN_CITIES.map((city) => (
                <option key={city.slug} value={city.slug}>
                  {city.name} ({city.region})
                </option>
              ))}
            </select>

            <button
              type="button"
              onClick={refresh}
              disabled={loading || !resolvedCity || !isOnline}
              className="inline-flex items-center gap-1.5 rounded-xl bg-[#0F2744] px-3.5 py-1.5 text-xs font-semibold text-white hover:bg-[#163a63] disabled:cursor-not-allowed disabled:opacity-60"
            >
              <RefreshCw
                className={`h-3.5 w-3.5 ${loading ? "animate-spin" : ""}`}
              />
              {isOnline ? "Refresh" : "Offline (Cache)"}
            </button>
          </div>
        </div>

        <div className="flex flex-wrap gap-1.5">
          {MOROCCAN_CITIES.map((city) => {
            const isActive = resolvedCity?.slug === city.slug;
            return (
              <Link
                key={city.slug}
                to={`/cities/${city.slug}`}
                className={`rounded-lg px-2.5 py-1 text-xs font-semibold transition ${
                  isActive
                    ? "bg-[#0F2744] text-white"
                    : "bg-slate-100 text-slate-600 hover:bg-slate-200"
                }`}
              >
                {city.name}
              </Link>
            );
          })}
        </div>
      </div>

      {loading ? (
        <LoadingState
          message={`Fetching climate telemetry and deterministic risks for ${resolvedCity ? resolvedCity.name : rawSlug}...`}
        />
      ) : error || !currentWeather || !cityInfo ? (
        <ErrorState
          title={
            resolvedCity
              ? isOnline
                ? "Unable to load city climate details"
                : "Données indisponibles hors ligne pour cette ville"
              : "Unsupported city"
          }
          message={
            error || "Aucune donnée météo ou évaluation Risk Engine disponible."
          }
          onRetry={resolvedCity && isOnline ? refresh : undefined}
        />
      ) : (
        <>
          {/* Weather Summary Banner */}
          <section
            className={`rounded-2xl border bg-white p-6 shadow-xs ${
              origin === "cache" || effectiveIsStale
                ? "border-amber-200"
                : "border-slate-200"
            }`}
          >
            <div className="flex flex-col justify-between gap-4 border-b border-slate-100 pb-5 md:flex-row md:items-center">
              <div>
                <div className="flex flex-wrap items-center gap-2.5">
                  <h2 className="text-2xl font-bold tracking-tight text-[#0F2744]">
                    {cityInfo.name}
                  </h2>
                  <RiskBadge level={risk?.overall_risk ?? null} />
                  {origin === "cache" ? (
                    <span className="inline-flex items-center gap-1 rounded-full border border-amber-300 bg-amber-50 px-2.5 py-0.5 text-xs font-semibold text-amber-900">
                      <Database className="h-3.5 w-3.5" />
                      Données en cache (IndexedDB)
                    </span>
                  ) : (
                    <span className="inline-flex items-center gap-1 rounded-full border border-emerald-200 bg-emerald-50 px-2.5 py-0.5 text-xs font-semibold text-emerald-800">
                      <ShieldCheck className="h-3.5 w-3.5" />
                      Données actualisées (Live)
                    </span>
                  )}
                  {dataAge && (
                    <span
                      className={`inline-flex items-center gap-1 rounded-full border px-2.5 py-0.5 text-xs font-semibold ${
                        effectiveIsStale
                          ? "border-orange-300 bg-orange-50 text-orange-900"
                          : "border-slate-200 bg-slate-50 text-slate-700"
                      }`}
                    >
                      <Clock className="h-3.5 w-3.5" />
                      Ancienneté : {dataAge.label}
                      {effectiveIsStale ? " (données anciennes)" : ""}
                    </span>
                  )}
                </div>
                <p className="mt-1.5 flex flex-wrap items-center gap-3 text-xs text-slate-500">
                  <span className="inline-flex items-center gap-1">
                    <MapPin className="h-3.5 w-3.5" />
                    {cityInfo.region} ({cityInfo.latitude.toFixed(4)},{" "}
                    {cityInfo.longitude.toFixed(4)})
                  </span>
                  <span>Observed: {currentWeather.observed_at}</span>
                  <span>Timezone: {weather?.timezone ?? "Africa/Casablanca"}</span>
                </p>
              </div>

              <div className="text-left md:text-right">
                <div className="text-3xl font-bold text-[#0F2744]">
                  {currentWeather.temperature_c.toFixed(1)}°C
                </div>
                <div className="text-sm font-medium text-slate-600">
                  {currentWeather.condition}
                </div>
              </div>
            </div>

            {effectiveIsStale && (
              <div
                role="alert"
                className="mt-4 flex items-start gap-2 rounded-xl border border-amber-200 bg-amber-50 px-4 py-2.5 text-xs text-amber-950"
              >
                <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0 text-amber-700" />
                <span>
                  Attention : ces données datent de {dataAge?.label ?? "plus d'une heure"} et peuvent ne plus refléter les conditions actuelles.
                </span>
              </div>
            )}

            <div className="mt-5 grid grid-cols-2 gap-4 sm:grid-cols-4">
              <div className="rounded-xl bg-slate-50 p-3.5">
                <div className="flex items-center gap-1.5 text-xs font-medium text-slate-500">
                  <Thermometer className="h-4 w-4 text-amber-600" />
                  Feels Like
                </div>
                <div className="mt-1 text-lg font-bold text-slate-900">
                  {currentWeather.apparent_temperature_c !== null
                    ? `${currentWeather.apparent_temperature_c.toFixed(1)}°C`
                    : "N/A"}
                </div>
              </div>

              <div className="rounded-xl bg-slate-50 p-3.5">
                <div className="flex items-center gap-1.5 text-xs font-medium text-slate-500">
                  <Wind className="h-4 w-4 text-sky-600" />
                  Wind Speed
                </div>
                <div className="mt-1 text-lg font-bold text-slate-900">
                  {currentWeather.wind_speed_kmh.toFixed(1)} km/h
                </div>
              </div>

              <div className="rounded-xl bg-slate-50 p-3.5">
                <div className="flex items-center gap-1.5 text-xs font-medium text-slate-500">
                  <CloudRain className="h-4 w-4 text-blue-600" />
                  Precipitation
                </div>
                <div className="mt-1 text-lg font-bold text-slate-900">
                  {currentWeather.precipitation_mm.toFixed(1)} mm
                </div>
              </div>

              <div className="rounded-xl bg-slate-50 p-3.5">
                <div className="flex items-center gap-1.5 text-xs font-medium text-slate-500">
                  <Droplets className="h-4 w-4 text-cyan-600" />
                  Humidity
                </div>
                <div className="mt-1 text-lg font-bold text-slate-900">
                  {currentWeather.relative_humidity_percent !== null
                    ? `${currentWeather.relative_humidity_percent.toFixed(0)}%`
                    : "N/A"}
                </div>
              </div>
            </div>

            {risk && (
              <p className="mt-4 rounded-xl border border-slate-200 bg-slate-50 px-4 py-2.5 text-xs text-slate-600">
                {risk.disclaimer}
              </p>
            )}
          </section>

          {/* Deterministic Risk Breakdown */}
          <section className="space-y-3">
            <div>
              <h3 className="text-base font-bold text-[#0F2744]">
                Deterministic Hazard Assessments
              </h3>
              <p className="text-xs text-slate-500">
                Computed in Python from Open-Meteo measurements using
                experimental prototype thresholds.
              </p>
            </div>
            {risk ? (
              <div className="grid grid-cols-1 gap-4 md:grid-cols-2">
                {risk.risks.map((item) => (
                  <RiskBreakdownCard key={item.risk_type} item={item} />
                ))}
              </div>
            ) : (
              <div
                role="alert"
                className="rounded-2xl border border-amber-200 bg-amber-50 p-4 text-xs text-amber-900"
              >
                Évaluation Risk Engine absente dans le cache local pour cette
                ville. Aucun niveau de risque n'est recalculé côté navigateur.
              </div>
            )}
          </section>

          {/* Hourly Forecast Charts */}
          <section className="space-y-3">
            <div>
              <h3 className="text-base font-bold text-[#0F2744]">
                Hourly Forecast Outlook
              </h3>
              <p className="text-xs text-slate-500">
                Upcoming 24-hour meteorological trend from Open-Meteo
              </p>
            </div>
            {weather ? (
              <Suspense
                fallback={
                  <LoadingState message="Loading 24-hour forecast charts..." />
                }
              >
                <ForecastCharts hourly={weather.hourly} />
              </Suspense>
            ) : (
              <div className="rounded-2xl border border-slate-200 bg-white p-5 text-xs text-slate-600">
                Prévisions horaires détaillées non enregistrées en cache local
                (seule la synthèse des risques du Dashboard était en cache).
                Ouvrez cette fiche en ligne pour mettre en cache les courbes 24h
                et les prévisions sur 3 jours.
              </div>
            )}
          </section>

          {/* 3-Day Daily Forecast */}
          <section className="rounded-2xl border border-slate-200 bg-white p-5 shadow-xs">
            <h3 className="text-base font-bold text-[#0F2744]">
              3-Day Daily Forecast
            </h3>
            <p className="mt-0.5 text-xs text-slate-500">
              Daily maximum/minimum temperature, total precipitation, and peak
              wind speed
            </p>

            {!weather ? (
              <p className="mt-4 text-xs text-slate-500">
                Prévisions journalières indisponibles hors ligne tant que cette
                page détaillée n'a pas été consultée en ligne.
              </p>
            ) : dailyForecast.length === 0 ? (
              <p className="mt-4 text-sm text-slate-500">
                No daily forecast entries returned.
              </p>
            ) : (
              <div className="mt-4 overflow-x-auto">
                <table className="w-full min-w-[540px] text-left text-sm">
                  <thead>
                    <tr className="border-b border-slate-200 text-xs font-semibold tracking-wider text-slate-500 uppercase">
                      <th className="py-2.5 pr-4">Date</th>
                      <th className="py-2.5 pr-4">Condition</th>
                      <th className="py-2.5 pr-4">Temp Min / Max</th>
                      <th className="py-2.5 pr-4">Precip Sum</th>
                      <th className="py-2.5">Max Wind</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-100">
                    {dailyForecast.map((day) => (
                      <tr key={day.date} className="hover:bg-slate-50">
                        <td className="py-3 pr-4 font-semibold text-slate-900">
                          {day.date}
                        </td>
                        <td className="py-3 pr-4 text-slate-600">
                          {day.condition}
                        </td>
                        <td className="py-3 pr-4 font-medium text-slate-800">
                          {day.temperature_min_c.toFixed(1)}°C /{" "}
                          {day.temperature_max_c.toFixed(1)}°C
                        </td>
                        <td className="py-3 pr-4 text-slate-700">
                          {day.precipitation_sum_mm.toFixed(1)} mm
                        </td>
                        <td className="py-3 text-slate-700">
                          {day.wind_speed_max_kmh.toFixed(1)} km/h
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )}
          </section>
        </>
      )}
    </div>
  );
}
