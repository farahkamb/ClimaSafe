import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import {
  act,
  cleanup,
  fireEvent,
  render,
  screen,
  waitFor,
} from "@testing-library/react";
import { MemoryRouter, Route, Routes } from "react-router-dom";
import type { AuthActionResult, AuthUserSummary } from "../../types/auth";

const {
  isFirebaseAuthReadyMock,
  subscribeToAuthStateMock,
  signInWithEmailPasswordMock,
  registerWithEmailPasswordMock,
  signInWithGoogleMock,
  signInAsFirebaseAnonymousMock,
  linkAnonymousWithEmailPasswordMock,
  linkAnonymousWithGoogleMock,
  signOutUserMock,
} = vi.hoisted(() => ({
  isFirebaseAuthReadyMock: vi.fn(() => true),
  subscribeToAuthStateMock: vi.fn(),
  signInWithEmailPasswordMock: vi.fn(),
  registerWithEmailPasswordMock: vi.fn(),
  signInWithGoogleMock: vi.fn(),
  signInAsFirebaseAnonymousMock: vi.fn(),
  linkAnonymousWithEmailPasswordMock: vi.fn(),
  linkAnonymousWithGoogleMock: vi.fn(),
  signOutUserMock: vi.fn(),
}));

vi.mock("../../services/authService", async () => {
  const actual = await vi.importActual<typeof import("../../services/authService")>(
    "../../services/authService",
  );
  return {
    ...actual,
    isFirebaseAuthReady: isFirebaseAuthReadyMock,
    subscribeToAuthState: subscribeToAuthStateMock,
    signInWithEmailPassword: signInWithEmailPasswordMock,
    registerWithEmailPassword: registerWithEmailPasswordMock,
    signInWithGoogle: signInWithGoogleMock,
    signInAsFirebaseAnonymous: signInAsFirebaseAnonymousMock,
    linkAnonymousWithEmailPassword: linkAnonymousWithEmailPasswordMock,
    linkAnonymousWithGoogle: linkAnonymousWithGoogleMock,
    signOutUser: signOutUserMock,
  };
});

import { AuthProvider } from "../../contexts/AuthContext";
import { AuthServiceError } from "../../services/authService";
import { ProfilePage } from "../ProfilePage";

function makeSummary(overrides: Partial<AuthUserSummary> = {}): AuthUserSummary {
  return {
    uid: "uid-amine",
    email: "amine@climasafe.ma",
    displayName: "Amine",
    photoURL: null,
    emailVerified: true,
    isAnonymous: false,
    providerId: "password",
    linkedProviders: ["password"],
    createdAt: "2026-11-26T10:00:00Z",
    lastSignInAt: "2026-11-26T12:00:00Z",
    ...overrides,
  };
}

function renderProfileWithAuth() {
  return render(
    <AuthProvider>
      <MemoryRouter initialEntries={["/profile"]}>
        <Routes>
          <Route path="/" element={<div>Public Dashboard Route</div>} />
          <Route path="/profile" element={<ProfilePage />} />
        </Routes>
      </MemoryRouter>
    </AuthProvider>,
  );
}

