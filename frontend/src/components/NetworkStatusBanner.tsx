import {
  AlertTriangle,
  CheckCircle2,
  Clock,
  Database,
  RefreshCw,
  Wifi,
  WifiOff,
} from "lucide-react";
import { computeClimateDataAge } from "../services/aiPromptGuard";
import type { AssistantLanguage } from "../types/ai";
import type { DataOrigin } from "../types/climate";

export interface NetworkStatusBannerProps {
  isOnline: boolean;
  isReconnecting?: boolean;
  reconnectedAt?: string | null;
  origin: DataOrigin;
  referenceTimestamp?: string | null;
  lastRefreshedAt?: string | null;
  cachedCount?: number;
  totalCount?: number;
  isLoading?: boolean;
  onRefresh?: () => void;
  language?: AssistantLanguage;
  compact?: boolean;
}

function formatCasablancaTime(iso: string, language: AssistantLanguage): string {
  const parsed = new Date(iso);
  if (Number.isNaN(parsed.getTime())) {
    return iso;
  }
  return new Intl.DateTimeFormat(language === "fr" ? "fr-FR" : "en-GB", {
    timeZone: "Africa/Casablanca",
    day: "2-digit",
    month: "short",
    hour: "2-digit",
    minute: "2-digit",
  }).format(parsed);
}

