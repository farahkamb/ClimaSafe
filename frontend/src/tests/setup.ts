// Global test setup for Vitest
import { vi } from 'vitest';
import 'fake-indexeddb/auto';

// Mock Service Worker for offline tests
if (typeof navigator !== 'undefined') {
  // @ts-ignore – add minimal SW API
  navigator.serviceWorker = {
    register: vi.fn(),
    addEventListener: vi.fn(),
    removeEventListener: vi.fn(),
    ready: Promise.resolve({}),
    controller: null,
  } as any;
}

if (typeof window === 'undefined') {
  // @ts-ignore – create a minimal mock window
  (global as any).window = {};
}

// Provide a placeholder LanguageModel to allow safe deletion in tests
(window as any).LanguageModel = undefined;