describe("AuthContext & ProfilePage — Authentication integration", () => {
  let emitUser: ((user: AuthUserSummary | null) => void) | null = null;
  let unsubscribeSpy: ReturnType<typeof vi.fn>;

  beforeEach(() => {
    emitUser = null;
    unsubscribeSpy = vi.fn();
    isFirebaseAuthReadyMock.mockReset().mockReturnValue(true);
    subscribeToAuthStateMock.mockReset().mockImplementation((onUserChange) => {
      emitUser = onUserChange;
      return unsubscribeSpy;
    });
    signInWithEmailPasswordMock.mockReset();
    registerWithEmailPasswordMock.mockReset();
    signInWithGoogleMock.mockReset();
    signInAsFirebaseAnonymousMock.mockReset();
    linkAnonymousWithEmailPasswordMock.mockReset();
    linkAnonymousWithGoogleMock.mockReset();
    signOutUserMock.mockReset().mockResolvedValue(undefined);

    Object.defineProperty(navigator, "onLine", {
      configurable: true,
      value: true,
    });
  });

  afterEach(() => {
    cleanup();
  });

  it("1. exposes initial loading state and cleans up listener cleanly on unmount without duplicate subscriptions", () => {
    const view = renderProfileWithAuth();

    expect(
      screen.getByText("Initialisation de la session d'authentification..."),
    ).toBeTruthy();
    expect(subscribeToAuthStateMock).toHaveBeenCalledTimes(1);

    act(() => {
      emitUser?.(null);
    });

    expect(screen.getAllByText("Mode invité local").length).toBeGreaterThan(0);

    // Switching UI language must NOT create duplicate onAuthStateChanged subscriptions
    fireEvent.click(screen.getByRole("button", { name: "en" }));
    expect(subscribeToAuthStateMock).toHaveBeenCalledTimes(1);

    view.unmount();
    expect(unsubscribeSpy).toHaveBeenCalledTimes(1);
  });

  it("2. supports local guest mode without account and allows continuing to public Dashboard", () => {
    isFirebaseAuthReadyMock.mockReturnValue(false);
    renderProfileWithAuth();

    expect(screen.getAllByText("Mode invité local").length).toBeGreaterThan(0);
    expect(screen.getByText("Aucune (mode invité local)")).toBeTruthy();
    expect(
      screen.getByText(/Firebase Authentication n'est pas encore configuré/i),
    ).toBeTruthy();
    expect(
      screen.getByText(/Risk Engine Python.*cache local IndexedDB|tableau de bord météo.*mode invité/i),
    ).toBeTruthy();

    fireEvent.click(
      screen.getByRole("button", { name: /Continuer en mode invité/i }),
    );
    expect(screen.getByText("Public Dashboard Route")).toBeTruthy();
  });

  it("3. signs in with email/password, clears password input, and signs out back to guest mode", async () => {
    const userSummary = makeSummary();
    const result: AuthActionResult = {
      user: userSummary,
      convertedFromAnonymous: false,
    };
    signInWithEmailPasswordMock.mockResolvedValueOnce(result);

    renderProfileWithAuth();
    act(() => {
      emitUser?.(null);
    });

    const emailInput = screen.getByLabelText("Adresse e-mail") as HTMLInputElement;
    const passwordInput = screen.getByLabelText("Mot de passe") as HTMLInputElement;

    // Client validation rejects invalid email before calling authService
    fireEvent.change(emailInput, { target: { value: "bad-email" } });
    fireEvent.change(passwordInput, { target: { value: "secret123" } });
    fireEvent.click(screen.getByRole("button", { name: "Se connecter" }));
    expect(
      screen.getByText("Veuillez saisir une adresse e-mail valide."),
    ).toBeTruthy();
    expect(signInWithEmailPasswordMock).not.toHaveBeenCalled();

    fireEvent.change(emailInput, { target: { value: "amine@climasafe.ma" } });
    fireEvent.change(passwordInput, { target: { value: "secret123" } });
    fireEvent.click(screen.getByRole("button", { name: "Se connecter" }));

    await waitFor(() => {
      expect(signInWithEmailPasswordMock).toHaveBeenCalledWith(
        {
          email: "amine@climasafe.ma",
          password: "secret123",
          displayName: undefined,
        },
        "fr",
      );
      expect(screen.getAllByText("Compte permanent connecté").length).toBeGreaterThan(0);
      expect(screen.getAllByText("amine@climasafe.ma").length).toBeGreaterThan(0);
      expect(screen.getByText("Connexion réussie. Bienvenue sur ClimaSafe.")).toBeTruthy();
    });

    // Sign out clears session cleanly and restores local guest mode
    fireEvent.click(screen.getByRole("button", { name: /Se déconnecter/i }));
    await waitFor(() => {
      expect(signOutUserMock).toHaveBeenCalledTimes(1);
      expect(screen.getAllByText("Mode invité local").length).toBeGreaterThan(0);
      expect(
        screen.getByText(/Déconnexion effectuée\. Retour en mode invité local/i),
      ).toBeTruthy();
    });

    // Password input on restored AuthPanel must be empty
    const freshPasswordInput = screen.getByLabelText(
      "Mot de passe",
    ) as HTMLInputElement;
    expect(freshPasswordInput.value).toBe("");
  });

  it("4. registers a new account and supports Google sign-in", async () => {
    registerWithEmailPasswordMock.mockResolvedValueOnce({
      user: makeSummary({
        uid: "uid-salma",
        email: "salma@climasafe.ma",
        displayName: "Salma",
      }),
      convertedFromAnonymous: false,
    });

    renderProfileWithAuth();
    act(() => {
      emitUser?.(null);
    });

    fireEvent.click(screen.getByRole("tab", { name: /Créer un compte/i }));

    fireEvent.change(screen.getByLabelText("Nom affiché (optionnel)"), {
      target: { value: "Salma" },
    });
    fireEvent.change(screen.getByLabelText("Adresse e-mail"), {
      target: { value: "salma@climasafe.ma" },
    });
    fireEvent.change(screen.getByLabelText("Mot de passe"), {
      target: { value: "strongpass" },
    });
    fireEvent.change(screen.getByLabelText("Confirmer le mot de passe"), {
      target: { value: "mismatch" },
    });
    fireEvent.click(screen.getByRole("button", { name: /Créer mon compte/i }));
    expect(
      screen.getByText("Les deux mots de passe ne correspondent pas."),
    ).toBeTruthy();
    expect(registerWithEmailPasswordMock).not.toHaveBeenCalled();

    fireEvent.change(screen.getByLabelText("Confirmer le mot de passe"), {
      target: { value: "strongpass" },
    });
    fireEvent.click(screen.getByRole("button", { name: /Créer mon compte/i }));

    await waitFor(() => {
      expect(registerWithEmailPasswordMock).toHaveBeenCalledWith(
        {
          email: "salma@climasafe.ma",
          password: "strongpass",
          displayName: "Salma",
        },
        "fr",
      );
      expect(
        screen.getByText("Compte créé et connecté avec succès."),
      ).toBeTruthy();
      expect(screen.getAllByText("Salma").length).toBeGreaterThan(0);
    });

    // Sign out then sign in with Google
    fireEvent.click(screen.getByRole("button", { name: /Se déconnecter/i }));
    await waitFor(() => {
      expect(screen.getAllByText("Mode invité local").length).toBeGreaterThan(0);
    });

    signInWithGoogleMock.mockResolvedValueOnce({
      user: makeSummary({
        uid: "uid-google",
        email: "youssef@gmail.com",
        displayName: "Youssef",
        providerId: "google.com",
        linkedProviders: ["google.com"],
      }),
      convertedFromAnonymous: false,
    });

    fireEvent.click(
      screen.getByRole("button", { name: /Continuer avec Google/i }),
    );
    await waitFor(() => {
      expect(signInWithGoogleMock).toHaveBeenCalledTimes(1);
      expect(screen.getAllByText("Google").length).toBeGreaterThan(0);
      expect(screen.getAllByText("youssef@gmail.com").length).toBeGreaterThan(0);
    });
  });

  it("5. handles account switch cleanly and resets stale UI state/notices", () => {
    renderProfileWithAuth();

    act(() => {
      emitUser?.(
        makeSummary({
          uid: "uid-user-a",
          email: "usera@climasafe.ma",
          displayName: "User A",
        }),
      );
    });
    expect(screen.getAllByText("usera@climasafe.ma").length).toBeGreaterThan(0);

    act(() => {
      emitUser?.(
        makeSummary({
          uid: "uid-user-b",
          email: "userb@climasafe.ma",
          displayName: "User B",
        }),
      );
    });
    expect(screen.queryByText("usera@climasafe.ma")).toBeNull();
    expect(screen.getAllByText("userb@climasafe.ma").length).toBeGreaterThan(0);
    expect(screen.getAllByText("User B").length).toBeGreaterThan(0);
  });

  it("6. displays localized authentication errors without leaking technical internals", async () => {
    signInWithEmailPasswordMock.mockRejectedValueOnce(
      new AuthServiceError({
        code: "auth/invalid-credential",
        category: "INVALID_CREDENTIALS",
        message: "Identifiants invalides. Vérifiez votre e-mail et votre mot de passe.",
        isAccountConflict: false,
      }),
    );

    renderProfileWithAuth();
    act(() => {
      emitUser?.(null);
    });

    fireEvent.change(screen.getByLabelText("Adresse e-mail"), {
      target: { value: "amine@climasafe.ma" },
    });
    fireEvent.change(screen.getByLabelText("Mot de passe"), {
      target: { value: "wrongpass" },
    });
    fireEvent.click(screen.getByRole("button", { name: "Se connecter" }));

    await waitFor(() => {
      expect(
        screen.getByText(
          "Identifiants invalides. Vérifiez votre e-mail et votre mot de passe.",
        ),
      ).toBeTruthy();
    });
  });

  it("7. supports optional Firebase anonymous session, conflict handling on link, and conversion", async () => {
    const anonUser = makeSummary({
      uid: "anon-77",
      email: null,
      displayName: null,
      isAnonymous: true,
      providerId: "anonymous",
      linkedProviders: ["anonymous"],
    });
    signInAsFirebaseAnonymousMock.mockResolvedValueOnce({
      user: anonUser,
      convertedFromAnonymous: false,
    });

    renderProfileWithAuth();
    act(() => {
      emitUser?.(null);
    });

    fireEvent.click(
      screen.getByRole("button", {
        name: /Démarrer une session anonyme Firebase/i,
      }),
    );

    await waitFor(() => {
      expect(screen.getAllByText("Compte anonyme Firebase").length).toBeGreaterThan(
        0,
      );
      expect(
        screen.getByText("Aucune (session anonyme temporaire)"),
      ).toBeTruthy();
    });

    // Simulate auth/credential-already-in-use conflict during conversion
    linkAnonymousWithEmailPasswordMock.mockRejectedValueOnce(
      new AuthServiceError({
        code: "auth/credential-already-in-use",
        category: "ACCOUNT_CONFLICT",
        message:
          "Cet identifiant est déjà associé à un autre compte ClimaSafe. Vos données locales sont conservées ; vous pouvez vous connecter au compte existant.",
        isAccountConflict: true,
      }),
    );

    fireEvent.change(screen.getByLabelText("Adresse e-mail"), {
      target: { value: "existing@climasafe.ma" },
    });
    fireEvent.change(screen.getByLabelText("Mot de passe"), {
      target: { value: "password123" },
    });
    fireEvent.change(screen.getByLabelText("Confirmer le mot de passe"), {
      target: { value: "password123" },
    });
    fireEvent.click(
      screen.getByRole("button", {
        name: /Convertir avec e-mail et mot de passe/i,
      }),
    );

    await waitFor(() => {
      expect(
        screen.getByText(/Cet identifiant est déjà associé à un autre compte/i),
      ).toBeTruthy();
      expect(
        screen.getByRole("button", {
          name: /Se connecter à ce compte existant/i,
        }),
      ).toBeTruthy();
    });

    // Successful conversion to permanent account preserves UID and flips to authenticated
    linkAnonymousWithEmailPasswordMock.mockResolvedValueOnce({
      user: makeSummary({
        uid: "anon-77",
        email: "fresh@climasafe.ma",
        displayName: "Nadia",
        isAnonymous: false,
        providerId: "password",
      }),
      convertedFromAnonymous: true,
    });

    fireEvent.change(screen.getByLabelText("Adresse e-mail"), {
      target: { value: "fresh@climasafe.ma" },
    });
    fireEvent.change(screen.getByLabelText("Mot de passe"), {
      target: { value: "password123" },
    });
    fireEvent.change(screen.getByLabelText("Confirmer le mot de passe"), {
      target: { value: "password123" },
    });
    fireEvent.click(
      screen.getByRole("button", {
        name: /Convertir avec e-mail et mot de passe/i,
      }),
    );

    await waitFor(() => {
      expect(
        screen.getByText(
          "Compte anonyme converti en compte permanent avec succès.",
        ),
      ).toBeTruthy();
      expect(screen.getAllByText("Compte permanent connecté").length).toBeGreaterThan(0);
      expect(screen.getByText("anon-77")).toBeTruthy();
    });
  });

  it("8. switches error messages cleanly between FR and EN and preserves local IndexedDB cache on sign-out", async () => {
    const { IDBFactory: FakeIDBFactory } = await import("fake-indexeddb");
    const {
      getCachedCityClimate,
      resetClimateCacheDbConnection,
      saveCityRiskSnapshot,
    } = await import("../../services/climateCacheDb");
    const { MOROCCAN_CITIES } = await import("../../constants/cities");

    resetClimateCacheDbConnection();
    Object.defineProperty(globalThis, "indexedDB", {
      configurable: true,
      writable: true,
      value: new FakeIDBFactory(),
    });

    const nowIso = new Date().toISOString();
    await saveCityRiskSnapshot({
      city: MOROCCAN_CITIES[0],
      overall_risk: "low",
      weather_summary: {
        temperature_c: 23,
        apparent_temperature_c: 23,
        precipitation_mm: 0,
        wind_speed_kmh: 12,
        relative_humidity_percent: 55,
        weather_code: 0,
        condition: "Clear sky",
        observed_at: nowIso.slice(0, 16),
      },
      risks: [
        {
          risk_type: "wind",
          risk_level: "low",
          measured_value: 12,
          unit: "km/h",
          thresholds: { direction: "upper", moderate: 50, high: 70 },
          explanation: "Wind speed is 12.0 km/h.",
          timestamp: nowIso,
        },
        {
          risk_type: "rain",
          risk_level: "low",
          measured_value: 0,
          unit: "mm",
          thresholds: { direction: "upper", moderate: 20, high: 50 },
          explanation: "Precipitation is 0.0 mm.",
          timestamp: nowIso,
        },
        {
          risk_type: "heat",
          risk_level: "low",
          measured_value: 23,
          unit: "°C",
          thresholds: { direction: "upper", moderate: 38, high: 43 },
          explanation: "Air temperature is 23.0 °C.",
          timestamp: nowIso,
        },
        {
          risk_type: "frost",
          risk_level: "low",
          measured_value: 23,
          unit: "°C",
          thresholds: { direction: "lower", moderate: 2, high: 0 },
          explanation: "Air temperature is 23.0 °C.",
          timestamp: nowIso,
        },
      ],
      assessed_at: nowIso,
      source: "open-meteo",
      is_mock: false,
      is_official_warning: false,
      disclaimer: "Experimental prototype thresholds.",
    });

    signInWithEmailPasswordMock.mockRejectedValueOnce(
      new AuthServiceError({
        code: "auth/invalid-credential",
        category: "INVALID_CREDENTIALS",
        message: "Invalid credentials. Check your email and password.",
        isAccountConflict: false,
      }),
    );

    renderProfileWithAuth();
    act(() => {
      emitUser?.(makeSummary());
    });

    // Sign out must NOT wipe local IndexedDB public weather cache
    fireEvent.click(screen.getByRole("button", { name: /Se déconnecter/i }));
    await waitFor(() => {
      expect(screen.getAllByText("Mode invité local").length).toBeGreaterThan(0);
    });
    const cachedAfterSignOut = await getCachedCityClimate("rabat");
    expect(cachedAfterSignOut.record?.risk?.city.slug).toBe("rabat");
    resetClimateCacheDbConnection();

    // Switch language to EN and verify EN error messages
    fireEvent.click(screen.getByRole("button", { name: "en" }));
    fireEvent.change(screen.getByLabelText("Email address"), {
      target: { value: "amine@climasafe.ma" },
    });
    fireEvent.change(screen.getByLabelText("Password"), {
      target: { value: "wrongpass" },
    });
    fireEvent.click(screen.getByRole("button", { name: "Sign in" }));

    await waitFor(() => {
      expect(signInWithEmailPasswordMock).toHaveBeenCalledWith(
        {
          email: "amine@climasafe.ma",
          password: "wrongpass",
          displayName: undefined,
        },
        "en",
      );
      expect(
        screen.getByText("Invalid credentials. Check your email and password."),
      ).toBeTruthy();
    });
  });
});
