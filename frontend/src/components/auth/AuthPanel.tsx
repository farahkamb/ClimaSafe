import { useEffect, useState, type FormEvent } from "react";
import {
  AlertCircle,
  ArrowRight,
  Eye,
  EyeOff,
  Loader2,
  Lock,
  LogIn,
  Mail,
  ShieldCheck,
  User,
  UserCheck,
  UserPlus,
  WifiOff,
} from "lucide-react";
import { useNetworkStatus } from "../../hooks/useNetworkStatus";
import {
  MAX_DISPLAY_NAME_LENGTH,
  MIN_PASSWORD_LENGTH,
} from "../../services/authService";
import type {
  AuthActionResult,
  AuthErrorInfo,
  AuthLanguage,
  EmailPasswordCredentials,
} from "../../types/auth";

export type AuthPanelTab = "signin" | "signup" | "convert";

interface AuthPanelProps {
  language: AuthLanguage;
  authConfigured: boolean;
  isAnonymousSession: boolean;
  actionPending: boolean;
  sessionRevision: number;
  error: AuthErrorInfo | null;
  onClearError: () => void;
  onSignInWithEmail: (
    credentials: EmailPasswordCredentials,
  ) => Promise<AuthActionResult | null>;
  onRegisterWithEmail: (
    credentials: EmailPasswordCredentials,
  ) => Promise<AuthActionResult | null>;
  onSignInWithGoogle: () => Promise<AuthActionResult | null>;
  onLinkAnonymousWithEmail?: (
    credentials: EmailPasswordCredentials,
  ) => Promise<AuthActionResult | null>;
  onLinkAnonymousWithGoogle?: () => Promise<AuthActionResult | null>;
  onContinueAsGuest: () => void;
  onAuthSuccess?: (result: AuthActionResult) => void;
}

const EMAIL_REGEX = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

const COPY = {
  fr: {
    signInTab: "Connexion",
    signUpTab: "Créer un compte",
    convertTab: "Convertir le compte",
    existingTab: "Compte existant",
    signInHeading: "Connexion à votre compte ClimaSafe",
    signUpHeading: "Créer un compte ClimaSafe",
    convertHeading: "Convertir la session anonyme en compte permanent",
    signInSub:
      "Connectez-vous par e-mail ou avec Google. Le mode invité reste toujours accessible.",
    signUpSub:
      "Créez un compte personnel sans mot de passe stocké côté client.",
    convertSub:
      "Associez un e-mail ou Google à votre session anonyme sans supprimer vos données locales.",
    displayNameLabel: "Nom affiché (optionnel)",
    displayNamePlaceholder: "Ex. Amine",
    emailLabel: "Adresse e-mail",
    emailPlaceholder: "vous@exemple.com",
    passwordLabel: "Mot de passe",
    confirmPasswordLabel: "Confirmer le mot de passe",
    passwordHint: `Minimum ${MIN_PASSWORD_LENGTH} caractères`,
    showPassword: "Afficher le mot de passe",
    hidePassword: "Masquer le mot de passe",
    signInSubmit: "Se connecter",
    signUpSubmit: "Créer mon compte",
    convertSubmit: "Convertir avec e-mail et mot de passe",
    submitting: "Authentification en cours...",
    orDivider: "ou",
    googleSignIn: "Continuer avec Google",
    googleLink: "Convertir avec Google",
    guestButton: "Continuer en mode invité",
    switchToExisting: "Se connecter à ce compte existant",
    offlineNotice:
      "Vous êtes hors ligne : la connexion et l'inscription nécessitent une connexion Internet. Le mode invité local et le cache météo restent actifs.",
    notConfiguredNotice:
      "Firebase Authentication n'est pas encore configuré dans l'environnement local. Vous pouvez continuer librement en mode invité.",
    invalidEmail: "Veuillez saisir une adresse e-mail valide.",
    missingPassword: "Veuillez saisir votre mot de passe.",
    weakPassword: `Le mot de passe doit contenir au moins ${MIN_PASSWORD_LENGTH} caractères.`,
    passwordMismatch: "Les deux mots de passe ne correspondent pas.",
    displayNameTooLong: `Le nom affiché ne doit pas dépasser ${MAX_DISPLAY_NAME_LENGTH} caractères.`,
  },
  en: {
    signInTab: "Sign in",
    signUpTab: "Create account",
    convertTab: "Convert account",
    existingTab: "Existing account",
    signInHeading: "Sign in to your ClimaSafe account",
    signUpHeading: "Create a ClimaSafe account",
    convertHeading: "Convert anonymous session to a permanent account",
    signInSub:
      "Sign in with email or Google. Local guest mode remains available anytime.",
    signUpSub:
      "Register a personal account without storing passwords in local storage.",
    convertSub:
      "Link an email or Google account to your anonymous session while keeping local data.",
    displayNameLabel: "Display name (optional)",
    displayNamePlaceholder: "e.g. Amine",
    emailLabel: "Email address",
    emailPlaceholder: "you@example.com",
    passwordLabel: "Password",
    confirmPasswordLabel: "Confirm password",
    passwordHint: `At least ${MIN_PASSWORD_LENGTH} characters`,
    showPassword: "Show password",
    hidePassword: "Hide password",
    signInSubmit: "Sign in",
    signUpSubmit: "Create account",
    convertSubmit: "Convert with email & password",
    submitting: "Authenticating...",
    orDivider: "or",
    googleSignIn: "Continue with Google",
    googleLink: "Convert with Google",
    guestButton: "Continue in guest mode",
    switchToExisting: "Sign in with existing account instead",
    offlineNotice:
      "You are offline: signing in or creating an account requires an Internet connection. Local guest mode and cached weather remain active.",
    notConfiguredNotice:
      "Firebase Authentication is not configured in this environment yet. You can continue using ClimaSafe in local guest mode.",
    invalidEmail: "Please enter a valid email address.",
    missingPassword: "Please enter your password.",
    weakPassword: `Password must be at least ${MIN_PASSWORD_LENGTH} characters long.`,
    passwordMismatch: "Passwords do not match.",
    displayNameTooLong: `Display name must not exceed ${MAX_DISPLAY_NAME_LENGTH} characters.`,
  },
} as const;

