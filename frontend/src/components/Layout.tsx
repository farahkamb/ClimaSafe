import { useState, type ReactNode } from "react";
import { Link, NavLink, useLocation } from "react-router-dom";
import {
  Activity,
  Bot,
  CheckCircle2,
  Download,
  FileBarChart2,
  LayoutDashboard,
  Map as MapIcon,
  MapPin,
  Menu,
  RefreshCw,
  ShieldAlert,
  UserCircle,
  WifiOff,
  X,
} from "lucide-react";
import { useOptionalAuth } from "../hooks/useAuth";
import { useBackendHealth } from "../hooks/useClimateData";
import { useNetworkStatus } from "../hooks/useNetworkStatus";

interface NavItem {
  label: string;
  to: string;
  matchPrefix?: string;
  Icon: typeof LayoutDashboard;
  placeholder?: boolean;
}

const NAV_ITEMS: NavItem[] = [
  { label: "Dashboard", to: "/", Icon: LayoutDashboard },
  { label: "Risk Map", to: "/map", Icon: MapIcon },
  {
    label: "City Details",
    to: "/cities/rabat",
    matchPrefix: "/cities",
    Icon: MapPin,
  },
  {
    label: "AI Assistant",
    to: "/assistant",
    Icon: Bot,
  },
  {
    label: "Reports",
    to: "/reports",
    Icon: FileBarChart2,
    placeholder: true,
  },
  {
    label: "Profile",
    to: "/profile",
    Icon: UserCircle,
  },
];

interface LayoutProps {
  children: ReactNode;
  pwaUpdateReady?: boolean;
  pwaOfflineReady?: boolean;
  canInstallPwa?: boolean;
  onInstallPwa?: () => void;
  onDismissOfflineReady?: () => void;
  onApplyPwaUpdate?: () => void;
  onDismissPwaUpdate?: () => void;
}

