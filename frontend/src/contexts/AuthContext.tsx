import {
  createContext,
  useCallback,
  useEffect,
  useMemo,
  useRef,
  useState,
  type ReactNode,
} from "react";
import {
  AuthServiceError,
  isFirebaseAuthReady,
  linkAnonymousWithEmailPassword,
  linkAnonymousWithGoogle,
  mapAuthError,
  registerWithEmailPassword,
  signInAsFirebaseAnonymous,
  signInWithEmailPassword,
  signInWithGoogle,
  signOutUser,
  subscribeToAuthState,
} from "../services/authService";
import type {
  AuthActionResult,
  AuthErrorInfo,
  AuthLanguage,
  AuthProviderKind,
  AuthSessionMode,
  AuthUserSummary,
  EmailPasswordCredentials,
} from "../types/auth";

export interface AuthContextValue {
  loading: boolean;
  actionPending: boolean;
  authConfigured: boolean;
  user: AuthUserSummary | null;
  mode: AuthSessionMode;
  isGuest: boolean;
  isAnonymous: boolean;
  isAuthenticated: boolean;
  providerId: AuthProviderKind;
  error: AuthErrorInfo | null;
  language: AuthLanguage;
  sessionRevision: number;
  setLanguage: (language: AuthLanguage) => void;
  clearError: () => void;
  continueAsGuest: () => void;
  signInWithEmail: (
    credentials: EmailPasswordCredentials,
  ) => Promise<AuthActionResult | null>;
  registerWithEmail: (
    credentials: EmailPasswordCredentials,
  ) => Promise<AuthActionResult | null>;
  signInWithGoogle: () => Promise<AuthActionResult | null>;
  signInAnonymously: () => Promise<AuthActionResult | null>;
  linkAnonymousWithEmail: (
    credentials: EmailPasswordCredentials,
  ) => Promise<AuthActionResult | null>;
  linkAnonymousWithGoogle: () => Promise<AuthActionResult | null>;
  signOut: () => Promise<boolean>;
}

export const AuthContext = createContext<AuthContextValue | null>(null);

interface AuthProviderProps {
  children: ReactNode;
  initialLanguage?: AuthLanguage;
}

