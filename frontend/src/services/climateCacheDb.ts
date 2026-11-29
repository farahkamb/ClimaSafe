import { resolveCity } from "../constants/cities";
import type { AssistantLanguage, DataAgeInfo } from "../types/ai";
import type {
  CityMetadata,
  CityRiskResponse,
  RiskLevel,
  RiskType,
  WeatherResponse,
} from "../types/climate";
import { computeClimateDataAge } from "./aiPromptGuard";

export const CLIMATE_CACHE_DB_NAME = "climasafe-climate-cache";
export const CLIMATE_CACHE_SCHEMA_VERSION = 2;
export const CLIMATE_CACHE_STORE_NAME = "city_climate_records";
export const CLIMATE_CACHE_RETENTION_MS = 24 * 60 * 60 * 1000;

const VALID_RISK_TYPES = new Set<RiskType>(["wind", "rain", "heat", "frost"]);
const VALID_RISK_LEVELS = new Set<RiskLevel>(["low", "moderate", "high"]);

export interface CachedCityClimateRecord {
  citySlug: string;
  schemaVersion: number;
  city: CityMetadata;
  weather: WeatherResponse | null;
  risk: CityRiskResponse | null;
  weatherFetchedAt: string | null;
  riskFetchedAt: string | null;
  assessedAt: string | null;
  receivedAt: string;
  lastRefreshedAt: string;
  updatedAt: string;
  expiresAt: string;
}

export interface CachedCityLookupResult {
  record: CachedCityClimateRecord | null;
  isExpired: boolean;
  isStale: boolean;
  dataAge: DataAgeInfo | null;
}

interface LegacyV1Record {
  citySlug?: string;
  schemaVersion?: number;
  city?: CityMetadata;
  weather?: WeatherResponse | null;
  risk?: CityRiskResponse | null;
  weatherFetchedAt?: string | null;
  riskFetchedAt?: string | null;
  assessedAt?: string | null;
  receivedAt?: string;
  lastRefreshedAt?: string;
  updatedAt?: string;
  expiresAt?: string;
}

let cachedDbPromise: Promise<IDBDatabase | null> | null = null;

function getIndexedDbFactory(): IDBFactory | null {
  try {
    const scope = globalThis as { indexedDB?: IDBFactory };
    return scope.indexedDB ?? null;
  } catch {
    return null;
  }
}

export function resetClimateCacheDbConnection(): void {
  if (cachedDbPromise) {
    void cachedDbPromise
      .then((db) => {
        db?.close();
      })
      .catch(() => undefined);
    cachedDbPromise = null;
  }
}

function isValidIsoTimestamp(value: unknown): value is string {
  return typeof value === "string" && value.trim().length > 0 && !Number.isNaN(Date.parse(value));
}

function isValidCurrentWeather(current: unknown): boolean {
  if (!current || typeof current !== "object") {
    return false;
  }
  const c = current as Partial<WeatherResponse["current"]>;
  return (
    typeof c.temperature_c === "number" &&
    Number.isFinite(c.temperature_c) &&
    typeof c.wind_speed_kmh === "number" &&
    Number.isFinite(c.wind_speed_kmh) &&
    typeof c.precipitation_mm === "number" &&
    Number.isFinite(c.precipitation_mm) &&
    typeof c.condition === "string" &&
    typeof c.observed_at === "string" &&
    c.observed_at.trim().length > 0
  );
}

export function isValidWeatherPayload(
  weather: WeatherResponse | null | undefined,
): weather is WeatherResponse {
  if (!weather || typeof weather !== "object") {
    return false;
  }
  const canonical = resolveCity(weather.city?.slug ?? "");
  if (!canonical || canonical.slug !== weather.city?.slug) {
    return false;
  }
  if (weather.source !== "open-meteo" || weather.is_mock !== false) {
    return false;
  }
  if (!Array.isArray(weather.hourly) || !Array.isArray(weather.daily)) {
    return false;
  }
  return isValidCurrentWeather(weather.current) && isValidIsoTimestamp(weather.retrieved_at);
}

