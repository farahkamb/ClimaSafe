import {
  useCallback,
  useEffect,
  useMemo,
  useRef,
  useState,
  type FormEvent,
  type KeyboardEvent,
} from "react";
import {
  AlertCircle,
  AlertTriangle,
  Bot,
  Clock,
  Eraser,
  History,
  Loader2,
  MessageSquare,
  Plus,
  RotateCcw,
  Send,
  ShieldCheck,
  X,
} from "lucide-react";
import { NetworkStatusBanner } from "../components/NetworkStatusBanner";
import {
  AssistantContextPanel,
  type CityContextLoadState,
} from "../components/assistant/AssistantContextPanel";
import {
  AssistantMessageCard,
  formatCityDisplayName,
  sanitizeUiErrorText,
  type AssistantChatMessage,
} from "../components/assistant/AssistantMessageCard";
import { resolveCity } from "../constants/cities";
import { useCityDetails } from "../hooks/useClimateData";
import { useConversationHistory } from "../hooks/useConversationHistory";
import { useAuth } from "../hooks/useAuth";
import { useUserProfile } from "../hooks/useUserProfile";
import {
  MAX_USER_PROMPT_LENGTH,
} from "../services/aiPromptGuard";
import {
  AiServiceError,
  describeCloudFailureFromError,
  describeCloudFailureFromReason,
  type CloudFailureInfo,
} from "../services/aiService";
import {
  generateHybridAssistantReply,
  getHybridAIStatus,
} from "../services/hybridAiService";
import { LocalAiError, initializeLocalModel } from "../services/localAiService";
import type { SupportedCity } from "../services/firestoreUserService";
import type {
  AssistantLanguage,
  ClimateContext,
  HybridAIStatus,
  HybridGenerationStage,
  UserProfile,
} from "../types/ai";

const SAMPLE_PROMPTS: ReadonlyArray<{
  label: string;
  prompt: string;
}> = [
  {
    label: "Évaluation des risques actuels",
    prompt:
      "Quels sont les risques climatiques actuels pour cette ville et quelles précautions concrètes recommandes-tu ?",
  },
  {
    label: "Conseils déplacements / route",
    prompt:
      "Est-il prudent de circuler aujourd'hui dans cette zone selon les mesures disponibles ?",
  },
  {
    label: "Protection cultures & famille",
    prompt:
      "Quelles mesures préventives simples appliquer aujourd'hui selon mon profil ?",
  },
];

interface AssistantNotice {
  message: string;
  code?: string;
}

function getNoticeHeading(code?: string): string {
  if (code === "aborted") {
    return "Requête annulée";
  }
  if (code === "timeout") {
    return "Délai dépassé";
  }
  if (code === "empty-prompt" || code === "prompt-too-long") {
    return "Message invalide";
  }
  return "Erreur de l'assistant";
}

function formatAssistantErrorNotice(err: unknown): AssistantNotice {
  if (err instanceof AiServiceError) {
    if (err.category === "CANCELLED" || err.code === "aborted") {
      return {
        message: "Génération annulée par l'utilisateur.",
        code: "aborted",
      };
    }
    if (err.category === "INVALID_REQUEST") {
      if (err.code === "empty-prompt") {
        return {
          message: "Veuillez saisir une question avant d'envoyer.",
          code: "empty-prompt",
        };
      }
      if (err.code === "prompt-too-long") {
        return {
          message: `Votre message dépasse la limite autorisée (${MAX_USER_PROMPT_LENGTH} caractères).`,
          code: "prompt-too-long",
        };
      }
      return {
        message: "Votre message n'a pas pu être validé. Merci de le reformuler.",
        code: err.code,
      };
    }
    if (err.category === "TIMEOUT") {
      return {
        message:
          "Le service IA a mis trop de temps à répondre. Veuillez réessayer.",
        code: "timeout",
      };
    }
    if (err.category === "NETWORK_ERROR") {
      return {
        message:
          "Connexion réseau indisponible. Vérifiez votre connexion ou réessayez.",
        code: err.code,
      };
    }
    if (err.category === "RESPONSE_BLOCKED") {
      return {
        message:
          "La réponse n'a pas pu être générée conformément aux règles de sécurité. Essayez de reformuler votre question.",
        code: err.code,
      };
    }
    if (err.category === "AUTH_ERROR") {
      return {
        message:
          "Authentification Firebase ou jeton App Check refusé par Gemini Cloud. Vérifiez l'enregistrement du debug token (dev) ou de la clé reCAPTCHA v3 (prod).",
        code: err.code,
      };
    }
    if (err.category === "SERVER_ERROR") {
      return {
        message:
          "Gemini Cloud est temporairement indisponible. ClimaSafe continue de fonctionner avec son assistant local.",
        code: err.code || "503",
      };
    }
    return {
      message:
        "Le service IA cloud est momentanément indisponible. Vous pouvez réessayer ou poursuivre hors ligne.",
      code: err.code,
    };
  }

  if (err instanceof Error) {
    const cleaned = sanitizeUiErrorText(err.message);
    return {
      message:
        cleaned ||
        "Une erreur inattendue est survenue lors du traitement de votre demande.",
    };
  }

  return {
    message:
      "Une erreur inattendue est survenue lors du traitement de votre demande.",
  };
}

