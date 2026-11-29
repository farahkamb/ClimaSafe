import type {
  CityMetadata,
  CityRiskResponse,
  DataOrigin,
  RiskLevel,
  RiskType,
  WeatherResponse,
} from "./climate";

export type UserProfile = "traveler" | "family" | "farmer";

export type AssistantLanguage = "fr" | "en";

export type InferenceSource = "cloud" | "local" | "deterministic";

export type HybridGenerationStage = "cloud" | "local" | "deterministic";

export type AiErrorCategory =
  | "NETWORK_ERROR"
  | "TIMEOUT"
  | "CANCELLED"
  | "AUTH_ERROR"
  | "QUOTA_ERROR"
  | "SERVER_ERROR"
  | "MODEL_UNAVAILABLE"
  | "CONFIGURATION_ERROR"
  | "INVALID_REQUEST"
  | "RESPONSE_BLOCKED"
  | "UNKNOWN_ERROR";

export type LocalModelAvailability =
  | "unsupported"
  | "unavailable"
  | "downloadable"
  | "downloading"
  | "available";

export interface DataAgeInfo {
  minutes: number;
  label: string;
  isStale: boolean;
  referenceTimestamp: string;
}

export interface ClimateContext {
  city?: CityMetadata | null;
  weather?: WeatherResponse | null;
  riskAssessment?: CityRiskResponse | null;
  assessedAt?: string | null;
  retrievedAt?: string | null;
  dataAgeMinutes?: number | null;
  isStale?: boolean;
  dataOrigin?: DataOrigin;
  cachedAt?: string | null;
  lastRefreshedAt?: string | null;
}

export interface RiskSnapshot {
  overallRisk: RiskLevel;
  riskLevels: Partial<Record<RiskType, RiskLevel>>;
  assessedAt: string;
  isOfficialWarning: false;
  disclaimer: string;
}

export interface LocalModelStatus {
  apiSupported: boolean;
  availability: LocalModelAvailability;
  ready: boolean;
  language: AssistantLanguage;
  languageSupported: boolean;
  reason: string;
}

export interface HybridAIStatus {
  networkOnline: boolean;
  cloudConfigured: boolean;
  cloudEligible: boolean;
  localStatus: LocalModelStatus;
  deterministicReady: true;
  preferredOrder: readonly InferenceSource[];
}

export interface ConversationTurn {
  role: "user" | "assistant";
  text: string;
  timestamp?: string;
  inferenceSource?: InferenceSource;
}

export interface HybridAIRequest {
  prompt: string;
  history?: ConversationTurn[];
  profile?: UserProfile;
  language?: AssistantLanguage;
  climateContext?: ClimateContext | null;
  signal?: AbortSignal;
  timeoutMs?: number;
  nowMs?: number;
  allowLocalFallback?: boolean;
  useCacheFallback?: boolean;
  onStageChange?: (stage: HybridGenerationStage) => void;
}

export interface HybridAIResponse {
  text: string;
  inferenceSource: InferenceSource;
  model: string;
  city: CityMetadata | null;
  profile: UserProfile;
  language: AssistantLanguage;
  assessedAt: string | null;
  dataAge: DataAgeInfo | null;
  climateDataOrigin?: DataOrigin;
  isFallback: boolean;
  fallbackReason?: string;
  warnings: string[];
  respondedAt: string;
  latencyMs: number;
  riskSnapshot: RiskSnapshot | null;
}

export interface DeterministicAssistantResponse extends HybridAIResponse {
  inferenceSource: "deterministic";
}
