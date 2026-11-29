import type {
  AssistantLanguage,
  ClimateContext,
  DeterministicAssistantResponse,
  UserProfile,
} from "../types/ai";
import type { RiskItem, RiskLevel, RiskType } from "../types/climate";
import {
  extractRiskSnapshot,
  resolveClimateContext,
  sanitizeUserPrompt,
} from "./aiPromptGuard";
import {
  detectConversationalIntent,
  generateConversationalReply,
} from "./conversationalIntent";

export const DETERMINISTIC_MODEL_ID = "climasafe-deterministic-v1";

export interface DeterministicAssistantRequest {
  prompt?: string;
  profile?: UserProfile;
  language?: AssistantLanguage;
  climateContext?: ClimateContext | null;
  isFallback?: boolean;
  fallbackReason?: string;
  nowMs?: number;
}

type RiskGuidanceTable = Record<
  RiskType,
  Record<RiskLevel, Record<AssistantLanguage, string>>
>;

const HAZARD_LABELS: Record<RiskType, Record<AssistantLanguage, string>> = {
  wind: { fr: "Vent", en: "Wind" },
  rain: { fr: "Pluie", en: "Rain" },
  heat: { fr: "Chaleur", en: "Heat" },
  frost: { fr: "Gel", en: "Frost" },
};

const LEVEL_LABELS: Record<RiskLevel, Record<AssistantLanguage, string>> = {
  low: { fr: "faible", en: "low" },
  moderate: { fr: "modéré", en: "moderate" },
  high: { fr: "élevé", en: "high" },
};

const PROFILE_TITLES: Record<UserProfile, Record<AssistantLanguage, string>> = {
  traveler: { fr: "Voyageur", en: "Traveler" },
  family: { fr: "Famille", en: "Family" },
  farmer: { fr: "Agriculteur", en: "Farmer" },
};

const HAZARD_GUIDANCE: RiskGuidanceTable = {
  wind: {
    high: {
      fr: "Risque élevé de vent : limitez les déplacements exposés et sécurisez les objets légers ou structures non fixées.",
      en: "High wind risk: limit exposed travel and secure loose outdoor objects or light structures.",
    },
    moderate: {
      fr: "Risque modéré de vent : restez vigilant face aux rafales, notamment en zone côtière, en altitude ou sur routes dégagées.",
      en: "Moderate wind risk: stay alert for gusts, especially along exposed roads, coasts, or elevated terrain.",
    },
    low: {
      fr: "Risque faible de vent : conditions de vent habituelles selon les seuils expérimentaux ClimaSafe.",
      en: "Low wind risk: wind speeds remain below moderate experimental prototype thresholds.",
    },
  },
  rain: {
    high: {
      fr: "Risque élevé de pluie : évitez les zones inondables, oueds et routes submergées, et reportez les trajets non essentiels.",
      en: "High rain risk: avoid flood-prone areas, wadis, and submerged roads, and postpone non-essential travel.",
    },
    moderate: {
      fr: "Risque modéré de pluie : anticipez une chaussée glissante, un ruissellement localisé et des temps de trajet allongés.",
      en: "Moderate rain risk: expect slippery roads, localized runoff, and slower travel.",
    },
    low: {
      fr: "Risque faible de pluie : précipitations inférieures au seuil modéré expérimental.",
      en: "Low rain risk: precipitation remains below the moderate experimental threshold.",
    },
  },
  heat: {
    high: {
      fr: "Risque élevé de chaleur : hydratez-vous régulièrement, restez à l'ombre ou dans un lieu frais et limitez les efforts physiques aux heures chaudes.",
      en: "High heat risk: hydrate regularly, stay in shade or cool spaces, and limit strenuous physical activity during peak heat.",
    },
    moderate: {
      fr: "Risque modéré de chaleur : prévoyez de l'eau, des pauses à l'ombre et une protection solaire lors des sorties.",
      en: "Moderate heat risk: carry drinking water, plan shade breaks, and use sun protection outdoors.",
    },
    low: {
      fr: "Risque faible de chaleur : température inférieure au seuil de chaleur modérée expérimental.",
      en: "Low heat risk: air temperature remains below the moderate experimental heat threshold.",
    },
  },
  frost: {
    high: {
      fr: "Risque élevé de gel : protégez les cultures sensibles et équipements exposés contre le gel, et prenez des précautions contre le froid.",
      en: "High frost risk: protect sensitive crops and exposed pipes/equipment from freezing, and take cold-weather precautions.",
    },
    moderate: {
      fr: "Risque modéré de gel : surveillez le refroidissement nocturne et protégez les cultures ou plantes fragiles.",
      en: "Moderate frost risk: monitor overnight cooling and shelter frost-sensitive crops or plants.",
    },
    low: {
      fr: "Risque faible de gel : température supérieure au seuil expérimental de gel.",
      en: "Low frost risk: air temperature remains above the experimental frost threshold.",
    },
  },
};