function formatLocalInitErrorMessage(error: unknown): string {
  if (error instanceof LocalAiError) {
    switch (error.code) {
      case "local-api-missing":
        return "L'API locale Gemini Nano n'est pas prise en charge par ce navigateur.";
      case "local-unavailable":
        return "Gemini Nano local n'est pas disponible pour le français sur cet appareil.";
      case "local-aborted":
        return "Initialisation du modèle local annulée.";
      default:
        return "Impossible d'initialiser le modèle local Gemini Nano sur ce navigateur.";
    }
  }
  return "Impossible d'initialiser le modèle local Gemini Nano sur ce navigateur.";
}

function getInitialCitySlug(): string {
  if (typeof window !== "undefined") {
    const requestedCity = new URLSearchParams(window.location.search).get(
      "city",
    );
    if (requestedCity) {
      const resolved = resolveCity(requestedCity);
      if (resolved) {
        return resolved.slug;
      }
    }
  }
  return "rabat";
}

function createMessageId(): string {
  if (typeof crypto !== "undefined" && typeof crypto.randomUUID === "function") {
    return crypto.randomUUID();
  }
  return `${Date.now()}-${Math.random().toString(36).slice(2, 8)}`;
}

// ─── Conversation History Sidebar ─────────────────────────────────────────────

interface ConversationSidebarProps {
  conversations: ReturnType<typeof useConversationHistory>["conversations"];
  activeConversationId: string | null;
  loading: boolean;
  hasMore: boolean;
  syncLabel: ReturnType<typeof useConversationHistory>["syncLabel"];
  onOpen: (id: string) => void;
  onNew: () => void;
  onLoadMore: () => void;
}

function ConversationSidebar({
  conversations,
  activeConversationId,
  loading,
  hasMore,
  syncLabel,
  onOpen,
  onNew,
  onLoadMore,
}: ConversationSidebarProps) {
  return (
    <aside className="rounded-2xl border border-slate-200 bg-white shadow-xs">
      <div className="flex items-center justify-between border-b border-slate-100 px-4 py-3">
        <div className="flex items-center gap-2">
          <History className="h-4 w-4 text-sky-700" />
          <span className="text-sm font-bold text-[#0F2744]">Historique</span>
          {/* Sync indicator */}
          <span
            className={`rounded-full px-1.5 py-0.5 text-xs font-medium ${
              syncLabel === "synced"
                ? "bg-emerald-50 text-emerald-700"
                : syncLabel === "local"
                  ? "bg-slate-100 text-slate-500"
                  : syncLabel === "disabled"
                    ? "bg-slate-100 text-slate-400"
                    : "bg-red-50 text-red-700"
            }`}
            title={
              syncLabel === "synced"
                ? "Synchronisé"
                : syncLabel === "local"
                  ? "Local uniquement (invité)"
                  : syncLabel === "disabled"
                    ? "Synchronisation désactivée"
                    : "Erreur de synchronisation"
            }
          >
            {syncLabel === "synced" ? "✓" : syncLabel === "local" ? "local" : syncLabel}
          </span>
        </div>
        <button
          type="button"
          onClick={onNew}
          title="Nouvelle conversation"
          className="inline-flex items-center gap-1.5 rounded-xl border border-slate-200 bg-slate-50 px-2.5 py-1 text-xs font-semibold text-[#0F2744] hover:bg-slate-100"
        >
          <Plus className="h-3.5 w-3.5" />
          Nouvelle
        </button>
      </div>

      {loading && conversations.length === 0 ? (
        <div className="flex items-center gap-2 px-4 py-6 text-xs text-slate-500">
          <Loader2 className="h-3.5 w-3.5 animate-spin" />
          Chargement...
        </div>
      ) : conversations.length === 0 ? (
        <div className="px-4 py-6 text-center text-xs text-slate-400">
          <MessageSquare className="mx-auto h-6 w-6 opacity-30" />
          <p className="mt-2">Aucune conversation enregistrée.</p>
        </div>
      ) : (
        <ul className="max-h-80 overflow-y-auto divide-y divide-slate-50">
          {conversations.map((conv) => (
            <li key={conv.id}>
              <button
                type="button"
                onClick={() => onOpen(conv.id)}
                className={`w-full px-4 py-3 text-left hover:bg-sky-50 transition ${
                  activeConversationId === conv.id
                    ? "bg-sky-50 border-l-2 border-sky-500"
                    : ""
                }`}
              >
                <p className="text-xs font-semibold text-[#0F2744] truncate">
                  {conv.title}
                </p>
                <p className="mt-0.5 text-xs text-slate-400">
                  {conv.citySlug ?? "—"} ·{" "}
                  {new Date(conv.updatedAt).toLocaleDateString("fr-FR", {
                    day: "numeric",
                    month: "short",
                  })}
                </p>
              </button>
            </li>
          ))}
        </ul>
      )}

      {hasMore && (
        <div className="border-t border-slate-100 px-4 py-2">
          <button
            type="button"
            onClick={onLoadMore}
            disabled={loading}
            className="w-full rounded-xl border border-slate-200 bg-slate-50 py-1.5 text-xs font-semibold text-slate-600 hover:bg-slate-100 disabled:opacity-60"
          >
            {loading ? (
              <Loader2 className="mx-auto h-3.5 w-3.5 animate-spin" />
            ) : (
              "Charger plus"
            )}
          </button>
        </div>
      )}
    </aside>
  );
}

