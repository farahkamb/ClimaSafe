export type RiskType = "wind" | "rain" | "heat" | "frost";
export type RiskLevel = "low" | "moderate" | "high";
export type ThresholdDirection = "upper" | "lower";

export interface RiskThresholdSpec {
  direction: ThresholdDirection;
  moderate: number;
  high: number;
}

export interface CityMetadata {
  slug: string;
  name: string;
  region: string;
  latitude: number;
  longitude: number;
}

export interface CurrentWeather {
  temperature_c: number;
  apparent_temperature_c: number | null;
  precipitation_mm: number;
  wind_speed_kmh: number;
  relative_humidity_percent: number | null;
  weather_code: number;
  condition: string;
  observed_at: string;
}

export interface HourlyForecastPoint {
  time: string;
  temperature_c: number;
  apparent_temperature_c: number | null;
  precipitation_mm: number;
  wind_speed_kmh: number;
  weather_code: number;
  condition: string;
}

export interface DailyForecastPoint {
  date: string;
  temperature_max_c: number;
  temperature_min_c: number;
  precipitation_sum_mm: number;
  wind_speed_max_kmh: number;
  weather_code: number;
  condition: string;
}

export interface WeatherResponse {
  city: CityMetadata;
  current: CurrentWeather;
  hourly: HourlyForecastPoint[];
  daily: DailyForecastPoint[];
  timezone: string;
  source: "open-meteo";
  is_mock: false;
  retrieved_at: string;
}

export interface RiskItem {
  risk_type: RiskType;
  risk_level: RiskLevel;
  measured_value: number;
  unit: string;
  thresholds: RiskThresholdSpec;
  explanation: string;
  timestamp: string;
}

export interface CityRiskResponse {
  city: CityMetadata;
  overall_risk: RiskLevel;
  risks: RiskItem[];
  weather_summary: CurrentWeather;
  assessed_at: string;
  source: "open-meteo";
  is_mock: false;
  is_official_warning: false;
  disclaimer: string;
}

export interface HealthResponse {
  status: string;
  service: string;
  version: string;
  environment: string;
  supported_cities: number;
  timestamp: string;
}

export type DataOrigin = "live" | "cache" | "unavailable";

export interface CityClimateSnapshot {
  city: CityMetadata;
  riskData: CityRiskResponse | null;
  loading: boolean;
  error: string | null;
  origin?: DataOrigin;
  cachedAt?: string | null;
  fetchedAt?: string | null;
  lastRefreshedAt?: string | null;
  isStale?: boolean;
}
