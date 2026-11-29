import { useEffect, useRef, useState } from "react";
import { Link, useNavigate } from "react-router-dom";
import {
  ArrowRight,
  Bot,
  CheckCircle2,
  Cloud,
  CloudOff,
  Globe,
  KeyRound,
  LayoutDashboard,
  Loader2,
  LogOut,
  Mail,
  Map as MapIcon,
  Settings2,
  ShieldCheck,
  Sparkles,
  Star,
  UserCheck,
  UserCircle,
  WifiOff,
} from "lucide-react";
import { LoadingState } from "../components/StateBanner";
import { AuthPanel } from "../components/auth/AuthPanel";
import { useAuth } from "../hooks/useAuth";
import { useNetworkStatus } from "../hooks/useNetworkStatus";
import { useUserProfile } from "../hooks/useUserProfile";
import {
  MOROCCAN_CITIES,
} from "../constants/cities";
import {
  SUPPORTED_PROFILES,
  isSupportedCity,
  type SupportedCity,
  type UserProfileUpdate,
} from "../services/firestoreUserService";
import type {
  AuthActionResult,
  AuthLanguage,
  AuthProviderKind,
  AuthSessionMode,
} from "../types/auth";
import type { AssistantLanguage, UserProfile } from "../types/ai";

// ─── Copy ─────────────────────────────────────────────────────────────────────