export function isValidRiskPayload(
  risk: CityRiskResponse | null | undefined,
): risk is CityRiskResponse {
  if (!risk || typeof risk !== "object") {
    return false;
  }
  const canonical = resolveCity(risk.city?.slug ?? "");
  if (!canonical || canonical.slug !== risk.city?.slug) {
    return false;
  }
  if (
    risk.source !== "open-meteo" ||
    risk.is_mock !== false ||
    risk.is_official_warning !== false
  ) {
    return false;
  }
  if (!VALID_RISK_LEVELS.has(risk.overall_risk)) {
    return false;
  }
  if (!isValidCurrentWeather(risk.weather_summary)) {
    return false;
  }
  if (!Array.isArray(risk.risks) || risk.risks.length === 0) {
    return false;
  }

  const seenTypes = new Set<RiskType>();
  for (const item of risk.risks) {
    if (!item || typeof item !== "object") {
      return false;
    }
    if (
      !VALID_RISK_TYPES.has(item.risk_type) ||
      !VALID_RISK_LEVELS.has(item.risk_level) ||
      seenTypes.has(item.risk_type)
    ) {
      return false;
    }
    if (typeof item.measured_value !== "number" || !Number.isFinite(item.measured_value)) {
      return false;
    }
    seenTypes.add(item.risk_type);
  }

  return isValidIsoTimestamp(risk.assessed_at);
}

export function isCachedRecordExpired(
  record: Pick<CachedCityClimateRecord, "expiresAt" | "updatedAt" | "schemaVersion">,
  nowMs: number = Date.now(),
  retentionMs: number = CLIMATE_CACHE_RETENTION_MS,
): boolean {
  if (record.schemaVersion !== CLIMATE_CACHE_SCHEMA_VERSION) {
    return true;
  }
  const expiresMs = Date.parse(record.expiresAt);
  if (!Number.isNaN(expiresMs)) {
    return expiresMs <= nowMs;
  }
  const updatedMs = Date.parse(record.updatedAt);
  if (Number.isNaN(updatedMs)) {
    return true;
  }
  return updatedMs + retentionMs <= nowMs;
}

function migrateLegacyRecordsToV2(store: IDBObjectStore): void {
  try {
    const cursorRequest = store.openCursor();
    cursorRequest.onsuccess = () => {
      const cursor = cursorRequest.result;
      if (!cursor) {
        return;
      }

      try {
        const raw = cursor.value as LegacyV1Record | undefined;
        const canonicalCity = raw?.citySlug ? resolveCity(raw.citySlug) : undefined;
        const validWeather = isValidWeatherPayload(raw?.weather) ? raw.weather : null;
        const validRisk = isValidRiskPayload(raw?.risk) ? raw.risk : null;

        const hasCrossCityMismatch = Boolean(
          canonicalCity &&
            ((validWeather && validWeather.city.slug !== canonicalCity.slug) ||
              (validRisk && validRisk.city.slug !== canonicalCity.slug)),
        );

        const schemaValidForUpgrade =
          raw != null &&
          (raw.schemaVersion === 1 || raw.schemaVersion === 2) &&
          canonicalCity != null &&
          !hasCrossCityMismatch &&
          (validWeather !== null || validRisk !== null);

        const nowMs = Date.now();
        const rawExpired =
          !raw ||
          isCachedRecordExpired(
            {
              schemaVersion: CLIMATE_CACHE_SCHEMA_VERSION,
              expiresAt: raw.expiresAt ?? "",
              updatedAt: raw.updatedAt ?? "",
            },
            nowMs,
          );

        if (!schemaValidForUpgrade || rawExpired) {
          cursor.delete();
        } else {
          const fallbackTs =
            raw.receivedAt ??
            raw.riskFetchedAt ??
            raw.weatherFetchedAt ??
            raw.updatedAt ??
            new Date(nowMs).toISOString();
          const upgraded: CachedCityClimateRecord = {
            citySlug: canonicalCity.slug,
            schemaVersion: CLIMATE_CACHE_SCHEMA_VERSION,
            city: canonicalCity,
            weather: validWeather,
            risk: validRisk,
            weatherFetchedAt: validWeather ? (raw.weatherFetchedAt ?? validWeather.retrieved_at) : null,
            riskFetchedAt: validRisk ? (raw.riskFetchedAt ?? fallbackTs) : null,
            assessedAt: validRisk ? validRisk.assessed_at : (raw.assessedAt ?? null),
            receivedAt: fallbackTs,
            lastRefreshedAt: raw.lastRefreshedAt ?? raw.updatedAt ?? fallbackTs,
            updatedAt: raw.updatedAt ?? fallbackTs,
            expiresAt:
              raw.expiresAt ??
              new Date(nowMs + CLIMATE_CACHE_RETENTION_MS).toISOString(),
          };
          cursor.update(upgraded);
        }
      } catch {
        cursor.delete();
      }

      cursor.continue();
    };
  } catch {
    // Ignore cursor errors during schema migration; read path also validates & prunes safely.
  }
}

