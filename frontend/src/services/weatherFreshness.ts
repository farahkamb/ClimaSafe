import type { AssistantLanguage, ClimateContext } from "../types/ai";
import type { DataOrigin } from "../types/climate";
import { STALE_DATA_THRESHOLD_MINUTES, formatDataAgeLabel } from "./aiPromptGuard";

export type WeatherFreshnessStatus =
  | "live"
  | "cache"
  | "outdated"
  | "unavailable";

export interface WeatherFreshnessInfo {
  status: WeatherFreshnessStatus;
  statusLabel: string;
  ageLabel: string | null;
  relativeTimeLabel: string;
  minutes: number | null;
  referenceTimestamp: string | null;
  isStale: boolean;
  hasValidTimestamp: boolean;
  origin: DataOrigin;
}

export const FRESHNESS_LABELS: Record<
  WeatherFreshnessStatus,
  Record<AssistantLanguage, string>
> = {
  live: {
    fr: "Données météo en direct",
    en: "Live weather data",
  },
  cache: {
    fr: "Données météo en cache",
    en: "Cached weather data",
  },
  outdated: {
    fr: "Données météo anciennes",
    en: "Outdated weather data",
  },
  unavailable: {
    fr: "Âge des données indisponible",
    en: "Data age unavailable",
  },
};

export function formatDataAgeRelative(
  minutes: number | null | undefined,
  language: AssistantLanguage = "fr",
  hasValidTimestamp: boolean = true,
): string {
  if (minutes === null || minutes === undefined || !hasValidTimestamp || Number.isNaN(minutes) || minutes < 0) {
    return language === "fr" ? "Âge des données indisponible" : "Data age unavailable";
  }

  const rounded = Math.round(minutes);

  if (rounded < 1) {
    return language === "fr" ? "Mis à jour à l'instant" : "Updated just now";
  }

  if (rounded < 60) {
    return language === "fr"
      ? `Mis à jour il y a ${rounded} min`
      : `Updated ${rounded} min ago`;
  }

  const hours = Math.floor(rounded / 60);
  const remainingMinutes = rounded % 60;

  if (remainingMinutes === 0) {
    if (language === "fr") {
      return `Mis à jour il y a ${hours} h`;
    }
    return `Updated ${hours} ${hours === 1 ? "hour" : "hours"} ago`;
  }

  if (language === "fr") {
    return `Mis à jour il y a ${hours} h ${remainingMinutes} min`;
  }
  return `Updated ${hours}h ${remainingMinutes}m ago`;
}

/**
 * Determine the effective reference timestamp and age taking into account
 * the combined freshness of weather and risk assessment when both are present.
 * When both weather and risk assessment have timestamps, the oldest component
 * (the earlier timestamp) governs the overall age.
 */