const PROFILE_COPY = {
  fr: {
    title: "Compte & Authentification ClimaSafe",
    subtitle:
      "Gérez votre session Firebase ou utilisez ClimaSafe librement en mode invité local sans compte.",
    loadingSession: "Initialisation de la session d'authentification...",
    statusSectionTitle: "Statut de la session et du compte",
    sessionStatusLabel: "Statut de session",
    modeLabel: "Mode actif",
    emailLabel: "Adresse e-mail",
    displayNameLabel: "Nom affiché",
    providerLabel: "Fournisseur de connexion",
    verifiedLabel: "E-mail vérifié",
    uidLabel: "Identifiant utilisateur",
    createdAtLabel: "Création du compte",
    lastSignInLabel: "Dernière connexion",
    modes: {
      guest: "Mode invité local",
      anonymous: "Compte anonyme Firebase",
      authenticated: "Compte permanent connecté",
    } satisfies Record<AuthSessionMode, string>,
    sessionStatuses: {
      guest: "Non connecté (usage local public)",
      anonymous: "Session anonyme Firebase active",
      authenticated: "Session authentifiée active",
    } satisfies Record<AuthSessionMode, string>,
    providers: {
      guest: "Aucun (mode invité local)",
      anonymous: "Anonyme Firebase",
      password: "E-mail / Mot de passe",
      "google.com": "Google",
      other: "Fournisseur Firebase",
    } satisfies Record<AuthProviderKind, string>,
    noEmailGuest: "Aucune (mode invité local)",
    noEmailAnonymous: "Aucune (session anonyme temporaire)",
    noDisplayName: "Non renseigné",
    verifiedYes: "Oui",
    verifiedNo: "Non vérifié",
    signOutButton: "Se déconnecter",
    signingOut: "Déconnexion...",
    guestSafetyNote:
      "Le tableau de bord météo, la carte des risques, le Risk Engine Python, le cache local IndexedDB et l'assistant déterministe restent entièrement accessibles en mode invité sans compte.",
    anonymousCardTitle: "Session anonyme Firebase (optionnelle)",
    anonymousCardDesc:
      "Distincte du mode invité local : elle attribue un identifiant Firebase temporaire convertible ensuite vers un compte permanent sans perdre vos données locales.",
    anonymousStartButton: "Démarrer une session anonyme Firebase",
    anonymousActiveNotice:
      "Vous utilisez actuellement un compte anonyme Firebase. Vous pouvez le convertir ci-contre en compte permanent via e-mail ou Google.",
    signedInSuccess: "Connexion réussie. Bienvenue sur ClimaSafe.",
    registeredSuccess: "Compte créé et connecté avec succès.",
    convertedSuccess:
      "Compte anonyme converti en compte permanent avec succès.",
    signedOutSuccess:
      "Déconnexion effectuée. Retour en mode invité local (cache météo local conservé).",
    quickLinksTitle: "Accès rapide aux fonctionnalités ClimaSafe",
    dashboardLink: "Dashboard National",
    mapLink: "Carte des risques",
    assistantLink: "Assistant Hybrid AI",
    continueGuestLink: "Poursuivre en mode invité",
    // Preferences
    prefsSectionTitle: "Préférences utilisateur",
    prefsProfileLabel: "Profil d'utilisation",
    prefsLanguageLabel: "Langue préférée",
    prefsDefaultCityLabel: "Ville par défaut",
    prefsFavCitiesLabel: "Villes favorites (max 10)",
    prefsSyncLabel: "Synchronisation Firestore",
    prefsSaving: "Enregistrement...",
    prefsSaved: "Préférences sauvegardées.",
    prefsSyncEnabled: "Synchronisation activée",
    prefsSyncDisabled: "Synchronisation désactivée",
    profileLabels: {
      traveler: "Voyageur",
      family: "Famille",
      farmer: "Agriculteur",
    } satisfies Record<UserProfile, string>,
    syncStateLabels: {
      idle: "En attente",
      loading: "Chargement...",
      synced: "Synchronisé",
      cached: "Depuis le cache local",
      pending: "Envoi en cours...",
      error: "Erreur de synchronisation",
      disabled: "Désactivé",
    } as Record<string, string>,
    noProfileLoaded: "Profil non disponible pour les invités locaux.",
    addFavorite: "Ajouter",
    removeFavorite: "Retirer",
    favAlreadyIn: "Déjà dans les favoris",
    favCitiesMax: "Maximum 10 villes favorites atteint.",
  },
  en: {
    title: "ClimaSafe Account & Authentication",
    subtitle:
      "Manage your Firebase session or continue using ClimaSafe freely in local guest mode without an account.",
    loadingSession: "Initializing authentication session...",
    statusSectionTitle: "Session & account status",
    sessionStatusLabel: "Session status",
    modeLabel: "Active mode",
    emailLabel: "Email address",
    displayNameLabel: "Display name",
    providerLabel: "Sign-in provider",
    verifiedLabel: "Email verified",
    uidLabel: "User ID",
    createdAtLabel: "Account created",
    lastSignInLabel: "Last sign-in",
    modes: {
      guest: "Local guest mode",
      anonymous: "Firebase anonymous account",
      authenticated: "Permanent signed-in account",
    } satisfies Record<AuthSessionMode, string>,
    sessionStatuses: {
      guest: "Signed out (local public access)",
      anonymous: "Temporary Firebase anonymous session active",
      authenticated: "Authenticated session active",
    } satisfies Record<AuthSessionMode, string>,
    providers: {
      guest: "None (local guest mode)",
      anonymous: "Firebase Anonymous",
      password: "Email / Password",
      "google.com": "Google",
      other: "Firebase Provider",
    } satisfies Record<AuthProviderKind, string>,
    noEmailGuest: "None (local guest mode)",
    noEmailAnonymous: "None (temporary anonymous session)",
    noDisplayName: "Not set",
    verifiedYes: "Verified",
    verifiedNo: "Unverified",
    signOutButton: "Sign out",
    signingOut: "Signing out...",
    guestSafetyNote:
      "The weather dashboard, risk map, Python Risk Engine, local IndexedDB cache, and deterministic safety assistant remain fully usable in guest mode without signing in.",
    anonymousCardTitle: "Firebase anonymous session (optional)",
    anonymousCardDesc:
      "Separate from local guest mode: it issues a temporary Firebase UID that can later be upgraded to a permanent account without clearing local data.",
    anonymousStartButton: "Start Firebase anonymous session",
    anonymousActiveNotice:
      "You are currently signed in with a temporary Firebase anonymous account. You can link it to an email or Google account at any time.",
    signedInSuccess: "Signed in successfully.",
    registeredSuccess: "Account created and signed in.",
    convertedSuccess:
      "Anonymous account successfully converted to a permanent account.",
    signedOutSuccess:
      "Signed out cleanly. Switched back to local guest mode (local weather cache preserved).",
    quickLinksTitle: "Quick access to ClimaSafe features",
    dashboardLink: "National Dashboard",
    mapLink: "Risk Map",
    assistantLink: "Hybrid AI Assistant",
    continueGuestLink: "Continue as guest",
    // Preferences
    prefsSectionTitle: "User Preferences",
    prefsProfileLabel: "Usage profile",
    prefsLanguageLabel: "Preferred language",
    prefsDefaultCityLabel: "Default city",
    prefsFavCitiesLabel: "Favorite cities (max 10)",
    prefsSyncLabel: "Firestore sync",
    prefsSaving: "Saving...",
    prefsSaved: "Preferences saved.",
    prefsSyncEnabled: "Sync enabled",
    prefsSyncDisabled: "Sync disabled",
    profileLabels: {
      traveler: "Traveler",
      family: "Family",
      farmer: "Farmer",
    } satisfies Record<UserProfile, string>,
    syncStateLabels: {
      idle: "Idle",
      loading: "Loading...",
      synced: "Synced",
      cached: "From local cache",
      pending: "Saving...",
      error: "Sync error",
      disabled: "Disabled",
    } as Record<string, string>,
    noProfileLoaded: "Profile not available for local guest.",
    addFavorite: "Add",
    removeFavorite: "Remove",
    favAlreadyIn: "Already in favorites",
    favCitiesMax: "Maximum 10 favorite cities reached.",
  },
} as const;

