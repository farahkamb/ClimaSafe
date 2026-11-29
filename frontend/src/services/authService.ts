import {
  EmailAuthProvider,
  GoogleAuthProvider,
  createUserWithEmailAndPassword,
  getAuth,
  linkWithCredential,
  linkWithPopup,
  onAuthStateChanged,
  signInAnonymously,
  signInWithEmailAndPassword,
  signInWithPopup,
  signOut as firebaseSignOut,
  updateProfile,
  type Auth,
  type Unsubscribe,
  type User,
} from "firebase/auth";
import * as firebaseConfig from "../config/firebase";
import type {
  AuthActionResult,
  AuthErrorCategory,
  AuthErrorInfo,
  AuthLanguage,
  AuthProviderKind,
  AuthUserSummary,
  EmailPasswordCredentials,
} from "../types/auth";

export const MIN_PASSWORD_LENGTH = 6;
export const MAX_DISPLAY_NAME_LENGTH = 80;

const EMAIL_PATTERN = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

const AUTH_ERROR_MESSAGES: Record<
  string,
  {
    category: AuthErrorCategory;
    fr: string;
    en: string;
    isAccountConflict?: boolean;
  }
> = {
  "auth/invalid-email": {
    category: "VALIDATION_ERROR",
    fr: "Adresse e-mail invalide. Veuillez vérifier le format saisi.",
    en: "Invalid email address. Please check the format.",
  },
  "auth/missing-email": {
    category: "VALIDATION_ERROR",
    fr: "Veuillez saisir une adresse e-mail.",
    en: "Please enter an email address.",
  },
  "auth/missing-password": {
    category: "VALIDATION_ERROR",
    fr: "Veuillez saisir votre mot de passe.",
    en: "Please enter your password.",
  },
  "auth/weak-password": {
    category: "VALIDATION_ERROR",
    fr: `Le mot de passe doit contenir au moins ${MIN_PASSWORD_LENGTH} caractères.`,
    en: `Password must be at least ${MIN_PASSWORD_LENGTH} characters long.`,
  },
  "auth/invalid-display-name": {
    category: "VALIDATION_ERROR",
    fr: `Le nom affiché ne doit pas dépasser ${MAX_DISPLAY_NAME_LENGTH} caractères.`,
    en: `Display name must not exceed ${MAX_DISPLAY_NAME_LENGTH} characters.`,
  },
  "auth/invalid-credential": {
    category: "INVALID_CREDENTIALS",
    fr: "Identifiants invalides. Vérifiez votre e-mail et votre mot de passe.",
    en: "Invalid credentials. Check your email and password.",
  },
  "auth/user-not-found": {
    category: "INVALID_CREDENTIALS",
    fr: "Aucun compte ne correspond à ces identifiants.",
    en: "No account matches these credentials.",
  },
  "auth/wrong-password": {
    category: "INVALID_CREDENTIALS",
    fr: "Mot de passe incorrect.",
    en: "Incorrect password.",
  },
  "auth/user-disabled": {
    category: "INVALID_CREDENTIALS",
    fr: "Ce compte a été désactivé.",
    en: "This account has been disabled.",
  },
  "auth/email-already-in-use": {
    category: "ACCOUNT_CONFLICT",
    fr: "Un compte existe déjà avec cette adresse e-mail. Connectez-vous avec ce compte ou utilisez une autre adresse.",
    en: "An account already exists with this email address. Sign in to that account or use a different email.",
    isAccountConflict: true,
  },
  "auth/credential-already-in-use": {
    category: "ACCOUNT_CONFLICT",
    fr: "Cet identifiant est déjà associé à un autre compte ClimaSafe. Vos données locales sont conservées ; vous pouvez vous connecter au compte existant.",
    en: "This credential is already linked to another ClimaSafe account. Your local data are preserved; you can sign in to the existing account instead.",
    isAccountConflict: true,
  },
  "auth/account-exists-with-different-credential": {
    category: "ACCOUNT_CONFLICT",
    fr: "Un compte existe déjà avec cette adresse e-mail via un autre fournisseur de connexion.",
    en: "An account already exists with this email using a different sign-in provider.",
    isAccountConflict: true,
  },
  "auth/operation-not-allowed": {
    category: "PROVIDER_DISABLED",
    fr: "Ce mode de connexion n'est pas encore activé dans Firebase Authentication.",
    en: "This sign-in method is not enabled in Firebase Authentication yet.",
  },
  "auth/unauthorized-domain": {
    category: "UNAUTHORIZED_DOMAIN",
    fr: "Ce domaine n'est pas encore autorisé dans les paramètres Firebase Authentication.",
    en: "This domain is not authorized in Firebase Authentication settings yet.",
  },
  "auth/popup-closed-by-user": {
    category: "POPUP_CANCELLED",
    fr: "La fenêtre de connexion Google a été fermée avant la fin de l'opération.",
    en: "The Google sign-in window was closed before completing.",
  },
  "auth/cancelled-popup-request": {
    category: "POPUP_CANCELLED",
    fr: "Une demande de connexion Google a été annulée par une action plus récente.",
    en: "The Google sign-in request was cancelled by a newer request.",
  },
  "auth/popup-blocked": {
    category: "POPUP_BLOCKED",
    fr: "Le navigateur a bloqué la fenêtre contextuelle Google. Autorisez les fenêtres pop-up pour continuer.",
    en: "The browser blocked the Google sign-in popup. Allow popups to continue.",
  },
  "auth/network-request-failed": {
    category: "NETWORK_ERROR",
    fr: "Connexion réseau indisponible. Vérifiez votre accès Internet ou poursuivez en mode invité local.",
    en: "Network connection unavailable. Check your Internet access or continue in local guest mode.",
  },
  "auth/too-many-requests": {
    category: "RATE_LIMITED",
    fr: "Trop de tentatives ont été effectuées. Patientez quelques instants avant de réessayer.",
    en: "Too many attempts were made. Please wait a moment before trying again.",
  },
  "auth/requires-recent-login": {
    category: "REQUIRES_RECENT_LOGIN",
    fr: "Pour votre sécurité, veuillez vous reconnecter avant d'effectuer cette action.",
    en: "For your security, please sign in again before performing this action.",
  },
  "auth/not-configured": {
    category: "CONFIGURATION_ERROR",
    fr: "L'authentification Firebase n'est pas configurée dans cet environnement. Le mode invité local reste pleinement disponible.",
    en: "Firebase Authentication is not configured in this environment. Local guest mode remains fully available.",
  },
  "auth/not-anonymous": {
    category: "VALIDATION_ERROR",
    fr: "Aucune session anonyme Firebase active à convertir.",
    en: "No active Firebase anonymous session is available to convert.",
  },
};