export function NetworkStatusBanner({
  isOnline,
  isReconnecting = false,
  reconnectedAt = null,
  origin,
  referenceTimestamp = null,
  lastRefreshedAt = null,
  cachedCount,
  totalCount,
  isLoading = false,
  onRefresh,
  language = "fr",
  compact = false,
}: NetworkStatusBannerProps) {
  const isFr = language === "fr";
  const dataAge = referenceTimestamp
    ? computeClimateDataAge({ assessedAt: referenceTimestamp }, Date.now(), language)
    : null;
  const isStale = Boolean(dataAge?.isStale);
  const usingCache = origin === "cache";
  const showReconnected = isOnline && (isReconnecting || Boolean(reconnectedAt));

  let containerClass =
    "border-slate-200/90 bg-white/80 text-slate-700";
  let Icon = Wifi;
  let iconClass = "text-emerald-600";

  if (!isOnline) {
    containerClass = "border-amber-300 bg-amber-50 text-amber-950";
    Icon = WifiOff;
    iconClass = "text-amber-700";
  } else if (showReconnected && (isReconnecting || isLoading)) {
    containerClass = "border-sky-200 bg-sky-50 text-sky-900";
    Icon = RefreshCw;
    iconClass = "animate-spin text-sky-700";
  } else if (usingCache || isStale) {
    containerClass = "border-amber-200 bg-amber-50/90 text-amber-900";
    Icon = usingCache ? Database : AlertTriangle;
    iconClass = "text-amber-700";
  } else if (origin === "unavailable") {
    containerClass = "border-slate-200 bg-slate-100 text-slate-800";
    Icon = WifiOff;
    iconClass = "text-slate-600";
  } else if (showReconnected) {
    containerClass = "border-emerald-200 bg-emerald-50 text-emerald-900";
    Icon = CheckCircle2;
    iconClass = "text-emerald-700";
  }

  let headline = "";
  let detail = "";

  if (!isOnline) {
    headline = isFr ? "Vous êtes hors ligne" : "You are offline";
    if (usingCache) {
      const countText =
        typeof cachedCount === "number" && typeof totalCount === "number"
          ? isFr
            ? ` (${cachedCount}/${totalCount} villes)`
            : ` (${cachedCount}/${totalCount} cities)`
          : "";
      detail = isFr
        ? `Données issues du cache local IndexedDB${countText}. Il ne s'agit pas de mesures en temps réel.`
        : `Displaying locally cached IndexedDB data${countText}. Cached readings are not live real-time telemetry.`;
    } else if (origin === "unavailable") {
      detail = isFr
        ? "Aucune donnée météo ou évaluation Risk Engine n'est disponible en cache local."
        : "No cached weather or Risk Engine data are available locally.";
    } else {
      detail = isFr
        ? "Connexion Internet absente. Les actualisations reprendront automatiquement au retour du réseau."
        : "No Internet connection. Live updates will resume automatically upon reconnection.";
    }
  } else if (showReconnected) {
    headline =
      isReconnecting || isLoading
        ? isFr
          ? "Connexion rétablie — mise à jour des données en cours..."
          : "Connection restored — refreshing live data..."
        : isFr
          ? "Connexion rétablie — données actualisées"
          : "Connection restored — data updated";
    detail =
      usingCache && !isLoading
        ? isFr
          ? "Certaines données proviennent encore du cache local. Actualisez pour récupérer les dernières mesures."
          : "Some views still show cached data. Refresh to retrieve live backend measurements."
        : isFr
          ? "Synchronisation avec le backend ClimaSafe en cours ou terminée."
          : "Synchronized with live ClimaSafe backend.";
  } else if (usingCache) {
    headline = isFr
      ? "Données locales en cache (mode repli)"
      : "Showing cached IndexedDB data (fallback)";
    detail = isFr
      ? "Le backend n'a pas pu fournir de données en direct ; dernières mesures valides affichées avec leur ancienneté."
      : "Live backend unreachable; displaying the latest validated cached records with explicit data age.";
  } else if (origin === "unavailable") {
    headline = isFr
      ? "En ligne — données climatiques indisponibles"
      : "Online — climate data unavailable";
    detail = isFr
      ? isLoading
        ? "Chargement des observations réelles en cours..."
        : "Aucune donnée météo récente ou en cache n'est disponible."
      : isLoading
        ? "Loading live observations..."
        : "No live or cached climate data available.";
  } else if (isStale) {
    headline = isFr
      ? "En ligne — données anciennes détectées"
      : "Online — stale measurements detected";
    detail = isFr
      ? "Les mesures reçues dépassent le seuil de fraîcheur ; actualisez dès que possible."
      : "Received measurements exceed freshness threshold; refresh when possible.";
  } else {
    headline = isFr
      ? "En ligne — données actualisées"
      : "Online — live data";
    detail = isFr
      ? "Mesures Open-Meteo et évaluations Risk Engine Python synchronisées."
      : "Open-Meteo observations and Python Risk Engine assessments synchronized.";
  }

  const refreshTimestamp = lastRefreshedAt ?? referenceTimestamp;

  return (
    <div
      role="status"
      aria-live="polite"
      className={`flex flex-wrap items-center justify-between gap-3 rounded-2xl border ${
        compact ? "px-3.5 py-2 text-xs" : "px-4 py-2.5 text-xs"
      } ${containerClass}`}
    >
      <div className="flex min-w-0 flex-1 items-start gap-2.5">
        <Icon className={`mt-0.5 h-4 w-4 shrink-0 ${iconClass}`} />
        <div className="min-w-0 space-y-0.5">
          <div className="flex flex-wrap items-center gap-2">
            <span className="font-bold">{headline}</span>
            {origin === "live" && !isStale && isOnline && (
              <span className="inline-flex items-center gap-1 rounded-full border border-emerald-200 bg-emerald-50 px-2 py-0.5 text-[10px] font-semibold text-emerald-800">
                <CheckCircle2 className="h-3 w-3" />
                {isFr ? "Actualisé" : "Live"}
              </span>
            )}
            {usingCache && (
              <span className="inline-flex items-center gap-1 rounded-full border border-amber-300 bg-white/90 px-2 py-0.5 text-[10px] font-semibold text-amber-900">
                <Database className="h-3 w-3" />
                {isFr ? "Cache local" : "Cached"}
              </span>
            )}
            {origin === "unavailable" && !isLoading && (
              <span className="inline-flex items-center gap-1 rounded-full border border-slate-300 bg-white/90 px-2 py-0.5 text-[10px] font-semibold text-slate-700">
                <WifiOff className="h-3 w-3" />
                {isFr ? "Indisponible" : "Unavailable"}
              </span>
            )}
            {dataAge && (
              <span
                className={`inline-flex items-center gap-1 rounded-full border px-2 py-0.5 text-[10px] font-semibold ${
                  isStale
                    ? "border-amber-300 bg-amber-100 text-amber-950"
                    : "border-slate-200 bg-white/80 text-slate-700"
                }`}
              >
                <Clock className="h-3 w-3" />
                {isFr ? `Ancienneté : ${dataAge.label}` : `Age: ${dataAge.label}`}
                {isStale
                  ? isFr
                    ? " (données anciennes)"
                    : " (stale)"
                  : ""}
              </span>
            )}
          </div>
          <p className="opacity-90">
            {detail}
            {refreshTimestamp
              ? ` · ${isFr ? "Dernière mise à jour" : "Last updated"}: ${formatCasablancaTime(
                  refreshTimestamp,
                  language,
                )}`
              : ""}
          </p>
        </div>
      </div>

      {onRefresh && isOnline && (
        <button
          type="button"
          onClick={onRefresh}
          disabled={isLoading}
          className="inline-flex shrink-0 items-center gap-1.5 rounded-xl border border-current/20 bg-white/90 px-3 py-1.5 text-xs font-semibold transition hover:bg-white disabled:cursor-not-allowed disabled:opacity-60"
        >
          <RefreshCw className={`h-3.5 w-3.5 ${isLoading ? "animate-spin" : ""}`} />
          {isFr ? "Actualiser" : "Refresh"}
        </button>
      )}
    </div>
  );
}
