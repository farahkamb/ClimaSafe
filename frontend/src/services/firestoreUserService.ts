/**
 * firestoreUserService.ts
 *
 * Centralized Firestore service for the user's private profile document at:
 *   /users/{uid}
 *
 * Key invariants:
 * - Only reads/writes the currently authenticated UID's document.
 * - Never writes to Firestore for local guest mode (no UID).
 * - Never silently overwrites existing preferences with defaults.
 * - Respects syncEnabled flag.
 * - All Firestore paths are built from the runtime UID, never hardcoded.
 * - Cache reads are always labelled as such; never presented as server data.
 */

import {
  Timestamp,
  doc,
  getDoc,
  getDocFromCache,
  serverTimestamp,
  setDoc,
  updateDoc,
  type Firestore,
} from "firebase/firestore";
import { getFirestore } from "firebase/firestore";
import { getFirebaseApp, isFirebaseConfigured } from "../config/firebase";
import type { AssistantLanguage, UserProfile } from "../types/ai";

// ─── Schema ──────────────────────────────────────────────────────────────────

export const USER_SCHEMA_VERSION = 1;

export type SupportedCity =
  | "rabat"
  | "casablanca"
  | "marrakech"
  | "fes"
  | "tangier"
  | "agadir"
  | "ifrane"
  | "oujda"
  | "errachidia"
  | "laayoune";

export const SUPPORTED_CITIES: readonly SupportedCity[] = [
  "rabat",
  "casablanca",
  "marrakech",
  "fes",
  "tangier",
  "agadir",
  "ifrane",
  "oujda",
  "errachidia",
  "laayoune",
];

export const SUPPORTED_PROFILES: readonly UserProfile[] = [
  "traveler",
  "family",
  "farmer",
];

export const SUPPORTED_LANGUAGES: readonly AssistantLanguage[] = ["fr", "en"];

export type AuthProviderKind = "anonymous" | "password" | "google.com";

/** Subset of the Firestore /users/{uid} document that is known to the frontend. */
export interface UserProfileData {
  uid: string;
  isAnonymous: boolean;
  authProvider?: AuthProviderKind;
  displayName?: string;
  defaultProfile: UserProfile;
  preferredLanguage: AssistantLanguage;
  defaultCitySlug: SupportedCity;
  favoriteCities: SupportedCity[];
  syncEnabled?: boolean;
  schemaVersion: number;
  createdAt: Timestamp;
  updatedAt: Timestamp;
}

/** Fields that can be updated by the user (excludes uid, createdAt, schemaVersion). */
export type UserProfileUpdate = Partial<
  Pick<
    UserProfileData,
    | "displayName"
    | "defaultProfile"
    | "preferredLanguage"
    | "defaultCitySlug"
    | "favoriteCities"
    | "syncEnabled"
    | "isAnonymous"
    | "authProvider"
  >
>;

/** Sync state reported to the UI. */
export type UserSyncState =
  | "idle"
  | "loading"
  | "synced"
  | "cached"
  | "pending"
  | "error"
  | "disabled";

export interface UserSyncStatus {
  state: UserSyncState;
  lastSyncedAt: string | null;
  error: string | null;
  isFromCache: boolean;
}

// ─── Validation helpers ───────────────────────────────────────────────────────

export function isSupportedCity(slug: string): slug is SupportedCity {
  return (SUPPORTED_CITIES as readonly string[]).includes(slug);
}

export function isSupportedProfile(p: string): p is UserProfile {
  return (SUPPORTED_PROFILES as readonly string[]).includes(p);
}

export function isSupportedLanguage(l: string): l is AssistantLanguage {
  return (SUPPORTED_LANGUAGES as readonly string[]).includes(l);
}

export function validateFavoriteCities(
  cities: unknown,
): SupportedCity[] | null {
  if (!Array.isArray(cities)) return null;
  if (cities.length > 10) return null;
  const valid = cities.filter((c): c is SupportedCity =>
    typeof c === "string" && isSupportedCity(c),
  );
  if (valid.length !== cities.length) return null;
  // Deduplicate
  const unique = Array.from(new Set(valid));
  return unique;
}

// ─── Firestore accessor ───────────────────────────────────────────────────────

let cachedDb: Firestore | null = null;

function getDb(): Firestore {
  if (cachedDb) return cachedDb;
  if (!isFirebaseConfigured()) {
    throw new Error("Firebase is not configured; Firestore is unavailable.");
  }
  const app = getFirebaseApp();
  cachedDb = getFirestore(app);
  return cachedDb;
}

/** For testing only: reset the cached Firestore instance. */
export function resetFirestoreUserServiceDb(): void {
  cachedDb = null;
}

// ─── Default profile factory ──────────────────────────────────────────────────

function buildInitialProfile(params: {
  uid: string;
  isAnonymous: boolean;
  authProvider?: AuthProviderKind;
  displayName?: string;
}): Omit<UserProfileData, "createdAt" | "updatedAt"> {
  return {
    uid: params.uid,
    isAnonymous: params.isAnonymous,
    ...(params.authProvider ? { authProvider: params.authProvider } : {}),
    ...(params.displayName ? { displayName: params.displayName } : {}),
    defaultProfile: "traveler",
    preferredLanguage: "fr",
    defaultCitySlug: "rabat",
    favoriteCities: [],
    syncEnabled: true,
    schemaVersion: USER_SCHEMA_VERSION,
  };
}

