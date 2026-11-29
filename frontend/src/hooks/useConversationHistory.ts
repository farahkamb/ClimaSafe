/**
 * useConversationHistory.ts
 *
 * React hook for managing conversation history with Firestore.
 * - Only writes to Firestore for authenticated/anonymous Firebase users with syncEnabled.
 * - Local guest mode uses in-memory state only.
 * - Provides stable conversation and message IDs to prevent duplicates.
 * - Passes all restored history through sanitizeConversationHistory() before AI use.
 */

import {
  useCallback,
  useEffect,
  useRef,
  useState,
} from "react";
import { useAuth } from "./useAuth";
import {
  addMessage,
  createConversation,
  listConversations,
  loadMessages,
  updateConversationMetadata,
  type StoredChatMessage,
  type StoredConversation,
} from "../services/firestoreConversationService";
import { sanitizeConversationHistory } from "../services/aiPromptGuard";
import { isFirebaseConfigured } from "../config/firebase";
import type { QueryDocumentSnapshot } from "firebase/firestore";
import type { AssistantLanguage, ConversationTurn, InferenceSource, RiskSnapshot, UserProfile } from "../types/ai";
import type { DataOrigin } from "../types/climate";
import type { SupportedCity } from "../services/firestoreUserService";

// ─── Types ────────────────────────────────────────────────────────────────────

export interface UseConversationHistoryResult {
  /** Current conversation ID (null = no active conversation). */
  activeConversationId: string | null;
  /** Messages in the active conversation. */
  messages: StoredChatMessage[];
  /** All conversations in the sidebar. */
  conversations: StoredConversation[];
  /** Whether conversations are loading. */
  loadingConversations: boolean;
  /** Whether messages are loading for the active conversation. */
  loadingMessages: boolean;
  /** Sync state label for UI display. */
  syncLabel: "synced" | "local" | "disabled" | "error";
  /** Error from the last operation. */
  error: string | null;
  /** Start a brand-new conversation. */
  startNewConversation: () => void;
  /** Open an existing conversation (loads messages from Firestore). */
  openConversation: (conversationId: string) => Promise<void>;
  /** Save a user message. Returns the saved message ID. */
  saveUserMessage: (params: {
    messageId: string;
    content: string;
    citySlug: SupportedCity | null;
    profile: UserProfile;
    language: AssistantLanguage;
  }) => Promise<void>;
  /** Save an assistant reply. */
  saveAssistantMessage: (params: {
    messageId: string;
    content: string;
    citySlug: SupportedCity | null;
    profile: UserProfile;
    language: AssistantLanguage;
    inferenceSource?: InferenceSource;
    model?: string;
    climateDataOrigin?: DataOrigin;
    assessedAt?: string;
    isFallback?: boolean;
    warnings?: string[];
    riskSnapshot?: RiskSnapshot;
  }) => Promise<void>;
  /**
   * Returns sanitized conversation turns for passing to the AI.
   * Always runs through sanitizeConversationHistory() — never raw Firestore data.
   */
  getSanitizedHistory: () => Array<{ role: "user" | "assistant"; text: string }>;
  /** Load more conversations (pagination). */
  loadMoreConversations: () => Promise<void>;
  /** Whether there are more conversations to load. */
  hasMoreConversations: boolean;
}

// ─── Hook ─────────────────────────────────────────────────────────────────────