export function AuthPanel({
  language,
  authConfigured,
  isAnonymousSession,
  actionPending,
  sessionRevision,
  error,
  onClearError,
  onSignInWithEmail,
  onRegisterWithEmail,
  onSignInWithGoogle,
  onLinkAnonymousWithEmail,
  onLinkAnonymousWithGoogle,
  onContinueAsGuest,
  onAuthSuccess,
}: AuthPanelProps) {
  const t = COPY[language];
  const { isOnline } = useNetworkStatus();

  const [activeTab, setActiveTab] = useState<AuthPanelTab>(
    isAnonymousSession ? "convert" : "signin",
  );
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [confirmPassword, setConfirmPassword] = useState("");
  const [displayName, setDisplayName] = useState("");
  const [showPassword, setShowPassword] = useState(false);
  const [validationError, setValidationError] = useState<string | null>(null);

  useEffect(() => {
    setActiveTab(isAnonymousSession ? "convert" : "signin");
    setEmail("");
    setPassword("");
    setConfirmPassword("");
    setDisplayName("");
    setShowPassword(false);
    setValidationError(null);
  }, [isAnonymousSession, sessionRevision]);

  const isRegistrationFlow = activeTab === "signup" || activeTab === "convert";
  const isDisabled = actionPending || !authConfigured || !isOnline;

  function switchTab(nextTab: AuthPanelTab) {
    setActiveTab(nextTab);
    setPassword("");
    setConfirmPassword("");
    setValidationError(null);
    onClearError();
  }

  function validateForm(): boolean {
    const trimmedEmail = email.trim();
    if (!trimmedEmail || !EMAIL_REGEX.test(trimmedEmail)) {
      setValidationError(t.invalidEmail);
      return false;
    }
    if (!password) {
      setValidationError(t.missingPassword);
      return false;
    }
    if (isRegistrationFlow && password.length < MIN_PASSWORD_LENGTH) {
      setValidationError(t.weakPassword);
      return false;
    }
    if (isRegistrationFlow && password !== confirmPassword) {
      setValidationError(t.passwordMismatch);
      return false;
    }
    if (
      isRegistrationFlow &&
      displayName.trim().length > MAX_DISPLAY_NAME_LENGTH
    ) {
      setValidationError(t.displayNameTooLong);
      return false;
    }
    setValidationError(null);
    return true;
  }

  async function handleSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (isDisabled) {
      return;
    }
    onClearError();
    if (!validateForm()) {
      return;
    }

    const credentials: EmailPasswordCredentials = {
      email: email.trim(),
      password,
      displayName: displayName.trim() || undefined,
    };

    let result: AuthActionResult | null = null;
    if (activeTab === "convert" && onLinkAnonymousWithEmail) {
      result = await onLinkAnonymousWithEmail(credentials);
    } else if (activeTab === "signup") {
      result = await onRegisterWithEmail(credentials);
    } else {
      result = await onSignInWithEmail(credentials);
    }

    // Clear sensitive password inputs immediately after submission.
    setPassword("");
    setConfirmPassword("");

    if (result && onAuthSuccess) {
      onAuthSuccess(result);
    }
  }

  async function handleGoogleClick() {
    if (isDisabled) {
      return;
    }
    setValidationError(null);
    onClearError();
    const result =
      activeTab === "convert" && onLinkAnonymousWithGoogle
        ? await onLinkAnonymousWithGoogle()
        : await onSignInWithGoogle();
    if (result && onAuthSuccess) {
      onAuthSuccess(result);
    }
  }

  const activeErrorMessage = validationError ?? error?.message ?? null;

  return (
    <div className="rounded-2xl border border-slate-200 bg-white p-6 shadow-xs">
      {/* Mode Tabs */}
      <div
        role="tablist"
        aria-label={isAnonymousSession ? t.convertHeading : t.signInHeading}
        className="mb-5 grid grid-cols-2 gap-2 rounded-xl border border-slate-200 bg-slate-50 p-1"
      >
        {isAnonymousSession ? (
          <>
            <button
              type="button"
              role="tab"
              aria-selected={activeTab === "convert"}
              onClick={() => switchTab("convert")}
              className={`inline-flex items-center justify-center gap-1.5 rounded-lg px-3 py-2 text-xs font-semibold transition ${
                activeTab === "convert"
                  ? "bg-[#0F2744] text-white shadow-xs"
                  : "text-slate-600 hover:text-slate-900"
              }`}
            >
              <UserCheck className="h-3.5 w-3.5" />
              {t.convertTab}
            </button>
            <button
              type="button"
              role="tab"
              aria-selected={activeTab === "signin"}
              onClick={() => switchTab("signin")}
              className={`inline-flex items-center justify-center gap-1.5 rounded-lg px-3 py-2 text-xs font-semibold transition ${
                activeTab === "signin"
                  ? "bg-[#0F2744] text-white shadow-xs"
                  : "text-slate-600 hover:text-slate-900"
              }`}
            >
              <LogIn className="h-3.5 w-3.5" />
              {t.existingTab}
            </button>
          </>
        ) : (
          <>
            <button
              type="button"
              role="tab"
              aria-selected={activeTab === "signin"}
              onClick={() => switchTab("signin")}
              className={`inline-flex items-center justify-center gap-1.5 rounded-lg px-3 py-2 text-xs font-semibold transition ${
                activeTab === "signin"
                  ? "bg-[#0F2744] text-white shadow-xs"
                  : "text-slate-600 hover:text-slate-900"
              }`}
            >
              <LogIn className="h-3.5 w-3.5" />
              {t.signInTab}
            </button>
            <button
              type="button"
              role="tab"
              aria-selected={activeTab === "signup"}
              onClick={() => switchTab("signup")}
              className={`inline-flex items-center justify-center gap-1.5 rounded-lg px-3 py-2 text-xs font-semibold transition ${
                activeTab === "signup"
                  ? "bg-[#0F2744] text-white shadow-xs"
                  : "text-slate-600 hover:text-slate-900"
              }`}
            >
              <UserPlus className="h-3.5 w-3.5" />
              {t.signUpTab}
            </button>
          </>
        )}
      </div>

      <div className="mb-4">
        <h3 className="text-base font-bold text-[#0F2744]">
          {activeTab === "convert"
            ? t.convertHeading
            : activeTab === "signup"
              ? t.signUpHeading
              : t.signInHeading}
        </h3>
        <p className="mt-1 text-xs text-slate-500">
          {activeTab === "convert"
            ? t.convertSub
            : activeTab === "signup"
              ? t.signUpSub
              : t.signInSub}
        </p>
      </div>

      {!isOnline && (
        <div
          role="status"
          className="mb-4 flex items-start gap-2.5 rounded-xl border border-amber-200 bg-amber-50 p-3 text-xs text-amber-900"
        >
          <WifiOff className="mt-0.5 h-4 w-4 shrink-0 text-amber-700" />
          <p>{t.offlineNotice}</p>
        </div>
      )}

      {!authConfigured && (
        <div
          role="status"
          className="mb-4 flex items-start gap-2.5 rounded-xl border border-sky-200 bg-sky-50 p-3 text-xs text-sky-900"
        >
          <ShieldCheck className="mt-0.5 h-4 w-4 shrink-0 text-sky-700" />
          <p>{t.notConfiguredNotice}</p>
        </div>
      )}

      {activeErrorMessage && (
        <div
          role="alert"
          className="mb-4 rounded-xl border border-red-200 bg-red-50 p-3 text-xs text-red-800"
        >
          <div className="flex items-start gap-2">
            <AlertCircle className="mt-0.5 h-4 w-4 shrink-0 text-red-600" />
            <div className="space-y-2">
              <p>{activeErrorMessage}</p>
              {error?.isAccountConflict && activeTab === "convert" && (
                <button
                  type="button"
                  onClick={() => {
                    setActiveTab("signin");
                    setPassword("");
                    setConfirmPassword("");
                    setValidationError(null);
                    onClearError();
                  }}
                  className="inline-flex items-center gap-1 rounded-lg border border-red-300 bg-white px-2.5 py-1 text-[11px] font-semibold text-red-800 hover:bg-red-100"
                >
                  <LogIn className="h-3 w-3" />
                  {t.switchToExisting}
                </button>
              )}
            </div>
          </div>
        </div>
      )}

      <form
        onSubmit={(event) => {
          void handleSubmit(event);
        }}
        noValidate
        aria-busy={actionPending}
        className="space-y-3.5"
      >
        {isRegistrationFlow && (
          <div>
            <label
              htmlFor="auth-display-name"
              className="block text-xs font-semibold text-slate-700"
            >
              {t.displayNameLabel}
            </label>
            <div className="relative mt-1">
              <User className="pointer-events-none absolute top-1/2 left-3 h-4 w-4 -translate-y-1/2 text-slate-400" />
              <input
                id="auth-display-name"
                type="text"
                autoComplete="name"
                maxLength={MAX_DISPLAY_NAME_LENGTH}
                value={displayName}
                onChange={(e) => {
                  setDisplayName(e.target.value);
                  setValidationError(null);
                }}
                disabled={isDisabled}
                placeholder={t.displayNamePlaceholder}
                className="w-full rounded-xl border border-slate-200 bg-slate-50 py-2.5 pr-3.5 pl-9 text-sm text-slate-900 placeholder:text-slate-400 focus:border-sky-500 focus:bg-white focus:outline-none disabled:opacity-60"
              />
            </div>
          </div>
        )}

        <div>
          <label
            htmlFor="auth-email"
            className="block text-xs font-semibold text-slate-700"
          >
            {t.emailLabel}
          </label>
          <div className="relative mt-1">
            <Mail className="pointer-events-none absolute top-1/2 left-3 h-4 w-4 -translate-y-1/2 text-slate-400" />
            <input
              id="auth-email"
              type="email"
              autoComplete="email"
              value={email}
              onChange={(e) => {
                setEmail(e.target.value);
                setValidationError(null);
                if (error) onClearError();
              }}
              disabled={isDisabled}
              placeholder={t.emailPlaceholder}
              className="w-full rounded-xl border border-slate-200 bg-slate-50 py-2.5 pr-3.5 pl-9 text-sm text-slate-900 placeholder:text-slate-400 focus:border-sky-500 focus:bg-white focus:outline-none disabled:opacity-60"
            />
          </div>
        </div>

        <div>
          <div className="flex items-center justify-between gap-2">
            <label
              htmlFor="auth-password"
              className="block text-xs font-semibold text-slate-700"
            >
              {t.passwordLabel}
            </label>
            {isRegistrationFlow && (
              <span className="text-[11px] text-slate-400">
                {t.passwordHint}
              </span>
            )}
          </div>
          <div className="relative mt-1">
            <Lock className="pointer-events-none absolute top-1/2 left-3 h-4 w-4 -translate-y-1/2 text-slate-400" />
            <input
              id="auth-password"
              type={showPassword ? "text" : "password"}
              autoComplete={
                isRegistrationFlow ? "new-password" : "current-password"
              }
              value={password}
              onChange={(e) => {
                setPassword(e.target.value);
                setValidationError(null);
                if (error) onClearError();
              }}
              disabled={isDisabled}
              className="w-full rounded-xl border border-slate-200 bg-slate-50 py-2.5 pr-10 pl-9 text-sm text-slate-900 focus:border-sky-500 focus:bg-white focus:outline-none disabled:opacity-60"
            />
            <button
              type="button"
              onClick={() => setShowPassword((prev) => !prev)}
              disabled={isDisabled}
              aria-label={showPassword ? t.hidePassword : t.showPassword}
              className="absolute top-1/2 right-2.5 -translate-y-1/2 rounded-md p-1 text-slate-400 hover:text-slate-700"
            >
              {showPassword ? (
                <EyeOff className="h-4 w-4" />
              ) : (
                <Eye className="h-4 w-4" />
              )}
            </button>
          </div>
        </div>

        {isRegistrationFlow && (
          <div>
            <label
              htmlFor="auth-confirm-password"
              className="block text-xs font-semibold text-slate-700"
            >
              {t.confirmPasswordLabel}
            </label>
            <div className="relative mt-1">
              <Lock className="pointer-events-none absolute top-1/2 left-3 h-4 w-4 -translate-y-1/2 text-slate-400" />
              <input
                id="auth-confirm-password"
                type={showPassword ? "text" : "password"}
                autoComplete="new-password"
                value={confirmPassword}
                onChange={(e) => {
                  setConfirmPassword(e.target.value);
                  setValidationError(null);
                }}
                disabled={isDisabled}
                className="w-full rounded-xl border border-slate-200 bg-slate-50 py-2.5 pr-3.5 pl-9 text-sm text-slate-900 focus:border-sky-500 focus:bg-white focus:outline-none disabled:opacity-60"
              />
            </div>
          </div>
        )}

        <button
          type="submit"
          disabled={isDisabled}
          className="inline-flex w-full items-center justify-center gap-2 rounded-xl bg-[#0F2744] px-4 py-2.5 text-sm font-semibold text-white transition hover:bg-[#163a63] disabled:cursor-not-allowed disabled:opacity-60"
        >
          {actionPending ? (
            <>
              <Loader2 className="h-4 w-4 animate-spin" />
              {t.submitting}
            </>
          ) : activeTab === "convert" ? (
            <>
              <UserCheck className="h-4 w-4" />
              {t.convertSubmit}
            </>
          ) : activeTab === "signup" ? (
            <>
              <UserPlus className="h-4 w-4" />
              {t.signUpSubmit}
            </>
          ) : (
            <>
              <LogIn className="h-4 w-4" />
              {t.signInSubmit}
            </>
          )}
        </button>
      </form>

      <div className="my-4 flex items-center gap-3 text-xs text-slate-400">
        <div className="h-px flex-1 bg-slate-200" />
        <span className="uppercase">{t.orDivider}</span>
        <div className="h-px flex-1 bg-slate-200" />
      </div>

      <div className="space-y-2.5">
        <button
          type="button"
          onClick={() => {
            void handleGoogleClick();
          }}
          disabled={isDisabled}
          className="inline-flex w-full items-center justify-center gap-2.5 rounded-xl border border-slate-200 bg-white px-4 py-2.5 text-sm font-semibold text-slate-800 transition hover:bg-slate-50 disabled:cursor-not-allowed disabled:opacity-60"
        >
          <GoogleMarkIcon />
          {activeTab === "convert" ? t.googleLink : t.googleSignIn}
        </button>

        <button
          type="button"
          onClick={onContinueAsGuest}
          disabled={actionPending}
          className="inline-flex w-full items-center justify-center gap-2 rounded-xl border border-slate-200 bg-slate-50 px-4 py-2 text-xs font-semibold text-[#0F2744] transition hover:bg-slate-100 disabled:opacity-60"
        >
          <span>{t.guestButton}</span>
          <ArrowRight className="h-3.5 w-3.5" />
        </button>
      </div>
    </div>
  );
}