const PROFILE_ELEVATED_GUIDANCE: Record<
  UserProfile,
  Record<RiskType, Record<AssistantLanguage, string>>
> = {
  traveler: {
    wind: {
      fr: "Conseil voyageur : adaptez votre itinéraire, vérifiez les liaisons routières/ferry et évitez les cols exposés aux rafales.",
      en: "Traveler tip: adapt your itinerary, verify road/ferry operations, and avoid gust-exposed passes.",
    },
    rain: {
      fr: "Conseil voyageur : ne traversez jamais un passage inondé en véhicule ou à pied et gardez une marge de sécurité sur la route.",
      en: "Traveler tip: never cross flooded roadways on foot or by vehicle and allow extra transit time.",
    },
    heat: {
      fr: "Conseil voyageur : voyagez tôt le matin ou en fin de journée, emportez de l'eau en quantité suffisante et ne laissez jamais personne dans un véhicule stationné.",
      en: "Traveler tip: travel early or late in the day, carry extra water, and never leave anyone inside a parked vehicle.",
    },
    frost: {
      fr: "Conseil voyageur : anticipez le verglas matinal sur les axes d'altitude et prévoyez des vêtements chauds adaptés.",
      en: "Traveler tip: watch for early-morning ice on mountain roads and pack warm layers.",
    },
  },
  family: {
    wind: {
      fr: "Conseil famille : privilégiez les activités en intérieur pour les enfants et éloignez-vous des arbres, enseignes ou balcons encombrés.",
      en: "Family tip: move children's activities indoors and stay clear of trees, loose signage, or unanchored balcony items.",
    },
    rain: {
      fr: "Conseil famille : vérifiez les accès scolaires/domestiques, gardez les personnes vulnérables à l'abri et préparez lampe et batterie chargée.",
      en: "Family tip: keep children and vulnerable relatives safely indoors away from runoff zones and keep flashlights/phones charged.",
    },
    heat: {
      fr: "Conseil famille : veillez particulièrement sur les nourrissons, enfants et personnes âgées (hydratation fréquente, pièces ventilées, zéro sortie aux heures chaudes).",
      en: "Family tip: check regularly on infants, children, and older adults, ensure frequent hydration, and avoid midday outdoor play.",
    },
    frost: {
      fr: "Conseil famille : vérifiez le chauffage en sécurité (aération contre le monoxyde de carbone) et couvrez bien les enfants et personnes vulnérables.",
      en: "Family tip: verify safe indoor heating ventilation and dress children and vulnerable relatives in warm layers.",
    },
  },
  farmer: {
    wind: {
      fr: "Conseil agriculteur : arrimez serres, bâches et matériel agricole léger, vérifiez les abris du bétail et reportez les traitements par pulvérisation.",
      en: "Farmer tip: anchor greenhouses, tarps, and light equipment, check livestock shelters, and postpone spraying operations.",
    },
    rain: {
      fr: "Conseil agriculteur : dégagez les fossés de drainage, mettez le bétail et les intrants/récoltes à l'abri des zones basses et évitez les travaux sur sol saturé.",
      en: "Farmer tip: clear drainage channels, move livestock and stored inputs out of low-lying zones, and avoid machinery on saturated soil.",
    },
    heat: {
      fr: "Conseil agriculteur : irriguez tôt le matin ou la nuit pour limiter l'évaporation, ombragez le bétail avec eau fraîche continue et planifiez les travaux hors pics thermiques.",
      en: "Farmer tip: irrigate early morning or overnight to reduce evaporation, provide livestock shade and fresh water, and schedule field work away from peak heat.",
    },
    frost: {
      fr: "Conseil agriculteur : protégez les cultures sensibles (voiles, paillage), sécurisez les conduites d'eau/irrigation et rentrez le bétail vulnérable la nuit.",
      en: "Farmer tip: cover frost-sensitive crops (row covers/mulch), protect irrigation lines from freezing, and shelter vulnerable livestock overnight.",
    },
  },
};

