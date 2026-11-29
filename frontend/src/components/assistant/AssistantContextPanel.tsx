import {
  AlertCircle,
  AlertTriangle,
  CheckCircle2,
  Clock,
  CloudOff,
  Cpu,
  Database,
  Download,
  Loader2,
  MapPin,
  RefreshCw,
  ShieldCheck,
  User,
  Wifi,
  WifiOff,
} from "lucide-react";
import { MOROCCAN_CITIES } from "../../constants/cities";
import { computeClimateDataAge } from "../../services/aiPromptGuard";
import { computeCombinedClimateDataAge } from "../../services/weatherFreshness";
import type { CloudFailureInfo } from "../../services/aiService";
import type {
  AssistantLanguage,
  HybridAIStatus,
  LocalModelStatus,
  UserProfile,
} from "../../types/ai";
import type {
  CityMetadata,
  CityRiskResponse,
  DataOrigin,
  RiskLevel,
  RiskType,
  WeatherResponse,
} from "../../types/climate";
import { RiskBadge, formatClimateNumber } from "../RiskBadge";
import {
  formatCityDisplayName,
  sanitizeUiErrorText,
} from "./AssistantMessageCard";

export type CityContextLoadState =
  | "loading"
  | "success"
  | "error"
  | "unavailable";

const HAZARD_LABELS_FR: Record<RiskType, string> = {
  wind: "Vent",
  rain: "Pluie",
  heat: "Chaleur",
  frost: "Gel",
};

const LEVEL_LABELS_FR: Record<RiskLevel, string> = {
  low: "faible",
  moderate: "modéré",
  high: "élevé",
};

export const USER_PROFILE_OPTIONS: ReadonlyArray<{
  id: UserProfile;
  label: string;
  hint: string;
}> = [
  {
    id: "traveler",
    label: "Voyageur",
    hint: "Itinéraires, routes et déplacements",
  },
  {
    id: "family",
    label: "Famille",
    hint: "Enfants, proches vulnérables et sorties",
  },
  {
    id: "farmer",
    label: "Agriculteur",
    hint: "Cultures, irrigation et bétail",
  },
];

function getLocalStateBadge(
  localStatus: LocalModelStatus | null,
  isInitializing: boolean,
  initError: string | null,
  statusChecked: boolean,
): { label: string; className: string } {
  if (initError) {
    return {
      label: "Erreur d'initialisation",
      className: "border-red-200 bg-red-50 text-red-800",
    };
  }
  if (isInitializing || localStatus?.availability === "downloading") {
    return {
      label: "Initialisation en cours",
      className: "border-sky-200 bg-sky-50 text-sky-800",
    };
  }
  if (!statusChecked) {
    return {
      label: "Vérification...",
      className: "border-slate-200 bg-slate-50 text-slate-600",
    };
  }
  if (!localStatus || localStatus.availability === "unsupported" || localStatus.availability === "unavailable") {
    return {
      label: "Indisponible",
      className: "border-slate-200 bg-slate-100 text-slate-700",
    };
  }
  if (localStatus.availability === "downloadable") {
    return {
      label: "Téléchargement nécessaire",
      className: "border-amber-200 bg-amber-50 text-amber-800",
    };
  }
  return {
    label: "Disponible",
    className: "border-emerald-200 bg-emerald-50 text-emerald-700",
  };
}

function formatAssessedTimestamp(isoTimestamp: string): string {
  const parsed = new Date(isoTimestamp);
  if (Number.isNaN(parsed.getTime())) {
    return isoTimestamp;
  }
  return new Intl.DateTimeFormat("fr-FR", {
    timeZone: "Africa/Casablanca",
    day: "2-digit",
    month: "short",
    hour: "2-digit",
    minute: "2-digit",
  }).format(parsed);
}

interface AssistantContextPanelProps {
  selectedCitySlug: string;
  selectedCity: CityMetadata | undefined;
  cityState: CityContextLoadState;
  cityOrigin?: DataOrigin;
  cityCachedAt?: string | null;
  cityIsStale?: boolean;
  weather: WeatherResponse | null;
  risk: CityRiskResponse | null;
  cityError: string | null;
  onSelectCity: (slugOrNone: string) => void;
  onRefreshCity: () => void;
  profile: UserProfile;
  onSelectProfile: (profile: UserProfile) => void;
  hybridStatus: HybridAIStatus | null;
  isInitializingLocal: boolean;
  localDownloadProgress: number | null;
  localInitError: string | null;
  cloudFailure?: CloudFailureInfo | null;
  onInitializeLocal: () => void;
  disabled: boolean;
  language?: AssistantLanguage;
}