function migrateClimateCacheSchema(
  db: IDBDatabase,
  oldVersion: number,
  transaction: IDBTransaction | null,
): void {
  let store: IDBObjectStore | null = null;

  if (oldVersion < 1 || !db.objectStoreNames.contains(CLIMATE_CACHE_STORE_NAME)) {
    store = db.createObjectStore(CLIMATE_CACHE_STORE_NAME, {
      keyPath: "citySlug",
    });
  } else if (transaction) {
    store = transaction.objectStore(CLIMATE_CACHE_STORE_NAME);
  }

  if (!store) {
    return;
  }

  if (!store.indexNames.contains("by_updated_at")) {
    store.createIndex("by_updated_at", "updatedAt", { unique: false });
  }
  if (!store.indexNames.contains("by_expires_at")) {
    store.createIndex("by_expires_at", "expiresAt", { unique: false });
  }
  if (oldVersion < 2 && !store.indexNames.contains("by_last_refreshed_at")) {
    store.createIndex("by_last_refreshed_at", "lastRefreshedAt", { unique: false });
  }

  if (oldVersion >= 1 && oldVersion < CLIMATE_CACHE_SCHEMA_VERSION) {
    migrateLegacyRecordsToV2(store);
  }
}

async function openClimateCacheDb(): Promise<IDBDatabase | null> {
  const idb = getIndexedDbFactory();
  if (!idb) {
    return null;
  }

  if (cachedDbPromise) {
    return cachedDbPromise;
  }

  cachedDbPromise = new Promise<IDBDatabase | null>((resolve) => {
    try {
      const request = idb.open(
        CLIMATE_CACHE_DB_NAME,
        CLIMATE_CACHE_SCHEMA_VERSION,
      );

      request.onupgradeneeded = (event) => {
        const db = request.result;
        migrateClimateCacheSchema(db, event.oldVersion, request.transaction);
      };

      request.onsuccess = () => {
        const db = request.result;
        db.onversionchange = () => {
          db.close();
          cachedDbPromise = null;
        };
        db.onclose = () => {
          cachedDbPromise = null;
        };
        resolve(db);
      };

      request.onerror = () => {
        cachedDbPromise = null;
        resolve(null);
      };

      request.onblocked = () => {
        cachedDbPromise = null;
        resolve(null);
      };
    } catch {
      cachedDbPromise = null;
      resolve(null);
    }
  });

  return cachedDbPromise;
}

function computeRecordDataAge(
  record: CachedCityClimateRecord,
  nowMs: number,
  language: AssistantLanguage,
): DataAgeInfo | null {
  return computeClimateDataAge(
    {
      city: record.city,
      weather: record.weather,
      riskAssessment: record.risk,
      assessedAt: record.assessedAt,
      retrievedAt:
        record.riskFetchedAt ??
        record.weatherFetchedAt ??
        record.receivedAt ??
        record.updatedAt,
    },
    nowMs,
    language,
  );
}

function runIdbRequest<T>(
  request: IDBRequest<T>,
  tx?: IDBTransaction,
): Promise<T> {
  return new Promise<T>((resolve, reject) => {
    request.onsuccess = () => resolve(request.result);
    request.onerror = () =>
      reject(request.error ?? new Error("IndexedDB request failed"));
    if (tx) {
      tx.onabort = () =>
        reject(tx.error ?? new Error("IndexedDB transaction aborted"));
      tx.onerror = () =>
        reject(tx.error ?? new Error("IndexedDB transaction error"));
    }
  });
}

function waitForTransaction(tx: IDBTransaction): Promise<void> {
  return new Promise<void>((resolve, reject) => {
    tx.oncomplete = () => resolve();
    tx.onabort = () =>
      reject(tx.error ?? new Error("IndexedDB transaction aborted"));
    tx.onerror = () =>
      reject(tx.error ?? new Error("IndexedDB transaction error"));
  });
}