export class AuthServiceError extends Error {
  readonly code: string;
  readonly category: AuthErrorCategory;
  readonly isAccountConflict: boolean;

  constructor(info: AuthErrorInfo) {
    super(info.message);
    this.name = "AuthServiceError";
    this.code = info.code;
    this.category = info.category;
    this.isAccountConflict = info.isAccountConflict;
  }

  toErrorInfo(): AuthErrorInfo {
    return {
      code: this.code,
      category: this.category,
      message: this.message,
      isAccountConflict: this.isAccountConflict,
    };
  }
}

export function sanitizeAuthDebugText(raw: string): string {
  return raw
    .replace(/https?:\/\/[^\s)]+/gi, "[redacted-url]")
    .replace(/projects\/[^\s/]+/gi, "projects/[redacted]")
    .replace(/AIza[0-9A-Za-z_-]+/g, "[redacted-key]")
    .replace(/eyJ[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+/g, "[redacted-token]")
    .trim();
}

export function isFirebaseAuthReady(): boolean {
  try {
    if (!firebaseConfig.isFirebaseConfigured()) {
      return false;
    }
    if (typeof firebaseConfig.isFirebaseAuthConfigured === "function") {
      return firebaseConfig.isFirebaseAuthConfigured();
    }
    return true;
  } catch {
    return false;
  }
}

export function getFirebaseAuthInstance(): Auth | null {
  if (!isFirebaseAuthReady()) {
    return null;
  }
  const app = firebaseConfig.getFirebaseApp();
  return getAuth(app);
}

function normalizeProviderId(rawId: string | null | undefined): AuthProviderKind {
  if (rawId === "password") return "password";
  if (rawId === "google.com") return "google.com";
  if (rawId === "anonymous") return "anonymous";
  return "other";
}

