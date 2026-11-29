/**
 * firestoreUserService.test.ts
 *
 * Unit tests for the Firestore user preferences service.
 * Uses mocked Firestore to test validation, isolation, and error handling.
 */

import { describe, it, expect, vi, beforeEach } from "vitest";
import { Timestamp } from "firebase/firestore";

// ─── Mocks ────────────────────────────────────────────────────────────────────

const {
  mockGetDoc,
  mockGetDocFromCache,
  mockSetDoc,
  mockUpdateDoc,
  mockDoc,
  mockServerTimestamp,
} = vi.hoisted(() => ({
  mockGetDoc: vi.fn(),
  mockGetDocFromCache: vi.fn(),
  mockSetDoc: vi.fn(),
  mockUpdateDoc: vi.fn(),
  mockDoc: vi.fn(() => ({ id: "mock-ref" })),
  mockServerTimestamp: vi.fn(() => ({ _methodName: "serverTimestamp" })),
}));

vi.mock("firebase/firestore", async () => {
  const actual = await vi.importActual<typeof import("firebase/firestore")>(
    "firebase/firestore",
  );
  return {
    ...actual,
    getFirestore: vi.fn(() => ({ type: "firestore" })),
    doc: mockDoc,
    getDoc: mockGetDoc,
    getDocFromCache: mockGetDocFromCache,
    setDoc: mockSetDoc,
    updateDoc: mockUpdateDoc,
    serverTimestamp: mockServerTimestamp,
  };
});

vi.mock("../../config/firebase", () => ({
  isFirebaseConfigured: vi.fn(() => true),
  getFirebaseApp: vi.fn(() => ({ name: "[DEFAULT]" })),
}));

import {
  createUserProfile,
  initializeOrLoadUserProfile,
  isSupportedCity,
  isSupportedLanguage,
  isSupportedProfile,
  loadUserProfile,
  resetFirestoreUserServiceDb,
  updateUserProfile,
  validateFavoriteCities,
  SUPPORTED_CITIES,
} from "../../services/firestoreUserService";

// ─── Test suite ───────────────────────────────────────────────────────────────