function normalizeAndValidateRecord(
  raw: CachedCityClimateRecord | undefined,
  nowMs: number,
  language: AssistantLanguage,
): { status: "missing" | "expired" | "invalid" } | { status: "valid"; result: CachedCityLookupResult } {
  if (!raw || typeof raw !== "object") {
    return { status: "missing" };
  }

  const canonicalCity = resolveCity(raw.citySlug ?? "");
  if (!canonicalCity) {
    return { status: "invalid" };
  }

  if (isCachedRecordExpired(raw, nowMs)) {
    return { status: "expired" };
  }

  const validWeather = isValidWeatherPayload(raw.weather) ? raw.weather : null;
  const validRisk = isValidRiskPayload(raw.risk) ? raw.risk : null;

  if (
    !validWeather &&
    !validRisk
  ) {
    return { status: "invalid" };
  }

  // Reject inconsistent cross-city payloads inside a single row.
  if (
    (validWeather && validWeather.city.slug !== canonicalCity.slug) ||
    (validRisk && validRisk.city.slug !== canonicalCity.slug)
  ) {
    return { status: "invalid" };
  }

  const receivedAt = isValidIsoTimestamp(raw.receivedAt)
    ? raw.receivedAt
    : (raw.riskFetchedAt ?? raw.weatherFetchedAt ?? raw.updatedAt);
  const lastRefreshedAt = isValidIsoTimestamp(raw.lastRefreshedAt)
    ? raw.lastRefreshedAt
    : raw.updatedAt;

  const sanitizedRecord: CachedCityClimateRecord = {
    ...raw,
    citySlug: canonicalCity.slug,
    city: canonicalCity,
    weather: validWeather,
    risk: validRisk,
    weatherFetchedAt: validWeather ? raw.weatherFetchedAt : null,
    riskFetchedAt: validRisk ? raw.riskFetchedAt : null,
    assessedAt: validRisk ? validRisk.assessed_at : null,
    receivedAt,
    lastRefreshedAt,
  };
  const dataAge = computeRecordDataAge(sanitizedRecord, nowMs, language);

  return {
    status: "valid",
    result: {
      record: sanitizedRecord,
      isExpired: false,
      isStale: dataAge?.isStale ?? false,
      dataAge,
    },
  };
}

async function deleteExpiredKeys(keys: string[]): Promise<void> {
  if (keys.length === 0) {
    return;
  }
  const db = await openClimateCacheDb();
  if (!db) {
    return;
  }
  try {
    const tx = db.transaction(CLIMATE_CACHE_STORE_NAME, "readwrite");
    const store = tx.objectStore(CLIMATE_CACHE_STORE_NAME);
    for (const key of keys) {
      store.delete(key);
    }
    await waitForTransaction(tx);
  } catch {
    // Best-effort pruning; read paths already discard expired/invalid entries.
  }
}

/**
 * Persist a verified WeatherResponse + CityRiskResponse pair for one supported Moroccan city.
 */
export async function saveCityClimateDetails(
  weather: WeatherResponse,
  risk: CityRiskResponse,
  nowMs: number = Date.now(),
  retentionMs: number = CLIMATE_CACHE_RETENTION_MS,
): Promise<boolean> {
  if (!isValidWeatherPayload(weather) || !isValidRiskPayload(risk)) {
    return false;
  }
  if (weather.city.slug !== risk.city.slug) {
    return false;
  }

  const canonicalCity = resolveCity(risk.city.slug);
  if (!canonicalCity) {
    return false;
  }

  const db = await openClimateCacheDb();
  if (!db) {
    return false;
  }

  const nowIso = new Date(nowMs).toISOString();
  const expiresIso = new Date(nowMs + Math.max(1_000, retentionMs)).toISOString();

  const record: CachedCityClimateRecord = {
    citySlug: canonicalCity.slug,
    schemaVersion: CLIMATE_CACHE_SCHEMA_VERSION,
    city: canonicalCity,
    weather,
    risk,
    weatherFetchedAt: weather.retrieved_at || nowIso,
    riskFetchedAt: nowIso,
    assessedAt: risk.assessed_at,
    receivedAt: nowIso,
    lastRefreshedAt: nowIso,
    updatedAt: nowIso,
    expiresAt: expiresIso,
  };

  try {
    const tx = db.transaction(CLIMATE_CACHE_STORE_NAME, "readwrite");
    const store = tx.objectStore(CLIMATE_CACHE_STORE_NAME);
    const completion = waitForTransaction(tx);
    await runIdbRequest(store.put(record), tx);
    await completion;
    return true;
  } catch {
    return false;
  }
}