export function mapFirebaseUser(user: User | null): AuthUserSummary | null {
  if (!user) {
    return null;
  }

  const providerList = (user.providerData ?? [])
    .map((entry) => normalizeProviderId(entry?.providerId))
    .filter((id) => id !== "other");

  const linkedProviders: AuthProviderKind[] = user.isAnonymous
    ? ["anonymous"]
    : Array.from(new Set(providerList));

  let primaryProvider: AuthProviderKind = "other";
  if (user.isAnonymous) {
    primaryProvider = "anonymous";
  } else if (linkedProviders.includes("google.com")) {
    primaryProvider = "google.com";
  } else if (linkedProviders.includes("password")) {
    primaryProvider = "password";
  } else if (linkedProviders.length > 0) {
    primaryProvider = linkedProviders[0];
  }

  return {
    uid: user.uid,
    email: user.email ?? null,
    displayName: user.displayName ?? null,
    photoURL: user.photoURL ?? null,
    emailVerified: Boolean(user.emailVerified),
    isAnonymous: Boolean(user.isAnonymous),
    providerId: primaryProvider,
    linkedProviders,
    createdAt: user.metadata?.creationTime ?? null,
    lastSignInAt: user.metadata?.lastSignInTime ?? null,
  };
}

function extractFirebaseErrorCode(error: unknown): string | null {
  if (!error || typeof error !== "object") {
    return null;
  }
  const maybeCode = (error as { code?: unknown }).code;
  if (typeof maybeCode === "string" && maybeCode.trim().length > 0) {
    return maybeCode.trim();
  }
  return null;
}

export function mapAuthError(
  error: unknown,
  language: AuthLanguage = "fr",
): AuthServiceError {
  if (error instanceof AuthServiceError) {
    return error;
  }

  const code = extractFirebaseErrorCode(error);
  if (code && Object.prototype.hasOwnProperty.call(AUTH_ERROR_MESSAGES, code)) {
    const template = AUTH_ERROR_MESSAGES[code];
    return new AuthServiceError({
      code,
      category: template.category,
      message: language === "fr" ? template.fr : template.en,
      isAccountConflict: Boolean(template.isAccountConflict),
    });
  }

  if (
    error instanceof TypeError ||
    (typeof navigator !== "undefined" && navigator.onLine === false)
  ) {
    const net = AUTH_ERROR_MESSAGES["auth/network-request-failed"];
    return new AuthServiceError({
      code: "auth/network-request-failed",
      category: net.category,
      message: language === "fr" ? net.fr : net.en,
      isAccountConflict: false,
    });
  }

  // Never forward raw internal Firebase/SDK messages or tokens to UI consumers.
  if (error instanceof Error && error.message) {
    void sanitizeAuthDebugText(error.message);
  }

  return new AuthServiceError({
    code: code ?? "auth/unknown-error",
    category: "UNKNOWN_ERROR",
    message:
      language === "fr"
        ? "L'opération d'authentification a échoué. Veuillez réessayer."
        : "Authentication failed. Please try again.",
    isAccountConflict: false,
  });
}

function requireAuthInstance(language: AuthLanguage): Auth {
  const auth = getFirebaseAuthInstance();
  if (!auth) {
    throw mapAuthError({ code: "auth/not-configured" }, language);
  }
  return auth;
}

function validateEmailAndPassword(
  credentials: EmailPasswordCredentials,
  language: AuthLanguage,
  options: { enforceMinPasswordLength: boolean },
): { email: string; password: string; displayName?: string } {
  const email = credentials.email.trim();
  if (!email) {
    throw mapAuthError({ code: "auth/missing-email" }, language);
  }
  if (!EMAIL_PATTERN.test(email)) {
    throw mapAuthError({ code: "auth/invalid-email" }, language);
  }

  const password = credentials.password;
  if (!password) {
    throw mapAuthError({ code: "auth/missing-password" }, language);
  }
  if (options.enforceMinPasswordLength && password.length < MIN_PASSWORD_LENGTH) {
    throw mapAuthError({ code: "auth/weak-password" }, language);
  }

  const trimmedName = credentials.displayName?.trim();
  if (trimmedName && trimmedName.length > MAX_DISPLAY_NAME_LENGTH) {
    throw mapAuthError({ code: "auth/invalid-display-name" }, language);
  }

  return {
    email,
    password,
    displayName: trimmedName || undefined,
  };
}

function createGoogleProvider(): GoogleAuthProvider {
  const provider = new GoogleAuthProvider();
  provider.setCustomParameters({ prompt: "select_account" });
  return provider;
}

