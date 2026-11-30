import {
  getApp,
  getApps,
  initializeApp,
  type FirebaseApp,
  type FirebaseOptions,
} from "firebase/app";
import {
  CustomProvider,
  ReCaptchaEnterpriseProvider,
  initializeAppCheck,
  type AppCheck,
} from "firebase/app-check";

declare global {
  var FIREBASE_APPCHECK_DEBUG_TOKEN: boolean | string | undefined;
}

const REQUIRED_FIREBASE_ENV_KEYS = [
  "VITE_FIREBASE_API_KEY",
  "VITE_FIREBASE_PROJECT_ID",
  "VITE_FIREBASE_APP_ID",
] as const;

const REQUIRED_FIREBASE_AUTH_ENV_KEYS = [
  ...REQUIRED_FIREBASE_ENV_KEYS,
  "VITE_FIREBASE_AUTH_DOMAIN",
] as const;

const FIREBASE_AUTH_DOMAIN_PATTERN =
  /^[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?(?:\.[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?)+$/i;

let cachedAppCheckInstance: AppCheck | null = null;
let debugModeConfigured = false;
let warnedMissingProdAppCheck = false;

function readEnv(
  key: keyof ImportMetaEnv,
  env: ImportMetaEnv = import.meta.env,
): string | undefined {
  const value = env[key];
  if (typeof value !== "string") {
    return undefined;
  }
  const trimmed = value.trim();
  return trimmed.length > 0 ? trimmed : undefined;
}

function rejectUnexpectedCustomProviderCall(): Promise<never> {
  return Promise.reject(
    new Error(
      "Firebase App Check debug mode must handle token generation when no reCAPTCHA site key is configured.",
    ),
  );
}

function enableAppCheckDebugModeIfDev(env: ImportMetaEnv = import.meta.env): void {
  if (!env.DEV || typeof self === "undefined" || debugModeConfigured) {
    return;
  }

  // Must be set before the first initializeAppCheck() call so the SDK activates debug mode.
  // Supports an explicit debug token from VITE_FIREBASE_APPCHECK_DEBUG_TOKEN or defaults to true.
  const envDebugToken = readEnv("VITE_FIREBASE_APPCHECK_DEBUG_TOKEN" as keyof ImportMetaEnv, env);
  self.FIREBASE_APPCHECK_DEBUG_TOKEN = envDebugToken ?? true;
  debugModeConfigured = true;
}

export function createAppCheckProvider(
  env: ImportMetaEnv = import.meta.env,
): ReCaptchaEnterpriseProvider | CustomProvider | null {
  const recaptchaSiteKey = readEnv("VITE_FIREBASE_APPCHECK_RECAPTCHA_SITE_KEY", env);
  if (recaptchaSiteKey) {
    return new ReCaptchaEnterpriseProvider(recaptchaSiteKey);
  }

  // In local Vite development, Debug Mode intercepts getToken() before provider.getToken().
  // CustomProvider avoids injecting Google reCAPTCHA scripts with a placeholder site key.
  if (env.DEV) {
    return new CustomProvider({
      getToken: rejectUnexpectedCustomProviderCall,
    });
  }

  return null;
}

export function getFirebaseConfig(): FirebaseOptions {
  return {
    apiKey: readEnv("VITE_FIREBASE_API_KEY"),
    authDomain: readEnv("VITE_FIREBASE_AUTH_DOMAIN"),
    projectId: readEnv("VITE_FIREBASE_PROJECT_ID"),
    storageBucket: readEnv("VITE_FIREBASE_STORAGE_BUCKET"),
    messagingSenderId: readEnv("VITE_FIREBASE_MESSAGING_SENDER_ID"),
    appId: readEnv("VITE_FIREBASE_APP_ID"),
  };
}

export function getMissingFirebaseEnvKeys(): string[] {
  return REQUIRED_FIREBASE_ENV_KEYS.filter((key) => !readEnv(key));
}

export function isFirebaseConfigured(): boolean {
  return getMissingFirebaseEnvKeys().length === 0;
}

export function isValidFirebaseAuthDomain(authDomain: string | undefined): boolean {
  if (!authDomain) {
    return false;
  }
  return FIREBASE_AUTH_DOMAIN_PATTERN.test(authDomain.trim());
}

export function getMissingFirebaseAuthEnvKeys(): string[] {
  const missing: string[] = REQUIRED_FIREBASE_AUTH_ENV_KEYS.filter(
    (key) => !readEnv(key),
  );
  const authDomain = readEnv("VITE_FIREBASE_AUTH_DOMAIN");
  if (
    authDomain &&
    !isValidFirebaseAuthDomain(authDomain) &&
    !missing.includes("VITE_FIREBASE_AUTH_DOMAIN")
  ) {
    missing.push("VITE_FIREBASE_AUTH_DOMAIN");
  }
  return missing;
}

export function isFirebaseAuthConfigured(): boolean {
  return getMissingFirebaseAuthEnvKeys().length === 0;
}

/**
 * Initializes Firebase App Check once for the given FirebaseApp instance.
 * Enables the Firebase App Check Debug Provider strictly in Vite development mode.
 */
export function initializeFirebaseAppCheck(
  firebaseApp: FirebaseApp,
  env: ImportMetaEnv = import.meta.env,
): AppCheck | null {
  if (cachedAppCheckInstance) {
    return cachedAppCheckInstance;
  }

  enableAppCheckDebugModeIfDev(env);

  const provider = createAppCheckProvider(env);
  if (!provider) {
    if (!warnedMissingProdAppCheck) {
      console.warn(
        "Firebase App Check was not initialized: configure VITE_FIREBASE_APPCHECK_RECAPTCHA_SITE_KEY for production builds.",
      );
      warnedMissingProdAppCheck = true;
    }
    return null;
  }

  cachedAppCheckInstance = initializeAppCheck(firebaseApp, {
    provider,
    isTokenAutoRefreshEnabled: true,
  });

  return cachedAppCheckInstance;
}

/**
 * Returns the single shared FirebaseApp instance and ensures App Check is initialized
 * before downstream services such as Firebase AI Logic bind to it.
 */
export function getFirebaseApp(): FirebaseApp {
  const firebaseApp =
    getApps().length > 0
      ? getApp()
      : (() => {
          const missing = getMissingFirebaseEnvKeys();
          if (missing.length > 0) {
            throw new Error(
              `Missing required Firebase Vite environment variables: ${missing.join(", ")}.`,
            );
          }
          return initializeApp(getFirebaseConfig());
        })();

  initializeFirebaseAppCheck(firebaseApp);
  return firebaseApp;
}

/**
 * Eagerly initializes Firebase and App Check at app startup when env vars are present,
 * without failing non-AI routes when Firebase credentials are not configured yet.
 */
export function initializeFirebaseIfConfigured(): FirebaseApp | null {
  if (!isFirebaseConfigured()) {
    return null;
  }
  return getFirebaseApp();
}