export function AssistantContextPanel({
  selectedCitySlug,
  selectedCity,
  cityState,
  cityOrigin = "unavailable",
  cityCachedAt = null,
  cityIsStale = false,
  weather,
  risk,
  cityError,
  onSelectCity,
  onRefreshCity,
  profile,
  onSelectProfile,
  hybridStatus,
  isInitializingLocal,
  localDownloadProgress,
  localInitError,
  cloudFailure = null,
  onInitializeLocal,
  disabled,
  language = "fr",
}: AssistantContextPanelProps) {
  const statusChecked = hybridStatus !== null;
  const localStatus = hybridStatus?.localStatus ?? null;
  const localBadge = getLocalStateBadge(
    localStatus,
    isInitializingLocal,
    localInitError,
    statusChecked,
  );
  const canInitializeManually =
    !isInitializingLocal && localStatus?.availability === "downloadable";

  const currentWeather = weather?.current ?? risk?.weather_summary ?? null;
  const displayCityMeta = weather?.city ?? risk?.city ?? selectedCity;

  const freshness = computeCombinedClimateDataAge(
    weather || risk
      ? {
          city: selectedCity ?? null,
          weather,
          riskAssessment: risk,
          assessedAt: risk?.assessed_at ?? null,
          retrievedAt: weather?.retrieved_at ?? cityCachedAt ?? null,
          dataOrigin: cityOrigin,
          isStale: cityIsStale,
        }
      : null,
    Date.now(),
    language,
  );

  const dataAge =
    weather || risk
      ? computeClimateDataAge(
          {
            city: selectedCity ?? null,
            weather,
            riskAssessment: risk,
            assessedAt: risk?.assessed_at ?? null,
            retrievedAt: weather?.retrieved_at ?? cityCachedAt ?? null,
          },
          Date.now(),
          language,
        )
      : null;
  const effectiveIsStale = cityIsStale || Boolean(dataAge?.isStale) || freshness.isStale;

  const safeCityError = cityError ? sanitizeUiErrorText(cityError) : "";

  return (
    <div className="space-y-4">
      {/* City + Profile Controls */}
      <section className="rounded-2xl border border-slate-200 bg-white p-5 shadow-xs">
        <div className="grid grid-cols-1 gap-5 lg:grid-cols-2">
          {/* City Selector */}
          <div>
            <div className="flex items-center justify-between gap-2">
              <label
                htmlFor="assistant-city-select"
                className="flex items-center gap-1.5 text-xs font-bold tracking-wider text-slate-600 uppercase"
              >
                <MapPin className="h-3.5 w-3.5 text-[#0F2744]" />
                Ville marocaine
              </label>
              {selectedCity && (
                <button
                  type="button"
                  onClick={onRefreshCity}
                  disabled={cityState === "loading"}
                  className="inline-flex items-center gap-1 rounded-lg border border-slate-200 bg-slate-50 px-2.5 py-1 text-[11px] font-semibold text-slate-700 hover:bg-slate-100 disabled:opacity-50"
                >
                  <RefreshCw
                    className={`h-3 w-3 ${cityState === "loading" ? "animate-spin" : ""}`}
                  />
                  Actualiser
                </button>
              )}
            </div>

            <select
              id="assistant-city-select"
              value={selectedCitySlug}
              onChange={(e) => onSelectCity(e.target.value)}
              disabled={disabled}
              className="mt-2 w-full rounded-xl border border-slate-200 bg-slate-50 px-3.5 py-2.5 text-sm font-medium text-slate-900 focus:border-sky-500 focus:bg-white focus:outline-none disabled:opacity-60"
            >
              {MOROCCAN_CITIES.map((city) => (
                <option key={city.slug} value={city.slug}>
                  {formatCityDisplayName(city)} ({city.region})
                </option>
              ))}
              <option value="">Aucune ville (sans données locales)</option>
            </select>

            {/* Live Weather & Risk Engine Status */}
            <div className="mt-3">
              {cityState === "loading" && (
                <div
                  role="status"
                  className="flex items-center gap-2 rounded-xl border border-slate-200 bg-slate-50 px-3.5 py-2.5 text-xs text-slate-600"
                >
                  <Loader2 className="h-4 w-4 animate-spin text-[#0F2744]" />
                  <span>
                    Chargement météo et évaluation Risk Engine pour{" "}
                    {formatCityDisplayName(selectedCity)}...
                  </span>
                </div>
              )}

              {cityState === "error" && (
                <div
                  role="alert"
                  className="flex items-start justify-between gap-2 rounded-xl border border-red-200 bg-red-50 px-3.5 py-2.5 text-xs text-red-800"
                >
                  <div className="flex items-start gap-2">
                    <AlertCircle className="mt-0.5 h-4 w-4 shrink-0 text-red-600" />
                    <div>
                      <p className="font-semibold">
                        Données météo / Risk Engine indisponibles
                      </p>
                      <p className="mt-0.5 text-red-700">
                        {safeCityError ||
                          "Impossible de récupérer les données backend."}
                      </p>
                    </div>
                  </div>
                  {selectedCity && (
                    <button
                      type="button"
                      onClick={onRefreshCity}
                      className="shrink-0 rounded-lg border border-red-200 bg-white px-2.5 py-1 text-[11px] font-semibold text-red-700 hover:bg-red-100"
                    >
                      Réessayer
                    </button>
                  )}
                </div>
              )}

              {cityState === "unavailable" && (
                <div
                  role="status"
                  className="flex items-start gap-2 rounded-xl border border-amber-200 bg-amber-50 px-3.5 py-2.5 text-xs text-amber-900"
                >
                  <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0 text-amber-600" />
                  <span>
                    Aucune donnée météo ni évaluation du Risk Engine active.
                    L'assistant répondra avec prudence sans inventer de mesures.
                  </span>
                </div>
              )}

              {cityState === "success" && (currentWeather || risk) && displayCityMeta && (
                <div
                  className={`rounded-xl border p-3 text-xs ${
                    cityOrigin === "cache" || effectiveIsStale
                      ? "border-amber-200 bg-amber-50/50"
                      : "border-slate-200 bg-slate-50/80"
                  }`}
                >
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <div className="flex flex-wrap items-center gap-2">
                      <span className="font-bold text-[#0F2744]">
                        {formatCityDisplayName(displayCityMeta)}
                      </span>
                      {/* Weather Freshness Badge */}
                      <span
                        className={`inline-flex items-center gap-1 rounded-full border px-2 py-0.5 text-[10px] font-semibold ${
                          freshness.status === "live"
                            ? "border-emerald-200 bg-emerald-50 text-emerald-800"
                            : freshness.status === "cache"
                              ? "border-amber-300 bg-amber-100 text-amber-900"
                              : freshness.status === "outdated"
                                ? "border-amber-400 bg-amber-100 text-amber-950 font-bold"
                                : "border-slate-200 bg-slate-100 text-slate-700"
                        }`}
                      >
                        {freshness.status === "cache" ? (
                          <Database className="h-3 w-3" />
                        ) : freshness.status === "outdated" ? (
                          <Clock className="h-3 w-3" />
                        ) : freshness.status === "live" ? (
                          <CheckCircle2 className="h-3 w-3" />
                        ) : (
                          <AlertTriangle className="h-3 w-3" />
                        )}
                        {freshness.statusLabel}
                      </span>
                      {cityOrigin === "cache" ? (
                        <span className="sr-only">Cache local (IndexedDB)</span>
                      ) : (
                        <span className="sr-only">Données actualisées</span>
                      )}
                      {currentWeather && (
                        <>
                          <span className="font-semibold text-slate-800">
                            {formatClimateNumber(currentWeather.temperature_c)} °C
                          </span>
                          <span className="text-slate-600">
                            · Vent{" "}
                            {formatClimateNumber(currentWeather.wind_speed_kmh)}{" "}
                            km/h
                          </span>
                          <span className="text-slate-600">
                            · Pluie{" "}
                            {formatClimateNumber(currentWeather.precipitation_mm)}{" "}
                            mm
                          </span>
                          {currentWeather.relative_humidity_percent !== null && (
                            <span className="text-slate-600">
                              · Humidité{" "}
                              {formatClimateNumber(
                                currentWeather.relative_humidity_percent,
                              )}
                              %
                            </span>
                          )}
                        </>
                      )}
                    </div>
                    <RiskBadge level={risk?.overall_risk ?? null} size="sm" />
                  </div>

                  {currentWeather && (
                    <p className="mt-1.5 text-[11px] text-slate-600">
                      Conditions : {currentWeather.condition}
                      {currentWeather.apparent_temperature_c !== null
                        ? ` · Ressenti ${formatClimateNumber(currentWeather.apparent_temperature_c)} °C`
                        : ""}
                      {` · Relevé : ${currentWeather.observed_at}`}
                    </p>
                  )}

                  {risk ? (
                    <div className="mt-2 flex flex-wrap gap-1.5">
                      {risk.risks.map((item) => (
                        <span
                          key={item.risk_type}
                          className="inline-flex items-center gap-1 rounded-md border border-slate-200 bg-white px-2 py-0.5 text-[11px] font-medium text-slate-700"
                        >
                          <span>{HAZARD_LABELS_FR[item.risk_type]} :</span>
                          <span className="font-semibold">
                            {LEVEL_LABELS_FR[item.risk_level]}
                          </span>
                          <span className="text-slate-500">
                            ({formatClimateNumber(item.measured_value)} {item.unit})
                          </span>
                        </span>
                      ))}
                    </div>
                  ) : (
                    <p className="mt-2 text-[11px] font-medium text-amber-800">
                      Évaluation Risk Engine absente pour cette entrée en cache.
                    </p>
                  )}

                  <div className="mt-2 flex flex-wrap items-center gap-2 text-[11px] text-slate-500">
                    {risk && (
                      <span>
                        Évaluation Risk Engine :{" "}
                        {formatAssessedTimestamp(risk.assessed_at)}
                      </span>
                    )}
                    {cityOrigin === "cache" && cityCachedAt && (
                      <span>
                        · Reçues en cache : {formatAssessedTimestamp(cityCachedAt)}
                      </span>
                    )}
                    {dataAge && (
                      <span>
                        · Ancienneté : {dataAge.label} ({freshness.relativeTimeLabel})
                        {effectiveIsStale ? " (données anciennes)" : ""}
                      </span>
                    )}
                  </div>

                  {effectiveIsStale && (
                    <div
                      role="alert"
                      className="mt-2 flex items-start gap-2 rounded-lg border border-amber-200 bg-amber-50 px-2.5 py-1.5 text-[11px] text-amber-900"
                    >
                      <AlertTriangle className="mt-0.5 h-3.5 w-3.5 shrink-0 text-amber-600" />
                      <span>
                        Attention : ces données météorologiques datent de{" "}
                        {dataAge?.label ?? "longtemps"}. Pensez à actualiser avant de prendre
                        une décision.
                      </span>
                    </div>
                  )}
                </div>
              )}
            </div>
          </div>

          {/* Profile Selector */}
          <div>
            <span className="flex items-center gap-1.5 text-xs font-bold tracking-wider text-slate-600 uppercase">
              <User className="h-3.5 w-3.5 text-[#0F2744]" />
              Profil utilisateur
            </span>
            <div
              role="radiogroup"
              aria-label="Profil utilisateur"
              className="mt-2 grid grid-cols-1 gap-2 sm:grid-cols-3"
            >
              {USER_PROFILE_OPTIONS.map((option) => {
                const isSelected = profile === option.id;
                return (
                  <button
                    key={option.id}
                    type="button"
                    role="radio"
                    aria-checked={isSelected}
                    disabled={disabled}
                    onClick={() => onSelectProfile(option.id)}
                    className={`rounded-xl border px-3 py-2.5 text-left transition disabled:opacity-60 ${
                      isSelected
                        ? "border-[#0F2744] bg-[#0F2744] text-white shadow-xs"
                        : "border-slate-200 bg-slate-50 text-slate-700 hover:border-sky-300 hover:bg-sky-50"
                    }`}
                  >
                    <div className="text-xs font-bold">{option.label}</div>
                    <div
                      className={`mt-0.5 text-[11px] ${
                        isSelected ? "text-sky-100" : "text-slate-500"
                      }`}
                    >
                      {option.hint}
                    </div>
                  </button>
                );
              })}
            </div>
          </div>
        </div>
      </section>

      {/* Hybrid AI Engines & Manual Gemini Nano Controls */}
      <section className="rounded-2xl border border-slate-200 bg-white p-4 shadow-xs">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div className="flex flex-wrap items-center gap-2 text-xs">
            <span
              className={`inline-flex items-center gap-1.5 rounded-full border px-2.5 py-1 font-semibold ${
                hybridStatus?.networkOnline !== false
                  ? "border-emerald-200 bg-emerald-50 text-emerald-700"
                  : "border-amber-200 bg-amber-50 text-amber-800"
              }`}
            >
              {hybridStatus?.networkOnline !== false ? (
                <>
                  <Wifi className="h-3.5 w-3.5" />
                  En ligne
                </>
              ) : (
                <>
                  <WifiOff className="h-3.5 w-3.5" />
                  Hors ligne
                </>
              )}
            </span>

            <span
              className={`inline-flex items-center gap-1.5 rounded-full border px-2.5 py-1 font-semibold ${
                !statusChecked
                  ? "border-slate-200 bg-slate-50 text-slate-600"
                  : hybridStatus?.cloudEligible && cloudFailure
                    ? "border-amber-200 bg-amber-50 text-amber-900"
                    : hybridStatus?.cloudEligible
                      ? "border-sky-200 bg-sky-50 text-sky-800"
                      : "border-slate-200 bg-slate-100 text-slate-700"
              }`}
            >
              {!statusChecked ? (
                <>
                  <Loader2 className="h-3.5 w-3.5 animate-spin" />
                  Vérification Cloud...
                </>
              ) : hybridStatus?.cloudEligible && cloudFailure ? (
                <>
                  <AlertTriangle className="h-3.5 w-3.5" />
                  {cloudFailure.badgeLabel}
                </>
              ) : hybridStatus?.cloudEligible ? (
                <>
                  <CheckCircle2 className="h-3.5 w-3.5" />
                  Gemini Cloud prêt
                </>
              ) : (
                <>
                  <CloudOff className="h-3.5 w-3.5" />
                  Cloud indisponible (repli actif)
                </>
              )}
            </span>

            <span
              className={`inline-flex items-center gap-1.5 rounded-full border px-2.5 py-1 font-semibold ${localBadge.className}`}
            >
              <Cpu className="h-3.5 w-3.5" />
              Gemini Nano : {localBadge.label}
              {isInitializingLocal && localDownloadProgress !== null
                ? ` (${Math.round(localDownloadProgress * 100)}%)`
                : ""}
            </span>

            <span className="inline-flex items-center gap-1.5 rounded-full border border-emerald-200 bg-emerald-50 px-2.5 py-1 font-semibold text-emerald-800">
              <ShieldCheck className="h-3.5 w-3.5" />
              Mode déterministe : prêt hors ligne
            </span>
          </div>

          {canInitializeManually && (
            <button
              type="button"
              onClick={onInitializeLocal}
              disabled={disabled}
              className="inline-flex items-center gap-1.5 rounded-xl border border-[#0F2744] bg-white px-3 py-1.5 text-xs font-semibold text-[#0F2744] transition hover:bg-[#0F2744] hover:text-white disabled:opacity-50"
            >
              <Download className="h-3.5 w-3.5" />
              Initialiser Gemini Nano
            </button>
          )}
        </div>


        {localInitError ? (
          <p role="alert" className="mt-2.5 text-xs text-red-700">
            {localInitError}
          </p>
        ) : isInitializingLocal || localStatus?.availability === "downloading" ? (
          <p className="mt-2.5 text-xs text-sky-700">
            Téléchargement et initialisation de Gemini Nano en cours...
          </p>
        ) : localStatus?.availability === "downloadable" ? (
          <p className="mt-2.5 text-xs text-slate-500">
            Téléchargement manuel requis : aucun téléchargement automatique n'est
            déclenché sans votre accord.
          </p>
        ) : (
          localStatus &&
          (localStatus.availability === "unsupported" ||
            localStatus.availability === "unavailable") && (
            <p className="mt-2.5 text-xs text-slate-500">
              Gemini Nano local n'est pas compatible ou disponible sur ce
              navigateur. L'assistant continue de fonctionner sans blocage via
              Gemini Cloud ou le mode secours déterministe.
            </p>
          )
        )}
      </section>
    </div>
  );
}
