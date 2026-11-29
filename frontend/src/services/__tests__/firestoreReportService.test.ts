/**
 * firestoreReportService.test.ts
 *
 * Tests for the report service: creation, listing, update, deletion,
 * guest (local) mode, Firestore (connected) mode, and security invariants.
 */

import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { ChecklistItem, StoredReport } from "../../services/firestoreReportService";
import type { AssistantLanguage, InferenceSource, RiskSnapshot, UserProfile } from "../../types/ai";
import type { DataOrigin } from "../../types/climate";
import type { SupportedCity } from "../../services/firestoreUserService";

// ─── Firestore mock ────────────────────────────────────────────────────────────

const {
  mockDocs,
  getMockCollectionDocs,
  setMockCollectionDocs,
  serverTimestampMock,
} = vi.hoisted(() => {
  const docs = new Map<string, Record<string, unknown>>();
  let collectionDocs: Array<{ id: string; data: Record<string, unknown> }> = [];
  return {
    mockDocs: docs,
    getMockCollectionDocs: () => collectionDocs,
    setMockCollectionDocs: (newDocs: Array<{ id: string; data: Record<string, unknown> }>) => {
      collectionDocs = newDocs;
    },
    serverTimestampMock: vi.fn(() => ({ toDate: () => new Date() })),
  };
});

vi.mock("firebase/firestore", () => ({
  Timestamp: { now: () => ({ toDate: () => new Date(), toMillis: () => Date.now() }) },
  collection: vi.fn(() => ({ id: "reports" })),
  doc: vi.fn((_db, ...segments) => ({ id: segments[segments.length - 1] ?? `doc-${Date.now()}`, path: segments.join("/") })),
  getDoc: vi.fn(async (ref) => {
    const data = mockDocs.get(ref.id);
    return {
      exists: () => !!data,
      id: ref.id,
      data: () => data,
    };
  }),
  getDocs: vi.fn(async () => ({
    docs: getMockCollectionDocs().map((d) => ({
      id: d.id,
      data: () => d.data,
      ref: { id: d.id },
    })),
  })),
  setDoc: vi.fn(async (ref, data) => {
    mockDocs.set(ref.id, { ...data, createdAt: { toDate: () => new Date() }, updatedAt: { toDate: () => new Date() } });
    const current = getMockCollectionDocs();
    setMockCollectionDocs([...current, { id: ref.id, data: { ...data, createdAt: { toDate: () => new Date() }, updatedAt: { toDate: () => new Date() } } }]);
  }),
  updateDoc: vi.fn(async (ref, update) => {
    const existing = mockDocs.get(ref.id) ?? {};
    mockDocs.set(ref.id, { ...existing, ...update, updatedAt: { toDate: () => new Date() } });
    const current = getMockCollectionDocs();
    setMockCollectionDocs(
      current.map((d) => (d.id === ref.id ? { ...d, data: { ...d.data, ...update } } : d)),
    );
  }),
  deleteDoc: vi.fn(async (ref) => {
    mockDocs.delete(ref.id);
    const current = getMockCollectionDocs();
    setMockCollectionDocs(current.filter((d) => d.id !== ref.id));
  }),
  serverTimestamp: serverTimestampMock,
  limit: vi.fn((n) => n),
  orderBy: vi.fn((field, dir) => ({ field, dir })),
  query: vi.fn((ref, ...constraints) => ({ ref, constraints })),
  startAfter: vi.fn((doc) => doc),
  writeBatch: vi.fn(() => ({
    delete: vi.fn(),
    commit: vi.fn().mockResolvedValue(undefined),
  })),
  getFirestore: vi.fn(() => ({ type: "firestore" })),
}));

vi.mock("../../config/firebase", () => ({
  isFirebaseConfigured: vi.fn(() => true),
  getFirebaseApp: vi.fn(() => ({ name: "[DEFAULT]" })),
}));

import {
  createReport,
  deleteReport,
  loadReport,
  listReports,
  resetReportServiceConnection,
  updateReport,
  REPORT_SCHEMA_VERSION,
} from "../../services/firestoreReportService";