const PROFILE_BASELINE_GUIDANCE: Record<
  UserProfile,
  Record<AssistantLanguage, string>
> = {
  traveler: {
    fr: "Conseil voyageur : poursuivez vos déplacements normalement tout en vérifiant l'évolution locale avant de prendre la route.",
    en: "Traveler tip: normal travel conditions based on available measurements; recheck local conditions before departing.",
  },
  family: {
    fr: "Conseil famille : activités extérieures habituelles possibles tout en gardant un suivi régulier des conditions.",
    en: "Family tip: standard outdoor activities are reasonable while keeping an eye on updated forecasts.",
  },
  farmer: {
    fr: "Conseil agriculteur : opérations agricoles courantes possibles ; maintenez la surveillance de l'irrigation et des prévisions à court terme.",
    en: "Farmer tip: routine field operations remain suitable; continue monitoring irrigation and short-term forecasts.",
  },
};

function formatRiskSummaryLine(
  item: RiskItem,
  language: AssistantLanguage,
): string {
  const hazard = HAZARD_LABELS[item.risk_type][language];
  const level = LEVEL_LABELS[item.risk_level][language];
  return language === "fr"
    ? `- ${hazard} : niveau ${level} (mesure observée : ${item.measured_value} ${item.unit})`
    : `- ${hazard}: ${level} risk (measured: ${item.measured_value} ${item.unit})`;
}

/**
 * Generate a strictly deterministic, offline-capable climate safety briefing without invoking any AI model.
 */
