import { afterEach, describe, expect, it, vi } from "vitest";
import {
  getFirebaseConfig,
  getMissingFirebaseAuthEnvKeys,
  getMissingFirebaseEnvKeys,
  initializeFirebaseIfConfigured,
  isFirebaseAuthConfigured,
  isFirebaseConfigured,
  isValidFirebaseAuthDomain,
} from "../firebase";

describe("firebase configuration and VITE_FIREBASE_AUTH_DOMAIN validation", () => {
  afterEach(() => {
    vi.unstubAllEnvs();
  });

  it("reads Firebase Web config including VITE_FIREBASE_AUTH_DOMAIN without exposing secrets on missing env", () => {
    vi.stubEnv("VITE_FIREBASE_API_KEY", "");
    vi.stubEnv("VITE_FIREBASE_AUTH_DOMAIN", "");
    vi.stubEnv("VITE_FIREBASE_PROJECT_ID", "");
    vi.stubEnv("VITE_FIREBASE_APP_ID", "");

    expect(isFirebaseConfigured()).toBe(false);
    expect(isFirebaseAuthConfigured()).toBe(false);
    expect(getMissingFirebaseEnvKeys()).toEqual([
      "VITE_FIREBASE_API_KEY",
      "VITE_FIREBASE_PROJECT_ID",
      "VITE_FIREBASE_APP_ID",
    ]);
    expect(getMissingFirebaseAuthEnvKeys()).toContain("VITE_FIREBASE_AUTH_DOMAIN");
    expect(initializeFirebaseIfConfigured()).toBeNull();
  });

  it("validates VITE_FIREBASE_AUTH_DOMAIN format strictly for Phase 4 Auth readiness", () => {
    expect(isValidFirebaseAuthDomain("climasafe-demo.firebaseapp.com")).toBe(true);
    expect(isValidFirebaseAuthDomain("climasafe.example.org")).toBe(true);
    expect(isValidFirebaseAuthDomain("")).toBe(false);
    expect(isValidFirebaseAuthDomain("https://climasafe-demo.firebaseapp.com")).toBe(
      false,
    );
    expect(isValidFirebaseAuthDomain("localhost")).toBe(false);

    vi.stubEnv("VITE_FIREBASE_API_KEY", "test-api-key");
    vi.stubEnv("VITE_FIREBASE_PROJECT_ID", "climasafe-demo");
    vi.stubEnv("VITE_FIREBASE_APP_ID", "1:123456:web:abcdef");
    vi.stubEnv("VITE_FIREBASE_AUTH_DOMAIN", "https://bad-domain.example");

    // Existing Phase 1-3 AI/App init remains compatible, while Auth readiness catches malformed authDomain.
    expect(isFirebaseConfigured()).toBe(true);
    expect(isFirebaseAuthConfigured()).toBe(false);
    expect(getMissingFirebaseAuthEnvKeys()).toEqual(["VITE_FIREBASE_AUTH_DOMAIN"]);

    vi.stubEnv("VITE_FIREBASE_AUTH_DOMAIN", " climasafe-demo.firebaseapp.com ");
    expect(isFirebaseAuthConfigured()).toBe(true);
    expect(getFirebaseConfig().authDomain).toBe("climasafe-demo.firebaseapp.com");
  });
});
