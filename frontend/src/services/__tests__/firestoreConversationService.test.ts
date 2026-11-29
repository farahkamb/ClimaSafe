/**
 * firestoreConversationService.test.ts
 *
 * Unit tests for the Firestore conversation history service.
 */

import { describe, it, expect, vi, beforeEach } from "vitest";
import { Timestamp } from "firebase/firestore";

// ─── Mocks ────────────────────────────────────────────────────────────────────

const {
  mockGetDoc,
  mockSetDoc,
  mockUpdateDoc,
  mockGetDocs,
  mockDoc,
  mockCollection,
  mockQuery,
  mockOrderBy,
  mockLimit,
  mockStartAfter,
  mockServerTimestamp,
} = vi.hoisted(() => ({
  mockGetDoc: vi.fn(),
  mockSetDoc: vi.fn(),
  mockUpdateDoc: vi.fn(),
  mockGetDocs: vi.fn(),
  mockDoc: vi.fn(() => ({ id: "mock-ref" })),
  mockCollection: vi.fn(() => ({ id: "mock-col" })),
  mockQuery: vi.fn((col) => col),
  mockOrderBy: vi.fn(),
  mockLimit: vi.fn(),
  mockStartAfter: vi.fn(),
  mockServerTimestamp: vi.fn(() => ({ _methodName: "serverTimestamp" })),
}));

vi.mock("firebase/firestore", async () => {
  const actual = await vi.importActual<typeof import("firebase/firestore")>(
    "firebase/firestore",
  );
  return {
    ...actual,
    getFirestore: vi.fn(() => ({ type: "firestore" })),
    doc: mockDoc,
    collection: mockCollection,
    getDoc: mockGetDoc,
    setDoc: mockSetDoc,
    updateDoc: mockUpdateDoc,
    getDocs: mockGetDocs,
    query: mockQuery,
    orderBy: mockOrderBy,
    limit: mockLimit,
    startAfter: mockStartAfter,
    serverTimestamp: mockServerTimestamp,
  };
});

vi.mock("../../config/firebase", () => ({
  isFirebaseConfigured: vi.fn(() => true),
  getFirebaseApp: vi.fn(() => ({ name: "[DEFAULT]" })),
}));

import {
  addMessage,
  createConversation,
  listConversations,
  loadMessages,
  resetFirestoreConversationServiceDb,
  updateConversationMetadata,
  MAX_MESSAGE_CONTENT_USER,
  MAX_MESSAGE_CONTENT_ASSISTANT,
  MAX_CONVERSATION_TITLE_LENGTH,
} from "../../services/firestoreConversationService";

// ─── Helpers ──────────────────────────────────────────────────────────────────

const uid = "user-alice";
const conversationId = "conv-123";
const now = Timestamp.now();

// ─── Tests ────────────────────────────────────────────────────────────────────

