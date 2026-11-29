/**
 * firestoreConversationService.ts
 *
 * Centralized Firestore service for the user's private conversation history at:
 *   /users/{uid}/conversations/{conversationId}
 *   /users/{uid}/conversations/{conversationId}/messages/{messageId}
 *
 * Key invariants:
 * - Only reads/writes the currently authenticated UID's subcollections.
 * - Never writes to Firestore for local guest mode.
 * - Respects syncEnabled flag.
 * - Messages are immutable after creation (Firestore rule: allow update: if false).
 * - Prevents duplicate message writes using stable IDs.
 * - Paginated message loading to handle large conversations.
 */

import {
  Timestamp,
  collection,
  doc,
  getDoc,
  getDocs,
  limit,
  orderBy,
  query,
  serverTimestamp,
  setDoc,
  startAfter,
  updateDoc,
  type DocumentSnapshot,
  type Firestore,
  type QueryDocumentSnapshot,
} from "firebase/firestore";
import { getFirestore } from "firebase/firestore";
import { getFirebaseApp, isFirebaseConfigured } from "../config/firebase";
import type { AssistantLanguage, InferenceSource, RiskSnapshot, UserProfile } from "../types/ai";
import type { DataOrigin } from "../types/climate";
import type { SupportedCity } from "./firestoreUserService";

// ─── Schema ──────────────────────────────────────────────────────────────────

export const CONVERSATION_SCHEMA_VERSION = 1;

export const MAX_CONVERSATION_TITLE_LENGTH = 140;
export const MAX_MESSAGE_CONTENT_USER = 1500;
export const MAX_MESSAGE_CONTENT_ASSISTANT = 6000;
export const CONVERSATIONS_PAGE_SIZE = 20;
export const MESSAGES_PAGE_SIZE = 50;

// ─── Types ────────────────────────────────────────────────────────────────────

/** Stored at /users/{uid}/conversations/{conversationId} */
export interface ConversationMetadata {
  uid: string;
  citySlug: SupportedCity | null;
  profile: UserProfile;
  language: AssistantLanguage;
  title: string;
  lastInferenceSource?: InferenceSource;
  messageCount: number;
  schemaVersion: number;
  createdAt: Timestamp;
  updatedAt: Timestamp;
}

/** Stored at /users/{uid}/conversations/{conversationId}/messages/{messageId} */
export interface ConversationMessage {
  uid: string;
  role: "user" | "assistant";
  content: string;
  inferenceSource?: InferenceSource;
  model?: string;
  citySlug: SupportedCity | null;
  profile: UserProfile;
  language: AssistantLanguage;
  climateDataOrigin?: DataOrigin;
  assessedAt?: string;
  isFallback?: boolean;
  warnings?: string[];
  riskSnapshot?: RiskSnapshot;
  createdAt: Timestamp;
}

/** Local UI representation of a stored message (with stable string ID). */
export interface StoredChatMessage {
  id: string;
  role: "user" | "assistant";
  content: string;
  inferenceSource?: InferenceSource;
  model?: string;
  citySlug: SupportedCity | null;
  profile: UserProfile;
  language: AssistantLanguage;
  climateDataOrigin?: DataOrigin;
  assessedAt?: string;
  isFallback?: boolean;
  warnings?: string[];
  riskSnapshot?: RiskSnapshot;
  createdAt: string; // ISO string for UI
}

export interface StoredConversation {
  id: string;
  uid: string;
  citySlug: SupportedCity | null;
  profile: UserProfile;
  language: AssistantLanguage;
  title: string;
  lastInferenceSource?: InferenceSource;
  messageCount: number;
  createdAt: string;
  updatedAt: string;
}

// ─── Firestore accessor ───────────────────────────────────────────────────────

let cachedDb: Firestore | null = null;

function getDb(): Firestore {
  if (cachedDb) return cachedDb;
  if (!isFirebaseConfigured()) {
    throw new Error("Firebase is not configured; Firestore is unavailable.");
  }
  const app = getFirebaseApp();
  cachedDb = getFirestore(app);
  return cachedDb;
}

/** For testing only: reset the cached Firestore instance. */
export function resetFirestoreConversationServiceDb(): void {
  cachedDb = null;
}