/**
 * Persist a verified CityRiskResponse snapshot (used by Dashboard / Risk Map fleet fetches).
 * Preserves matching full WeatherResponse only if its observed_at matches the new risk summary.
 */
export async function saveCityRiskSnapshot(
  risk: CityRiskResponse,
  nowMs: number = Date.now(),
  retentionMs: number = CLIMATE_CACHE_RETENTION_MS,
): Promise<boolean> {
  if (!isValidRiskPayload(risk)) return false;

  const canonicalCity = resolveCity(risk.city.slug);
  if (!canonicalCity) return false;

  const db = await openClimateCacheDb();
  if (!db) return false;

  // Compute timestamps early to decide rejection before any write
  const newRiskTs = Date.parse(risk.assessed_at);
  if (Number.isNaN(newRiskTs)) {
    // Invalid timestamp – reject without writing
    return false;
  }

  const nowIso = new Date(nowMs).toISOString();
  const expiresIso = new Date(nowMs + Math.max(1_000, retentionMs)).toISOString();

  try {
    const tx = db.transaction(CLIMATE_CACHE_STORE_NAME, "readwrite");
    const store = tx.objectStore(CLIMATE_CACHE_STORE_NAME);
    const completion = waitForTransaction(tx);

    const existing = (await runIdbRequest(
      store.get(canonicalCity.slug),
      tx,
    )) as CachedCityClimateRecord | undefined;

    const oldRiskTs = existing?.riskFetchedAt
      ? Date.parse(existing.riskFetchedAt)
      : -Infinity;
    // Reject older risk entirely – no writes at all
    if (newRiskTs <= oldRiskTs) {
      // No modification of the existing record
      return false;
    }

    // At this point the new risk is newer – we will write a record
    // Weather can be kept only if still valid and matches the new risk
    const canKeepExistingWeather = Boolean(
      existing &&
        !isCachedRecordExpired(existing, nowMs, retentionMs) &&
        isValidWeatherPayload(existing.weather) &&
        existing.weather.city.slug === canonicalCity.slug &&
        existing.weather.current.observed_at === risk.weather_summary.observed_at,
    );

    const finalWeather = canKeepExistingWeather ? existing!.weather : null;
    const finalWeatherFetchedAt = canKeepExistingWeather ? existing!.weatherFetchedAt : null;

    const record: CachedCityClimateRecord = {
      citySlug: canonicalCity.slug,
      schemaVersion: CLIMATE_CACHE_SCHEMA_VERSION,
      city: canonicalCity,
      weather: finalWeather,
      weatherFetchedAt: finalWeatherFetchedAt,
      risk: risk,
      riskFetchedAt: risk.assessed_at,
      assessedAt: risk.assessed_at,
      receivedAt: nowIso,
      lastRefreshedAt: nowIso,
      updatedAt: nowIso,
      expiresAt: expiresIso,
    };

    await runIdbRequest(store.put(record), tx);
    await completion;
    return true;
  } catch {
    // Transaction aborts automatically; existing data stays untouched
    return false;
  }
}


/**
 * Read cached weather/risk record for a supported city, pruning expired or corrupted entries automatically.
 */
export async function getCachedCityClimate(
  cityQuery: string,
  nowMs: number = Date.now(),
  language: AssistantLanguage = "fr",
): Promise<CachedCityLookupResult> {
  const canonicalCity = resolveCity(cityQuery);
  if (!canonicalCity) {
    return {
      record: null,
      isExpired: false,
      isStale: false,
      dataAge: null,
    };
  }

  const db = await openClimateCacheDb();
  if (!db) {
    return {
      record: null,
      isExpired: false,
      isStale: false,
      dataAge: null,
    };
  }

  try {
    const tx = db.transaction(CLIMATE_CACHE_STORE_NAME, "readonly");
    const store = tx.objectStore(CLIMATE_CACHE_STORE_NAME);
    const raw = (await runIdbRequest(
      store.get(canonicalCity.slug),
      tx,
    )) as CachedCityClimateRecord | undefined;

    const evaluated = normalizeAndValidateRecord(raw, nowMs, language);
    if (evaluated.status !== "valid") {
      if (evaluated.status === "expired" || evaluated.status === "invalid") {
        void deleteExpiredKeys([canonicalCity.slug]);
      }
      return {
        record: null,
        isExpired: evaluated.status === "expired",
        isStale: false,
        dataAge: null,
      };
    }

    return evaluated.result;
  } catch {
    return {
      record: null,
      isExpired: false,
      isStale: false,
      dataAge: null,
    };
  }
}