// ─── AssistantPage ────────────────────────────────────────────────────────────

export interface AssistantPageProps {
  language?: AssistantLanguage;
}

export function AssistantPage({ language: propLanguage }: AssistantPageProps = {}) {
  const { isGuest } = useAuth();
  const { profile: userProfile } = useUserProfile();

  const [language, setLanguage] = useState<AssistantLanguage>(
    propLanguage ?? userProfile?.preferredLanguage ?? "fr",
  );

  useEffect(() => {
    if (propLanguage) {
      setLanguage(propLanguage);
    }
  }, [propLanguage]);

  const [selectedCitySlug, setSelectedCitySlug] = useState<string>(
    getInitialCitySlug,
  );
  const [profile, setProfile] = useState<UserProfile>(
    userProfile?.defaultProfile ?? "traveler",
  );
  const [prompt, setPrompt] = useState<string>("");
  const [messages, setMessages] = useState<AssistantChatMessage[]>([]);
  const [loading, setLoading] = useState<boolean>(false);
  const [elapsedMs, setElapsedMs] = useState<number>(0);
  const [notice, setNotice] = useState<AssistantNotice | null>(null);
  const [showHistory, setShowHistory] = useState(false);

  const [hybridStatus, setHybridStatus] = useState<HybridAIStatus | null>(null);
  const [isInitializingLocal, setIsInitializingLocal] = useState<boolean>(false);
  const [localDownloadProgress, setLocalDownloadProgress] = useState<
    number | null
  >(null);
  const [localInitError, setLocalInitError] = useState<string | null>(null);
  const [cloudFailure, setCloudFailure] = useState<CloudFailureInfo | null>(null);
  const [generationStage, setGenerationStage] = useState<HybridGenerationStage>("cloud");

  const isMountedRef = useRef<boolean>(true);
  const isSubmittingRef = useRef<boolean>(false);
  const abortControllerRef = useRef<AbortController | null>(null);
  const localInitAbortRef = useRef<AbortController | null>(null);

  // Conversation history hook
  const citySlugForHistory = (
    selectedCitySlug && [
      "rabat","casablanca","marrakech","fes","tangier","agadir","ifrane","oujda","errachidia","laayoune"
    ].includes(selectedCitySlug)
      ? selectedCitySlug
      : null
  ) as SupportedCity | null;

  const {
    activeConversationId,
    messages: historyMessages,
    conversations,
    loadingConversations,
    loadingMessages,
    syncLabel,
    startNewConversation: histStartNew,
    openConversation,
    saveUserMessage,
    saveAssistantMessage,
    getSanitizedHistory,
    loadMoreConversations,
    hasMoreConversations,
  } = useConversationHistory({
    citySlug: citySlugForHistory,
    profile,
    language,
    syncEnabled: userProfile?.syncEnabled ?? true,
  });

  const selectedCity = useMemo(
    () => (selectedCitySlug ? resolveCity(selectedCitySlug) : undefined),
    [selectedCitySlug],
  );

  const {
    weather,
    risk,
    loading: cityLoading,
    error: cityError,
    origin: cityOrigin,
    cachedAt: cityCachedAt,
    lastRefreshedAt: cityLastRefreshedAt,
    isStale: cityIsStale,
    isOnline,
    isReconnecting,
    reconnectedAt,
    refresh: refreshCity,
  } = useCityDetails(selectedCity ? selectedCity.slug : "");

  const hasMatchingCityPayloads = Boolean(
    selectedCity &&
      (weather || risk) &&
      (!weather || weather.city.slug === selectedCity.slug) &&
      (!risk || risk.city.slug === selectedCity.slug),
  );

  const cityState: CityContextLoadState = useMemo(() => {
    if (!selectedCity) {
      return "unavailable";
    }
    if (cityLoading) {
      return "loading";
    }
    if (cityError) {
      return "error";
    }
    if (hasMatchingCityPayloads) {
      return "success";
    }
    return "unavailable";
  }, [selectedCity, cityLoading, cityError, hasMatchingCityPayloads]);

  const activeClimateContext: ClimateContext | null = useMemo(() => {
    if (!selectedCity) {
      return null;
    }
    if (cityState !== "success" || (!weather && !risk)) {
      return {
        city: selectedCity,
        weather: null,
        riskAssessment: null,
        dataOrigin: "unavailable",
      };
    }
    return {
      city: selectedCity,
      weather,
      riskAssessment: risk,
      assessedAt: risk?.assessed_at ?? null,
      retrievedAt:
        weather?.retrieved_at ?? cityCachedAt ?? risk?.assessed_at ?? null,
      isStale: cityIsStale,
      dataOrigin: cityOrigin,
      cachedAt: cityCachedAt,
      lastRefreshedAt: cityLastRefreshedAt,
    };
  }, [
    selectedCity,
    cityState,
    weather,
    risk,
    cityIsStale,
    cityOrigin,
    cityCachedAt,
    cityLastRefreshedAt,
  ]);

  const refreshHybridStatus = useCallback(async () => {
    try {
      const status = await getHybridAIStatus(language);
      if (isMountedRef.current) {
        setHybridStatus(status);
      }
    } catch {
      // Keep status resilient if environment check fails.
    }
  }, [language]);

  useEffect(() => {
    isMountedRef.current = true;
    void refreshHybridStatus();

    const handleNetworkChange = () => {
      void refreshHybridStatus();
    };
    window.addEventListener("online", handleNetworkChange);
    window.addEventListener("offline", handleNetworkChange);

    return () => {
      isMountedRef.current = false;
      window.removeEventListener("online", handleNetworkChange);
      window.removeEventListener("offline", handleNetworkChange);
      abortControllerRef.current?.abort();
      abortControllerRef.current = null;
      localInitAbortRef.current?.abort();
      localInitAbortRef.current = null;
    };
  }, [refreshHybridStatus]);

  useEffect(() => {
    if (!loading) {
      return;
    }

    const startedAt = performance.now();
    setElapsedMs(0);

    const intervalId = window.setInterval(() => {
      setElapsedMs(Math.max(0, Math.round(performance.now() - startedAt)));
    }, 100);

    return () => {
      window.clearInterval(intervalId);
    };
  }, [loading]);

  // Sync profile default from user preferences
  useEffect(() => {
    if (userProfile?.defaultProfile) {
      setProfile(userProfile.defaultProfile);
    }
  }, [userProfile?.defaultProfile]);

  // Sync city default from user preferences (only on first load)
  const hasAppliedDefaultCity = useRef(false);
  useEffect(() => {
    if (!hasAppliedDefaultCity.current && userProfile?.defaultCitySlug) {
      hasAppliedDefaultCity.current = true;
      setSelectedCitySlug(userProfile.defaultCitySlug);
    }
  }, [userProfile?.defaultCitySlug]);

  function handleSelectCity(rawValue: string) {
    if (!rawValue) {
      setSelectedCitySlug("");
      return;
    }
    const resolved = resolveCity(rawValue);
    setSelectedCitySlug(resolved ? resolved.slug : "");
  }

  async function handleInitializeLocal() {
    if (isInitializingLocal || loading) {
      return;
    }

    const initController = new AbortController();
    localInitAbortRef.current = initController;
    setIsInitializingLocal(true);
    setLocalDownloadProgress(0);
    setLocalInitError(null);

    try {
      await initializeLocalModel({
        language,
        signal: initController.signal,
        onDownloadProgress: (progress) => {
          if (isMountedRef.current) {
            setLocalDownloadProgress(progress);
          }
        },
      });
      await refreshHybridStatus();
    } catch (error: unknown) {
      if (!isMountedRef.current) {
        return;
      }
      setLocalInitError(formatLocalInitErrorMessage(error));
      await refreshHybridStatus();
    } finally {
      if (localInitAbortRef.current === initController) {
        localInitAbortRef.current = null;
      }
      if (isMountedRef.current) {
        setIsInitializingLocal(false);
        setLocalDownloadProgress(null);
      }
    }
  }

  async function submitPrompt(rawInput: string) {
    if (isSubmittingRef.current || loading) {
      return;
    }

    const sanitizedLength = rawInput
      .replace(/[\u0000-\u0008\u000B\u000C\u000E-\u001F\u007F]/g, "")
      .trim().length;
    const trimmed = rawInput.trim();

    if (!trimmed || sanitizedLength === 0) {
      setNotice({
        message: "Veuillez saisir une question avant d'envoyer.",
        code: "empty-prompt",
      });
      return;
    }

    if (sanitizedLength > MAX_USER_PROMPT_LENGTH) {
      setNotice({
        message: `Votre message dépasse la limite autorisée (${MAX_USER_PROMPT_LENGTH} caractères).`,
        code: "prompt-too-long",
      });
      return;
    }

    const controller = new AbortController();
    abortControllerRef.current = controller;
    isSubmittingRef.current = true;

    // CRITICAL: Always use getSanitizedHistory() — this runs all restored messages
    // through sanitizeConversationHistory() to prevent prompt injection.
    const controlledHistory = getSanitizedHistory();
    const activeCityName = selectedCity
      ? formatCityDisplayName(selectedCity)
      : null;

    const userMsgId = createMessageId();
    const userMessage: AssistantChatMessage = {
      id: userMsgId,
      role: "user",
      text: trimmed,
      createdAt: new Date().toISOString(),
      profile,
      cityName: activeCityName,
    };

    setMessages((prev) => [...prev, userMessage]);
    setPrompt("");
    setLoading(true);
    setNotice(null);
    setGenerationStage(
      hybridStatus?.cloudEligible
        ? "cloud"
        : hybridStatus?.localStatus?.ready
          ? "local"
          : "deterministic",
    );

    // Save user message to history (async, non-blocking)
    void saveUserMessage({
      messageId: userMsgId,
      content: trimmed,
      citySlug: citySlugForHistory,
      profile,
      language,
    });

    try {
      const reply = await generateHybridAssistantReply({
        prompt: trimmed,
        history: controlledHistory,
        profile,
        language,
        climateContext: activeClimateContext,
        signal: controller.signal,
        onStageChange: (stage) => {
          if (isMountedRef.current) {
            setGenerationStage(stage);
          }
        },
      });

      if (!isMountedRef.current) {
        return;
      }

      const assistantMsgId = createMessageId();
      const assistantMessage: AssistantChatMessage = {
        id: assistantMsgId,
        role: "assistant",
        text: reply.text,
        createdAt: reply.respondedAt,
        profile: reply.profile,
        cityName: reply.city
          ? formatCityDisplayName(reply.city)
          : activeCityName,
        response: reply,
      };

      setMessages((prev) => [...prev, assistantMessage]);
      if (reply.inferenceSource === "cloud") {
        setCloudFailure(null);
      } else if (reply.isFallback) {
        setCloudFailure(describeCloudFailureFromReason(reply.fallbackReason));
      } else {
        setCloudFailure(null);
      }
      void refreshHybridStatus();

      // Save assistant reply to history (async, non-blocking)
      void saveAssistantMessage({
        messageId: assistantMsgId,
        content: reply.text,
        citySlug: citySlugForHistory,
        profile: reply.profile,
        language: reply.language,
        inferenceSource: reply.inferenceSource,
        model: reply.model,
        climateDataOrigin: reply.climateDataOrigin,
        assessedAt: reply.assessedAt ?? undefined,
        isFallback: reply.isFallback,
        warnings: reply.warnings,
        riskSnapshot: reply.riskSnapshot ?? undefined,
      });
    } catch (err: unknown) {
      if (!isMountedRef.current) {
        return;
      }
      if (err instanceof AiServiceError) {
        const failure = describeCloudFailureFromError(err);
        if (failure) {
          setCloudFailure(failure);
        }
      }
      setNotice(formatAssistantErrorNotice(err));
    } finally {
      if (abortControllerRef.current === controller) {
        abortControllerRef.current = null;
      }
      isSubmittingRef.current = false;
      if (isMountedRef.current) {
        setLoading(false);
      }
    }
  }

  function handleSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    void submitPrompt(prompt);
  }

  function handleKeyDown(event: KeyboardEvent<HTMLTextAreaElement>) {
    if (event.key === "Enter" && !event.shiftKey) {
      event.preventDefault();
      void submitPrompt(prompt);
    }
  }

  function handleCancel() {
    abortControllerRef.current?.abort();
  }

  function handleClearHistory() {
    if (isSubmittingRef.current || loading) {
      return;
    }
    setMessages([]);
    setNotice(null);
  }

  function handleNewConversation() {
    if (isSubmittingRef.current || loading) {
      return;
    }
    histStartNew();
    setMessages([]);
    setPrompt("");
    setNotice(null);
  }

  async function handleOpenConversation(conversationId: string) {
    setMessages([]); // Clear local messages first
    await openConversation(conversationId);
    // After loading, populate local messages from history
    // historyMessages will be updated by the hook
    setShowHistory(false);
  }

  // Keep local messages in sync with loaded history messages (when reopening)
  useEffect(() => {
    if (historyMessages.length > 0 && messages.length === 0) {
      // Convert stored messages to AssistantChatMessage format
      const converted: AssistantChatMessage[] = historyMessages.map((msg) => ({
        id: msg.id,
        role: msg.role,
        text: msg.content,
        createdAt: msg.createdAt,
        profile: msg.profile,
        cityName: msg.citySlug ? resolveCity(msg.citySlug)?.name ?? null : null,
        response: msg.role === "assistant" && msg.inferenceSource
          ? {
              text: msg.content,
              inferenceSource: msg.inferenceSource,
              model: msg.model ?? "unknown",
              city: msg.citySlug ? resolveCity(msg.citySlug) ?? null : null,
              profile: msg.profile,
              language: msg.language,
              assessedAt: msg.assessedAt ?? null,
              dataAge: null,
              climateDataOrigin: msg.climateDataOrigin,
              isFallback: msg.isFallback ?? false,
              warnings: msg.warnings ?? [],
              respondedAt: msg.createdAt,
              latencyMs: 0,
              riskSnapshot: msg.riskSnapshot ?? null,
            }
          : undefined,
      }));
      setMessages(converted);
    }
  }, [historyMessages]);

  const isCancelledNotice = notice?.code === "aborted";
  const promptLength = prompt
    .replace(/[\u0000-\u0008\u000B\u000C\u000E-\u001F\u007F]/g, "")
    .trim().length;
  const isPromptEmpty = promptLength === 0;
  const isPromptTooLong = promptLength > MAX_USER_PROMPT_LENGTH;

  return (
    <div className="mx-auto max-w-5xl space-y-5">
      {/* Header & Safety Rule */}
      <section className="rounded-2xl border border-slate-200 bg-white p-5 shadow-xs">
        <div className="flex flex-wrap items-start justify-between gap-4">
          <div className="flex items-center gap-3.5">
            <div className="flex h-11 w-11 shrink-0 items-center justify-center rounded-2xl bg-[#0F2744] text-sky-300">
              <Bot className="h-6 w-6" />
            </div>
            <div>
              <h2 className="text-lg font-bold text-[#0F2744]">
                Assistant Climatique Hybrid AI
              </h2>
              <p className="text-xs text-slate-500">
                Orchestration intelligente : Gemini Cloud → Gemini Nano local →
                Secours déterministe hors ligne
              </p>
            </div>
          </div>

          <div className="flex flex-wrap items-center gap-2">
            {/* History toggle — only for Firebase users */}
            {!isGuest && (
              <button
                type="button"
                onClick={() => setShowHistory((v) => !v)}
                className={`inline-flex items-center gap-1.5 rounded-xl border px-3 py-1.5 text-xs font-semibold transition ${
                  showHistory
                    ? "border-sky-300 bg-sky-50 text-sky-900"
                    : "border-slate-200 bg-white text-slate-700 hover:bg-slate-50"
                }`}
              >
                <History className="h-3.5 w-3.5" />
                Historique
                {loadingConversations && (
                  <Loader2 className="h-3 w-3 animate-spin" />
                )}
              </button>
            )}

            <button
              type="button"
              onClick={handleClearHistory}
              disabled={loading || (messages.length === 0 && !notice)}
              className="inline-flex items-center gap-1.5 rounded-xl border border-slate-200 bg-white px-3 py-1.5 text-xs font-semibold text-slate-700 hover:bg-slate-50 disabled:cursor-not-allowed disabled:opacity-50"
            >
              <Eraser className="h-3.5 w-3.5" />
              Effacer l'historique
            </button>

            <button
              type="button"
              onClick={handleNewConversation}
              disabled={loading || (messages.length === 0 && !prompt && !notice)}
              className="inline-flex items-center gap-1.5 rounded-xl border border-slate-200 bg-slate-50 px-3 py-1.5 text-xs font-semibold text-[#0F2744] hover:bg-slate-100 disabled:cursor-not-allowed disabled:opacity-50"
            >
              <RotateCcw className="h-3.5 w-3.5" />
              Nouvelle conversation
            </button>

            {/* Language Switcher */}
            <div className="inline-flex rounded-xl border border-slate-200 bg-slate-50 p-0.5 text-xs font-semibold">
              <button
                type="button"
                onClick={() => setLanguage("fr")}
                className={`rounded-lg px-2.5 py-1 transition ${
                  language === "fr"
                    ? "bg-[#0F2744] text-white shadow-xs"
                    : "text-slate-600 hover:text-slate-900"
                }`}
              >
                FR
              </button>
              <button
                type="button"
                onClick={() => setLanguage("en")}
                className={`rounded-lg px-2.5 py-1 transition ${
                  language === "en"
                    ? "bg-[#0F2744] text-white shadow-xs"
                    : "text-slate-600 hover:text-slate-900"
                }`}
              >
                EN
              </button>
            </div>
          </div>
        </div>

        <div className="mt-4 flex items-start gap-2.5 rounded-xl border border-sky-200 bg-sky-50/70 p-3.5 text-xs text-sky-900">
          <ShieldCheck className="mt-0.5 h-4 w-4 shrink-0 text-sky-700" />
          <p>
            <strong>Garantie sécurité :</strong> Le Risk Engine Python calcule
            exclusivement les niveaux de risque à partir des mesures réelles.
            L'assistant explique ces évaluations selon votre profil sans jamais
            les modifier ni prédire de séismes. Seuils expérimentaux uniquement
            (pas une alerte officielle).
          </p>
        </div>
      </section>

      {/* Network & Cache Status Banner */}
      <NetworkStatusBanner
        isOnline={isOnline}
        isReconnecting={isReconnecting}
        reconnectedAt={reconnectedAt}
        origin={selectedCity ? cityOrigin : "unavailable"}
        referenceTimestamp={
          risk?.assessed_at ?? weather?.retrieved_at ?? cityCachedAt ?? null
        }
        lastRefreshedAt={cityLastRefreshedAt ?? cityCachedAt}
        isLoading={cityLoading}
        onRefresh={selectedCity ? refreshCity : undefined}
        language={language}
        compact
      />

      {/* Two-column layout when history is shown */}
      <div className={showHistory && !isGuest ? "grid grid-cols-1 gap-5 lg:grid-cols-12" : ""}>
        {/* Conversation History Sidebar */}
        {showHistory && !isGuest && (
          <div className="lg:col-span-4">
            <ConversationSidebar
              conversations={conversations}
              activeConversationId={activeConversationId}
              loading={loadingConversations || loadingMessages}
              hasMore={hasMoreConversations}
              syncLabel={syncLabel}
              onOpen={(id) => void handleOpenConversation(id)}
              onNew={handleNewConversation}
              onLoadMore={() => void loadMoreConversations()}
            />
          </div>
        )}

        {/* Main chat area */}
        <div className={`space-y-5 ${showHistory && !isGuest ? "lg:col-span-8" : ""}`}>
          {/* City, Profile, Weather Context & Local AI Initialization */}
          <AssistantContextPanel
            selectedCitySlug={selectedCitySlug}
            selectedCity={selectedCity}
            cityState={cityState}
            cityOrigin={cityOrigin}
            cityCachedAt={cityCachedAt}
            cityIsStale={cityIsStale}
            weather={weather}
            risk={risk}
            cityError={cityError}
            onSelectCity={handleSelectCity}
            onRefreshCity={refreshCity}
            profile={profile}
            onSelectProfile={setProfile}
            hybridStatus={hybridStatus}
            isInitializingLocal={isInitializingLocal}
            localDownloadProgress={localDownloadProgress}
            localInitError={localInitError}
            cloudFailure={cloudFailure}
            onInitializeLocal={handleInitializeLocal}
            disabled={loading}
            language={language}
          />

          {/* Gemini Cloud Fallback Banner */}
          {cloudFailure && (
            <div
              role="status"
              aria-live="polite"
              className="flex items-start gap-3 rounded-2xl border border-amber-200 bg-amber-50/90 p-4 text-xs text-amber-900 shadow-xs"
            >
              <AlertTriangle className="mt-0.5 h-5 w-5 shrink-0 text-amber-600" />
              <div className="space-y-1">
                <h3 className="font-bold text-sm text-amber-950">
                  {language === "fr"
                    ? "Gemini Cloud est temporairement indisponible. ClimaSafe continue avec son mode de secours."
                    : "Gemini Cloud is temporarily unavailable. ClimaSafe is continuing in fallback mode."}
                </h3>
                <p className="text-amber-800">
                  {cloudFailure.panelMessage} {cloudFailure.panelHint}
                </p>
                {hybridStatus?.localStatus?.ready && !isInitializingLocal ? (
                  <p className="text-amber-700 font-medium">
                    {language === "fr"
                      ? "Le modèle local Gemini Nano prend le relais sur votre appareil."
                      : "The local Gemini Nano model is taking over on your device."}
                  </p>
                ) : (
                  <p className="text-amber-700 font-medium">
                    {language === "fr"
                      ? "L'assistant fonctionne en mode déterministe sécurisé (sans IA locale)."
                      : "The assistant is operating in secure deterministic mode (without local AI)."}
                  </p>
                )}
              </div>
            </div>
          )}

          {/* Conversation History Stream */}
          <section
            aria-label={language === "fr" ? "Historique de la conversation" : "Conversation history"}
            className="space-y-4 rounded-2xl border border-slate-200 bg-slate-50/60 p-5 shadow-xs"
          >
            {loadingMessages ? (
              <div className="flex items-center gap-2 py-6 text-xs text-slate-500">
                <Loader2 className="h-4 w-4 animate-spin" />
                {language === "fr" ? "Chargement des messages..." : "Loading messages..."}
              </div>
            ) : messages.length === 0 ? (
              <div className="rounded-xl border border-dashed border-slate-300 bg-white px-5 py-8 text-center">
                <Bot className="mx-auto h-8 w-8 text-[#0F2744]" />
                <h3 className="mt-2.5 text-sm font-bold text-[#0F2744]">
                  {language === "fr"
                    ? "Démarrez une conversation climatique contextualisée"
                    : "Start a contextualized climate conversation"}
                </h3>
                <p className="mx-auto mt-1 max-w-lg text-xs text-slate-500">
                  {language === "fr"
                    ? "Sélectionnez une ville marocaine et votre profil ci-dessus, puis posez une question ou choisissez une suggestion ci-dessous."
                    : "Select a Moroccan city and your profile above, then ask a question or choose a suggestion below."}
                </p>
              </div>
            ) : (
              <div className="space-y-4" role="log" aria-live="polite">
                {messages.map((msg) => (
                  <AssistantMessageCard key={msg.id} message={msg} language={language} />
                ))}
              </div>
            )}

            {loading && (
              <div
                role="status"
                aria-live="polite"
                className="flex flex-wrap items-center justify-between gap-3 rounded-2xl border border-slate-200 bg-white p-4 shadow-xs"
              >
                <div className="flex items-center gap-3">
                  <Loader2 className="h-5 w-5 shrink-0 animate-spin text-[#0F2744]" />
                  <div>
                    <p className="text-sm font-medium text-slate-800">
                      {generationStage === "cloud"
                        ? "Gemini Cloud en cours de génération..."
                        : generationStage === "local"
                          ? "Gemini Nano en cours de génération..."
                          : "Génération du secours déterministe..."}
                    </p>
                    <p className="mt-0.5 flex items-center gap-1.5 text-xs text-slate-500">
                      <Clock className="h-3.5 w-3.5" />
                      <span>Temps écoulé : {(elapsedMs / 1000).toFixed(1)} s</span>
                    </p>
                  </div>
                </div>

                <button
                  type="button"
                  onClick={handleCancel}
                  className="inline-flex items-center gap-1.5 rounded-xl border border-red-200 bg-red-50 px-3.5 py-2 text-xs font-semibold text-red-700 hover:bg-red-100"
                >
                  <X className="h-3.5 w-3.5" />
                  Annuler
                </button>
              </div>
            )}

            {!loading && notice && (
              <div
                role={isCancelledNotice ? "status" : "alert"}
                aria-live={isCancelledNotice ? "polite" : "assertive"}
                className={`flex items-start gap-3 rounded-2xl border p-4 text-sm ${
                  isCancelledNotice
                    ? "border-amber-200 bg-amber-50 text-amber-900"
                    : "border-red-200 bg-red-50 text-red-800"
                }`}
              >
                {isCancelledNotice ? (
                  <AlertTriangle className="mt-0.5 h-5 w-5 shrink-0 text-amber-600" />
                ) : (
                  <AlertCircle className="mt-0.5 h-5 w-5 shrink-0 text-red-600" />
                )}
                <div>
                  <h3 className="font-bold">{getNoticeHeading(notice.code)}</h3>
                  <p className="mt-1 text-xs">{notice.message}</p>
                </div>
              </div>
            )}
          </section>

          {/* Suggestions & Message Input Composer */}
          <section className="rounded-2xl border border-slate-200 bg-white p-5 shadow-xs">
            <div className="mb-3">
              <span className="text-xs font-semibold tracking-wider text-slate-500 uppercase">
                Questions suggérées
              </span>
              <div className="mt-2 flex flex-wrap gap-2">
                {SAMPLE_PROMPTS.map((item) => (
                  <button
                    key={item.label}
                    type="button"
                    disabled={loading}
                    onClick={() => {
                      setPrompt(item.prompt);
                      setNotice(null);
                    }}
                    className="rounded-lg border border-slate-200 bg-slate-50 px-3 py-1.5 text-left text-xs font-medium text-slate-700 transition hover:border-sky-300 hover:bg-sky-50 disabled:opacity-50"
                  >
                    {item.label}
                  </button>
                ))}
              </div>
            </div>

            <form onSubmit={handleSubmit} aria-busy={loading} className="space-y-3">
              <div>
                <div className="flex items-center justify-between gap-2">
                  <label
                    htmlFor="assistant-prompt-input"
                    className="block text-sm font-semibold text-[#0F2744]"
                  >
                    Votre question climatique
                  </label>
                  <span
                    className={`text-xs font-medium ${
                      isPromptTooLong ? "text-red-600" : "text-slate-400"
                    }`}
                  >
                    {promptLength} / {MAX_USER_PROMPT_LENGTH}
                  </span>
                </div>

                <textarea
                  id="assistant-prompt-input"
                  rows={3}
                  value={prompt}
                  onChange={(e) => {
                    setPrompt(e.target.value);
                    if (notice?.code === "empty-prompt" || notice?.code === "prompt-too-long") {
                      setNotice(null);
                    }
                  }}
                  onKeyDown={handleKeyDown}
                  disabled={loading}
                  aria-invalid={isPromptTooLong}
                  placeholder="Posez une question sur les risques vent, pluie, chaleur ou gel pour la ville sélectionnée..."
                  className="mt-1.5 w-full rounded-xl border border-slate-200 bg-slate-50 px-4 py-3 text-sm text-slate-900 placeholder:text-slate-400 focus:border-sky-500 focus:bg-white focus:outline-none disabled:opacity-60"
                />
                {isPromptTooLong && (
                  <p role="alert" className="mt-1.5 text-xs font-medium text-red-600">
                    Votre message dépasse la limite de {MAX_USER_PROMPT_LENGTH}{" "}
                    caractères.
                  </p>
                )}
              </div>

              <div className="flex flex-wrap items-center justify-between gap-3">
                <span className="text-xs text-slate-500">
                  Entrée pour envoyer · Maj + Entrée pour une nouvelle ligne
                </span>

                <div className="flex items-center gap-2.5">
                  {loading && (
                    <button
                      type="button"
                      onClick={handleCancel}
                      className="inline-flex items-center gap-1.5 rounded-xl border border-slate-200 bg-slate-50 px-4 py-2 text-xs font-semibold text-slate-700 hover:border-red-200 hover:bg-red-50 hover:text-red-700"
                    >
                      <X className="h-4 w-4" />
                      Annuler
                    </button>
                  )}

                  <button
                    type="submit"
                    disabled={loading || isPromptEmpty || isPromptTooLong}
                    className="inline-flex items-center gap-2 rounded-xl bg-[#0F2744] px-5 py-2.5 text-sm font-semibold text-white transition hover:bg-[#163a63] disabled:cursor-not-allowed disabled:opacity-60"
                  >
                    {loading ? (
                      <>
                        <Loader2 className="h-4 w-4 animate-spin" />
                        Envoi...
                      </>
                    ) : (
                      <>
                        <Send className="h-4 w-4" />
                        Envoyer
                      </>
                    )}
                  </button>
                </div>
              </div>
            </form>
          </section>
        </div>
      </div>
    </div>
  );
}
