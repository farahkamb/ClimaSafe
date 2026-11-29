import { useCallback, useEffect, useRef, useState } from "react";

export interface UseNetworkStatusOptions {
  onReconnect?: () => void | Promise<void>;
  reconnectCooldownMs?: number;
  reconnectBannerDurationMs?: number;
}

export interface NetworkStatusState {
  isOnline: boolean;
  wasOffline: boolean;
  isReconnecting: boolean;
  lastOnlineAt: string | null;
  lastOfflineAt: string | null;
  reconnectedAt: string | null;
  clearReconnectBanner: () => void;
}

function readNavigatorOnline(): boolean {
  if (typeof navigator === "undefined") {
    return true;
  }
  return navigator.onLine !== false;
}

export function useNetworkStatus(
  options?: UseNetworkStatusOptions,
): NetworkStatusState {
  const initialOnline = readNavigatorOnline();
  const [isOnline, setIsOnline] = useState<boolean>(initialOnline);
  const [wasOffline, setWasOffline] = useState<boolean>(!initialOnline);
  const [isReconnecting, setIsReconnecting] = useState<boolean>(false);
  const [lastOnlineAt, setLastOnlineAt] = useState<string | null>(
    initialOnline ? new Date().toISOString() : null,
  );
  const [lastOfflineAt, setLastOfflineAt] = useState<string | null>(
    initialOnline ? null : new Date().toISOString(),
  );
  const [reconnectedAt, setReconnectedAt] = useState<string | null>(null);

  const isMountedRef = useRef<boolean>(true);
  const wasOfflineRef = useRef<boolean>(!initialOnline);
  const reconnectingRef = useRef<boolean>(false);
  const lastReconnectTriggerMsRef = useRef<number>(0);
  const reconnectBannerTimerRef = useRef<number | null>(null);
  const onReconnectRef = useRef(options?.onReconnect);
  onReconnectRef.current = options?.onReconnect;

  const reconnectCooldownMs = options?.reconnectCooldownMs ?? 1_500;
  const reconnectBannerDurationMs = options?.reconnectBannerDurationMs ?? 6_000;

  const clearBannerTimer = useCallback(() => {
    if (reconnectBannerTimerRef.current !== null && typeof window !== "undefined") {
      window.clearTimeout(reconnectBannerTimerRef.current);
      reconnectBannerTimerRef.current = null;
    }
  }, []);

  const clearReconnectBanner = useCallback(() => {
    clearBannerTimer();
    if (!isMountedRef.current) {
      return;
    }
    setReconnectedAt(null);
    setWasOffline(false);
    wasOfflineRef.current = false;
  }, [clearBannerTimer]);

  const scheduleBannerAutoHide = useCallback(() => {
    clearBannerTimer();
    if (reconnectBannerDurationMs <= 0 || typeof window === "undefined") {
      return;
    }
    reconnectBannerTimerRef.current = window.setTimeout(() => {
      reconnectBannerTimerRef.current = null;
      if (!isMountedRef.current || reconnectingRef.current) {
        return;
      }
      setReconnectedAt(null);
      setWasOffline(false);
      wasOfflineRef.current = false;
    }, reconnectBannerDurationMs);
  }, [clearBannerTimer, reconnectBannerDurationMs]);

  useEffect(() => {
    isMountedRef.current = true;
    if (typeof window === "undefined") {
      return;
    }

    const currentOnline = readNavigatorOnline();
    if (!currentOnline) {
      wasOfflineRef.current = true;
      setIsOnline(false);
      setWasOffline(true);
      setLastOfflineAt((prev) => prev ?? new Date().toISOString());
    }

    const handleOffline = () => {
      clearBannerTimer();
      const nowIso = new Date().toISOString();
      wasOfflineRef.current = true;
      reconnectingRef.current = false;
      if (!isMountedRef.current) return;
      setIsOnline(false);
      setWasOffline(true);
      setIsReconnecting(false);
      setReconnectedAt(null);
      setLastOfflineAt(nowIso);
    };

    const handleOnline = () => {
      const nowMs = Date.now();
      const nowIso = new Date(nowMs).toISOString();
      if (!isMountedRef.current) return;
      setIsOnline(true);
      setLastOnlineAt(nowIso);

      const shouldTriggerReconnect = wasOfflineRef.current;
      if (!shouldTriggerReconnect) {
        return;
      }

      setReconnectedAt(nowIso);
      const callback = onReconnectRef.current;

      if (
        !callback ||
        reconnectingRef.current ||
        nowMs - lastReconnectTriggerMsRef.current < reconnectCooldownMs
      ) {
        scheduleBannerAutoHide();
        return;
      }

      reconnectingRef.current = true;
      lastReconnectTriggerMsRef.current = nowMs;
      setIsReconnecting(true);
      clearBannerTimer();

      Promise.resolve()
        .then(() => callback())
        .catch(() => undefined)
        .finally(() => {
          reconnectingRef.current = false;
          if (isMountedRef.current) {
            setIsReconnecting(false);
            scheduleBannerAutoHide();
          }
        });
    };

    window.addEventListener("online", handleOnline);
    window.addEventListener("offline", handleOffline);

    return () => {
      isMountedRef.current = false;
      clearBannerTimer();
      window.removeEventListener("online", handleOnline);
      window.removeEventListener("offline", handleOffline);
    };
  }, [clearBannerTimer, reconnectCooldownMs, scheduleBannerAutoHide]);

  return {
    isOnline,
    wasOffline,
    isReconnecting,
    lastOnlineAt,
    lastOfflineAt,
    reconnectedAt,
    clearReconnectBanner,
  };
}