function GoogleMarkIcon() {
  return (
    <svg
      aria-hidden="true"
      viewBox="0 0 24 24"
      className="h-4 w-4 shrink-0"
    >
      <path
        fill="#4285F4"
        d="M23.49 12.27c0-.79-.07-1.54-.2-2.27H12v4.51h6.47a5.54 5.54 0 0 1-2.4 3.63v3.01h3.88c2.27-2.09 3.54-5.17 3.54-8.88Z"
      />
      <path
        fill="#34A853"
        d="M12 24c3.24 0 5.95-1.08 7.94-2.91l-3.88-3.01c-1.08.72-2.45 1.15-4.06 1.15-3.12 0-5.77-2.11-6.72-4.96H1.27v3.1A12 12 0 0 0 12 24Z"
      />
      <path
        fill="#FBBC05"
        d="M5.28 14.27A7.2 7.2 0 0 1 4.9 12c0-.79.14-1.56.38-2.27v-3.1H1.27A12 12 0 0 0 0 12c0 1.94.46 3.77 1.27 5.37l4.01-3.1Z"
      />
      <path
        fill="#EA4335"
        d="M12 4.77c1.76 0 3.34.61 4.58 1.8l3.43-3.43C17.95 1.19 15.24 0 12 0A12 12 0 0 0 1.27 6.63l4.01 3.1c.95-2.85 3.6-4.96 6.72-4.96Z"
      />
    </svg>
  );
}