export function generateDeterministicSafetyReply(
  request: DeterministicAssistantRequest,
): DeterministicAssistantResponse {
  const startedAt = performance.now();
  const profile: UserProfile = request.profile ?? "traveler";
  const language: AssistantLanguage = request.language ?? "fr";
  const nowMs = request.nowMs ?? Date.now();
  const isFallback = request.isFallback ?? true;

  let earthquakeQueryDetected = false;
  let conversationalIntent: ReturnType<typeof detectConversationalIntent> | null = null;
  if (request.prompt && request.prompt.trim().length > 0) {
    const sanitized = sanitizeUserPrompt(request.prompt);
    earthquakeQueryDetected = sanitized.earthquakeQueryDetected;
    conversationalIntent = detectConversationalIntent(sanitized.prompt);
  }

  const resolvedContext = resolveClimateContext(
    request.climateContext,
    nowMs,
    language,
  );
  const warnings: string[] = [];
  const sections: string[] = [];
  const profileTitle = PROFILE_TITLES[profile][language];

  if (earthquakeQueryDetected) {
    warnings.push("EARTHQUAKE_OUT_OF_SCOPE");
    sections.push(
      language === "fr"
        ? "Avertissement sécurité : la prédiction des séismes est impossible et ne fait pas partie de ClimaSafe. Aucune prévision sismique ne peut être fournie."
        : "Safety notice: earthquake prediction is impossible and out of scope for ClimaSafe. No seismic forecast can be provided.",
    );
  }

  // Conversational intent routing for non-weather queries (greetings, thanks, ClimaSafe features, out-of-scope)
  if (
    conversationalIntent &&
    conversationalIntent !== "weather_or_risk"
  ) {
    if (conversationalIntent === "about_climasafe") {
      sections.push(generateConversationalReply("about_climasafe", language, profile));
    } else if (
      conversationalIntent === "greeting" ||
      conversationalIntent === "thanks" ||
      conversationalIntent === "goodbye" ||
      conversationalIntent === "wellbeing"
    ) {
      sections.push(generateConversationalReply(conversationalIntent, language, profile));
    } else if (conversationalIntent === "out_of_scope" && !earthquakeQueryDetected) {
      sections.push(generateConversationalReply("out_of_scope", language, profile));
    }

    if (sections.length > 0) {
      return {
        text: sections.join("\n\n"),
        inferenceSource: "deterministic",
        model: DETERMINISTIC_MODEL_ID,
        city: resolvedContext.city,
        profile,
        language,
        assessedAt: resolvedContext.assessedAt,
        dataAge: resolvedContext.dataAge,
        climateDataOrigin: resolvedContext.dataOrigin,
        isFallback,
        fallbackReason: request.fallbackReason,
        warnings,
        respondedAt: new Date().toISOString(),
        latencyMs: Math.max(0, Math.round(performance.now() - startedAt)),
        riskSnapshot: extractRiskSnapshot(resolvedContext.riskAssessment),
      };
    }
  }

  // Case 1: Missing weather and Risk Engine data
  if (!resolvedContext.hasReliableData || !resolvedContext.city) {
    warnings.push("MISSING_CLIMATE_CONTEXT");
    sections.push(
      language === "fr"
        ? [
            `Mode secours déterministe (${profileTitle}) — Aucune évaluation fiable disponible.`,
            "Aucune donnée météorologique récente ni aucun résultat du Risk Engine backend ne sont disponibles pour cette demande.",
            "Par prudence, ClimaSafe n'invente ni température, ni vent, ni pluie, ni niveau de risque. Vérifiez les conditions locales dès le retour de la connexion.",
            "Rappel : ClimaSafe est un prototype expérimental utilisant des seuils indicatifs, et non un système officiel d'alerte d'urgence.",
          ].join("\n\n")
        : [
            `Deterministic fallback mode (${profileTitle}) — No reliable assessment available.`,
            "No recent weather measurements or backend Risk Engine results are available for this request.",
            "For safety, ClimaSafe never invents temperature, wind speed, rainfall, or risk levels. Recheck live observations once connectivity returns.",
            "Notice: ClimaSafe is an experimental prototype using experimental thresholds, not an official emergency alert system.",
          ].join("\n\n"),
    );

    return {
      text: sections.join("\n\n"),
      inferenceSource: "deterministic",
      model: DETERMINISTIC_MODEL_ID,
      city: null,
      profile,
      language,
      assessedAt: null,
      dataAge: null,
      climateDataOrigin: "unavailable",
      isFallback,
      fallbackReason: request.fallbackReason,
      warnings,
      respondedAt: new Date().toISOString(),
      latencyMs: Math.max(0, Math.round(performance.now() - startedAt)),
      riskSnapshot: null,
    };
  }

  if (resolvedContext.dataOrigin === "cache") {
    warnings.push("CACHED_CLIMATE_CONTEXT");
    const ageLabel = resolvedContext.dataAge?.label ?? (language === "fr" ? "inconnue" : "unknown");
    const refTs =
      resolvedContext.assessedAt ??
      resolvedContext.retrievedAt ??
      resolvedContext.cachedAt ??
      "";
    sections.push(
      language === "fr"
        ? `Données locales en cache (IndexedDB) — pas de télémétrie temps réel. Ancienneté des données : ${ageLabel}${refTs ? ` (référence : ${refTs})` : ""}.`
        : `Cached local data (IndexedDB) — not live real-time telemetry. Data age: ${ageLabel}${refTs ? ` (reference: ${refTs})` : ""}.`,
    );
  } else if (resolvedContext.dataAge && !resolvedContext.dataAge.isStale) {
    sections.push(
      language === "fr"
        ? `Ancienneté des données climatiques : ${resolvedContext.dataAge.label}.`
        : `Climate data age: ${resolvedContext.dataAge.label}.`,
    );
  }

  // Optional staleness notice
  if (resolvedContext.dataAge?.isStale) {
    warnings.push("STALE_CLIMATE_DATA");
    sections.push(
      language === "fr"
        ? `Attention : données anciennes (ancienneté estimée : ${resolvedContext.dataAge.label}, évaluation du ${resolvedContext.assessedAt ?? resolvedContext.retrievedAt}). Ces mesures peuvent ne plus refléter la situation actuelle.`
        : `Notice: stale data (approximate age: ${resolvedContext.dataAge.label}, evaluated at ${resolvedContext.assessedAt ?? resolvedContext.retrievedAt}). These readings may no longer reflect current conditions.`,
    );
  }

  const cityHeader =
    language === "fr"
      ? `Briefing sécurité déterministe — ${resolvedContext.city.name} (${resolvedContext.city.region}) · Profil : ${profileTitle}`
      : `Deterministic safety briefing — ${resolvedContext.city.name} (${resolvedContext.city.region}) · Profile: ${profileTitle}`;
  sections.push(cityHeader);

  if (resolvedContext.currentWeather) {
    const w = resolvedContext.currentWeather;
    sections.push(
      language === "fr"
        ? `Mesures observées (${w.observed_at}) : température ${w.temperature_c} °C, vent ${w.wind_speed_kmh} km/h, précipitations ${w.precipitation_mm} mm (${w.condition}).`
        : `Observed measurements (${w.observed_at}): temperature ${w.temperature_c} °C, wind ${w.wind_speed_kmh} km/h, precipitation ${w.precipitation_mm} mm (${w.condition}).`,
    );
  }

  // Case 2: Weather measurements present WITHOUT backend RiskEngine assessment
  if (!resolvedContext.riskAssessment) {
    warnings.push("MISSING_RISK_ASSESSMENT");
    sections.push(
      language === "fr"
        ? "Évaluation Risk Engine absente : aucun niveau de risque (faible/modéré/élevé) n'est calculé côté navigateur. " +
          PROFILE_BASELINE_GUIDANCE[profile][language]
        : "Risk Engine assessment unavailable: risk levels (low/moderate/high) are not computed in the browser. " +
          PROFILE_BASELINE_GUIDANCE[profile][language],
    );
  } else {
    // Case 3: Full backend RiskEngine assessment available
    const assessment = resolvedContext.riskAssessment;
    const overallLabel = LEVEL_LABELS[assessment.overall_risk][language];
    const riskLines = assessment.risks.map((item) =>
      formatRiskSummaryLine(item, language),
    );

    sections.push(
      language === "fr"
        ? `Niveau de risque global (Risk Engine Python, ${assessment.assessed_at}) : ${overallLabel.toUpperCase()}\n${riskLines.join("\n")}`
        : `Overall risk level (Python Risk Engine, ${assessment.assessed_at}): ${overallLabel.toUpperCase()}\n${riskLines.join("\n")}`,
    );

    const elevatedRisks = assessment.risks.filter(
      (item) => item.risk_level === "high" || item.risk_level === "moderate",
    );

    if (elevatedRisks.length > 0) {
      const recommendations: string[] = [];
      for (const item of elevatedRisks) {
        recommendations.push(HAZARD_GUIDANCE[item.risk_type][item.risk_level][language]);
        recommendations.push(
          PROFILE_ELEVATED_GUIDANCE[profile][item.risk_type][language],
        );
      }
      sections.push(recommendations.join("\n"));
    } else {
      const lowSummary = assessment.risks
        .map((item) => HAZARD_GUIDANCE[item.risk_type].low[language])
        .join(" ");
      sections.push(
        `${lowSummary}\n${PROFILE_BASELINE_GUIDANCE[profile][language]}`,
      );
    }
  }

  sections.push(
    language === "fr"
      ? "Rappel important : les niveaux affichés reposent sur des seuils expérimentaux ClimaSafe et ne constituent pas une alerte météorologique officielle."
      : "Prototype notice: displayed levels use ClimaSafe experimental thresholds only and are not an official emergency weather warning.",
  );

  return {
    text: sections.join("\n\n"),
    inferenceSource: "deterministic",
    model: DETERMINISTIC_MODEL_ID,
    city: resolvedContext.city,
    profile,
    language,
    assessedAt: resolvedContext.assessedAt,
    dataAge: resolvedContext.dataAge,
    climateDataOrigin: resolvedContext.dataOrigin,
    isFallback,
    fallbackReason: request.fallbackReason,
    warnings,
    respondedAt: new Date().toISOString(),
    latencyMs: Math.max(0, Math.round(performance.now() - startedAt)),
    riskSnapshot: extractRiskSnapshot(resolvedContext.riskAssessment),
  };
}