// ─── UserPreferencesPanel ─────────────────────────────────────────────────────

function UserPreferencesPanel({ language }: { language: AuthLanguage }) {
  const t = PROFILE_COPY[language];
  const { profile, syncStatus, updateProfile } = useUserProfile();
  const [saving, setSaving] = useState(false);
  const [saveNotice, setSaveNotice] = useState<string | null>(null);
  const [localError, setLocalError] = useState<string | null>(null);

  if (!profile) {
    return (
      <p className="text-xs text-slate-500 italic">{t.noProfileLoaded}</p>
    );
  }

  const syncStateLabel = t.syncStateLabels[syncStatus.state] ?? syncStatus.state;

  async function handleUpdateField(update: UserProfileUpdate) {
    setSaving(true);
    setSaveNotice(null);
    setLocalError(null);
    try {
      await updateProfile(update);
      setSaveNotice(t.prefsSaved);
      setTimeout(() => setSaveNotice(null), 3000);
    } catch (err) {
      setLocalError(
        err instanceof Error ? err.message : "Erreur lors de la mise à jour.",
      );
    } finally {
      setSaving(false);
    }
  }

  function handleToggleFavorite(slug: SupportedCity) {
    const current = profile?.favoriteCities ?? [];
    if (current.includes(slug)) {
      void handleUpdateField({
        favoriteCities: current.filter((c) => c !== slug),
      });
    } else {
      if (current.length >= 10) return;
      void handleUpdateField({ favoriteCities: [...current, slug] });
    }
  }

  const favCities = profile?.favoriteCities ?? [];

  return (
    <section className="rounded-2xl border border-slate-200 bg-white p-6 shadow-xs space-y-5">
      <div className="flex items-center justify-between">
        <h3 className="text-base font-bold text-[#0F2744] flex items-center gap-2">
          <Settings2 className="h-4 w-4 text-sky-700" />
          {t.prefsSectionTitle}
        </h3>
        {/* Sync state badge */}
        <span
          className={`inline-flex items-center gap-1.5 rounded-full px-2.5 py-0.5 text-xs font-semibold border ${
            syncStatus.state === "synced"
              ? "border-emerald-200 bg-emerald-50 text-emerald-800"
              : syncStatus.state === "cached"
                ? "border-amber-200 bg-amber-50 text-amber-800"
                : syncStatus.state === "error"
                  ? "border-red-200 bg-red-50 text-red-700"
                  : syncStatus.state === "pending" || syncStatus.state === "loading"
                    ? "border-sky-200 bg-sky-50 text-sky-800"
                    : "border-slate-200 bg-slate-50 text-slate-600"
          }`}
          aria-label={`État de synchronisation : ${syncStateLabel}`}
        >
          {syncStatus.state === "loading" || syncStatus.state === "pending" ? (
            <Loader2 className="h-3 w-3 animate-spin" />
          ) : syncStatus.state === "synced" ? (
            <Cloud className="h-3 w-3" />
          ) : syncStatus.state === "cached" ? (
            <CloudOff className="h-3 w-3" />
          ) : syncStatus.state === "error" ? (
            <WifiOff className="h-3 w-3" />
          ) : null}
          {syncStatus.isFromCache
            ? t.syncStateLabels["cached"]
            : syncStateLabel}
        </span>
      </div>

      {syncStatus.error && (
        <div
          role="alert"
          className="flex items-start gap-2 rounded-xl border border-red-200 bg-red-50 px-3 py-2.5 text-xs text-red-800"
        >
          <WifiOff className="mt-0.5 h-3.5 w-3.5 shrink-0" />
          <span>{syncStatus.error}</span>
        </div>
      )}

      {localError && (
        <div
          role="alert"
          className="flex items-start gap-2 rounded-xl border border-red-200 bg-red-50 px-3 py-2.5 text-xs text-red-800"
        >
          <WifiOff className="mt-0.5 h-3.5 w-3.5 shrink-0" />
          <span>{localError}</span>
        </div>
      )}

      {saveNotice && (
        <div
          role="status"
          aria-live="polite"
          className="flex items-center gap-2 rounded-xl border border-emerald-200 bg-emerald-50 px-3 py-2 text-xs font-medium text-emerald-900"
        >
          <CheckCircle2 className="h-3.5 w-3.5 text-emerald-700" />
          <span>{saveNotice}</span>
        </div>
      )}

      {/* Usage profile */}
      <div>
        <label className="block text-xs font-semibold text-slate-500 uppercase mb-2">
          {t.prefsProfileLabel}
        </label>
        <div role="radiogroup" aria-label={t.prefsProfileLabel} className="flex flex-wrap gap-2">
          {(SUPPORTED_PROFILES as UserProfile[]).map((p) => (
            <button
              key={p}
              role="radio"
              aria-checked={profile.defaultProfile === p}
              type="button"
              disabled={saving}
              onClick={() => void handleUpdateField({ defaultProfile: p })}
              className={`rounded-xl border px-3.5 py-1.5 text-xs font-semibold transition ${
                profile.defaultProfile === p
                  ? "border-sky-500 bg-sky-50 text-sky-900"
                  : "border-slate-200 bg-white text-slate-700 hover:border-sky-300 hover:bg-sky-50"
              } disabled:opacity-60`}
            >
              {t.profileLabels[p]}
            </button>
          ))}
        </div>
      </div>

      {/* Preferred language */}
      <div>
        <label className="block text-xs font-semibold text-slate-500 uppercase mb-2">
          {t.prefsLanguageLabel}
        </label>
        <div className="flex gap-2">
          {(["fr", "en"] as const).map((lang) => (
            <button
              key={lang}
              type="button"
              disabled={saving}
              onClick={() =>
                void handleUpdateField({ preferredLanguage: lang as AssistantLanguage })
              }
              className={`rounded-xl border px-4 py-1.5 text-xs font-semibold uppercase transition ${
                profile.preferredLanguage === lang
                  ? "border-sky-500 bg-sky-50 text-sky-900"
                  : "border-slate-200 bg-white text-slate-700 hover:border-sky-300"
              } disabled:opacity-60`}
            >
              {lang}
            </button>
          ))}
        </div>
      </div>

      {/* Default city */}
      <div>
        <label
          htmlFor="pref-default-city"
          className="block text-xs font-semibold text-slate-500 uppercase mb-2"
        >
          {t.prefsDefaultCityLabel}
        </label>
        <select
          id="pref-default-city"
          value={profile.defaultCitySlug}
          disabled={saving}
          onChange={(e) => {
            const slug = e.target.value;
            if (isSupportedCity(slug)) {
              void handleUpdateField({ defaultCitySlug: slug });
            }
          }}
          className="w-full rounded-xl border border-slate-200 bg-slate-50 px-3 py-2 text-sm text-slate-900 focus:border-sky-500 focus:outline-none disabled:opacity-60"
        >
          {MOROCCAN_CITIES.map((city) => (
            <option key={city.slug} value={city.slug}>
              {city.name}
            </option>
          ))}
        </select>
      </div>

      {/* Favorite cities */}
      <div>
        <label className="block text-xs font-semibold text-slate-500 uppercase mb-2">
          {t.prefsFavCitiesLabel}
        </label>
        <div className="flex flex-wrap gap-2">
          {MOROCCAN_CITIES.map((city) => {
            const isInFavs = favCities.includes(city.slug as SupportedCity);
            const isFull = favCities.length >= 10 && !isInFavs;
            return (
              <button
                key={city.slug}
                type="button"
                disabled={saving || isFull}
                onClick={() => handleToggleFavorite(city.slug as SupportedCity)}
                aria-pressed={isInFavs}
                title={isFull ? t.favCitiesMax : isInFavs ? t.removeFavorite : t.addFavorite}
                className={`inline-flex items-center gap-1.5 rounded-xl border px-3 py-1.5 text-xs font-semibold transition ${
                  isInFavs
                    ? "border-amber-300 bg-amber-50 text-amber-900"
                    : "border-slate-200 bg-white text-slate-700 hover:border-amber-300 hover:bg-amber-50"
                } disabled:opacity-50 disabled:cursor-not-allowed`}
              >
                {isInFavs ? (
                  <Star className="h-3 w-3 fill-amber-500 text-amber-500" />
                ) : (
                  <Star className="h-3 w-3 text-slate-400" />
                )}
                {city.name}
              </button>
            );
          })}
        </div>
        {favCities.length >= 10 && (
          <p className="mt-1.5 text-xs text-amber-700">{t.favCitiesMax}</p>
        )}
      </div>

      {/* Sync toggle */}
      <div className="flex items-center justify-between gap-4 rounded-xl border border-slate-200 bg-slate-50 px-4 py-3">
        <div className="flex items-center gap-2 text-xs font-semibold text-slate-700">
          <Cloud className="h-3.5 w-3.5 text-sky-700" />
          {t.prefsSyncLabel}
        </div>
        <button
          type="button"
          disabled={saving}
          onClick={() =>
            void handleUpdateField({ syncEnabled: !profile.syncEnabled })
          }
          className={`relative inline-flex h-5 w-9 items-center rounded-full transition-colors ${
            profile.syncEnabled ? "bg-sky-600" : "bg-slate-300"
          } disabled:opacity-60`}
          role="switch"
          aria-checked={Boolean(profile.syncEnabled)}
          aria-label={t.prefsSyncLabel}
        >
          <span
            className={`inline-block h-3.5 w-3.5 transform rounded-full bg-white shadow transition-transform ${
              profile.syncEnabled ? "translate-x-4.5" : "translate-x-0.5"
            }`}
          />
        </button>
      </div>

      {saving && (
        <div className="flex items-center gap-2 text-xs text-slate-500">
          <Loader2 className="h-3.5 w-3.5 animate-spin" />
          {t.prefsSaving}
        </div>
      )}
    </section>
  );
}

