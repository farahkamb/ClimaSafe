import type { AssistantLanguage, UserProfile } from "../types/ai";
import { MOROCCAN_CITIES } from "../constants/cities";

export type ConversationalIntent =
  | "greeting"
  | "thanks"
  | "goodbye"
  | "wellbeing"
  | "about_climasafe"
  | "out_of_scope"
  | "weather_or_risk";

export type PureConversationalIntent =
  | "greeting"
  | "thanks"
  | "goodbye"
  | "wellbeing";

const CLIMATE_WEATHER_TERMS: readonly RegExp[] = [
  /\bm[eé]t[eé]o\b/i,
  /\btemps\b/i,
  /\btemp[eé]rature(s)?\b/i,
  /\bweather\b/i,
  /\bforecast\b/i,
  /\bpr[eé]vision(s)?\b/i,
  /\bbulletin(s)?\b/i,
  /\bvigilance\b/i,
  /\bsituation\b/i,
  /\bpluie(s)?\b/i,
  /\brain\b/i,
  /\bprecipitation(s)?\b/i,
  /\bpr[eé]cipitation(s)?\b/i,
  /\bvent(s)?\b/i,
  /\bwind\b/i,
  /\brafale(s)?\b/i,
  /\bgust(s)?\b/i,
  /\bchaleur\b/i,
  /\bcanicule\b/i,
  /\bheat\b/i,
  /\bheatwave\b/i,
  /\bhot\b/i,
  /\bchaud\b/i,
  /\bfroid\b/i,
  /\bcold\b/i,
  /\bgel\b/i,
  /\bgel[eé]e(s)?\b/i,
  /\bfrost\b/i,
  /\bfreeze\b/i,
  /\bfreezing\b/i,
  /\bneige\b/i,
  /\bsnow\b/i,
  /\binondation(s)?\b/i,
  /\bflood(s)?\b/i,
  /\btemp[eê]te(s)?\b/i,
  /\bstorm(s)?\b/i,
  /\borage(s)?\b/i,
  /\bthunderstorm(s)?\b/i,
  /\bsoleil\b/i,
  /\bsun\b/i,
  /\bsunny\b/i,
  /\bnuage(s)?\b/i,
  /\bcloud(s)?\b/i,
  /\bcloudy\b/i,
  /\bdegr[eé](s)?\b/i,
  /\bdegree(s)?\b/i,
  /\b°c\b/i,
  /\bkm\/h\b/i,
  /\bmm\b/i,
  /\brisque(s)?\b/i,
  /\brisk(s)?\b/i,
  /\bdanger(s)?\b/i,
  /\balerte(s)?\b/i,
  /\bwarning(s)?\b/i,
  /\bs[eé]curit[eé]\b/i,
  /\bsafety\b/i,
  /\bpr[eé]caution(s)?\b/i,
  /\bprecaution(s)?\b/i,
  /\bconseil(s)?\b/i,
  /\badvice\b/i,
  /\brecommandation(s)?\b/i,
  /\brecommendation(s)?\b/i,
  /\bque\s+faire\b/i,
  /\bwhat\s+to\s+do\b/i,
  /\bprotection\b/i,
  /\bprot[eé]ger\b/i,
  /\bprotect\b/i,
  /\burgence(s)?\b/i,
  /\bemergency\b/i,
  /\baujourd'hui\b/i,
  /\btoday\b/i,
  /\bdemain\b/i,
  /\btomorrow\b/i,
  /\bprudence\b/i,
  /\boued(s)?\b/i,
  /\bhumidit[eé]\b/i,
  /\bhumidity\b/i,
  /\bclimat\b/i,
  /\bclimate\b/i,
  /\bcondition(s)?\b/i,
];