async function finalizeAuthResult(
  user: User,
  convertedFromAnonymous: boolean,
  displayName?: string,
): Promise<AuthActionResult> {
  if (displayName) {
    await updateProfile(user, { displayName }).catch(() => undefined);
  }
  const summary = mapFirebaseUser(user);
  if (!summary) {
    throw new Error("Missing Firebase user in authentication result.");
  }
  return {
    user: {
      ...summary,
      displayName: displayName ?? summary.displayName,
    },
    convertedFromAnonymous,
  };
}

export function subscribeToAuthState(
  onUserChange: (user: AuthUserSummary | null) => void,
  onError?: (error: AuthErrorInfo) => void,
  language: AuthLanguage = "fr",
): Unsubscribe {
  const auth = getFirebaseAuthInstance();
  if (!auth) {
    onUserChange(null);
    return () => undefined;
  }

  return onAuthStateChanged(
    auth,
    (firebaseUser) => {
      onUserChange(mapFirebaseUser(firebaseUser));
    },
    (sdkError) => {
      if (onError) {
        onError(mapAuthError(sdkError, language).toErrorInfo());
      }
    },
  );
}

export async function signInWithEmailPassword(
  credentials: EmailPasswordCredentials,
  language: AuthLanguage = "fr",
): Promise<AuthActionResult> {
  const validated = validateEmailAndPassword(credentials, language, {
    enforceMinPasswordLength: false,
  });
  const auth = requireAuthInstance(language);

  try {
    const result = await signInWithEmailAndPassword(
      auth,
      validated.email,
      validated.password,
    );
    return await finalizeAuthResult(result.user, false);
  } catch (error) {
    throw mapAuthError(error, language);
  }
}

export async function registerWithEmailPassword(
  credentials: EmailPasswordCredentials,
  language: AuthLanguage = "fr",
): Promise<AuthActionResult> {
  const validated = validateEmailAndPassword(credentials, language, {
    enforceMinPasswordLength: true,
  });
  const auth = requireAuthInstance(language);

  try {
    const result = await createUserWithEmailAndPassword(
      auth,
      validated.email,
      validated.password,
    );
    return await finalizeAuthResult(result.user, false, validated.displayName);
  } catch (error) {
    throw mapAuthError(error, language);
  }
}

export async function signInWithGoogle(
  language: AuthLanguage = "fr",
): Promise<AuthActionResult> {
  const auth = requireAuthInstance(language);

  try {
    const result = await signInWithPopup(auth, createGoogleProvider());
    return await finalizeAuthResult(result.user, false);
  } catch (error) {
    throw mapAuthError(error, language);
  }
}

export async function signInAsFirebaseAnonymous(
  language: AuthLanguage = "fr",
): Promise<AuthActionResult> {
  const auth = requireAuthInstance(language);

  try {
    const result = await signInAnonymously(auth);
    return await finalizeAuthResult(result.user, false);
  } catch (error) {
    throw mapAuthError(error, language);
  }
}

export async function linkAnonymousWithEmailPassword(
  credentials: EmailPasswordCredentials,
  language: AuthLanguage = "fr",
): Promise<AuthActionResult> {
  const validated = validateEmailAndPassword(credentials, language, {
    enforceMinPasswordLength: true,
  });
  const auth = requireAuthInstance(language);
  const currentUser = auth.currentUser;

  if (!currentUser || !currentUser.isAnonymous) {
    throw mapAuthError({ code: "auth/not-anonymous" }, language);
  }

  try {
    const credential = EmailAuthProvider.credential(
      validated.email,
      validated.password,
    );
    const linked = await linkWithCredential(currentUser, credential);
    return await finalizeAuthResult(linked.user, true, validated.displayName);
  } catch (error) {
    throw mapAuthError(error, language);
  }
}

export async function linkAnonymousWithGoogle(
  language: AuthLanguage = "fr",
): Promise<AuthActionResult> {
  const auth = requireAuthInstance(language);
  const currentUser = auth.currentUser;

  if (!currentUser || !currentUser.isAnonymous) {
    throw mapAuthError({ code: "auth/not-anonymous" }, language);
  }

  try {
    const linked = await linkWithPopup(currentUser, createGoogleProvider());
    return await finalizeAuthResult(linked.user, true);
  } catch (error) {
    throw mapAuthError(error, language);
  }
}

export async function signOutUser(
  language: AuthLanguage = "fr",
): Promise<void> {
  const auth = getFirebaseAuthInstance();
  if (!auth) {
    return;
  }

  try {
    await firebaseSignOut(auth);
  } catch (error) {
    throw mapAuthError(error, language);
  }
}