// ─── Service functions ────────────────────────────────────────────────────────

/**
 * Load user profile from Firestore.
 * Returns null if the document doesn't exist.
 * Returns the data with an isFromCache flag indicating the data source.
 */
export async function loadUserProfile(uid: string): Promise<{
  data: UserProfileData | null;
  isFromCache: boolean;
}> {
  if (!uid) return { data: null, isFromCache: false };

  const db = getDb();
  const ref = doc(db, "users", uid);

  // Try server first; fall back to cache on network error
  try {
    const snap = await getDoc(ref);
    if (!snap.exists()) return { data: null, isFromCache: false };
    return { data: snap.data() as UserProfileData, isFromCache: false };
  } catch (serverError) {
    // On network failure, attempt to serve from local Firestore cache
    try {
      const cached = await getDocFromCache(ref);
      if (!cached.exists()) return { data: null, isFromCache: false };
      return { data: cached.data() as UserProfileData, isFromCache: true };
    } catch {
      // Cache also unavailable
      throw serverError;
    }
  }
}

/**
 * Create an initial user profile document for a new user.
 * Uses serverTimestamp() so the Firestore rule `createdAt == request.time` passes.
 */
export async function createUserProfile(params: {
  uid: string;
  isAnonymous: boolean;
  authProvider?: AuthProviderKind;
  displayName?: string;
}): Promise<UserProfileData> {
  const db = getDb();
  const ref = doc(db, "users", params.uid);

  const baseData = buildInitialProfile(params);
  const firestoreDoc = {
    ...baseData,
    createdAt: serverTimestamp(),
    updatedAt: serverTimestamp(),
  };

  await setDoc(ref, firestoreDoc);

  // Return a local representation; the actual timestamps will be set by the server
  const now = Timestamp.now();
  return {
    ...baseData,
    createdAt: now,
    updatedAt: now,
  };
}

/**
 * Update writable fields in the user's profile document.
 * Never modifies uid, createdAt, or schemaVersion.
 */
export async function updateUserProfile(
  uid: string,
  update: UserProfileUpdate,
): Promise<void> {
  if (!uid) throw new Error("Cannot update profile: UID is empty.");

  // Validate city fields before writing
  if (
    update.defaultCitySlug !== undefined &&
    !isSupportedCity(update.defaultCitySlug)
  ) {
    throw new Error(
      `Invalid defaultCitySlug: "${update.defaultCitySlug}". Must be one of the 10 supported Moroccan cities.`,
    );
  }

  if (update.favoriteCities !== undefined) {
    const validated = validateFavoriteCities(update.favoriteCities);
    if (!validated) {
      throw new Error(
        "Invalid favoriteCities: must be an array of up to 10 supported Moroccan city slugs without duplicates.",
      );
    }
    update = { ...update, favoriteCities: validated };
  }

  if (
    update.defaultProfile !== undefined &&
    !isSupportedProfile(update.defaultProfile)
  ) {
    throw new Error(
      `Invalid defaultProfile: "${update.defaultProfile}". Must be traveler, family, or farmer.`,
    );
  }

  if (
    update.preferredLanguage !== undefined &&
    !isSupportedLanguage(update.preferredLanguage)
  ) {
    throw new Error(
      `Invalid preferredLanguage: "${update.preferredLanguage}". Must be fr or en.`,
    );
  }

  const db = getDb();
  const ref = doc(db, "users", uid);

  await updateDoc(ref, {
    ...update,
    updatedAt: serverTimestamp(),
  });
}

/**
 * Initialize or reload the user profile after sign-in.
 *
 * Logic:
 * 1. Load existing document.
 * 2. If it exists, return it (never overwrite existing prefs).
 * 3. If it doesn't exist, create an initial document.
 *
 * Returns the profile and its sync state.
 */
export async function initializeOrLoadUserProfile(params: {
  uid: string;
  isAnonymous: boolean;
  authProvider?: AuthProviderKind;
  displayName?: string | null;
  syncEnabled?: boolean;
}): Promise<{
  profile: UserProfileData;
  isNew: boolean;
  isFromCache: boolean;
}> {
  const { uid, isAnonymous, authProvider, syncEnabled = true } = params;

  if (!uid) {
    throw new Error(
      "Cannot initialize user profile: UID is empty or undefined.",
    );
  }

  if (!syncEnabled) {
    // Build a local-only profile; never write to Firestore
    const now = Timestamp.now();
    const local: UserProfileData = {
      ...buildInitialProfile({
        uid,
        isAnonymous,
        authProvider,
        displayName: params.displayName ?? undefined,
      }),
      createdAt: now,
      updatedAt: now,
      syncEnabled: false,
    };
    return { profile: local, isNew: false, isFromCache: false };
  }

  const { data, isFromCache } = await loadUserProfile(uid);

  if (data) {
    return { profile: data, isNew: false, isFromCache };
  }

  // Create a new profile
  const created = await createUserProfile({
    uid,
    isAnonymous,
    authProvider,
    displayName: params.displayName ?? undefined,
  });
  return { profile: created, isNew: true, isFromCache: false };
}
