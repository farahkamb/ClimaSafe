/**
 * firestoreReportService.ts
 *
 * Centralized Firestore service for the user's private climate reports at:
 *   /users/{uid}/reports/{reportId}
 *
 * Key invariants:
 * - Only reads/writes the currently authenticated UID's subcollections.
 * - Never writes to Firestore for local guest mode (no UID).
 * - Respects syncEnabled flag.
 * - riskSnapshot is immutable after creation per Firestore rules.
 * - isOfficialWarning is ALWAYS false (never true).
 * - Reports store historical climate snapshots — never presented as "current" data.
 * - Deletions are batched in groups of ≤ 500 Firestore operations.
 */

import {
  Timestamp,
  collection,
  deleteDoc,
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
  writeBatch,
  type Firestore,
  type QueryDocumentSnapshot,
} from "firebase/firestore";
import { getFirestore } from "firebase/firestore";
import { getFirebaseApp, isFirebaseConfigured } from "../config/firebase";
import type { AssistantLanguage, InferenceSource, RiskSnapshot, UserProfile } from "../types/ai";
import type { DataOrigin } from "../types/climate";
import type { SupportedCity } from "./firestoreUserService";

// ─── Schema ───────────────────────────────────────────────────────────────────

export const REPORT_SCHEMA_VERSION = 1;

export const MAX_REPORT_TITLE_LENGTH = 140;
export const MAX_REPORT_ADVISORY_LENGTH = 6000;
export const MAX_REPORT_NOTES_LENGTH = 1500;
export const MAX_CHECKLIST_ITEMS = 20;
export const REPORTS_PAGE_SIZE = 20;
export const FIRESTORE_BATCH_LIMIT = 500;

// ─── Types ────────────────────────────────────────────────────────────────────

/** Checklist item for personal report */
export interface ChecklistItem {
  id: string;
  text: string;
  done: boolean;
}

/** Stored at /users/{uid}/reports/{reportId} */
export interface ReportDocument {
  uid: string;
  title: string;
  citySlug: SupportedCity;
  profile: UserProfile;
  language: AssistantLanguage;
  advisoryText: string;
  userNotes?: string;
  inferenceSource: InferenceSource;
  climateDataOrigin: DataOrigin;
  observedAt?: string;   // When weather data was originally observed
  assessedAt?: string;   // When risk was assessed
  isOfficialWarning: false; // ALWAYS false — invariant
  riskSnapshot: RiskSnapshot;
  checklist?: ChecklistItem[];
  schemaVersion: number;
  createdAt: Timestamp;
  updatedAt: Timestamp;
}

/** Local UI representation of a stored report */
export interface StoredReport {
  id: string;
  uid: string;
  title: string;
  citySlug: SupportedCity;
  profile: UserProfile;
  language: AssistantLanguage;
  advisoryText: string;
  userNotes: string;
  inferenceSource: InferenceSource;
  climateDataOrigin: DataOrigin;
  observedAt: string | null;
  assessedAt: string | null;
  isOfficialWarning: false;
  riskSnapshot: RiskSnapshot;
  checklist: ChecklistItem[];
  schemaVersion: number;
  createdAt: string; // ISO string for UI
  updatedAt: string; // ISO string for UI
  /** True if the data was stored >24h ago (UI should display age warning) */
  isHistorical: boolean;
  /** Human-readable age string */
  dataAgeLabel: string | null;
}

export interface CreateReportParams {
  uid: string;
  title: string;
  citySlug: SupportedCity;
  profile: UserProfile;
  language: AssistantLanguage;
  advisoryText: string;
  userNotes?: string;
  inferenceSource: InferenceSource;
  climateDataOrigin: DataOrigin;
  observedAt?: string;
  assessedAt?: string;
  riskSnapshot: Omit<RiskSnapshot, "isOfficialWarning"> & { isOfficialWarning: false };
  checklist?: ChecklistItem[];
}

export interface UpdateReportParams {
  userNotes?: string;
  checklist?: ChecklistItem[];
  title?: string;
}

// ─── Firestore accessor ────────────────────────────────────────────────────────

let cachedDb: Firestore | null = null;

