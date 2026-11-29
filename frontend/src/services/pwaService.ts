export interface PwaUpdateCallbacks {
  onNeedRefresh?: (triggerUpdate: () => Promise<void>) => void;
  onOfflineReady?: () => void;
  onRegisterError?: (error: unknown) => void;
}

export interface PwaRegistrationHandle {
  updateServiceWorker: (reloadPage?: boolean) => Promise<void>;
}

export interface BeforeInstallPromptEvent extends Event {
  readonly platforms?: string[];
  readonly userChoice: Promise<{
    outcome: "accepted" | "dismissed";
    platform: string;
  }>;
  prompt: () => Promise<void>;
}

/**
 * Register the VitePWA Workbox Service Worker cleanly in browser environments,
 * exposing explicit update hooks while remaining a safe no-op in tests or SSR.
 */
export async function registerClimaSafePwa(
  callbacks?: PwaUpdateCallbacks,
): Promise<PwaRegistrationHandle | null> {
  if (
    typeof window === "undefined" ||
    typeof navigator === "undefined" ||
    !("serviceWorker" in navigator) ||
    import.meta.env.MODE === "test"
  ) {
    return null;
  }

  try {
    const { registerSW } = await import("virtual:pwa-register");
    let updateFn: ((reloadPage?: boolean) => Promise<void>) | null = null;

    const triggerUpdate = async () => {
      if (updateFn) {
        await updateFn(true);
      }
    };

    updateFn = registerSW({
      immediate: true,
      onNeedRefresh() {
        callbacks?.onNeedRefresh?.(triggerUpdate);
      },
      onOfflineReady() {
        callbacks?.onOfflineReady?.();
      },
      onRegisterError(error: unknown) {
        callbacks?.onRegisterError?.(error);
      },
    });

    return {
      updateServiceWorker: async (reloadPage = true) => {
        if (updateFn) {
          await updateFn(reloadPage);
        }
      },
    };
  } catch (error: unknown) {
    callbacks?.onRegisterError?.(error);
    return null;
  }
}

/**
 * Listen for browser installability prompt (`beforeinstallprompt`) without blocking rendering.
 */
export function subscribePwaInstallPrompt(
  onPromptAvailable: (event: BeforeInstallPromptEvent | null) => void,
): () => void {
  if (typeof window === "undefined") {
    return () => undefined;
  }

  const handleBeforeInstallPrompt = (event: Event) => {
    event.preventDefault();
    onPromptAvailable(event as BeforeInstallPromptEvent);
  };

  const handleAppInstalled = () => {
    onPromptAvailable(null);
  };

  window.addEventListener("beforeinstallprompt", handleBeforeInstallPrompt);
  window.addEventListener("appinstalled", handleAppInstalled);

  return () => {
    window.removeEventListener("beforeinstallprompt", handleBeforeInstallPrompt);
    window.removeEventListener("appinstalled", handleAppInstalled);
  };
}