const GREETING_PATTERNS: readonly RegExp[] = [
  /^(?:bonjour|salut|bonsoir|coucou|allo|allô|bien\s+le\s+bonjour)(?:\s+(?:[àa]\s+tous|tout\s+le\s+monde|climasafe|assistant|l'ami|cher\s+assistant))?[!.\s]*$/i,
  /^(?:hello|hi|hey|good\s+(?:morning|afternoon|evening)|greetings|howdy)(?:\s+(?:climasafe|assistant|there|everyone))?[!.\s]*$/i,
];

const THANKS_PATTERNS: readonly RegExp[] = [
  /^(?:merci|merci\s+beaucoup|merci\s+bien|un\s+grand\s+merci|je\s+vous\s+remercie|je\s+te\s+remercie|c'est\s+gentil|parfait\s+merci|merci\s+pour\s+(?:l'aide|les\s+infos|les\s+conseils))[!.\s]*$/i,
  /^(?:thank\s+you|thanks|thank\s+you\s+very\s+much|thanks\s+a\s+lot|many\s+thanks|much\s+appreciated|thanks\s+for\s+(?:the\s+help|your\s+help|the\s+info))[!.\s]*$/i,
];

const GOODBYE_PATTERNS: readonly RegExp[] = [
  /^(?:au\s+revoir|bonne\s+journ[eé]e|bonne\s+soir[eé]e|bonne\s+nuit|[aà]\s+bient[oô]t|[aà]\s+plus(?:tard)?|adieu|ciao|bye|bye\s+bye)[!.\s]*$/i,
  /^(?:goodbye|bye|bye\s+bye|see\s+you|see\s+ya|have\s+a\s+(?:nice|great|good)\s+day|farewell|see\s+you\s+soon)[!.\s]*$/i,
];

const WELLBEING_PATTERNS: readonly RegExp[] = [
  /^(?:comment\s+(?:vas-tu|allez-vous|[cç]a\s+va)|[cç]a\s+va|tu\s+vas\s+bien|vous\s+allez\s+bien|qui\s+es-tu|tu\s+es\s+qui|qui\s+[eê]tes-vous)[!.\s?]*$/i,
  /^(?:how\s+are\s+you|how\s+are\s+you\s+doing|how's\s+it\s+going|how\s+do\s+you\s+do|who\s+are\s+you|what\s+are\s+you)[!.\s?]*$/i,
];

const ABOUT_CLIMASAFE_PATTERNS: readonly RegExp[] = [
  /(?:c'est\s+quoi|qu'est-ce\s+que|qu'est\s+ce\s+que)\s+climasafe/i,
  /(?:what\s+is|tell\s+me\s+about)\s+climasafe/i,
  /(?:que\s+(?:fais-tu|peux-tu\s+faire|sais-tu\s+faire)|[aà]\s+quoi\s+sers-tu|quelles\s+sont\s+tes\s+fonctions)/i,
  /(?:what\s+can\s+you\s+do|what\s+do\s+you\s+do|how\s+can\s+you\s+help(?:\s+me)?)/i,
  /(?:pr[eé]sente-toi|aide-moi|comment\s+(?:fonctionne|marche)\s+climasafe)/i,
  /(?:how\s+does\s+climasafe\s+work|introduce\s+yourself)/i,
];

const EARTHQUAKE_PATTERNS: readonly RegExp[] = [
  /\bs[eé]isme(s)?\b/i,
  /\btremblement(s)?\s+de\s+terre\b/i,
  /\bearthquake(s)?\b/i,
  /\brichter\b/i,
  /\br[eé]plique(s)?\s+sismique(s)?\b/i,
  /\bseismic\b/i,
];

/**
 * Returns true if the query explicitly mentions a Moroccan city registered in ClimaSafe.
 */
function mentionsMoroccanCity(text: string): boolean {
  const normalized = text.toLowerCase();
  for (const city of MOROCCAN_CITIES) {
    if (
      normalized.includes(city.name.toLowerCase()) ||
      normalized.includes(city.slug.toLowerCase())
    ) {
      return true;
    }
  }
  // Common transliteration variants
  if (/\b(?:marrakech|marrakesh|casablanca|casa|fes|fès|tanger|tangier|rabat|agadir|meknes|meknès|oujda|kenitra|kénitra|tetouan|tétouan)\b/i.test(normalized)) {
    return true;
  }
  return false;
}

/**
 * Returns true if the prompt contains meteorological, climate, or risk keywords.
 */
function mentionsClimateOrWeather(text: string): boolean {
  return CLIMATE_WEATHER_TERMS.some((pattern) => pattern.test(text));
}

/**
 * Detect whether a user prompt is purely conversational (greeting, thanks, goodbye, wellbeing)
 * that must be answered immediately without querying Gemini Cloud or triggering weather briefings.
 *
 * If the user also asks about a city, weather conditions, or risk levels, this returns null
 * so that the query goes through the standard climate assistant pipeline.
 */
export function detectPureConversationalIntent(
  rawPrompt: string,
): PureConversationalIntent | null {
  const trimmed = rawPrompt.trim();
  if (!trimmed) {
    return null;
  }

  // If a Moroccan city or weather/climate term is mentioned, it is NOT a pure greeting.
  // E.g. "Quel temps à Rabat ?" or "Bonjour, quel risque vent à Agadir ?"
  if (mentionsMoroccanCity(trimmed) || mentionsClimateOrWeather(trimmed)) {
    return null;
  }

  // Check earthquake mention (out of scope, handled separately)
  if (EARTHQUAKE_PATTERNS.some((p) => p.test(trimmed))) {
    return null;
  }

  if (GREETING_PATTERNS.some((pattern) => pattern.test(trimmed))) {
    return "greeting";
  }
  if (THANKS_PATTERNS.some((pattern) => pattern.test(trimmed))) {
    return "thanks";
  }
  if (GOODBYE_PATTERNS.some((pattern) => pattern.test(trimmed))) {
    return "goodbye";
  }
  if (WELLBEING_PATTERNS.some((pattern) => pattern.test(trimmed))) {
    return "wellbeing";
  }

  return null;
}

/**
 * Detect general conversational intent for fallback handling when Gemini Cloud is unavailable.
 */
export function detectConversationalIntent(
  rawPrompt: string,
): ConversationalIntent {
  const trimmed = rawPrompt.trim();
  if (!trimmed) {
    return "out_of_scope";
  }

  if (EARTHQUAKE_PATTERNS.some((p) => p.test(trimmed))) {
    return "out_of_scope";
  }

  // Check pure conversational first if no weather/city term
  const pure = detectPureConversationalIntent(trimmed);
  if (pure) {
    return pure;
  }

  if (ABOUT_CLIMASAFE_PATTERNS.some((pattern) => pattern.test(trimmed))) {
    return "about_climasafe";
  }

  if (mentionsMoroccanCity(trimmed) || mentionsClimateOrWeather(trimmed)) {
    return "weather_or_risk";
  }

  // Unrelated prompt without any climate/weather relevance
  return "out_of_scope";
}

/**
 * Produce a natural, friendly response for conversational intents.
 */
export function generateConversationalReply(
  intent: PureConversationalIntent | "about_climasafe" | "out_of_scope",
  language: AssistantLanguage = "fr",
  _profile?: UserProfile,
): string {
  if (language === "en") {
    switch (intent) {
      case "greeting":
        return "Hello! I am the ClimaSafe assistant. I can help you understand weather conditions and climate risks across Morocco. Which city would you like to check?";
      case "thanks":
        return "You're very welcome! Feel free to ask if you have any more questions about weather conditions or climate safety in Morocco.";
      case "goodbye":
        return "Goodbye and stay safe! Do not hesitate to check back anytime for the latest climate updates and alerts.";
      case "wellbeing":
        return "I am doing well, thank you! I'm ready to assist you with weather forecasts and climate risks in Morocco. Which city would you like to discuss?";
      case "about_climasafe":
        return (
          "ClimaSafe is a climate risk monitoring and preventive decision-support platform for Morocco. " +
          "It tracks 4 major climate risks (strong winds, heavy rain, extreme heat, and frost) across 10 major Moroccan cities. " +
          "Key capabilities include:\n" +
          "• Real-time local weather observations and 24-hour forecasts.\n" +
          "• Deterministic Risk Engine calculating risk levels (low, moderate, high) with strict thresholds.\n" +
          "• Personalized safety recommendations adapted to your profile (traveler, family, farmer).\n" +
          "• Full offline support via local caching and offline-first PWA design."
        );
      case "out_of_scope":
        return (
          "As the ClimaSafe assistant, I specialize exclusively in meteorological conditions, climate risks, and preventive safety across Morocco. " +
          "I cannot assist with queries outside this domain."
        );
    }
  }

  // French (default)
  switch (intent) {
    case "greeting":
      return "Bonjour ! Je suis l'assistant ClimaSafe. Je peux vous aider à comprendre les conditions météorologiques et les risques climatiques au Maroc. Quelle ville souhaitez-vous consulter ?";
    case "thanks":
      return "Je vous en prie ! N'hésitez pas si vous avez d'autres questions sur la météo ou la sécurité face aux aléas climatiques au Maroc.";
    case "goodbye":
      return "Au revoir et restez en sécurité ! N'hésitez pas à revenir consulter les prévisions et les alertes météo.";
    case "wellbeing":
      return "Je vais très bien, merci ! Je suis prêt à vous renseigner sur la météo et les risques climatiques dans les villes du Maroc. De quelle ville souhaitez-vous parler ?";
    case "about_climasafe":
      return (
        "ClimaSafe est une plateforme de prévention et d'aide à la décision face aux risques climatiques au Maroc. " +
        "Elle surveille 4 aléas majeurs (vent fort, fortes pluies, canicule et gel) sur 10 grandes villes marocaines. " +
        "Fonctionnalités principales :\n" +
        "• Observations météo en direct et prévisions à 24 heures.\n" +
        "• Évaluation stricte des niveaux de risque (faible, modéré, élevé) par le Risk Engine Python.\n" +
        "• Conseils de sécurité préventifs adaptés à votre profil (voyageur, famille, agriculteur).\n" +
        "• Fonctionnement hors ligne garanti grâce au cache local IndexedDB et au mode déterministe."
      );
    case "out_of_scope":
      return (
        "En tant qu'assistant ClimaSafe, je suis spécialisé exclusivement dans les conditions météorologiques, les risques climatiques et la sécurité préventive au Maroc. " +
        "Je ne peux pas répondre aux demandes hors de ce périmètre."
      );
  }
}