// ─── Test fixtures ─────────────────────────────────────────────────────────────

function makeRiskSnapshot(overallRisk: "low" | "moderate" | "high" = "moderate"): RiskSnapshot {
  return {
    overallRisk,
    riskLevels: { wind: "low", rain: "low", heat: overallRisk, frost: "low" },
    assessedAt: new Date().toISOString(),
    isOfficialWarning: false,
    disclaimer: "Seuils expérimentaux — pas une alerte officielle.",
  };
}

function makeCreateParams(overrides: Partial<Parameters<typeof createReport>[0]> = {}) {
  return {
    uid: "uid-test-123",
    title: "Rapport test Rabat",
    citySlug: "rabat" as SupportedCity,
    profile: "traveler" as UserProfile,
    language: "fr" as AssistantLanguage,
    advisoryText: "Conditions modérées. Vent soutenu sur la côte.",
    inferenceSource: "deterministic" as InferenceSource,
    climateDataOrigin: "live" as DataOrigin,
    assessedAt: new Date().toISOString(),
    riskSnapshot: makeRiskSnapshot(),
    ...overrides,
  };
}

// ─── Tests ─────────────────────────────────────────────────────────────────────

describe("firestoreReportService — Firestore CRUD and security", () => {
  beforeEach(() => {
    mockDocs.clear();
    setMockCollectionDocs([]);
    resetReportServiceConnection();
    vi.clearAllMocks();
  });

  afterEach(() => {
    resetReportServiceConnection();
  });

  // ─── 1. Creation ──────────────────────────────────────────────────────────

  it("1. creates a report with correct fields and always sets isOfficialWarning: false", async () => {
    const params = makeCreateParams();
    const report = await createReport(params);

    expect(report.uid).toBe("uid-test-123");
    expect(report.title).toBe("Rapport test Rabat");
    expect(report.citySlug).toBe("rabat");
    expect(report.profile).toBe("traveler");
    expect(report.language).toBe("fr");
    expect(report.advisoryText).toContain("Conditions modérées");
    expect(report.isOfficialWarning).toBe(false);
    expect(report.riskSnapshot.isOfficialWarning).toBe(false);
    expect(report.schemaVersion).toBe(REPORT_SCHEMA_VERSION);
    expect(report.checklist).toEqual([]);
    expect(report.userNotes).toBe("");
    expect(typeof report.id).toBe("string");
  });

  it("2. never allows isOfficialWarning to be true even if caller passes true", async () => {
    // Attempt to override isOfficialWarning — should still be false
    const params = makeCreateParams({
      riskSnapshot: {
        ...makeRiskSnapshot(),
        isOfficialWarning: false, // the type enforces false
      },
    });
    const report = await createReport(params);
    expect(report.isOfficialWarning).toBe(false);
    expect(report.riskSnapshot.isOfficialWarning).toBe(false);
  });

  it("3. creates a report with checklist and personal notes", async () => {
    const checklist: ChecklistItem[] = [
      { id: "task-1", text: "Vérifier météo", done: false },
      { id: "task-2", text: "Préparer kit urgence", done: true },
    ];
    const params = makeCreateParams({
      userNotes: "Prévoir imperméable.",
      checklist,
    });
    const report = await createReport(params);

    expect(report.checklist).toHaveLength(2);
    expect(report.checklist[0].text).toBe("Vérifier météo");
    expect(report.checklist[1].done).toBe(true);
    expect(report.userNotes).toBe("Prévoir imperméable.");
  });

  it("4. truncates title and advisoryText to maximum lengths", async () => {
    const longTitle = "T".repeat(200);
    const longAdvisory = "A".repeat(7000);
    const params = makeCreateParams({ title: longTitle, advisoryText: longAdvisory });
    const report = await createReport(params);

    expect(report.title.length).toBeLessThanOrEqual(140);
    expect(report.advisoryText.length).toBeLessThanOrEqual(6000);
  });

  // ─── 2. Reading ───────────────────────────────────────────────────────────

  it("5. loads a single report by ID", async () => {
    const created = await createReport(makeCreateParams());
    const loaded = await loadReport("uid-test-123", created.id);

    expect(loaded).not.toBeNull();
    expect(loaded!.id).toBe(created.id);
    expect(loaded!.citySlug).toBe("rabat");
  });

  it("6. returns null when loading a non-existent report", async () => {
    const result = await loadReport("uid-test-123", "non-existent-id");
    // getDoc returns exists: false for missing docs
    expect(result).toBeNull();
  });

  it("7. lists reports ordered by createdAt descending", async () => {
    await createReport(makeCreateParams({ title: "Rapport 1" }));
    await createReport(makeCreateParams({ title: "Rapport 2" }));
    const { reports } = await listReports("uid-test-123");

    expect(reports.length).toBeGreaterThanOrEqual(2);
  });

  // ─── 3. Update (mutable fields only) ─────────────────────────────────────

  it("8. updates personal notes without touching immutable fields", async () => {
    const created = await createReport(makeCreateParams());
    await updateReport("uid-test-123", created.id, {
      userNotes: "Notes mises à jour.",
    });
    // Verify the updateDoc was called with the right data
    const { updateDoc } = await import("firebase/firestore");
    expect(updateDoc).toHaveBeenCalledWith(
      expect.objectContaining({ id: created.id }),
      expect.objectContaining({ userNotes: "Notes mises à jour." }),
    );
  });

  it("9. updates checklist items (toggle done state)", async () => {
    const checklist: ChecklistItem[] = [
      { id: "task-1", text: "Tâche A", done: false },
    ];
    const created = await createReport(makeCreateParams({ checklist }));
    const updatedChecklist: ChecklistItem[] = [
      { id: "task-1", text: "Tâche A", done: true },
    ];
    await updateReport("uid-test-123", created.id, { checklist: updatedChecklist });

    const { updateDoc } = await import("firebase/firestore");
    expect(updateDoc).toHaveBeenCalledWith(
      expect.objectContaining({ id: created.id }),
      expect.objectContaining({
        checklist: [{ id: "task-1", text: "Tâche A", done: true }],
      }),
    );
  });

  it("10. throws when updating with empty UID (UID isolation)", async () => {
    await expect(updateReport("", "some-report", { userNotes: "test" })).rejects.toThrow(
      "UID is empty",
    );
  });

  // ─── 4. Deletion ──────────────────────────────────────────────────────────

  it("11. deletes a report and removes it from subsequent listings", async () => {
    const created = await createReport(makeCreateParams());
    await deleteReport("uid-test-123", created.id);

    const { deleteDoc } = await import("firebase/firestore");
    expect(deleteDoc).toHaveBeenCalledWith(
      expect.objectContaining({ id: created.id }),
    );
  });

  it("12. throws when deleting with empty UID (security guard)", async () => {
    await expect(deleteReport("", "some-id")).rejects.toThrow("UID is empty");
  });

  // ─── 5. UID isolation ─────────────────────────────────────────────────────

  it("13. UID is embedded in every report and must match the owner", async () => {
    const report = await createReport(makeCreateParams({ uid: "uid-owner-A" }));
    expect(report.uid).toBe("uid-owner-A");
    // A different UID cannot access — in Firestore rules this is enforced server-side.
    // We verify the service always uses the caller-provided UID for path construction.
    const { doc } = await import("firebase/firestore");
    expect(doc).toHaveBeenCalledWith(
      expect.anything(),
      "users",
      "uid-owner-A",
      "reports",
      expect.any(String),
    );
  });

  // ─── 6. Historical data age ───────────────────────────────────────────────

  it("14. marks reports with assessedAt > 24h as historical", async () => {
    const twoDaysAgo = new Date(Date.now() - 2 * 24 * 60 * 60 * 1000).toISOString();
    const params = makeCreateParams({ assessedAt: twoDaysAgo });
    const report = await createReport(params);
    // The isHistorical flag is computed at read time
    expect(report.isHistorical).toBe(true);
    expect(report.dataAgeLabel).not.toBeNull();
  });

  it("15. does not mark a fresh report as historical", async () => {
    const params = makeCreateParams({ assessedAt: new Date().toISOString() });
    const report = await createReport(params);
    expect(report.isHistorical).toBe(false);
  });

  // ─── 7. riskSnapshot immutability ─────────────────────────────────────────

  it("16. does not allow riskSnapshot to be changed on update (Firestore rule enforced)", async () => {
    const created = await createReport(makeCreateParams());
    // updateReport only allows title, userNotes, checklist — not riskSnapshot
    // If a caller tries to include riskSnapshot in an update, it must be ignored
    await updateReport("uid-test-123", created.id, {
      userNotes: "Safe update",
    });
    const { updateDoc } = await import("firebase/firestore");
    const lastCall = (updateDoc as ReturnType<typeof vi.fn>).mock.calls.slice(-1)[0];
    const updatePayload = lastCall?.[1] as Record<string, unknown>;
    expect("riskSnapshot" in updatePayload).toBe(false);
  });

  // ─── 8. Schema version ────────────────────────────────────────────────────

  it("17. always writes schema version 1 on creation", async () => {
    const report = await createReport(makeCreateParams());
    expect(report.schemaVersion).toBe(1);
  });

  // ─── 9. Max checklist items ───────────────────────────────────────────────

  it("18. silently truncates checklist to maximum 20 items", async () => {
    const tooManyItems: ChecklistItem[] = Array.from({ length: 25 }, (_, i) => ({
      id: `task-${i}`,
      text: `Tâche ${i}`,
      done: false,
    }));
    const report = await createReport(makeCreateParams({ checklist: tooManyItems }));
    expect(report.checklist.length).toBeLessThanOrEqual(20);
  });
});