export function Layout({
  children,
  pwaUpdateReady = false,
  pwaOfflineReady = false,
  canInstallPwa = false,
  onInstallPwa,
  onDismissOfflineReady,
  onApplyPwaUpdate,
  onDismissPwaUpdate,
}: LayoutProps) {
  const [mobileMenuOpen, setMobileMenuOpen] = useState(false);
  const location = useLocation();
  const {
    health,
    loading: healthLoading,
    error: healthError,
    isOnline,
  } = useBackendHealth();
  const { isReconnecting, reconnectedAt } = useNetworkStatus();

  const currentTitle = (() => {
    if (location.pathname === "/") return "Morocco Climate Dashboard";
    if (location.pathname === "/map") return "Interactive Climate Risk Map";
    if (location.pathname.startsWith("/cities")) return "City Climate Details";
    if (location.pathname === "/assistant") return "AI Safety Assistant";
    if (location.pathname === "/reports") return "Safety Reports (Planned)";
    if (location.pathname === "/profile") return "Account & Profile";
    return "ClimaSafe";
  })();

  return (
    <div className="flex min-h-screen bg-slate-50 text-slate-900">
      {/* Desktop Sidebar */}
      <aside className="hidden w-64 shrink-0 flex-col bg-[#0B192C] text-slate-100 lg:flex">
        <SidebarContent
          pathname={location.pathname}
          onNavigate={() => setMobileMenuOpen(false)}
        />
      </aside>

      {/* Mobile Drawer */}
      {mobileMenuOpen && (
        <div className="fixed inset-0 z-50 flex lg:hidden">
          <div
            className="fixed inset-0 bg-slate-950/60"
            onClick={() => setMobileMenuOpen(false)}
          />
          <aside className="relative z-10 flex w-72 max-w-[85vw] flex-col bg-[#0B192C] text-slate-100 shadow-2xl">
            <button
              type="button"
              onClick={() => setMobileMenuOpen(false)}
              className="absolute top-4 right-4 rounded-lg p-1.5 text-slate-300 hover:bg-white/10 hover:text-white"
              aria-label="Close navigation menu"
            >
              <X className="h-5 w-5" />
            </button>
            <SidebarContent
              pathname={location.pathname}
              onNavigate={() => setMobileMenuOpen(false)}
            />
          </aside>
        </div>
      )}

      {/* Main Content Area */}
      <div className="flex min-w-0 flex-1 flex-col">
        <header className="sticky top-0 z-30 border-b border-slate-200 bg-white/95 backdrop-blur">
          <div className="mx-auto flex max-w-7xl items-center justify-between gap-4 px-4 py-3.5 sm:px-6 lg:px-8">
            <div className="flex items-center gap-3">
              <button
                type="button"
                onClick={() => setMobileMenuOpen(true)}
                className="inline-flex items-center justify-center rounded-lg border border-slate-200 p-2 text-slate-700 hover:bg-slate-100 lg:hidden"
                aria-label="Open navigation menu"
              >
                <Menu className="h-5 w-5" />
              </button>
              <div>
                <h1 className="text-lg font-bold tracking-tight text-[#0F2744] sm:text-xl">
                  {currentTitle}
                </h1>
                <p className="hidden text-xs text-slate-500 sm:block">
                  Deterministic Python risk evaluation powered by live Open-Meteo data
                </p>
              </div>
            </div>

            <div className="flex shrink-0 items-center gap-2.5">
              {canInstallPwa && onInstallPwa && (
                <button
                  type="button"
                  onClick={onInstallPwa}
                  className="inline-flex shrink-0 items-center gap-1.5 rounded-full border border-sky-200 bg-sky-50 px-3 py-1 text-xs font-semibold text-[#0F2744] transition hover:bg-sky-100"
                >
                  <Download className="h-3.5 w-3.5 text-sky-700" />
                  <span className="hidden sm:inline">Installer ClimaSafe</span>
                  <span className="sm:hidden">Installer</span>
                </button>
              )}

              <div
                className={`inline-flex shrink-0 items-center gap-2 whitespace-nowrap rounded-full border px-3 py-1 text-xs font-medium ${
                  !isOnline
                    ? "border-amber-200 bg-amber-50 text-amber-900"
                    : isReconnecting || reconnectedAt
                      ? "border-sky-200 bg-sky-50 text-sky-800"
                      : healthLoading
                        ? "border-slate-200 bg-slate-50 text-slate-600"
                        : healthError
                          ? "border-red-200 bg-red-50 text-red-700"
                          : "border-emerald-200 bg-emerald-50 text-emerald-700"
                }`}
              >
                {!isOnline ? (
                  <WifiOff className="h-3.5 w-3.5 shrink-0" />
                ) : isReconnecting ? (
                  <RefreshCw className="h-3.5 w-3.5 shrink-0 animate-spin" />
                ) : (
                  <Activity className="h-3.5 w-3.5 shrink-0" />
                )}
                <span>
                  {!isOnline
                    ? "Vous êtes hors ligne"
                    : isReconnecting
                      ? "Reconnexion..."
                      : reconnectedAt
                        ? "Connexion rétablie"
                        : healthLoading
                          ? "Checking API..."
                          : healthError
                            ? "Backend Offline"
                            : `API ${health?.status?.toUpperCase() ?? "OK"}`}
                </span>
              </div>
            </div>
          </div>

          {pwaOfflineReady && !pwaUpdateReady && (
            <div
              role="status"
              className="border-t border-emerald-200 bg-emerald-50 px-4 py-2 text-xs text-emerald-900 sm:px-6 lg:px-8"
            >
              <div className="mx-auto flex max-w-7xl flex-wrap items-center justify-between gap-2">
                <span className="inline-flex items-center gap-1.5 font-medium">
                  <CheckCircle2 className="h-3.5 w-3.5 text-emerald-700" />
                  Interface ClimaSafe prête pour l'ouverture hors ligne (PWA).
                </span>
                {onDismissOfflineReady && (
                  <button
                    type="button"
                    onClick={onDismissOfflineReady}
                    className="rounded-lg border border-emerald-200 bg-white px-2.5 py-0.5 font-semibold text-emerald-800 hover:bg-emerald-100"
                  >
                    OK
                  </button>
                )}
              </div>
            </div>
          )}

          {pwaUpdateReady && (
            <div
              role="status"
              className="border-t border-sky-200 bg-sky-50 px-4 py-2 text-xs text-sky-900 sm:px-6 lg:px-8"
            >
              <div className="mx-auto flex max-w-7xl flex-wrap items-center justify-between gap-2">
                <span className="font-medium">
                  Une mise à jour de ClimaSafe est prête (Service Worker).
                </span>
                <div className="flex items-center gap-2">
                  {onApplyPwaUpdate && (
                    <button
                      type="button"
                      onClick={onApplyPwaUpdate}
                      className="inline-flex items-center gap-1 rounded-lg bg-[#0F2744] px-3 py-1 font-semibold text-white hover:bg-[#163a63]"
                    >
                      <RefreshCw className="h-3 w-3" />
                      Mettre à jour
                    </button>
                  )}
                  {onDismissPwaUpdate && (
                    <button
                      type="button"
                      onClick={onDismissPwaUpdate}
                      className="rounded-lg border border-sky-200 bg-white px-2.5 py-1 font-semibold text-sky-800 hover:bg-sky-100"
                    >
                      Plus tard
                    </button>
                  )}
                </div>
              </div>
            </div>
          )}

          {/* Safety Prototype Notice Bar */}
          <div className="border-t border-slate-100 bg-slate-50/90 px-4 py-1.5 sm:px-6 lg:px-8">
            <div className="mx-auto flex max-w-7xl flex-wrap items-center justify-between gap-2 text-xs text-slate-600">
              <span className="inline-flex items-start gap-1.5 sm:items-center">
                <ShieldAlert className="mt-0.5 h-3.5 w-3.5 shrink-0 text-[#0F2744] sm:mt-0" />
                <span>
                  <strong>Prototype Notice:</strong> Experimental thresholds only — not
                  an official emergency alert system. Earthquake prediction is not included.
                </span>
              </span>
              <span className="font-medium text-slate-500">
                Source: Open-Meteo Forecast API
              </span>
            </div>
          </div>
        </header>

        <main className="mx-auto w-full max-w-7xl flex-1 px-4 py-6 sm:px-6 lg:px-8">
          {children}
        </main>
      </div>
    </div>
  );
}