function getDb(): Firestore {
  if (cachedDb) return cachedDb;
  if (!isFirebaseConfigured()) {
    throw new Error("Firebase is not configured. Cannot access Firestore.");
  }
  const app = getFirebaseApp();
  if (!app) throw new Error("Firebase app is not initialized.");
  cachedDb = getFirestore(app);
  return cachedDb;
}

/** For testing only */
export function resetReportServiceConnection(): void {
  cachedDb = null;
}

// ─── Helpers ──────────────────────────────────────────────────────────────────

function computeDataAge(assessedAt: string | null | undefined): {
  isHistorical: boolean;
  dataAgeLabel: string | null;
} {
  if (!assessedAt) return { isHistorical: false, dataAgeLabel: null };
  const ageMs = Date.now() - new Date(assessedAt).getTime();
  const ageMinutes = Math.floor(ageMs / 60_000);
  const ageHours = Math.floor(ageMinutes / 60);
  const ageDays = Math.floor(ageHours / 24);
  const isHistorical = ageHours >= 24;

  let dataAgeLabel: string | null = null;
  if (ageDays >= 1) {
    dataAgeLabel = `${ageDays}j ${ageHours % 24}h`;
  } else if (ageHours >= 1) {
    dataAgeLabel = `${ageHours}h ${ageMinutes % 60}min`;
  } else if (ageMinutes >= 1) {
    dataAgeLabel = `${ageMinutes} min`;
  } else {
    dataAgeLabel = "< 1 min";
  }
  return { isHistorical, dataAgeLabel };
}

function timestampToIso(ts: unknown): string {
  if (!ts) return new Date().toISOString();
  if (typeof ts === "object" && ts !== null && "toDate" in ts && typeof (ts as { toDate: () => Date }).toDate === "function") {
    return (ts as { toDate: () => Date }).toDate().toISOString();
  }
  if (typeof ts === "string") return ts;
  return new Date().toISOString();
}

function snapToReport(id: string, data: ReportDocument): StoredReport {
  const createdAt = timestampToIso(data.createdAt);
  const updatedAt = timestampToIso(data.updatedAt);

  const { isHistorical, dataAgeLabel } = computeDataAge(data.assessedAt);

  return {
    id,
    uid: data.uid,
    title: data.title,
    citySlug: data.citySlug,
    profile: data.profile,
    language: data.language,
    advisoryText: data.advisoryText,
    userNotes: data.userNotes ?? "",
    inferenceSource: data.inferenceSource,
    climateDataOrigin: data.climateDataOrigin,
    observedAt: data.observedAt ?? null,
    assessedAt: data.assessedAt ?? null,
    isOfficialWarning: false,
    riskSnapshot: data.riskSnapshot,
    checklist: data.checklist ?? [],
    schemaVersion: data.schemaVersion,
    createdAt,
    updatedAt,
    isHistorical,
    dataAgeLabel,
  };
}

// ─── CRUD ─────────────────────────────────────────────────────────────────────

/**
 * Create a new report in Firestore.
 * Never writes if syncEnabled is false (caller must gate this).
 */
export async function createReport(params: CreateReportParams): Promise<StoredReport> {
  const db = getDb();
  const reportId = doc(collection(db, "users", params.uid, "reports")).id;
  const ref = doc(db, "users", params.uid, "reports", reportId);

  const data: Omit<ReportDocument, "createdAt" | "updatedAt"> = {
    uid: params.uid,
    title: params.title.slice(0, MAX_REPORT_TITLE_LENGTH),
    citySlug: params.citySlug,
    profile: params.profile,
    language: params.language,
    advisoryText: params.advisoryText.slice(0, MAX_REPORT_ADVISORY_LENGTH),
    ...(params.userNotes ? { userNotes: params.userNotes.slice(0, MAX_REPORT_NOTES_LENGTH) } : {}),
    inferenceSource: params.inferenceSource,
    climateDataOrigin: params.climateDataOrigin,
    ...(params.observedAt ? { observedAt: params.observedAt } : {}),
    ...(params.assessedAt ? { assessedAt: params.assessedAt } : {}),
    isOfficialWarning: false,
    riskSnapshot: { ...params.riskSnapshot, isOfficialWarning: false },
    ...(params.checklist && params.checklist.length > 0
      ? { checklist: params.checklist.slice(0, MAX_CHECKLIST_ITEMS) }
      : {}),
    schemaVersion: REPORT_SCHEMA_VERSION,
  };

  await setDoc(ref, {
    ...data,
    createdAt: serverTimestamp(),
    updatedAt: serverTimestamp(),
  });

  const now = Timestamp.now();
  return snapToReport(reportId, {
    ...data,
    createdAt: now,
    updatedAt: now,
  });
}