export function useConversationHistory(params: {
  citySlug: SupportedCity | null;
  profile: UserProfile;
  language: AssistantLanguage;
  syncEnabled?: boolean;
}): UseConversationHistoryResult {
  const { citySlug, profile, language, syncEnabled = true } = params;
  const { user, isGuest, sessionRevision } = useAuth();

  const [activeConversationId, setActiveConversationId] = useState<string | null>(null);
  const [messages, setMessages] = useState<StoredChatMessage[]>([]);
  const [conversations, setConversations] = useState<StoredConversation[]>([]);
  const [loadingConversations, setLoadingConversations] = useState(false);
  const [loadingMessages, setLoadingMessages] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [hasMoreConversations, setHasMoreConversations] = useState(false);
  const [lastConversationDoc, setLastConversationDoc] = useState<
    QueryDocumentSnapshot | undefined
  >(undefined);

  // Track whether we can write to Firestore
  const canSync =
    !isGuest &&
    !!user?.uid &&
    syncEnabled &&
    isFirebaseConfigured();

  const isMountedRef = useRef(true);
  // Track pending message IDs to prevent duplicates across double-renders
  const pendingMessageIdsRef = useRef<Set<string>>(new Set());

  useEffect(() => {
    isMountedRef.current = true;
    return () => {
      isMountedRef.current = false;
    };
  }, []);

  // Clear everything on sign-out or account switch
  useEffect(() => {
    setActiveConversationId(null);
    setMessages([]);
    setConversations([]);
    setError(null);
    setHasMoreConversations(false);
    setLastConversationDoc(undefined);
    pendingMessageIdsRef.current.clear();
  }, [sessionRevision]);

  // Load conversations list when user signs in
  useEffect(() => {
    if (!canSync || !user?.uid) return;

    const uid = user.uid;
    setLoadingConversations(true);
    setError(null);

    listConversations(uid)
      .then(({ conversations: convs, lastDoc }) => {
        if (!isMountedRef.current) return;
        setConversations(convs);
        setHasMoreConversations(!!lastDoc);
        setLastConversationDoc(lastDoc ?? undefined);
      })
      .catch((err) => {
        if (!isMountedRef.current) return;
        setError(err instanceof Error ? err.message : "Erreur de chargement des conversations.");
      })
      .finally(() => {
        if (isMountedRef.current) setLoadingConversations(false);
      });
  // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [user?.uid, sessionRevision, canSync]);

  const startNewConversation = useCallback(() => {
    setActiveConversationId(null);
    setMessages([]);
    setError(null);
    pendingMessageIdsRef.current.clear();
  }, []);

  const openConversation = useCallback(
    async (conversationId: string): Promise<void> => {
      if (!canSync || !user?.uid) return;

      setActiveConversationId(conversationId);
      setMessages([]);
      setLoadingMessages(true);
      setError(null);

      try {
        const { messages: loaded } = await loadMessages(
          user.uid,
          conversationId,
        );
        if (!isMountedRef.current) return;
        setMessages(loaded);
      } catch (err) {
        if (!isMountedRef.current) return;
        setError(
          err instanceof Error
            ? err.message
            : "Erreur de chargement des messages.",
        );
      } finally {
        if (isMountedRef.current) setLoadingMessages(false);
      }
    },
    [canSync, user?.uid],
  );

  const ensureConversation = useCallback(
    async (firstMessageText: string): Promise<string> => {
      if (!user?.uid) throw new Error("No authenticated user.");

      if (activeConversationId) return activeConversationId;

      const conversationId = crypto.randomUUID
        ? crypto.randomUUID()
        : `${Date.now()}-${Math.random().toString(36).slice(2, 8)}`;

      if (canSync) {
        const conv = await createConversation({
          uid: user.uid,
          conversationId,
          firstMessageText,
          citySlug,
          profile,
          language,
        });
        if (isMountedRef.current) {
          setActiveConversationId(conv.id);
          setConversations((prev) => [conv, ...prev]);
        }
        return conv.id;
      }

      // Local-only: just track the ID
      if (isMountedRef.current) {
        setActiveConversationId(conversationId);
      }
      return conversationId;
    },
    [activeConversationId, canSync, user?.uid, citySlug, profile, language],
  );

  const saveUserMessage = useCallback(
    async (msgParams: {
      messageId: string;
      content: string;
      citySlug: SupportedCity | null;
      profile: UserProfile;
      language: AssistantLanguage;
    }): Promise<void> => {
      const { messageId, content } = msgParams;

      // Idempotency guard
      if (pendingMessageIdsRef.current.has(messageId)) return;
      pendingMessageIdsRef.current.add(messageId);

      const localMsg: StoredChatMessage = {
        id: messageId,
        role: "user",
        content,
        citySlug: msgParams.citySlug,
        profile: msgParams.profile,
        language: msgParams.language,
        createdAt: new Date().toISOString(),
      };
      setMessages((prev) => [...prev, localMsg]);

      if (!canSync || !user?.uid) return;

      try {
        const convId = await ensureConversation(content);
        await addMessage({
          uid: user.uid,
          conversationId: convId,
          messageId,
          role: "user",
          content,
          citySlug: msgParams.citySlug,
          profile: msgParams.profile,
          language: msgParams.language,
        });
      } catch (err) {
        if (!isMountedRef.current) return;
        setError(
          err instanceof Error
            ? err.message
            : "Erreur lors de la sauvegarde du message.",
        );
      }
    },
    [canSync, user?.uid, ensureConversation],
  );

  const saveAssistantMessage = useCallback(
    async (msgParams: {
      messageId: string;
      content: string;
      citySlug: SupportedCity | null;
      profile: UserProfile;
      language: AssistantLanguage;
      inferenceSource?: InferenceSource;
      model?: string;
      climateDataOrigin?: DataOrigin;
      assessedAt?: string;
      isFallback?: boolean;
      warnings?: string[];
      riskSnapshot?: RiskSnapshot;
    }): Promise<void> => {
      const { messageId, content } = msgParams;

      // Idempotency guard
      if (pendingMessageIdsRef.current.has(messageId)) return;
      pendingMessageIdsRef.current.add(messageId);

      const localMsg: StoredChatMessage = {
        id: messageId,
        role: "assistant",
        content,
        citySlug: msgParams.citySlug,
        profile: msgParams.profile,
        language: msgParams.language,
        inferenceSource: msgParams.inferenceSource,
        model: msgParams.model,
        climateDataOrigin: msgParams.climateDataOrigin,
        assessedAt: msgParams.assessedAt,
        isFallback: msgParams.isFallback,
        warnings: msgParams.warnings,
        riskSnapshot: msgParams.riskSnapshot,
        createdAt: new Date().toISOString(),
      };
      setMessages((prev) => [...prev, localMsg]);

      if (!canSync || !user?.uid) return;

      try {
        const convId = activeConversationId;
        if (!convId) return; // User message should have created the conversation

        await addMessage({
          uid: user.uid,
          conversationId: convId,
          messageId,
          role: "assistant",
          content,
          citySlug: msgParams.citySlug,
          profile: msgParams.profile,
          language: msgParams.language,
          inferenceSource: msgParams.inferenceSource,
          model: msgParams.model,
          climateDataOrigin: msgParams.climateDataOrigin,
          assessedAt: msgParams.assessedAt,
          isFallback: msgParams.isFallback,
          warnings: msgParams.warnings,
          riskSnapshot: msgParams.riskSnapshot,
        });

        // Update the conversation's lastInferenceSource and messageCount
        const currentMsgCount = messages.length + 2; // +2 for user + assistant
        await updateConversationMetadata(user.uid, convId, {
          lastInferenceSource: msgParams.inferenceSource,
          messageCount: currentMsgCount,
        });
      } catch (err) {
        if (!isMountedRef.current) return;
        setError(
          err instanceof Error
            ? err.message
            : "Erreur lors de la sauvegarde de la réponse.",
        );
      }
    },
    [canSync, user?.uid, activeConversationId, messages.length],
  );

  const getSanitizedHistory = useCallback((): Array<{
    role: "user" | "assistant";
    text: string;
  }> => {
    // CRITICAL: Always sanitize restored messages before passing to AI
    const rawTurns: ConversationTurn[] = messages.map((msg) => ({
      role: msg.role,
      text: msg.content,
      timestamp: msg.createdAt,
      inferenceSource: msg.inferenceSource,
    }));
    return sanitizeConversationHistory(rawTurns);
  }, [messages]);

  const loadMoreConversations = useCallback(async (): Promise<void> => {
    if (!canSync || !user?.uid || !hasMoreConversations) return;

    setLoadingConversations(true);
    try {
      const { conversations: more, lastDoc } = await listConversations(
        user.uid,
        { lastDoc: lastConversationDoc },
      );
      if (!isMountedRef.current) return;
      setConversations((prev) => [...prev, ...more]);
      setHasMoreConversations(!!lastDoc);
      setLastConversationDoc(lastDoc ?? undefined);
    } catch (err) {
      if (!isMountedRef.current) return;
      setError(
        err instanceof Error ? err.message : "Erreur de chargement des conversations.",
      );
    } finally {
      if (isMountedRef.current) setLoadingConversations(false);
    }
  }, [canSync, user?.uid, hasMoreConversations, lastConversationDoc]);

  const syncLabel: UseConversationHistoryResult["syncLabel"] = isGuest
    ? "local"
    : !syncEnabled
      ? "disabled"
      : error
        ? "error"
        : "synced";

  return {
    activeConversationId,
    messages,
    conversations,
    loadingConversations,
    loadingMessages,
    syncLabel,
    error,
    startNewConversation,
    openConversation,
    saveUserMessage,
    saveAssistantMessage,
    getSanitizedHistory,
    loadMoreConversations,
    hasMoreConversations,
  };
}