describe("firestoreConversationService", () => {
  beforeEach(() => {
    resetFirestoreConversationServiceDb();
    mockGetDoc.mockReset();
    mockSetDoc.mockReset();
    mockUpdateDoc.mockReset();
    mockGetDocs.mockReset();
  });

  // ─── createConversation ────────────────────────────────────────────────────

  describe("createConversation", () => {
    it("creates a conversation and returns metadata", async () => {
      mockSetDoc.mockResolvedValueOnce(undefined);
      const result = await createConversation({
        uid,
        conversationId,
        firstMessageText: "Quels sont les risques à Rabat ?",
        citySlug: "rabat",
        profile: "traveler",
        language: "fr",
      });
      expect(result.id).toBe(conversationId);
      expect(result.uid).toBe(uid);
      expect(result.citySlug).toBe("rabat");
      expect(result.title).toBe("Quels sont les risques à Rabat ?");
      expect(mockSetDoc).toHaveBeenCalledOnce();
    });

    it("truncates the title to MAX_CONVERSATION_TITLE_LENGTH", async () => {
      mockSetDoc.mockResolvedValueOnce(undefined);
      const longText = "a".repeat(200);
      const result = await createConversation({
        uid,
        conversationId,
        firstMessageText: longText,
        citySlug: "rabat",
        profile: "traveler",
        language: "fr",
      });
      expect(result.title.length).toBeLessThanOrEqual(MAX_CONVERSATION_TITLE_LENGTH);
    });

    it("calls setDoc with serverTimestamp for createdAt and updatedAt", async () => {
      mockSetDoc.mockResolvedValueOnce(undefined);
      await createConversation({
        uid,
        conversationId,
        firstMessageText: "Test",
        citySlug: null,
        profile: "family",
        language: "en",
      });
      const data = mockSetDoc.mock.calls[0]?.[1] as Record<string, unknown>;
      expect(data.createdAt).toMatchObject({ _methodName: "serverTimestamp" });
      expect(data.updatedAt).toMatchObject({ _methodName: "serverTimestamp" });
    });

    it("uses the correct Firestore path", async () => {
      mockSetDoc.mockResolvedValueOnce(undefined);
      await createConversation({
        uid,
        conversationId,
        firstMessageText: "Test",
        citySlug: null,
        profile: "farmer",
        language: "fr",
      });
      expect(mockDoc).toHaveBeenCalledWith(
        expect.anything(),
        "users",
        uid,
        "conversations",
        conversationId,
      );
    });
  });

  // ─── addMessage ────────────────────────────────────────────────────────────

  describe("addMessage", () => {
    it("adds a user message and returns it", async () => {
      // First getDoc returns "not exists"
      mockGetDoc.mockResolvedValueOnce({ exists: () => false });
      mockSetDoc.mockResolvedValueOnce(undefined);

      const result = await addMessage({
        uid,
        conversationId,
        messageId: "msg-1",
        role: "user",
        content: "Quel est le risque aujourd'hui ?",
        citySlug: "ifrane",
        profile: "farmer",
        language: "fr",
      });
      expect(result.id).toBe("msg-1");
      expect(result.role).toBe("user");
      expect(result.content).toBe("Quel est le risque aujourd'hui ?");
      expect(mockSetDoc).toHaveBeenCalledOnce();
    });

    it("is idempotent: returns existing message if already saved", async () => {
      const existingData = {
        uid,
        role: "user" as const,
        content: "Already saved",
        citySlug: "rabat" as const,
        profile: "traveler" as const,
        language: "fr" as const,
        createdAt: now,
      };
      mockGetDoc.mockResolvedValueOnce({
        exists: () => true,
        data: () => existingData,
      });

      const result = await addMessage({
        uid,
        conversationId,
        messageId: "msg-dup",
        role: "user",
        content: "Different content",
        citySlug: "rabat",
        profile: "traveler",
        language: "fr",
      });
      // Should return existing, not write again
      expect(mockSetDoc).not.toHaveBeenCalled();
      expect(result.content).toBe("Already saved");
    });

    it("truncates user content to MAX_MESSAGE_CONTENT_USER", async () => {
      mockGetDoc.mockResolvedValueOnce({ exists: () => false });
      mockSetDoc.mockResolvedValueOnce(undefined);

      const longContent = "u".repeat(2000);
      const result = await addMessage({
        uid,
        conversationId,
        messageId: "msg-long",
        role: "user",
        content: longContent,
        citySlug: "rabat",
        profile: "traveler",
        language: "fr",
      });
      expect(result.content.length).toBeLessThanOrEqual(MAX_MESSAGE_CONTENT_USER);
    });

    it("truncates assistant content to MAX_MESSAGE_CONTENT_ASSISTANT", async () => {
      mockGetDoc.mockResolvedValueOnce({ exists: () => false });
      mockSetDoc.mockResolvedValueOnce(undefined);

      const longContent = "a".repeat(7000);
      const result = await addMessage({
        uid,
        conversationId,
        messageId: "msg-bot-long",
        role: "assistant",
        content: longContent,
        citySlug: "rabat",
        profile: "traveler",
        language: "fr",
      });
      expect(result.content.length).toBeLessThanOrEqual(MAX_MESSAGE_CONTENT_ASSISTANT);
    });

    it("uses the correct Firestore path including uid", async () => {
      mockGetDoc.mockResolvedValueOnce({ exists: () => false });
      mockSetDoc.mockResolvedValueOnce(undefined);

      await addMessage({
        uid: "bob-uid",
        conversationId: "bob-conv",
        messageId: "bob-msg",
        role: "user",
        content: "Test",
        citySlug: null,
        profile: "traveler",
        language: "fr",
      });

      expect(mockDoc).toHaveBeenCalledWith(
        expect.anything(),
        "users",
        "bob-uid",
        "conversations",
        "bob-conv",
        "messages",
        "bob-msg",
      );
    });

    it("stores riskSnapshot as read-only data in the message", async () => {
      mockGetDoc.mockResolvedValueOnce({ exists: () => false });
      mockSetDoc.mockResolvedValueOnce(undefined);

      const riskSnapshot = {
        overallRisk: "moderate" as const,
        riskLevels: { wind: "moderate" as const },
        assessedAt: "2026-11-27T00:00:00Z",
        isOfficialWarning: false as const,
        disclaimer: "Experimental prototype.",
      };

      const result = await addMessage({
        uid,
        conversationId,
        messageId: "msg-risk",
        role: "assistant",
        content: "Vent modéré.",
        citySlug: "rabat",
        profile: "traveler",
        language: "fr",
        riskSnapshot,
      });
      expect(result.riskSnapshot?.overallRisk).toBe("moderate");
    });
  });

  // ─── updateConversationMetadata ────────────────────────────────────────────

  describe("updateConversationMetadata", () => {
    it("calls updateDoc with updatedAt serverTimestamp", async () => {
      mockUpdateDoc.mockResolvedValueOnce(undefined);
      await updateConversationMetadata(uid, conversationId, {
        messageCount: 4,
        lastInferenceSource: "cloud",
      });
      const data = mockUpdateDoc.mock.calls[0]?.[1] as Record<string, unknown>;
      expect(data.messageCount).toBe(4);
      expect(data.lastInferenceSource).toBe("cloud");
      expect(data.updatedAt).toMatchObject({ _methodName: "serverTimestamp" });
    });
  });

  // ─── listConversations ─────────────────────────────────────────────────────

  describe("listConversations", () => {
    it("returns empty list when no conversations exist", async () => {
      mockGetDocs.mockResolvedValueOnce({ docs: [] });
      const { conversations, lastDoc } = await listConversations(uid);
      expect(conversations).toHaveLength(0);
      expect(lastDoc).toBeNull();
    });

    it("maps Firestore documents to StoredConversation objects", async () => {
      const convData = {
        uid,
        citySlug: "rabat",
        profile: "traveler",
        language: "fr",
        title: "Test conv",
        messageCount: 2,
        schemaVersion: 1,
        createdAt: now,
        updatedAt: now,
      };
      mockGetDocs.mockResolvedValueOnce({
        docs: [
          { id: "conv-1", data: () => convData },
        ],
      });
      const { conversations } = await listConversations(uid);
      expect(conversations).toHaveLength(1);
      expect(conversations[0]?.id).toBe("conv-1");
      expect(conversations[0]?.title).toBe("Test conv");
    });

    it("uses the correct Firestore collection path for the UID", async () => {
      mockGetDocs.mockResolvedValueOnce({ docs: [] });
      await listConversations("carol-uid");
      expect(mockCollection).toHaveBeenCalledWith(
        expect.anything(),
        "users",
        "carol-uid",
        "conversations",
      );
    });

    it("pagination: indicates hasMore when page is full", async () => {
      const docs = Array.from({ length: 20 }, (_, i) => ({
        id: `conv-${i}`,
        data: () => ({
          uid,
          citySlug: "rabat",
          profile: "traveler",
          language: "fr",
          title: `Conv ${i}`,
          messageCount: 1,
          schemaVersion: 1,
          createdAt: now,
          updatedAt: now,
        }),
      }));
      mockGetDocs.mockResolvedValueOnce({ docs });
      const { lastDoc } = await listConversations(uid, { pageSize: 20 });
      expect(lastDoc).not.toBeNull();
    });
  });

  // ─── loadMessages ──────────────────────────────────────────────────────────

  describe("loadMessages", () => {
    it("returns messages in createdAt ascending order", async () => {
      const msg1 = {
        uid,
        role: "user",
        content: "First message",
        citySlug: "rabat",
        profile: "traveler",
        language: "fr",
        createdAt: now,
      };
      const msg2 = {
        uid,
        role: "assistant",
        content: "Second message",
        citySlug: "rabat",
        profile: "traveler",
        language: "fr",
        createdAt: now,
      };
      mockGetDocs.mockResolvedValueOnce({
        docs: [
          { id: "msg-1", data: () => msg1 },
          { id: "msg-2", data: () => msg2 },
        ],
      });
      const { messages } = await loadMessages(uid, conversationId);
      expect(messages[0]?.content).toBe("First message");
      expect(messages[1]?.content).toBe("Second message");
    });

    it("uses the correct subcollection path", async () => {
      mockGetDocs.mockResolvedValueOnce({ docs: [] });
      await loadMessages("dave-uid", "dave-conv");
      expect(mockCollection).toHaveBeenCalledWith(
        expect.anything(),
        "users",
        "dave-uid",
        "conversations",
        "dave-conv",
        "messages",
      );
    });
  });
});
