import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { Auth, User } from "firebase/auth";

const {
  getAuthMock,
  onAuthStateChangedMock,
  signInWithEmailAndPasswordMock,
  createUserWithEmailAndPasswordMock,
  signInWithPopupMock,
  signInAnonymouslyMock,
  linkWithCredentialMock,
  linkWithPopupMock,
  signOutMock,
  updateProfileMock,
  emailCredentialMock,
  setCustomParametersMock,
  isFirebaseConfiguredMock,
  isFirebaseAuthConfiguredMock,
  getFirebaseAppMock,
} = vi.hoisted(() => ({
  getAuthMock: vi.fn(),
  onAuthStateChangedMock: vi.fn(),
  signInWithEmailAndPasswordMock: vi.fn(),
  createUserWithEmailAndPasswordMock: vi.fn(),
  signInWithPopupMock: vi.fn(),
  signInAnonymouslyMock: vi.fn(),
  linkWithCredentialMock: vi.fn(),
  linkWithPopupMock: vi.fn(),
  signOutMock: vi.fn(),
  updateProfileMock: vi.fn(),
  emailCredentialMock: vi.fn((email: string, password: string) => ({
    providerId: "password",
    email,
    password,
  })),
  setCustomParametersMock: vi.fn(),
  isFirebaseConfiguredMock: vi.fn(() => true),
  isFirebaseAuthConfiguredMock: vi.fn(() => true),
  getFirebaseAppMock: vi.fn(() => ({ name: "[DEFAULT]", options: {} })),
}));

vi.mock("firebase/auth", () => {
  class MockGoogleAuthProvider {
    setCustomParameters = setCustomParametersMock;
  }
  return {
    getAuth: getAuthMock,
    onAuthStateChanged: onAuthStateChangedMock,
    signInWithEmailAndPassword: signInWithEmailAndPasswordMock,
    createUserWithEmailAndPassword: createUserWithEmailAndPasswordMock,
    signInWithPopup: signInWithPopupMock,
    signInAnonymously: signInAnonymouslyMock,
    linkWithCredential: linkWithCredentialMock,
    linkWithPopup: linkWithPopupMock,
    signOut: signOutMock,
    updateProfile: updateProfileMock,
    GoogleAuthProvider: MockGoogleAuthProvider,
    EmailAuthProvider: {
      credential: emailCredentialMock,
    },
  };
});

vi.mock("../../config/firebase", () => ({
  isFirebaseConfigured: isFirebaseConfiguredMock,
  isFirebaseAuthConfigured: isFirebaseAuthConfiguredMock,
  getFirebaseApp: getFirebaseAppMock,
}));

import {
  AuthServiceError,
  getFirebaseAuthInstance,
  isFirebaseAuthReady,
  linkAnonymousWithEmailPassword,
  linkAnonymousWithGoogle,
  mapAuthError,
  mapFirebaseUser,
  registerWithEmailPassword,
  sanitizeAuthDebugText,
  signInAsFirebaseAnonymous,
  signInWithEmailPassword,
  signInWithGoogle,
  signOutUser,
  subscribeToAuthState,
} from "../authService";

function makeFirebaseUser(overrides: Partial<User> = {}): User {
  return {
    uid: "user-123",
    email: "amine@climasafe.ma",
    displayName: "Amine",
    photoURL: null,
    emailVerified: true,
    isAnonymous: false,
    providerData: [
      {
        providerId: "password",
        uid: "amine@climasafe.ma",
        displayName: "Amine",
        email: "amine@climasafe.ma",
        phoneNumber: null,
        photoURL: null,
      },
    ],
    metadata: {
      creationTime: "Thu, 26 Nov 2026 10:00:00 GMT",
      lastSignInTime: "Thu, 26 Nov 2026 12:00:00 GMT",
    },
    ...overrides,
  } as unknown as User;
}