export function AuthProvider({
  children,
  initialLanguage = "fr",
}: AuthProviderProps) {
  const authConfigured = isFirebaseAuthReady();
  const [loading, setLoading] = useState<boolean>(authConfigured);
  const [actionPending, setActionPending] = useState<boolean>(false);
  const [user, setUser] = useState<AuthUserSummary | null>(null);
  const [error, setError] = useState<AuthErrorInfo | null>(null);
  const [language, setLanguage] = useState<AuthLanguage>(initialLanguage);
  const [sessionRevision, setSessionRevision] = useState<number>(0);

  const isMountedRef = useRef<boolean>(true);
  const actionPendingRef = useRef<boolean>(false);
  const languageRef = useRef<AuthLanguage>(initialLanguage);
  const previousIdentityRef = useRef<string | null>(null);
  languageRef.current = language;

  useEffect(() => {
    isMountedRef.current = true;
    const configured = isFirebaseAuthReady();

    if (!configured) {
      setUser(null);
      setLoading(false);
      return () => {
        isMountedRef.current = false;
      };
    }

    setLoading(true);

    const unsubscribe = subscribeToAuthState(
      (nextUser) => {
        if (!isMountedRef.current) {
          return;
        }
        const nextIdentity = nextUser
          ? `${nextUser.uid}:${nextUser.isAnonymous ? "anon" : "perm"}:${nextUser.providerId}`
          : null;
        if (nextIdentity !== previousIdentityRef.current) {
          previousIdentityRef.current = nextIdentity;
          setError(null);
          setSessionRevision((prev) => prev + 1);
        }
        setUser(nextUser);
        setLoading(false);
      },
      (sdkError) => {
        if (!isMountedRef.current) {
          return;
        }
        setError(sdkError);
        setLoading(false);
      },
      languageRef.current,
    );

    return () => {
      isMountedRef.current = false;
      unsubscribe();
    };
  }, []);

  const clearError = useCallback(() => {
    setError(null);
  }, []);

  const continueAsGuest = useCallback(() => {
    setError(null);
  }, []);

  const runAuthAction = useCallback(
    async (
      task: (lang: AuthLanguage) => Promise<AuthActionResult>,
    ): Promise<AuthActionResult | null> => {
      if (actionPendingRef.current) {
        return null;
      }

      actionPendingRef.current = true;
      setActionPending(true);
      setError(null);

      try {
        const result = await task(languageRef.current);
        if (isMountedRef.current) {
          const nextIdentity = `${result.user.uid}:${result.user.isAnonymous ? "anon" : "perm"}:${result.user.providerId}`;
          if (nextIdentity !== previousIdentityRef.current) {
            previousIdentityRef.current = nextIdentity;
            setSessionRevision((prev) => prev + 1);
          }
          setUser(result.user);
          setLoading(false);
        }
        return result;
      } catch (err) {
        const mapped =
          err instanceof AuthServiceError
            ? err.toErrorInfo()
            : mapAuthError(err, languageRef.current).toErrorInfo();
        if (isMountedRef.current) {
          setError(mapped);
        }
        return null;
      } finally {
        actionPendingRef.current = false;
        if (isMountedRef.current) {
          setActionPending(false);
        }
      }
    },
    [],
  );

  const signInWithEmail = useCallback(
    (credentials: EmailPasswordCredentials) =>
      runAuthAction((lang) => signInWithEmailPassword(credentials, lang)),
    [runAuthAction],
  );

  const registerWithEmail = useCallback(
    (credentials: EmailPasswordCredentials) =>
      runAuthAction((lang) => registerWithEmailPassword(credentials, lang)),
    [runAuthAction],
  );

  const handleSignInWithGoogle = useCallback(
    () => runAuthAction((lang) => signInWithGoogle(lang)),
    [runAuthAction],
  );

  const handleSignInAnonymously = useCallback(
    () => runAuthAction((lang) => signInAsFirebaseAnonymous(lang)),
    [runAuthAction],
  );

  const handleLinkAnonymousWithEmail = useCallback(
    (credentials: EmailPasswordCredentials) =>
      runAuthAction((lang) => linkAnonymousWithEmailPassword(credentials, lang)),
    [runAuthAction],
  );

  const handleLinkAnonymousWithGoogle = useCallback(
    () => runAuthAction((lang) => linkAnonymousWithGoogle(lang)),
    [runAuthAction],
  );

  const signOut = useCallback(async (): Promise<boolean> => {
    if (actionPendingRef.current) {
      return false;
    }

    actionPendingRef.current = true;
    setActionPending(true);
    setError(null);

    try {
      await signOutUser(languageRef.current);
      if (isMountedRef.current) {
        previousIdentityRef.current = null;
        setUser(null);
        setSessionRevision((prev) => prev + 1);
      }
      return true;
    } catch (err) {
      const mapped =
        err instanceof AuthServiceError
          ? err.toErrorInfo()
          : mapAuthError(err, languageRef.current).toErrorInfo();
      if (isMountedRef.current) {
        setError(mapped);
      }
      return false;
    } finally {
      actionPendingRef.current = false;
      if (isMountedRef.current) {
        setActionPending(false);
      }
    }
  }, []);

  const mode: AuthSessionMode = user
    ? user.isAnonymous
      ? "anonymous"
      : "authenticated"
    : "guest";
  const isGuest = mode === "guest";
  const isAnonymous = mode === "anonymous";
  const isAuthenticated = mode === "authenticated";
  const providerId: AuthProviderKind = user ? user.providerId : "guest";

  const value = useMemo<AuthContextValue>(
    () => ({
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
      signInWithGoogle: handleSignInWithGoogle,
      signInAnonymously: handleSignInAnonymously,
      linkAnonymousWithEmail: handleLinkAnonymousWithEmail,
      linkAnonymousWithGoogle: handleLinkAnonymousWithGoogle,
      signOut,
    }),
    [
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
      clearError,
      continueAsGuest,
      signInWithEmail,
      registerWithEmail,
      handleSignInWithGoogle,
      handleSignInAnonymously,
      handleLinkAnonymousWithEmail,
      handleLinkAnonymousWithGoogle,
      signOut,
    ],
  );

  return <AuthContext.Provider value={value}>{children}</AuthContext.Provider>;
}