// ─── Helpers ──────────────────────────────────────────────────────────────────

function truncateTitle(raw: string): string {
  const trimmed = raw.trim().replace(/\s+/g, " ");
  if (!trimmed) return "Conversation";
  return trimmed.length > MAX_CONVERSATION_TITLE_LENGTH
    ? `${trimmed.slice(0, MAX_CONVERSATION_TITLE_LENGTH - 1)}…`
    : trimmed;
}

function timestampToIso(ts: Timestamp | null | undefined): string {
  if (!ts) return new Date().toISOString();
  return ts.toDate().toISOString();
}

function snapToConversation(
  id: string,
  data: ConversationMetadata,
): StoredConversation {
  return {
    id,
    uid: data.uid,
    citySlug: data.citySlug ?? null,
    profile: data.profile,
    language: data.language,
    title: data.title,
    lastInferenceSource: data.lastInferenceSource,
    messageCount: data.messageCount,
    createdAt: timestampToIso(data.createdAt),
    updatedAt: timestampToIso(data.updatedAt),
  };
}

function snapToMessage(
  id: string,
  data: ConversationMessage,
): StoredChatMessage {
  return {
    id,
    role: data.role,
    content: data.content,
    inferenceSource: data.inferenceSource,
    model: data.model,
    citySlug: data.citySlug ?? null,
    profile: data.profile,
    language: data.language,
    climateDataOrigin: data.climateDataOrigin,
    assessedAt: data.assessedAt,
    isFallback: data.isFallback,
    warnings: data.warnings,
    riskSnapshot: data.riskSnapshot,
    createdAt: timestampToIso(data.createdAt),
  };
}

// ─── Conversation CRUD ────────────────────────────────────────────────────────

/**
 * Create a new conversation document.
 * The conversationId must be generated by the caller (use crypto.randomUUID).
 */
export async function createConversation(params: {
  uid: string;
  conversationId: string;
  firstMessageText: string;
  citySlug: SupportedCity | null;
  profile: UserProfile;
  language: AssistantLanguage;
  lastInferenceSource?: InferenceSource;
}): Promise<StoredConversation> {
  const db = getDb();
  const ref = doc(db, "users", params.uid, "conversations", params.conversationId);

  const title = truncateTitle(params.firstMessageText);

  const data: Omit<ConversationMetadata, "createdAt" | "updatedAt"> = {
    uid: params.uid,
    citySlug: params.citySlug,
    profile: params.profile,
    language: params.language,
    title,
    ...(params.lastInferenceSource
      ? { lastInferenceSource: params.lastInferenceSource }
      : {}),
    messageCount: 0,
    schemaVersion: CONVERSATION_SCHEMA_VERSION,
  };

  await setDoc(ref, {
    ...data,
    createdAt: serverTimestamp(),
    updatedAt: serverTimestamp(),
  });

  const now = Timestamp.now();
  return snapToConversation(params.conversationId, {
    ...data,
    createdAt: now,
    updatedAt: now,
  });
}

/**
 * Update conversation metadata (e.g., after a new message is added).
 */
export async function updateConversationMetadata(
  uid: string,
  conversationId: string,
  update: Partial<
    Pick<
      ConversationMetadata,
      "lastInferenceSource" | "messageCount" | "title"
    >
  >,
): Promise<void> {
  const db = getDb();
  const ref = doc(db, "users", uid, "conversations", conversationId);
  await updateDoc(ref, {
    ...update,
    updatedAt: serverTimestamp(),
  });
}

/**
 * Load a single conversation document.
 */
export async function loadConversation(
  uid: string,
  conversationId: string,
): Promise<StoredConversation | null> {
  const db = getDb();
  const ref = doc(db, "users", uid, "conversations", conversationId);
  const snap = await getDoc(ref);
  if (!snap.exists()) return null;
  return snapToConversation(snap.id, snap.data() as ConversationMetadata);
}

/**
 * List the user's conversations, ordered by updatedAt descending.
 * Paginated: pass lastDoc to fetch the next page.
 */