describe("authService — Firebase Authentication & error handling", () => {
  let mockAuth: Auth;

  beforeEach(() => {
    mockAuth = { currentUser: null } as unknown as Auth;
    getAuthMock.mockReset().mockReturnValue(mockAuth);
    onAuthStateChangedMock.mockReset();
    signInWithEmailAndPasswordMock.mockReset();
    createUserWithEmailAndPasswordMock.mockReset();
    signInWithPopupMock.mockReset();
    signInAnonymouslyMock.mockReset();
    linkWithCredentialMock.mockReset();
    linkWithPopupMock.mockReset();
    signOutMock.mockReset().mockResolvedValue(undefined);
    updateProfileMock.mockReset().mockResolvedValue(undefined);
    emailCredentialMock.mockClear();
    setCustomParametersMock.mockClear();
    isFirebaseConfiguredMock.mockReset().mockReturnValue(true);
    isFirebaseAuthConfiguredMock.mockReset().mockReturnValue(true);
    getFirebaseAppMock.mockClear();
  });

  afterEach(() => {
    vi.restoreAllMocks();
  });

  it("handles missing Firebase Auth configuration gracefully without throwing on read/subscribe", async () => {
    isFirebaseConfiguredMock.mockReturnValue(false);
    expect(isFirebaseAuthReady()).toBe(false);
    expect(getFirebaseAuthInstance()).toBeNull();

    const callback = vi.fn();
    const unsub = subscribeToAuthState(callback);
    expect(callback).toHaveBeenCalledWith(null);
    unsub();

    await expect(signOutUser("fr")).resolves.toBeUndefined();

    await expect(
      signInWithEmailPassword(
        { email: "test@example.com", password: "secretpassword" },
        "fr",
      ),
    ).rejects.toMatchObject({
      code: "auth/not-configured",
      category: "CONFIGURATION_ERROR",
    });
  });

  it("validates email/password locally and signs in / registers cleanly", async () => {
    await expect(
      signInWithEmailPassword({ email: "not-an-email", password: "123" }, "en"),
    ).rejects.toMatchObject({
      code: "auth/invalid-email",
      category: "VALIDATION_ERROR",
    });

    await expect(
      registerWithEmailPassword(
        { email: "user@example.com", password: "123" },
        "fr",
      ),
    ).rejects.toMatchObject({
      code: "auth/weak-password",
      category: "VALIDATION_ERROR",
    });

    const user = makeFirebaseUser();
    signInWithEmailAndPasswordMock.mockResolvedValueOnce({ user });
    const signedIn = await signInWithEmailPassword(
      { email: " amine@climasafe.ma ", password: "password123" },
      "fr",
    );
    expect(signInWithEmailAndPasswordMock).toHaveBeenCalledWith(
      mockAuth,
      "amine@climasafe.ma",
      "password123",
    );
    expect(signedIn.user.uid).toBe("user-123");
    expect(signedIn.user.providerId).toBe("password");
    expect(signedIn.convertedFromAnonymous).toBe(false);

    const createdUser = makeFirebaseUser({
      uid: "new-user-1",
      displayName: null,
    });
    createUserWithEmailAndPasswordMock.mockResolvedValueOnce({
      user: createdUser,
    });
    const registered = await registerWithEmailPassword(
      {
        email: "new@climasafe.ma",
        password: "strongpassword",
        displayName: "Salma",
      },
      "fr",
    );
    expect(updateProfileMock).toHaveBeenCalledWith(createdUser, {
      displayName: "Salma",
    });
    expect(registered.user.displayName).toBe("Salma");
  });

  it("supports Google sign-in and optional Firebase anonymous sign-in", async () => {
    const googleUser = makeFirebaseUser({
      uid: "g-1",
      email: "salma@gmail.com",
      providerData: [
        {
          providerId: "google.com",
          uid: "g-1",
          displayName: "Salma",
          email: "salma@gmail.com",
          phoneNumber: null,
          photoURL: null,
        },
      ],
    });
    signInWithPopupMock.mockResolvedValueOnce({ user: googleUser });
    const googleRes = await signInWithGoogle("fr");
    expect(setCustomParametersMock).toHaveBeenCalledWith({
      prompt: "select_account",
    });
    expect(googleRes.user.providerId).toBe("google.com");

    const anonUser = makeFirebaseUser({
      uid: "anon-42",
      email: null,
      displayName: null,
      isAnonymous: true,
      providerData: [],
    });
    signInAnonymouslyMock.mockResolvedValueOnce({ user: anonUser });
    const anonRes = await signInAsFirebaseAnonymous("en");
    expect(anonRes.user.isAnonymous).toBe(true);
    expect(anonRes.user.providerId).toBe("anonymous");
  });

  it("converts anonymous account with linkWithCredential / linkWithPopup and handles credential conflicts", async () => {
    await expect(
      linkAnonymousWithEmailPassword(
        { email: "user@climasafe.ma", password: "password123" },
        "fr",
      ),
    ).rejects.toMatchObject({
      code: "auth/not-anonymous",
    });

    const anonUser = makeFirebaseUser({
      uid: "anon-42",
      isAnonymous: true,
      email: null,
      providerData: [],
    });
    (mockAuth as { currentUser: User | null }).currentUser = anonUser;

    linkWithCredentialMock.mockRejectedValueOnce({
      code: "auth/credential-already-in-use",
    });
    await expect(
      linkAnonymousWithEmailPassword(
        { email: "existing@climasafe.ma", password: "password123" },
        "fr",
      ),
    ).rejects.toMatchObject({
      code: "auth/credential-already-in-use",
      category: "ACCOUNT_CONFLICT",
      isAccountConflict: true,
    });

    const convertedUser = makeFirebaseUser({
      uid: "anon-42",
      isAnonymous: false,
      email: "salma@climasafe.ma",
    });
    linkWithCredentialMock.mockResolvedValueOnce({ user: convertedUser });
    const emailLinked = await linkAnonymousWithEmailPassword(
      { email: "salma@climasafe.ma", password: "password123", displayName: "Salma" },
      "fr",
    );
    expect(emailCredentialMock).toHaveBeenCalledWith(
      "salma@climasafe.ma",
      "password123",
    );
    expect(emailLinked.convertedFromAnonymous).toBe(true);
    expect(emailLinked.user.isAnonymous).toBe(false);

    const googleConverted = makeFirebaseUser({
      uid: "anon-42",
      isAnonymous: false,
      email: "salma@gmail.com",
      providerData: [
        {
          providerId: "google.com",
          uid: "g-42",
          displayName: "Salma",
          email: "salma@gmail.com",
          phoneNumber: null,
          photoURL: null,
        },
      ],
    });
    linkWithPopupMock.mockResolvedValueOnce({ user: googleConverted });
    const googleLinked = await linkAnonymousWithGoogle("en");
    expect(googleLinked.convertedFromAnonymous).toBe(true);
    expect(googleLinked.user.providerId).toBe("google.com");
  });

  it("maps errors in FR and EN without leaking URLs, keys, or tokens", () => {
    const frInvalid = mapAuthError({ code: "auth/invalid-credential" }, "fr");
    const enInvalid = mapAuthError({ code: "auth/invalid-credential" }, "en");
    expect(frInvalid).toBeInstanceOf(AuthServiceError);
    expect(frInvalid.message).toContain("Identifiants invalides");
    expect(enInvalid.message).toContain("Invalid credentials");

    const noisyUnknown = new Error(
      "Firebase internal error at https://identitytoolkit.googleapis.com/v1/projects/secret-proj?key=AIzaSySecret123 token=eyJhbGciOiJIUzI1NiJ9.eyJ1aWQiOiIxIn0.sig",
    );
    const mappedUnknown = mapAuthError(noisyUnknown, "fr");
    expect(mappedUnknown.category).toBe("UNKNOWN_ERROR");
    expect(mappedUnknown.message).not.toContain("identitytoolkit");
    expect(mappedUnknown.message).not.toContain("AIza");
    expect(mappedUnknown.message).not.toContain("eyJ");

    const sanitized = sanitizeAuthDebugText(noisyUnknown.message);
    expect(sanitized).not.toContain("AIzaSySecret123");
    expect(sanitized).not.toContain("eyJhbGciOiJIUzI1NiJ9");
    expect(sanitized).not.toContain("identitytoolkit.googleapis.com");
  });

  it("subscribes to onAuthStateChanged, maps users, and returns cleanup handle", () => {
    const unsubscribeMock = vi.fn();
    let capturedNext: ((u: User | null) => void) | undefined;
    onAuthStateChangedMock.mockImplementation((_auth, onNext) => {
      capturedNext = onNext;
      return unsubscribeMock;
    });

    const onUserChange = vi.fn();
    const unsub = subscribeToAuthState(onUserChange);

    expect(onAuthStateChangedMock).toHaveBeenCalledTimes(1);
    capturedNext?.(makeFirebaseUser());
    expect(onUserChange).toHaveBeenCalledWith(
      expect.objectContaining({
        uid: "user-123",
        email: "amine@climasafe.ma",
        isAnonymous: false,
        providerId: "password",
      }),
    );

    expect(mapFirebaseUser(null)).toBeNull();
    unsub();
    expect(unsubscribeMock).toHaveBeenCalledTimes(1);
  });
});