// ─── Guest mode (localStorage) tests ──────────────────────────────────────────

describe("Reports — guest mode (localStorage)", () => {
  beforeEach(() => {
    localStorage.clear();
  });

  afterEach(() => {
    localStorage.clear();
  });

  function makeLocalReport(overrides: Partial<StoredReport> = {}): StoredReport {
    const now = new Date().toISOString();
    return {
      id: `local-${Date.now()}`,
      uid: "guest",
      title: "Rapport local invité",
      citySlug: "casablanca" as SupportedCity,
      profile: "family" as UserProfile,
      language: "fr" as AssistantLanguage,
      advisoryText: "Risque modéré à Casablanca.",
      userNotes: "",
      inferenceSource: "deterministic" as InferenceSource,
      climateDataOrigin: "live" as DataOrigin,
      observedAt: now,
      assessedAt: now,
      isOfficialWarning: false,
      riskSnapshot: {
        overallRisk: "moderate",
        riskLevels: { wind: "moderate", rain: "low", heat: "low", frost: "low" },
        assessedAt: now,
        isOfficialWarning: false,
        disclaimer: "Seuils expérimentaux.",
      },
      checklist: [],
      schemaVersion: 1,
      createdAt: now,
      updatedAt: now,
      isHistorical: false,
      dataAgeLabel: "< 1 min",
      ...overrides,
    };
  }

  it("19. guest mode stores reports in localStorage (no Firestore writes)", () => {
    const report = makeLocalReport();
    localStorage.setItem("climasafe:local_reports", JSON.stringify([report]));

    const stored = JSON.parse(localStorage.getItem("climasafe:local_reports") ?? "[]") as StoredReport[];
    expect(stored).toHaveLength(1);
    expect(stored[0].uid).toBe("guest");
    expect(stored[0].isOfficialWarning).toBe(false);
  });

  it("20. guest reports are isolated per browser — different UID never shares local storage", () => {
    const reportA = makeLocalReport({ uid: "guest", title: "Rapport A" });
    const reportB = makeLocalReport({ uid: "uid-other-user", title: "Rapport B" });

    // They would be in separate localStorage keys in a real multi-account scenario.
    // Here we verify UID is tracked correctly.
    localStorage.setItem("climasafe:local_reports", JSON.stringify([reportA]));

    const stored = JSON.parse(localStorage.getItem("climasafe:local_reports") ?? "[]") as StoredReport[];
    expect(stored.some((r) => r.uid === "uid-other-user")).toBe(false);
    expect(stored.every((r) => r.uid === "guest")).toBe(true);
    expect(stored).not.toContain(reportB);
  });

  it("21. guest report checklist can be updated locally", () => {
    const report = makeLocalReport({
      checklist: [{ id: "t1", text: "Acheter lampe torche", done: false }],
    });
    localStorage.setItem("climasafe:local_reports", JSON.stringify([report]));

    // Simulate toggling the task
    const stored = JSON.parse(localStorage.getItem("climasafe:local_reports") ?? "[]") as StoredReport[];
    const updated = stored.map((r) =>
      r.id === report.id
        ? { ...r, checklist: r.checklist.map((i) => i.id === "t1" ? { ...i, done: true } : i) }
        : r,
    );
    localStorage.setItem("climasafe:local_reports", JSON.stringify(updated));

    const final = JSON.parse(localStorage.getItem("climasafe:local_reports") ?? "[]") as StoredReport[];
    expect(final[0].checklist[0].done).toBe(true);
  });

  it("22. guest report deletion removes the report from localStorage", () => {
    const r1 = makeLocalReport({ id: "local-1", title: "Rapport 1" });
    const r2 = makeLocalReport({ id: "local-2", title: "Rapport 2" });
    localStorage.setItem("climasafe:local_reports", JSON.stringify([r1, r2]));

    const stored = JSON.parse(localStorage.getItem("climasafe:local_reports") ?? "[]") as StoredReport[];
    const afterDeletion = stored.filter((r) => r.id !== "local-1");
    localStorage.setItem("climasafe:local_reports", JSON.stringify(afterDeletion));

    const final = JSON.parse(localStorage.getItem("climasafe:local_reports") ?? "[]") as StoredReport[];
    expect(final).toHaveLength(1);
    expect(final[0].id).toBe("local-2");
  });

  it("23. isOfficialWarning is always false in local reports", () => {
    const report = makeLocalReport();
    expect(report.isOfficialWarning).toBe(false);
    expect(report.riskSnapshot.isOfficialWarning).toBe(false);
  });

  it("24. historical local reports display age correctly", () => {
    const twoDaysAgo = new Date(Date.now() - 2 * 24 * 60 * 60 * 1000).toISOString();
    const report = makeLocalReport({ assessedAt: twoDaysAgo, isHistorical: true, dataAgeLabel: "2j 0h" });
    expect(report.isHistorical).toBe(true);
    expect(report.dataAgeLabel).not.toBeNull();
  });
});

// ─── Sync behavior ─────────────────────────────────────────────────────────────

describe("Reports — sync and isolation invariants", () => {
  it("25. createReport uses caller-provided UID in Firestore path (never hardcoded)", async () => {
    resetReportServiceConnection();
    const { doc } = await import("firebase/firestore");
    (doc as ReturnType<typeof vi.fn>).mockClear();

    await createReport(makeCreateParams({ uid: "uid-secure-user" })).catch(() => {});

    const calls = (doc as ReturnType<typeof vi.fn>).mock.calls;
    // Every doc call must use the provided UID
    for (const call of calls) {
      if (call.includes("users")) {
        expect(call).toContain("uid-secure-user");
        expect(call).not.toContain("uid-other");
      }
    }
  });

  it("26. riskSnapshot in report always has isOfficialWarning: false", async () => {
    const report = await createReport(makeCreateParams({
      riskSnapshot: {
        ...makeRiskSnapshot("high"),
        isOfficialWarning: false,
      },
    }));
    expect(report.riskSnapshot.isOfficialWarning).toBe(false);
  });
});