export async function listConversations(
  uid: string,
  options?: {
    pageSize?: number;
    lastDoc?: QueryDocumentSnapshot;
  },
): Promise<{
  conversations: StoredConversation[];
  lastDoc: QueryDocumentSnapshot | null;
}> {
  const db = getDb();
  const colRef = collection(db, "users", uid, "conversations");
  const pageSize = options?.pageSize ?? CONVERSATIONS_PAGE_SIZE;

  let q = query(colRef, orderBy("updatedAt", "desc"), limit(pageSize));
  if (options?.lastDoc) {
    q = query(colRef, orderBy("updatedAt", "desc"), startAfter(options.lastDoc), limit(pageSize));
  }

  const snap = await getDocs(q);
  const conversations = snap.docs.map((d) =>
    snapToConversation(d.id, d.data() as ConversationMetadata),
  );
  const lastDoc =
    snap.docs.length === pageSize
      ? (snap.docs[snap.docs.length - 1] ?? null)
      : null;

  return { conversations, lastDoc };
}

// ─── Message CRUD ─────────────────────────────────────────────────────────────

/**
 * Add a message to a conversation.
 * The messageId must be stable (generated once per message) to prevent duplicates.
 * Messages are immutable after creation per Firestore rules.
 */
export async function addMessage(params: {
  uid: string;
  conversationId: string;
  messageId: string;
  role: "user" | "assistant";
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
}): Promise<StoredChatMessage> {
  const db = getDb();
  const ref = doc(
    db,
    "users",
    params.uid,
    "conversations",
    params.conversationId,
    "messages",
    params.messageId,
  );

  // Check if the message already exists (idempotency guard against double renders)
  const existing = await getDoc(ref);
  if (existing.exists()) {
    return snapToMessage(params.messageId, existing.data() as ConversationMessage);
  }

  // Truncate content to Firestore limits
  const maxLen =
    params.role === "user"
      ? MAX_MESSAGE_CONTENT_USER
      : MAX_MESSAGE_CONTENT_ASSISTANT;
  const content =
    params.content.length > maxLen
      ? `${params.content.slice(0, maxLen - 1)}…`
      : params.content;

  const data: Omit<ConversationMessage, "createdAt"> = {
    uid: params.uid,
    role: params.role,
    content,
    citySlug: params.citySlug,
    profile: params.profile,
    language: params.language,
    ...(params.inferenceSource ? { inferenceSource: params.inferenceSource } : {}),
    ...(params.model ? { model: params.model } : {}),
    ...(params.climateDataOrigin ? { climateDataOrigin: params.climateDataOrigin } : {}),
    ...(params.assessedAt ? { assessedAt: params.assessedAt } : {}),
    ...(params.isFallback !== undefined ? { isFallback: params.isFallback } : {}),
    ...(params.warnings && params.warnings.length > 0
      ? { warnings: params.warnings.slice(0, 10) }
      : {}),
    ...(params.riskSnapshot ? { riskSnapshot: params.riskSnapshot } : {}),
  };

  await setDoc(ref, {
    ...data,
    createdAt: serverTimestamp(),
  });

  const now = Timestamp.now();
  return snapToMessage(params.messageId, {
    ...data,
    createdAt: now,
  });
}

/**
 * Load messages for a conversation, ordered by createdAt ascending.
 * Paginated.
 */
export async function loadMessages(
  uid: string,
  conversationId: string,
  options?: {
    pageSize?: number;
    lastDoc?: DocumentSnapshot;
  },
): Promise<{
  messages: StoredChatMessage[];
  lastDoc: DocumentSnapshot | null;
}> {
  const db = getDb();
  const colRef = collection(
    db,
    "users",
    uid,
    "conversations",
    conversationId,
    "messages",
  );
  const pageSize = options?.pageSize ?? MESSAGES_PAGE_SIZE;

  let q = query(colRef, orderBy("createdAt", "asc"), limit(pageSize));
  if (options?.lastDoc) {
    q = query(
      colRef,
      orderBy("createdAt", "asc"),
      startAfter(options.lastDoc),
      limit(pageSize),
    );
  }

  const snap = await getDocs(q);
  const messages = snap.docs.map((d) =>
    snapToMessage(d.id, d.data() as ConversationMessage),
  );
  const lastDoc =
    snap.docs.length === pageSize
      ? (snap.docs[snap.docs.length - 1] ?? null)
      : null;

  return { messages, lastDoc };
}