export function computeCombinedClimateDataAge(
  climateContext?: ClimateContext | null,
  nowMs: number = Date.now(),
  language: AssistantLanguage = "fr",
): WeatherFreshnessInfo {
  const fallbackOrigin: DataOrigin = climateContext?.dataOrigin ?? "unavailable";

  if (!climateContext) {
    return {
      status: "unavailable",
      statusLabel: FRESHNESS_LABELS.unavailable[language],
      ageLabel: null,
      relativeTimeLabel: FRESHNESS_LABELS.unavailable[language],
      minutes: null,
      referenceTimestamp: null,
      isStale: false,
      hasValidTimestamp: false,
      origin: "unavailable",
    };
  }

  const weatherTs =
    climateContext.weather?.retrieved_at ??
    climateContext.weather?.current?.observed_at ??
    climateContext.retrievedAt ??
    null;

  const riskTs =
    climateContext.riskAssessment?.assessed_at ??
    climateContext.assessedAt ??
    null;

  const hasWeather = Boolean(climateContext.weather);
  const hasRisk = Boolean(climateContext.riskAssessment);

  let selectedTimestamp: string | null = null;
  let parsedMs: number | null = null;
  let hasValidTimestamp = false;

  const weatherParsed = weatherTs ? Date.parse(weatherTs) : NaN;
  const riskParsed = riskTs ? Date.parse(riskTs) : NaN;
  const isWeatherValid = !Number.isNaN(weatherParsed);
  const isRiskValid = !Number.isNaN(riskParsed);

  if (hasWeather && hasRisk) {
    // Both components are present: overall age MUST account for the older component.
    if (isWeatherValid && isRiskValid) {
      if (weatherParsed <= riskParsed) {
        selectedTimestamp = weatherTs;
        parsedMs = weatherParsed;
      } else {
        selectedTimestamp = riskTs;
        parsedMs = riskParsed;
      }
      hasValidTimestamp = true;
    } else if (isWeatherValid && !riskTs) {
      selectedTimestamp = weatherTs;
      parsedMs = weatherParsed;
      hasValidTimestamp = true;
    } else if (isRiskValid && !weatherTs) {
      selectedTimestamp = riskTs;
      parsedMs = riskParsed;
      hasValidTimestamp = true;
    } else {
      // One has invalid timestamp or both missing
      hasValidTimestamp = false;
      selectedTimestamp = weatherTs ?? riskTs ?? null;
      parsedMs = null;
    }
  } else if (hasWeather) {
    if (isWeatherValid) {
      selectedTimestamp = weatherTs;
      parsedMs = weatherParsed;
      hasValidTimestamp = true;
    } else {
      hasValidTimestamp = false;
      selectedTimestamp = weatherTs;
    }
  } else if (hasRisk) {
    if (isRiskValid) {
      selectedTimestamp = riskTs;
      parsedMs = riskParsed;
      hasValidTimestamp = true;
    } else {
      hasValidTimestamp = false;
      selectedTimestamp = riskTs;
    }
  } else {
    // Fallback to top-level timestamps if neither object is present
    const topLevelTs = climateContext.assessedAt ?? climateContext.retrievedAt ?? null;
    const topParsed = topLevelTs ? Date.parse(topLevelTs) : NaN;
    if (!Number.isNaN(topParsed)) {
      selectedTimestamp = topLevelTs;
      parsedMs = topParsed;
      hasValidTimestamp = true;
    } else {
      hasValidTimestamp = false;
      selectedTimestamp = topLevelTs;
    }
  }

  // Handle explicit dataAgeMinutes override if provided and valid
  let minutes: number | null = null;
  if (
    typeof climateContext.dataAgeMinutes === "number" &&
    Number.isFinite(climateContext.dataAgeMinutes) &&
    climateContext.dataAgeMinutes >= 0
  ) {
    minutes = Math.round(climateContext.dataAgeMinutes);
    hasValidTimestamp = true;
  } else if (hasValidTimestamp && parsedMs !== null) {
    minutes = Math.max(0, Math.round((nowMs - parsedMs) / 60_000));
  }

  const isStale =
    climateContext.isStale === true ||
    (minutes !== null && minutes > STALE_DATA_THRESHOLD_MINUTES);

  let status: WeatherFreshnessStatus;
  if (!hasValidTimestamp || fallbackOrigin === "unavailable" || (!hasWeather && !hasRisk && !climateContext.city)) {
    status = "unavailable";
  } else if (isStale) {
    status = "outdated";
  } else if (fallbackOrigin === "cache") {
    status = "cache";
  } else {
    status = "live";
  }

  const ageLabel = minutes !== null && hasValidTimestamp
    ? formatDataAgeLabel(minutes, language)
    : null;

  const relativeTimeLabel = formatDataAgeRelative(minutes, language, hasValidTimestamp);

  return {
    status,
    statusLabel: FRESHNESS_LABELS[status][language],
    ageLabel,
    relativeTimeLabel,
    minutes,
    referenceTimestamp: selectedTimestamp,
    isStale,
    hasValidTimestamp,
    origin: fallbackOrigin,
  };
}