/**
 * Read all valid, non-expired cached city records keyed by canonical citySlug.
 */
export async function getAllCachedCitiesClimate(
  nowMs: number = Date.now(),
  language: AssistantLanguage = "fr",
): Promise<Map<string, CachedCityLookupResult>> {
  const results = new Map<string, CachedCityLookupResult>();
  const db = await openClimateCacheDb();
  if (!db) {
    return results;
  }

  try {
    const tx = db.transaction(CLIMATE_CACHE_STORE_NAME, "readonly");
    const store = tx.objectStore(CLIMATE_CACHE_STORE_NAME);
    const rows = (await runIdbRequest(
      store.getAll(),
      tx,
    )) as CachedCityClimateRecord[];

    const staleKeysToDelete: string[] = [];

    for (const raw of rows) {
      const evaluated = normalizeAndValidateRecord(raw, nowMs, language);
      if (evaluated.status !== "valid") {
        if (raw?.citySlug) {
          staleKeysToDelete.push(raw.citySlug);
        }
        continue;
      }

      const slug = evaluated.result.record!.citySlug;
      results.set(slug, evaluated.result);
    }

    if (staleKeysToDelete.length > 0) {
      void deleteExpiredKeys(staleKeysToDelete);
    }

    return results;
  } catch {
    return results;
  }
}

/**
 * Explicitly remove expired or invalid records from IndexedDB and return how many were deleted.
 */
export async function pruneExpiredClimateCache(
  nowMs: number = Date.now(),
): Promise<number> {
  const db = await openClimateCacheDb();
  if (!db) {
    return 0;
  }

  try {
    const tx = db.transaction(CLIMATE_CACHE_STORE_NAME, "readwrite");
    const store = tx.objectStore(CLIMATE_CACHE_STORE_NAME);
    const completion = waitForTransaction(tx);
    const rows = (await runIdbRequest(
      store.getAll(),
      tx,
    )) as CachedCityClimateRecord[];

    let removed = 0;
    for (const row of rows) {
      const evaluated = normalizeAndValidateRecord(row, nowMs, "fr");
      if (evaluated.status !== "valid") {
        if (row?.citySlug) {
          store.delete(row.citySlug);
          removed += 1;
        }
      }
    }
    await completion;
    return removed;
  } catch {
    return 0;
  }
}

/**
 * Remove a specific city record from IndexedDB cleanly.
 */
export async function deleteCachedCityClimate(cityQuery: string): Promise<boolean> {
  const canonicalCity = resolveCity(cityQuery);
  if (!canonicalCity) {
    return false;
  }
  const db = await openClimateCacheDb();
  if (!db) {
    return false;
  }

  try {
    const tx = db.transaction(CLIMATE_CACHE_STORE_NAME, "readwrite");
    const store = tx.objectStore(CLIMATE_CACHE_STORE_NAME);
    const completion = waitForTransaction(tx);
    await runIdbRequest(store.delete(canonicalCity.slug), tx);
    await completion;
    return true;
  } catch {
    return false;
  }
}

/**
 * Remove all cached climate records from IndexedDB.
 */
export async function clearClimateCache(): Promise<boolean> {
  const db = await openClimateCacheDb();
  if (!db) {
    return false;
  }

  try {
    const tx = db.transaction(CLIMATE_CACHE_STORE_NAME, "readwrite");
    const store = tx.objectStore(CLIMATE_CACHE_STORE_NAME);
    const completion = waitForTransaction(tx);
    await runIdbRequest(store.clear(), tx);
    await completion;
    return true;
  } catch {
    return false;
  }
}
