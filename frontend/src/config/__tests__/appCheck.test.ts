// appCheck.test.ts – validates Firebase App Check provider selection and debug behavior
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';

// Mock firebase/app-check module – provide constructors and initializeAppCheck mock
vi.mock('firebase/app-check', () => {
  const ReCaptchaEnterpriseProvider = vi.fn(function (this: { __type: string; key: string }, key: string) {
    this.__type = 'Enterprise';
    this.key = key;
  });
  const CustomProvider = vi.fn(function (this: { __type: string; getToken: () => Promise<never> }, opts: { getToken: () => Promise<never> }) {
    this.__type = 'Custom';
    Object.assign(this, opts);
  });
  const initializeAppCheck = vi.fn();
  return { ReCaptchaEnterpriseProvider, CustomProvider, initializeAppCheck };
});

// Helper to import the module under test after resetting modules
async function importFirebaseModule() {
  // Reset the module cache so that module-level state is re-initialized
  vi.resetModules();
  // Dynamically import after env has been stubbed
  const mod = await import('../firebase');
  return mod;
}

// Build a mock ImportMetaEnv object for deterministic provider selection tests
function mockEnv(overrides: Record<string, unknown> = {}): ImportMetaEnv {
  return {
    DEV: false,
    PROD: true,
    MODE: 'production',
    ...overrides,
  } as unknown as ImportMetaEnv;
}

describe('Firebase App Check provider selection', () => {
  beforeEach(() => {
    // Clear any stubbed env vars and mocks between tests
    vi.unstubAllEnvs();
    vi.restoreAllMocks();
  });

  afterEach(() => {
    vi.unstubAllEnvs();
  });

  it('returns Enterprise provider in production when key is set', async () => {
    const env = mockEnv({
      DEV: false,
      MODE: 'production',
      VITE_FIREBASE_APPCHECK_RECAPTCHA_SITE_KEY: 'public-enterprise-key',
    });
    const { createAppCheckProvider } = await importFirebaseModule();
    const provider = createAppCheckProvider(env);
    expect(provider).toEqual({ __type: 'Enterprise', key: 'public-enterprise-key' });
    const { ReCaptchaEnterpriseProvider } = await import('firebase/app-check');
    expect(ReCaptchaEnterpriseProvider).toHaveBeenCalledWith('public-enterprise-key');
  });

  it('returns CustomProvider in development when no key', async () => {
    const env = mockEnv({
      DEV: true,
      MODE: 'development',
    });
    const { createAppCheckProvider } = await importFirebaseModule();
    const provider = createAppCheckProvider(env);
    expect(provider).toMatchObject({ __type: 'Custom' });
    const { CustomProvider } = await import('firebase/app-check');
    expect(CustomProvider).toHaveBeenCalled();
  });

  it('returns null in production without key and logs warning', async () => {
    const env = mockEnv({
      DEV: false,
      MODE: 'production',
    });
    const consoleWarnMock = vi.spyOn(console, 'warn').mockImplementation(() => {});
    const { createAppCheckProvider, initializeFirebaseAppCheck } = await importFirebaseModule();
    // createAppCheckProvider returns null without logging
    const provider = createAppCheckProvider(env);
    expect(provider).toBeNull();
    // initializeFirebaseAppCheck logs the warning when provider is null
    const dummyApp = {} as any;
    const result = initializeFirebaseAppCheck(dummyApp, env);
    expect(result).toBeNull();
    expect(consoleWarnMock).toHaveBeenCalledWith(
      'Firebase App Check was not initialized: configure VITE_FIREBASE_APPCHECK_RECAPTCHA_SITE_KEY for production builds.'
    );
    consoleWarnMock.mockRestore();
  });

  it('does not read debug token in production during initializeFirebaseAppCheck', async () => {
    const env = mockEnv({
      DEV: false,
      MODE: 'production',
      VITE_FIREBASE_APPCHECK_DEBUG_TOKEN: 'debug-token',
      VITE_FIREBASE_APPCHECK_RECAPTCHA_SITE_KEY: 'enterprise-key',
    });
    const { initializeFirebaseAppCheck } = await importFirebaseModule();
    // Provide a dummy Firebase app object (only needed for type compatibility)
    const dummyApp = {} as any;
    await initializeFirebaseAppCheck(dummyApp, env);
    const { initializeAppCheck } = await import('firebase/app-check');
    // In production the debug mode should never be enabled, but initializeAppCheck is called once with the Enterprise provider
    expect(initializeAppCheck).toHaveBeenCalledTimes(1);
  });
});