describe("firestoreUserService", () => {
  const uid = "user-alice";
  const now = Timestamp.now();

  const validProfileData = {
    uid,
    isAnonymous: false,
    authProvider: "password" as const,
    displayName: "Alice",
    defaultProfile: "traveler" as const,
    preferredLanguage: "fr" as const,
    defaultCitySlug: "rabat" as const,
    favoriteCities: ["casablanca"] as const,
    syncEnabled: true,
    schemaVersion: 1,
    createdAt: now,
    updatedAt: now,
  };

  beforeEach(() => {
    resetFirestoreUserServiceDb();
    mockGetDoc.mockReset();
    mockGetDocFromCache.mockReset();
    mockSetDoc.mockReset();
    mockUpdateDoc.mockReset();
  });

  // ─── Validation helpers ────────────────────────────────────────────────────

  describe("isSupportedCity", () => {
    it("accepts all 10 canonical city slugs", () => {
      for (const city of SUPPORTED_CITIES) {
        expect(isSupportedCity(city)).toBe(true);
      }
    });

    it("rejects aliases and unsupported cities", () => {
      expect(isSupportedCity("fez")).toBe(false);
      expect(isSupportedCity("tanger")).toBe(false);
      expect(isSupportedCity("paris")).toBe(false);
      expect(isSupportedCity("")).toBe(false);
    });
  });

  describe("isSupportedProfile", () => {
    it("accepts traveler, family, farmer", () => {
      expect(isSupportedProfile("traveler")).toBe(true);
      expect(isSupportedProfile("family")).toBe(true);
      expect(isSupportedProfile("farmer")).toBe(true);
    });

    it("rejects other values", () => {
      expect(isSupportedProfile("admin")).toBe(false);
      expect(isSupportedProfile("guest")).toBe(false);
    });
  });

  describe("isSupportedLanguage", () => {
    it("accepts fr and en", () => {
      expect(isSupportedLanguage("fr")).toBe(true);
      expect(isSupportedLanguage("en")).toBe(true);
    });

    it("rejects other languages", () => {
      expect(isSupportedLanguage("es")).toBe(false);
      expect(isSupportedLanguage("ar")).toBe(false);
    });
  });

  describe("validateFavoriteCities", () => {
    it("accepts an empty array", () => {
      expect(validateFavoriteCities([])).toEqual([]);
    });

    it("accepts up to 10 canonical cities", () => {
      const cities = [...SUPPORTED_CITIES];
      expect(validateFavoriteCities(cities)).toHaveLength(10);
    });

    it("rejects more than 10 cities", () => {
      const cities = [...SUPPORTED_CITIES, "rabat"];
      expect(validateFavoriteCities(cities)).toBeNull();
    });

    it("rejects unsupported city slugs", () => {
      expect(validateFavoriteCities(["rabat", "paris"])).toBeNull();
    });

    it("deduplicates cities", () => {
      const result = validateFavoriteCities(["rabat", "rabat", "casablanca"]);
      expect(result).toEqual(["rabat", "casablanca"]);
    });

    it("rejects non-array input", () => {
      expect(validateFavoriteCities("rabat")).toBeNull();
      expect(validateFavoriteCities(null)).toBeNull();
    });
  });

  // ─── loadUserProfile ───────────────────────────────────────────────────────

  describe("loadUserProfile", () => {
    it("returns null when document does not exist", async () => {
      mockGetDoc.mockResolvedValueOnce({ exists: () => false });
      const result = await loadUserProfile(uid);
      expect(result.data).toBeNull();
      expect(result.isFromCache).toBe(false);
    });

    it("returns existing profile from server", async () => {
      mockGetDoc.mockResolvedValueOnce({
        exists: () => true,
        data: () => validProfileData,
      });
      const result = await loadUserProfile(uid);
      expect(result.data?.uid).toBe(uid);
      expect(result.isFromCache).toBe(false);
    });

    it("falls back to cache on network error", async () => {
      mockGetDoc.mockRejectedValueOnce(new Error("Network unavailable"));
      mockGetDocFromCache.mockResolvedValueOnce({
        exists: () => true,
        data: () => validProfileData,
      });
      const result = await loadUserProfile(uid);
      expect(result.data?.uid).toBe(uid);
      expect(result.isFromCache).toBe(true);
    });

    it("throws when both server and cache fail", async () => {
      mockGetDoc.mockRejectedValueOnce(new Error("Server error"));
      mockGetDocFromCache.mockRejectedValueOnce(new Error("Cache error"));
      await expect(loadUserProfile(uid)).rejects.toThrow("Server error");
    });

    it("returns empty string UID as null", async () => {
      const result = await loadUserProfile("");
      expect(result.data).toBeNull();
    });
  });

  // ─── createUserProfile ─────────────────────────────────────────────────────

  describe("createUserProfile", () => {
    it("creates an initial profile with correct defaults", async () => {
      mockSetDoc.mockResolvedValueOnce(undefined);
      const result = await createUserProfile({
        uid,
        isAnonymous: false,
        authProvider: "password",
        displayName: "Alice",
      });
      expect(result.uid).toBe(uid);
      expect(result.defaultProfile).toBe("traveler");
      expect(result.preferredLanguage).toBe("fr");
      expect(result.defaultCitySlug).toBe("rabat");
      expect(result.favoriteCities).toEqual([]);
      expect(result.schemaVersion).toBe(1);
    });

    it("calls setDoc with serverTimestamp for createdAt and updatedAt", async () => {
      mockSetDoc.mockResolvedValueOnce(undefined);
      await createUserProfile({ uid, isAnonymous: false });
      expect(mockSetDoc).toHaveBeenCalledOnce();
      const docData = mockSetDoc.mock.calls[0]?.[1] as Record<string, unknown>;
      expect(docData.createdAt).toMatchObject({ _methodName: "serverTimestamp" });
      expect(docData.updatedAt).toMatchObject({ _methodName: "serverTimestamp" });
    });
  });

  // ─── updateUserProfile ─────────────────────────────────────────────────────

  describe("updateUserProfile", () => {
    it("updates allowed fields without replacing others", async () => {
      mockUpdateDoc.mockResolvedValueOnce(undefined);
      await updateUserProfile(uid, { defaultProfile: "farmer" });
      expect(mockUpdateDoc).toHaveBeenCalledOnce();
      const update = mockUpdateDoc.mock.calls[0]?.[1] as Record<string, unknown>;
      expect(update.defaultProfile).toBe("farmer");
      expect(update.uid).toBeUndefined();
      expect(update.createdAt).toBeUndefined();
    });

    it("throws for invalid city", async () => {
      await expect(
        updateUserProfile(uid, { defaultCitySlug: "paris" as "rabat" }),
      ).rejects.toThrow(/Invalid defaultCitySlug/);
      expect(mockUpdateDoc).not.toHaveBeenCalled();
    });

    it("throws for invalid profile", async () => {
      await expect(
        updateUserProfile(uid, { defaultProfile: "admin" as "traveler" }),
      ).rejects.toThrow(/Invalid defaultProfile/);
    });

    it("throws for invalid language", async () => {
      await expect(
        updateUserProfile(uid, { preferredLanguage: "es" as "fr" }),
      ).rejects.toThrow(/Invalid preferredLanguage/);
    });

    it("validates and deduplicates favoriteCities before writing", async () => {
      mockUpdateDoc.mockResolvedValueOnce(undefined);
      await updateUserProfile(uid, {
        favoriteCities: ["rabat", "rabat", "casablanca"],
      });
      const update = mockUpdateDoc.mock.calls[0]?.[1] as Record<string, unknown>;
      expect(update.favoriteCities).toEqual(["rabat", "casablanca"]);
    });

    it("rejects more than 10 favorite cities", async () => {
      await expect(
        updateUserProfile(uid, {
          favoriteCities: [
            "rabat","casablanca","marrakech","fes","tangier",
            "agadir","ifrane","oujda","errachidia","laayoune","rabat",
          ] as "rabat"[],
        }),
      ).rejects.toThrow(/Invalid favoriteCities/);
    });

    it("throws when uid is empty", async () => {
      await expect(updateUserProfile("", {})).rejects.toThrow(/UID is empty/);
    });
  });

  // ─── initializeOrLoadUserProfile ──────────────────────────────────────────

  describe("initializeOrLoadUserProfile", () => {
    it("returns existing profile without creating a new one", async () => {
      mockGetDoc.mockResolvedValueOnce({
        exists: () => true,
        data: () => validProfileData,
      });
      const { profile, isNew } = await initializeOrLoadUserProfile({
        uid,
        isAnonymous: false,
      });
      expect(isNew).toBe(false);
      expect(profile.uid).toBe(uid);
      expect(mockSetDoc).not.toHaveBeenCalled();
    });

    it("creates a new profile when document does not exist", async () => {
      mockGetDoc.mockResolvedValueOnce({ exists: () => false });
      mockSetDoc.mockResolvedValueOnce(undefined);
      const { profile, isNew } = await initializeOrLoadUserProfile({
        uid,
        isAnonymous: false,
      });
      expect(isNew).toBe(true);
      expect(profile.defaultProfile).toBe("traveler");
    });

    it("does not write to Firestore when syncEnabled is false", async () => {
      const { profile } = await initializeOrLoadUserProfile({
        uid,
        isAnonymous: false,
        syncEnabled: false,
      });
      expect(mockGetDoc).not.toHaveBeenCalled();
      expect(mockSetDoc).not.toHaveBeenCalled();
      expect(profile.uid).toBe(uid);
      expect(profile.syncEnabled).toBe(false);
    });

    it("throws when uid is empty", async () => {
      await expect(
        initializeOrLoadUserProfile({ uid: "", isAnonymous: false }),
      ).rejects.toThrow(/UID is empty/);
    });
  });

  // ─── Isolation: UID used in Firestore paths ────────────────────────────────

  describe("UID isolation", () => {
    it("passes the correct uid to Firestore doc path for load", async () => {
      mockGetDoc.mockResolvedValueOnce({ exists: () => false });
      await loadUserProfile("bob-uid");
      expect(mockDoc).toHaveBeenCalledWith(
        expect.anything(),
        "users",
        "bob-uid",
      );
    });

    it("passes the correct uid to Firestore doc path for update", async () => {
      mockUpdateDoc.mockResolvedValueOnce(undefined);
      await updateUserProfile("carol-uid", { defaultProfile: "family" });
      expect(mockDoc).toHaveBeenCalledWith(
        expect.anything(),
        "users",
        "carol-uid",
      );
    });
  });
});