/**
 * Load a single report by ID.
 */
export async function loadReport(uid: string, reportId: string): Promise<StoredReport | null> {
  const db = getDb();
  const ref = doc(db, "users", uid, "reports", reportId);
  const snap = await getDoc(ref);
  if (!snap.exists()) return null;
  return snapToReport(snap.id, snap.data() as ReportDocument);
}

/**
 * List the user's reports, ordered by createdAt descending.
 * Paginated: pass lastDoc to fetch the next page.
 */
export async function listReports(
  uid: string,
  options?: {
    pageSize?: number;
    lastDoc?: QueryDocumentSnapshot;
  },
): Promise<{
  reports: StoredReport[];
  lastDoc: QueryDocumentSnapshot | null;
}> {
  const db = getDb();
  const colRef = collection(db, "users", uid, "reports");
  const pageSize = options?.pageSize ?? REPORTS_PAGE_SIZE;

  let q = query(colRef, orderBy("createdAt", "desc"), limit(pageSize));
  if (options?.lastDoc) {
    q = query(colRef, orderBy("createdAt", "desc"), startAfter(options.lastDoc), limit(pageSize));
  }

  const snap = await getDocs(q);
  const reports = snap.docs.map((d) => snapToReport(d.id, d.data() as ReportDocument));
  const lastDoc =
    snap.docs.length === pageSize ? (snap.docs[snap.docs.length - 1] ?? null) : null;

  return { reports, lastDoc };
}

/**
 * Update mutable fields in a report (notes, checklist, title only).
 * riskSnapshot is immutable and cannot be changed.
 */
export async function updateReport(
  uid: string,
  reportId: string,
  update: UpdateReportParams,
): Promise<void> {
  if (!uid) throw new Error("Cannot update report: UID is empty.");
  const db = getDb();
  const ref = doc(db, "users", uid, "reports", reportId);

  const payload: Record<string, unknown> = {
    updatedAt: serverTimestamp(),
  };

  if (update.title !== undefined) {
    payload["title"] = update.title.slice(0, MAX_REPORT_TITLE_LENGTH);
  }
  if (update.userNotes !== undefined) {
    payload["userNotes"] = update.userNotes.slice(0, MAX_REPORT_NOTES_LENGTH);
  }
  if (update.checklist !== undefined) {
    payload["checklist"] = update.checklist.slice(0, MAX_CHECKLIST_ITEMS);
  }

  await updateDoc(ref, payload);
}

/**
 * Delete a single report.
 */
export async function deleteReport(uid: string, reportId: string): Promise<void> {
  if (!uid) throw new Error("Cannot delete report: UID is empty.");
  const db = getDb();
  const ref = doc(db, "users", uid, "reports", reportId);
  await deleteDoc(ref);
}

/**
 * Delete all reports for a user, batched in groups of ≤ 500 ops.
 */
export async function deleteAllReports(uid: string): Promise<void> {
  if (!uid) throw new Error("Cannot delete reports: UID is empty.");
  const db = getDb();
  const colRef = collection(db, "users", uid, "reports");

  let snap = await getDocs(query(colRef, limit(FIRESTORE_BATCH_LIMIT)));

  while (snap.docs.length > 0) {
    const batch = writeBatch(db);
    snap.docs.forEach((d) => batch.delete(d.ref));
    await batch.commit();

    if (snap.docs.length < FIRESTORE_BATCH_LIMIT) break;
    snap = await getDocs(query(colRef, limit(FIRESTORE_BATCH_LIMIT)));
  }
}
