import { Suspense, lazy, useEffect, useRef, useState } from "react";
import { BrowserRouter, Navigate, Route, Routes } from "react-router-dom";

import { Layout } from "./components/Layout";
import { LoadingState } from "./components/StateBanner";
import { AuthProvider } from "./contexts/AuthContext";
import { useAllCitiesClimate } from "./hooks/useClimateData";
import { DashboardPage } from "./pages/DashboardPage";
import {
  type BeforeInstallPromptEvent,
  registerClimaSafePwa,
  subscribePwaInstallPrompt,
} from "./services/pwaService";

const RiskMapPage = lazy(() =>
  import("./pages/RiskMapPage").then((module) => ({
    default: module.RiskMapPage,
  })),
);
const CityDetailsPage = lazy(() =>
  import("./pages/CityDetailsPage").then((module) => ({
    default: module.CityDetailsPage,
  })),
);
const AssistantPage = lazy(() =>
  import("./pages/AssistantPage").then((module) => ({
    default: module.AssistantPage,
  })),
);
const ReportsPage = lazy(() =>
  import("./pages/ReportsPage").then((module) => ({
    default: module.ReportsPage,
  })),
);
const ProfilePage = lazy(() =>
  import("./pages/ProfilePage").then((module) => ({
    default: module.ProfilePage,
  })),
);

export function App() {
  const {
    snapshots,
    isLoadingAny,
    loadedCount,
    errorCount,
    cachedCount,
    fleetOrigin,
    oldestTimestamp,
    isOnline,
    isReconnecting,
    reconnectedAt,
    refresh,
  } = useAllCitiesClimate();

  const [pwaUpdateReady, setPwaUpdateReady] = useState(false);
  const [pwaOfflineReady, setPwaOfflineReady] = useState(false);
  const [installPromptEvent, setInstallPromptEvent] =
    useState<BeforeInstallPromptEvent | null>(null);
  const pwaUpdateFnRef = useRef<(() => Promise<void>) | null>(null);

  useEffect(() => {
    void registerClimaSafePwa({
      onNeedRefresh(triggerUpdate) {
        pwaUpdateFnRef.current = triggerUpdate;
        setPwaUpdateReady(true);
      },
      onOfflineReady() {
        setPwaOfflineReady(true);
      },
      onRegisterError() {
        // Service Worker errors must never block application rendering.
      },
    });

    const unsubscribeInstall = subscribePwaInstallPrompt((event) => {
      setInstallPromptEvent(event);
    });

    return () => {
      unsubscribeInstall();
    };
  }, []);

  const handleInstallPwa = async () => {
    if (!installPromptEvent) {
      return;
    }
    try {
      await installPromptEvent.prompt();
      await installPromptEvent.userChoice;
    } catch {
      // Ignore user cancellation or browser prompt failures.
    } finally {
      setInstallPromptEvent(null);
    }
  };

  return (
    <AuthProvider>
      <BrowserRouter>
        <Layout
          pwaUpdateReady={pwaUpdateReady}
          pwaOfflineReady={pwaOfflineReady}
          canInstallPwa={installPromptEvent !== null}
          onInstallPwa={() => {
            void handleInstallPwa();
          }}
          onDismissOfflineReady={() => setPwaOfflineReady(false)}
          onApplyPwaUpdate={() => {
            void pwaUpdateFnRef.current?.();
          }}
          onDismissPwaUpdate={() => setPwaUpdateReady(false)}
        >
          <Suspense fallback={<LoadingState message="Loading view..." />}>
            <Routes>
              <Route
                path="/"
                element={
                  <DashboardPage
                    snapshots={snapshots}
                    isLoadingAny={isLoadingAny}
                    loadedCount={loadedCount}
                    errorCount={errorCount}
                    cachedCount={cachedCount}
                    fleetOrigin={fleetOrigin}
                    oldestTimestamp={oldestTimestamp}
                    isOnline={isOnline}
                    isReconnecting={isReconnecting}
                    reconnectedAt={reconnectedAt}
                    onRefresh={refresh}
                  />
                }
              />
              <Route
                path="/map"
                element={
                  <RiskMapPage
                    snapshots={snapshots}
                    isLoadingAny={isLoadingAny}
                    loadedCount={loadedCount}
                    errorCount={errorCount}
                    cachedCount={cachedCount}
                    fleetOrigin={fleetOrigin}
                    oldestTimestamp={oldestTimestamp}
                    isOnline={isOnline}
                    isReconnecting={isReconnecting}
                    reconnectedAt={reconnectedAt}
                    onRefresh={refresh}
                  />
                }
              />
              <Route path="/cities" element={<Navigate to="/cities/rabat" replace />} />
              <Route path="/cities/:citySlug" element={<CityDetailsPage />} />
              <Route path="/assistant" element={<AssistantPage />} />
              <Route
                path="/reports"
                element={<ReportsPage />}
              />
              <Route path="/profile" element={<ProfilePage />} />
              <Route path="/login" element={<Navigate to="/profile" replace />} />
              <Route path="*" element={<Navigate to="/" replace />} />
            </Routes>
          </Suspense>
        </Layout>
      </BrowserRouter>
    </AuthProvider>
  );
}

export default App;