// ─── ProfilePage ──────────────────────────────────────────────────────────────

export function ProfilePage() {
  const navigate = useNavigate();
  const { isOnline } = useNetworkStatus();
  const {
    loading,
    actionPending,
    authConfigured,
    user,
    mode,
    isGuest,
    isAnonymous,
    isAuthenticated,
    providerId,
    error,
    language,
    sessionRevision,
    setLanguage,
    clearError,
    continueAsGuest,
    signInWithEmail,
    registerWithEmail,
    signInWithGoogle,
    signInAnonymously,
    linkAnonymousWithEmail,
    linkAnonymousWithGoogle,
    signOut,
  } = useAuth();

  const [statusNotice, setStatusNotice] = useState<string | null>(null);
  const preserveNoticeOnSessionChangeRef = useRef<boolean>(false);
  const previousUidRef = useRef<string | null>(user?.uid ?? null);
  const t = PROFILE_COPY[language];

  useEffect(() => {
    const nextUid = user?.uid ?? null;
    if (nextUid !== previousUidRef.current) {
      previousUidRef.current = nextUid;
      if (preserveNoticeOnSessionChangeRef.current) {
        preserveNoticeOnSessionChangeRef.current = false;
      } else {
        setStatusNotice(null);
      }
    }
  }, [user?.uid]);

  function handleAuthSuccess(
    result: AuthActionResult,
    source: "signin" | "signup" | "anonymous",
  ) {
    preserveNoticeOnSessionChangeRef.current = true;
    if (result.convertedFromAnonymous) {
      setStatusNotice(t.convertedSuccess);
      return;
    }
    if (source === "signup") {
      setStatusNotice(t.registeredSuccess);
      return;
    }
    if (source === "signin") {
      setStatusNotice(t.signedInSuccess);
      return;
    }
    preserveNoticeOnSessionChangeRef.current = false;
    setStatusNotice(null);
  }

  async function handleSignOut() {
    preserveNoticeOnSessionChangeRef.current = true;
    const ok = await signOut();
    if (ok) {
      setStatusNotice(t.signedOutSuccess);
    } else {
      preserveNoticeOnSessionChangeRef.current = false;
    }
  }

  function handleContinueAsGuest() {
    continueAsGuest();
    navigate("/");
  }

  const modeBadgeClass = isAuthenticated
    ? "border-emerald-200 bg-emerald-50 text-emerald-800"
    : isAnonymous
      ? "border-amber-200 bg-amber-50 text-amber-900"
      : "border-slate-200 bg-slate-100 text-slate-700";

  const emailDisplay = user?.email
    ? user.email
    : isAnonymous
      ? t.noEmailAnonymous
      : t.noEmailGuest;

  return (
    <div className="mx-auto max-w-5xl space-y-6">
      {/* Header Banner */}
      <section className="rounded-2xl border border-slate-200 bg-white p-6 shadow-xs">
        <div className="flex flex-wrap items-start justify-between gap-4">
          <div className="flex items-center gap-4">
            <div className="flex h-12 w-12 shrink-0 items-center justify-center rounded-2xl bg-[#0F2744] text-sky-300">
              <UserCircle className="h-6 w-6" />
            </div>
            <div>
              <div className="flex flex-wrap items-center gap-2">
                <span
                  className={`inline-flex items-center gap-1.5 rounded-full border px-2.5 py-0.5 text-xs font-semibold ${modeBadgeClass}`}
                >
                  {isAuthenticated ? (
                    <UserCheck className="h-3.5 w-3.5" />
                  ) : isAnonymous ? (
                    <Sparkles className="h-3.5 w-3.5" />
                  ) : (
                    <ShieldCheck className="h-3.5 w-3.5" />
                  )}
                  {t.modes[mode]}
                </span>
                <span className="inline-flex items-center gap-1 rounded-full border border-slate-200 bg-slate-50 px-2.5 py-0.5 text-xs font-medium text-slate-600">
                  <KeyRound className="h-3 w-3" />
                  {t.providers[providerId]}
                </span>
              </div>
              <h2 className="mt-1.5 text-xl font-bold text-[#0F2744]">
                {t.title}
              </h2>
              <p className="mt-0.5 text-xs text-slate-500">{t.subtitle}</p>
            </div>
          </div>

          {/* Language Switcher */}
          <div
            role="group"
            aria-label="Language"
            className="inline-flex items-center gap-1 rounded-xl border border-slate-200 bg-slate-50 p-1"
          >
            <Globe className="mx-1.5 h-3.5 w-3.5 text-slate-500" />
            {(["fr", "en"] as const satisfies readonly AuthLanguage[]).map(
              (langOption) => (
                <button
                  key={langOption}
                  type="button"
                  onClick={() => {
                    setLanguage(langOption);
                    clearError();
                  }}
                  className={`rounded-lg px-2.5 py-1 text-xs font-semibold uppercase transition ${
                    language === langOption
                      ? "bg-[#0F2744] text-white"
                      : "text-slate-600 hover:text-slate-900"
                  }`}
                >
                  {langOption}
                </button>
              ),
            )}
          </div>
        </div>

        <div className="mt-4 flex items-start gap-2.5 rounded-xl border border-sky-200 bg-sky-50/70 p-3.5 text-xs text-sky-900">
          <ShieldCheck className="mt-0.5 h-4 w-4 shrink-0 text-sky-700" />
          <div className="space-y-1">
            <p>{t.guestSafetyNote}</p>
          </div>
        </div>
      </section>

      {statusNotice && (
        <div
          role="status"
          aria-live="polite"
          className="flex items-center gap-2.5 rounded-2xl border border-emerald-200 bg-emerald-50 px-4 py-3 text-xs font-medium text-emerald-900"
        >
          <CheckCircle2 className="h-4 w-4 shrink-0 text-emerald-700" />
          <span>{statusNotice}</span>
        </div>
      )}

      {loading ? (
        <LoadingState message={t.loadingSession} />
      ) : (
        <div className="grid grid-cols-1 gap-6 lg:grid-cols-12">
          {/* Left Column: Real Session Details + Preferences */}
          <div className="space-y-5 lg:col-span-6">
            <section className="rounded-2xl border border-slate-200 bg-white p-6 shadow-xs">
              <h3 className="text-base font-bold text-[#0F2744]">
                {t.statusSectionTitle}
              </h3>

              <dl className="mt-4 divide-y divide-slate-100 text-sm">
                <div className="flex flex-wrap items-center justify-between gap-2 py-2.5">
                  <dt className="text-xs font-semibold text-slate-500 uppercase">
                    {t.sessionStatusLabel}
                  </dt>
                  <dd className="font-semibold text-slate-900">
                    {t.sessionStatuses[mode]}
                  </dd>
                </div>

                <div className="flex flex-wrap items-center justify-between gap-2 py-2.5">
                  <dt className="text-xs font-semibold text-slate-500 uppercase">
                    {t.modeLabel}
                  </dt>
                  <dd className="font-semibold text-[#0F2744]">
                    {t.modes[mode]}
                  </dd>
                </div>

                <div className="flex flex-wrap items-center justify-between gap-2 py-2.5">
                  <dt className="text-xs font-semibold text-slate-500 uppercase">
                    {t.emailLabel}
                  </dt>
                  <dd className="inline-flex items-center gap-1.5 font-medium text-slate-800">
                    <Mail className="h-3.5 w-3.5 text-slate-400" />
                    <span>{emailDisplay}</span>
                  </dd>
                </div>

                <div className="flex flex-wrap items-center justify-between gap-2 py-2.5">
                  <dt className="text-xs font-semibold text-slate-500 uppercase">
                    {t.providerLabel}
                  </dt>
                  <dd className="font-medium text-slate-800">
                    {t.providers[providerId]}
                  </dd>
                </div>

                {user && (
                  <>
                    <div className="flex flex-wrap items-center justify-between gap-2 py-2.5">
                      <dt className="text-xs font-semibold text-slate-500 uppercase">
                        {t.displayNameLabel}
                      </dt>
                      <dd className="font-medium text-slate-800">
                        {user.displayName ?? t.noDisplayName}
                      </dd>
                    </div>

                    {user.email && (
                      <div className="flex flex-wrap items-center justify-between gap-2 py-2.5">
                        <dt className="text-xs font-semibold text-slate-500 uppercase">
                          {t.verifiedLabel}
                        </dt>
                        <dd className="font-medium text-slate-800">
                          {user.emailVerified ? t.verifiedYes : t.verifiedNo}
                        </dd>
                      </div>
                    )}

                    <div className="flex flex-wrap items-center justify-between gap-2 py-2.5">
                      <dt className="text-xs font-semibold text-slate-500 uppercase">
                        {t.uidLabel}
                      </dt>
                      <dd className="font-mono text-xs text-slate-600">
                        {user.uid}
                      </dd>
                    </div>

                    {user.createdAt && (
                      <div className="flex flex-wrap items-center justify-between gap-2 py-2.5">
                        <dt className="text-xs font-semibold text-slate-500 uppercase">
                          {t.createdAtLabel}
                        </dt>
                        <dd className="text-xs text-slate-600">
                          {user.createdAt}
                        </dd>
                      </div>
                    )}

                    {user.lastSignInAt && (
                      <div className="flex flex-wrap items-center justify-between gap-2 py-2.5">
                        <dt className="text-xs font-semibold text-slate-500 uppercase">
                          {t.lastSignInLabel}
                        </dt>
                        <dd className="text-xs text-slate-600">
                          {user.lastSignInAt}
                        </dd>
                      </div>
                    )}
                  </>
                )}
              </dl>

              {!isGuest && (
                <div className="mt-5 border-t border-slate-100 pt-4">
                  <button
                    type="button"
                    onClick={() => {
                      void handleSignOut();
                    }}
                    disabled={actionPending}
                    className="inline-flex w-full items-center justify-center gap-2 rounded-xl border border-red-200 bg-red-50 px-4 py-2.5 text-sm font-semibold text-red-700 transition hover:bg-red-100 disabled:opacity-60"
                  >
                    {actionPending ? (
                      <>
                        <Loader2 className="h-4 w-4 animate-spin" />
                        {t.signingOut}
                      </>
                    ) : (
                      <>
                        <LogOut className="h-4 w-4" />
                        {t.signOutButton}
                      </>
                    )}
                  </button>
                </div>
              )}
            </section>

            {/* Optional Anonymous Firebase Session Card */}
            {isGuest && (
              <section className="rounded-2xl border border-slate-200 bg-white p-5 shadow-xs">
                <div className="flex items-start gap-3">
                  <div className="flex h-9 w-9 shrink-0 items-center justify-center rounded-xl bg-amber-50 text-amber-700">
                    <Sparkles className="h-4 w-4" />
                  </div>
                  <div className="space-y-2">
                    <h3 className="text-sm font-bold text-[#0F2744]">
                      {t.anonymousCardTitle}
                    </h3>
                    <p className="text-xs leading-relaxed text-slate-600">
                      {t.anonymousCardDesc}
                    </p>
                    <button
                      type="button"
                      onClick={() => {
                        void signInAnonymously().then((res) => {
                          if (res) handleAuthSuccess(res, "anonymous");
                        });
                      }}
                      disabled={actionPending || !authConfigured || !isOnline}
                      className="inline-flex items-center gap-2 rounded-xl border border-amber-300 bg-amber-50 px-3.5 py-2 text-xs font-semibold text-amber-950 transition hover:bg-amber-100 disabled:cursor-not-allowed disabled:opacity-60"
                    >
                      <Sparkles className="h-3.5 w-3.5" />
                      {t.anonymousStartButton}
                    </button>
                  </div>
                </div>
              </section>
            )}

            {isAnonymous && (
              <div
                role="status"
                className="flex items-start gap-2.5 rounded-2xl border border-amber-200 bg-amber-50 p-4 text-xs text-amber-950"
              >
                <Sparkles className="mt-0.5 h-4 w-4 shrink-0 text-amber-700" />
                <p>{t.anonymousActiveNotice}</p>
              </div>
            )}

            {/* User Preferences Panel — only for Firebase users */}
            {!isGuest && (
              <UserPreferencesPanel language={language} />
            )}
          </div>

          {/* Right Column: Auth Forms or Signed-In Quick Access */}
          <div className="space-y-5 lg:col-span-6">
            {!isAuthenticated ? (
              <AuthPanel
                language={language}
                authConfigured={authConfigured}
                isAnonymousSession={isAnonymous}
                actionPending={actionPending}
                sessionRevision={sessionRevision}
                error={error}
                onClearError={clearError}
                onSignInWithEmail={(creds) =>
                  signInWithEmail(creds).then((res) => {
                    if (res) handleAuthSuccess(res, "signin");
                    return res;
                  })
                }
                onRegisterWithEmail={(creds) =>
                  registerWithEmail(creds).then((res) => {
                    if (res) handleAuthSuccess(res, "signup");
                    return res;
                  })
                }
                onSignInWithGoogle={() =>
                  signInWithGoogle().then((res) => {
                    if (res) handleAuthSuccess(res, "signin");
                    return res;
                  })
                }
                onLinkAnonymousWithEmail={(creds) =>
                  linkAnonymousWithEmail(creds).then((res) => {
                    if (res) handleAuthSuccess(res, "signup");
                    return res;
                  })
                }
                onLinkAnonymousWithGoogle={() =>
                  linkAnonymousWithGoogle().then((res) => {
                    if (res) handleAuthSuccess(res, "signin");
                    return res;
                  })
                }
                onContinueAsGuest={handleContinueAsGuest}
              />
            ) : (
              <section className="rounded-2xl border border-slate-200 bg-white p-6 shadow-xs">
                <div className="flex items-center gap-3">
                  <div className="flex h-10 w-10 items-center justify-center rounded-xl bg-emerald-50 text-emerald-700">
                    <UserCheck className="h-5 w-5" />
                  </div>
                  <div>
                    <h3 className="text-base font-bold text-[#0F2744]">
                      {t.quickLinksTitle}
                    </h3>
                    <p className="text-xs text-slate-500">
                      {user?.email ?? user?.displayName ?? t.modes[mode]}
                    </p>
                  </div>
                </div>

                <div className="mt-5 space-y-2.5">
                  <Link
                    to="/"
                    className="flex items-center justify-between rounded-xl border border-slate-200 bg-slate-50 px-4 py-3 text-sm font-semibold text-[#0F2744] transition hover:border-sky-300 hover:bg-sky-50"
                  >
                    <span className="flex items-center gap-2.5">
                      <LayoutDashboard className="h-4 w-4 text-sky-700" />
                      {t.dashboardLink}
                    </span>
                    <ArrowRight className="h-4 w-4" />
                  </Link>
                  <Link
                    to="/map"
                    className="flex items-center justify-between rounded-xl border border-slate-200 bg-slate-50 px-4 py-3 text-sm font-semibold text-[#0F2744] transition hover:border-sky-300 hover:bg-sky-50"
                  >
                    <span className="flex items-center gap-2.5">
                      <MapIcon className="h-4 w-4 text-sky-700" />
                      {t.mapLink}
                    </span>
                    <ArrowRight className="h-4 w-4" />
                  </Link>
                  <Link
                    to="/assistant"
                    className="flex items-center justify-between rounded-xl border border-slate-200 bg-slate-50 px-4 py-3 text-sm font-semibold text-[#0F2744] transition hover:border-sky-300 hover:bg-sky-50"
                  >
                    <span className="flex items-center gap-2.5">
                      <Bot className="h-4 w-4 text-sky-700" />
                      {t.assistantLink}
                    </span>
                    <ArrowRight className="h-4 w-4" />
                  </Link>
                </div>
              </section>
            )}
          </div>
        </div>
      )}
    </div>
  );
}