interface SidebarContentProps {
  pathname: string;
  onNavigate: () => void;
}

function SidebarContent({ pathname, onNavigate }: SidebarContentProps) {
  const auth = useOptionalAuth();

  const accountTitle = auth?.loading
    ? "Vérification session..."
    : auth?.isAuthenticated
      ? auth.user?.displayName || auth.user?.email || "Compte connecté"
      : auth?.isAnonymous
        ? "Session anonyme Firebase"
        : "Mode invité local";

  const accountSubtitle = auth?.isAuthenticated
    ? "Session authentifiée active (accès public préservé)."
    : auth?.isAnonymous
      ? "Session temporaire convertible en compte permanent."
      : "Accès météo, Risk Engine et cache local sans compte.";

  return (
    <div className="flex h-full flex-col justify-between p-5">
      <div>
        <div className="mb-8 flex items-center gap-3 px-1">
          <div className="flex h-10 w-10 items-center justify-center rounded-xl bg-sky-500/20 text-sky-300 ring-1 ring-sky-400/30">
            <ShieldAlert className="h-5 w-5" />
          </div>
          <div>
            <div className="text-base font-bold tracking-tight text-white">
              ClimaSafe
            </div>
            <div className="text-xs text-slate-400">Morocco Climate Safety</div>
          </div>
        </div>

        <nav className="space-y-1.5" aria-label="Main navigation">
          {NAV_ITEMS.map(({ label, to, matchPrefix, Icon, placeholder }) => {
            const isMatched = matchPrefix
              ? pathname.startsWith(matchPrefix)
              : pathname === to;

            return (
              <NavLink
                key={label}
                to={to}
                onClick={onNavigate}
                className={() =>
                  `flex items-center justify-between rounded-xl px-3.5 py-2.5 text-sm font-medium transition-colors ${
                    isMatched
                      ? "bg-sky-500/20 text-white ring-1 ring-sky-400/30"
                      : "text-slate-300 hover:bg-white/5 hover:text-white"
                  }`
                }
              >
                <span className="flex items-center gap-3">
                  <Icon className="h-4 w-4 shrink-0" />
                  <span>{label}</span>
                </span>
                {placeholder && (
                  <span className="rounded-md bg-slate-800 px-1.5 py-0.5 text-[10px] font-semibold tracking-wide text-slate-400 uppercase">
                    Soon
                  </span>
                )}
              </NavLink>
            );
          })}
        </nav>
      </div>

      <Link
        to="/profile"
        onClick={onNavigate}
        className="block rounded-xl border border-white/10 bg-white/5 p-3.5 text-xs text-slate-300 transition hover:bg-white/10"
      >
        <div className="truncate font-semibold text-white">{accountTitle}</div>
        <p className="mt-1 leading-relaxed text-slate-400">{accountSubtitle}</p>
      </Link>
    </div>
  );
}
