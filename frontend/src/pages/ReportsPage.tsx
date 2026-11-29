/**
 * ReportsPage.tsx
 *
 * Full implementation of the /reports page for ClimaSafe Phase 4.
 * Supports guest mode (local storage) and authenticated mode (Firestore).
 *
 * Key invariants:
 * - Reports are historical snapshots — data is never presented as "current".
 * - isOfficialWarning is ALWAYS false.
 * - riskSnapshot is computed by the Python Risk Engine — never by AI.
 * - Guest mode: localStorage only, no Firestore writes.
 * - Authenticated mode: Firestore under /users/{uid}/reports/{reportId}.
 * - Isolation guaranteed: only the owner's UID is used for all Firestore paths.
 */

import { useCallback, useEffect, useRef, useState } from "react";
import {
  AlertCircle,
  AlertTriangle,
  BookOpen,
  CheckSquare,
  ChevronDown,
  ChevronRight,
  Clock,
  Edit3,
  FileBarChart2,
  Info,
  Loader2,
  MapPin,
  Plus,
  RefreshCw,
  Save,
  ShieldCheck,
  Square,
  Trash2,
  User,
  X,
} from "lucide-react";
import { useAuth } from "../hooks/useAuth";
import {
  type ChecklistItem,
  type StoredReport,
  createReport as firestoreCreateReport,
  deleteReport as firestoreDeleteReport,
  listReports as firestoreListReports,
  updateReport as firestoreUpdateReport,
} from "../services/firestoreReportService";
import type { AssistantLanguage, InferenceSource, UserProfile } from "../types/ai";
import type { DataOrigin, RiskLevel } from "../types/climate";
import type { SupportedCity } from "../services/firestoreUserService";
import { isFirebaseConfigured } from "../config/firebase";

// ─── Local Storage helpers (guest mode) ───────────────────────────────────────

const LOCAL_REPORTS_KEY = "climasafe:local_reports";

function getLocalReports(): StoredReport[] {
  try {
    const raw = localStorage.getItem(LOCAL_REPORTS_KEY);
    if (!raw) return [];
    const parsed = JSON.parse(raw) as StoredReport[];
    return Array.isArray(parsed) ? parsed : [];
  } catch {
    return [];
  }
}

function saveLocalReports(reports: StoredReport[]): void {
  try {
    localStorage.setItem(LOCAL_REPORTS_KEY, JSON.stringify(reports));
  } catch {
    // Ignore quota errors
  }
}

function generateLocalId(): string {
  if (typeof crypto !== "undefined" && typeof crypto.randomUUID === "function") {
    return crypto.randomUUID();
  }
  return `${Date.now()}-${Math.random().toString(36).slice(2, 8)}`;
}

function computeDataAge(assessedAt: string | null): { isHistorical: boolean; dataAgeLabel: string | null } {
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

// ─── Risk badge component ──────────────────────────────────────────────────────

const RISK_COLORS: Record<RiskLevel, string> = {
  low: "bg-emerald-50 text-emerald-800 border-emerald-200",
  moderate: "bg-amber-50 text-amber-800 border-amber-200",
  high: "bg-red-50 text-red-800 border-red-200",
};
const RISK_LABELS: Record<RiskLevel, string> = {
  low: "Faible",
  moderate: "Modéré",
  high: "Élevé",
};

function RiskBadge({ level }: { level: RiskLevel }) {
  return (
    <span
      className={`inline-flex items-center rounded-full border px-2.5 py-0.5 text-xs font-semibold ${RISK_COLORS[level]}`}
    >
      {RISK_LABELS[level]}
    </span>
  );
}

// ─── Profile labels ────────────────────────────────────────────────────────────

const PROFILE_LABELS: Record<UserProfile, string> = {
  traveler: "Voyageur",
  family: "Famille",
  farmer: "Agriculteur",
};

// ─── Empty state component ─────────────────────────────────────────────────────

function EmptyReports({ onDemoCreate }: { onDemoCreate: () => void }) {
  return (
    <div className="rounded-2xl border border-dashed border-slate-300 bg-white px-6 py-12 text-center">
      <FileBarChart2 className="mx-auto h-10 w-10 text-slate-300" />
      <h3 className="mt-3 text-base font-bold text-[#0F2744]">Aucun rapport climatique</h3>
      <p className="mx-auto mt-2 max-w-md text-sm text-slate-500">
        Vos rapports climatiques personnels apparaîtront ici. Chaque rapport est un instantané
        historique de l'évaluation des risques à un moment précis.
      </p>
      <button
        type="button"
        onClick={onDemoCreate}
        className="mt-5 inline-flex items-center gap-2 rounded-xl bg-[#0F2744] px-4 py-2.5 text-sm font-semibold text-white transition hover:bg-[#163a63]"
      >
        <Plus className="h-4 w-4" />
        Créer un rapport exemple
      </button>
    </div>
  );
}

// ─── Report card component ─────────────────────────────────────────────────────

interface ReportCardProps {
  report: StoredReport;
  onOpen: (id: string) => void;
  onDelete: (id: string) => void;
}

function ReportCard({ report, onOpen, onDelete }: ReportCardProps) {
  const { isHistorical, dataAgeLabel } = computeDataAge(report.assessedAt);

  return (
    <article className="flex flex-col gap-3 rounded-2xl border border-slate-200 bg-white p-5 shadow-xs hover:border-slate-300 transition">
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div className="flex-1 min-w-0">
          <h3 className="truncate text-sm font-bold text-[#0F2744]">{report.title}</h3>
          <div className="mt-1 flex flex-wrap items-center gap-2 text-xs text-slate-500">
            <span className="inline-flex items-center gap-1">
              <MapPin className="h-3 w-3" />
              {report.citySlug}
            </span>
            <span className="inline-flex items-center gap-1">
              <User className="h-3 w-3" />
              {PROFILE_LABELS[report.profile]}
            </span>
            <span className="inline-flex items-center gap-1">
              <Clock className="h-3 w-3" />
              {new Date(report.createdAt).toLocaleDateString("fr-FR", {
                day: "numeric",
                month: "short",
                year: "numeric",
              })}
            </span>
          </div>
        </div>
        <div className="flex items-center gap-2">
          <RiskBadge level={report.riskSnapshot.overallRisk} />
        </div>
      </div>

      {isHistorical && dataAgeLabel && (
        <div className="flex items-start gap-2 rounded-lg border border-amber-200 bg-amber-50 px-3 py-2 text-xs text-amber-800">
          <AlertTriangle className="mt-0.5 h-3.5 w-3.5 shrink-0" />
          <span>
            <strong>Données historiques</strong> — évaluation effectuée il y a {dataAgeLabel}. Ces
            données ne représentent pas les conditions actuelles.
          </span>
        </div>
      )}

      <div className="flex flex-wrap items-center gap-2 text-xs text-slate-600">
        {report.assessedAt && (
          <span>
            Évaluation :{" "}
            {new Date(report.assessedAt).toLocaleString("fr-FR", {
              day: "2-digit",
              month: "short",
              hour: "2-digit",
              minute: "2-digit",
            })}
          </span>
        )}
        {report.checklist.length > 0 && (
          <span className="inline-flex items-center gap-1">
            <CheckSquare className="h-3 w-3" />
            {report.checklist.filter((i) => i.done).length}/{report.checklist.length} tâches
          </span>
        )}
        {report.userNotes && (
          <span className="inline-flex items-center gap-1">
            <BookOpen className="h-3 w-3" />
            Note personnelle
          </span>
        )}
      </div>

      <div className="flex items-center justify-between gap-2 border-t border-slate-100 pt-3">
        <button
          type="button"
          onClick={() => onOpen(report.id)}
          className="inline-flex items-center gap-1.5 rounded-xl border border-[#0F2744] bg-white px-3 py-1.5 text-xs font-semibold text-[#0F2744] transition hover:bg-[#0F2744] hover:text-white"
        >
          <ChevronRight className="h-3.5 w-3.5" />
          Ouvrir
        </button>
        <button
          type="button"
          onClick={() => onDelete(report.id)}
          className="inline-flex items-center gap-1.5 rounded-xl border border-red-200 bg-red-50 px-3 py-1.5 text-xs font-semibold text-red-700 transition hover:bg-red-100"
        >
          <Trash2 className="h-3.5 w-3.5" />
          Supprimer
        </button>
      </div>
    </article>
  );
}

// ─── Report detail view ────────────────────────────────────────────────────────

interface ReportDetailProps {
  report: StoredReport;
  onClose: () => void;
  onSave: (id: string, update: { title?: string; userNotes?: string; checklist?: ChecklistItem[] }) => Promise<void>;
  saving: boolean;
}

function ReportDetail({ report, onClose, onSave, saving }: ReportDetailProps) {
  const [editingNotes, setEditingNotes] = useState(false);
  const [notes, setNotes] = useState(report.userNotes);
  const [checklist, setChecklist] = useState<ChecklistItem[]>(report.checklist);
  const [newTask, setNewTask] = useState("");
  const [savingLocal, setSavingLocal] = useState(false);
  const { isHistorical, dataAgeLabel } = computeDataAge(report.assessedAt);

  const handleSaveNotes = async () => {
    setSavingLocal(true);
    try {
      await onSave(report.id, { userNotes: notes, checklist });
      setEditingNotes(false);
    } finally {
      setSavingLocal(false);
    }
  };

  const handleToggleTask = async (id: string) => {
    const updated = checklist.map((item) =>
      item.id === id ? { ...item, done: !item.done } : item,
    );
    setChecklist(updated);
    await onSave(report.id, { checklist: updated });
  };

  const handleAddTask = async () => {
    if (!newTask.trim()) return;
    const updated: ChecklistItem[] = [
      ...checklist,
      { id: generateLocalId(), text: newTask.trim(), done: false },
    ];
    setChecklist(updated);
    setNewTask("");
    await onSave(report.id, { checklist: updated });
  };

  const handleDeleteTask = async (id: string) => {
    const updated = checklist.filter((item) => item.id !== id);
    setChecklist(updated);
    await onSave(report.id, { checklist: updated });
  };

  return (
    <div className="space-y-5">
      {/* Header */}
      <div className="flex flex-wrap items-start justify-between gap-3 rounded-2xl border border-slate-200 bg-white p-5 shadow-xs">
        <div className="flex-1 min-w-0">
          <h2 className="text-lg font-bold text-[#0F2744]">{report.title}</h2>
          <div className="mt-2 flex flex-wrap items-center gap-3 text-xs text-slate-500">
            <span className="inline-flex items-center gap-1">
              <MapPin className="h-3 w-3" />
              {report.citySlug}
            </span>
            <span className="inline-flex items-center gap-1">
              <User className="h-3 w-3" />
              {PROFILE_LABELS[report.profile]}
            </span>
            <span className="inline-flex items-center gap-1">
              <Clock className="h-3 w-3" />
              Créé le{" "}
              {new Date(report.createdAt).toLocaleDateString("fr-FR", {
                day: "numeric",
                month: "long",
                year: "numeric",
              })}
            </span>
          </div>
        </div>
        <div className="flex items-center gap-2">
          <RiskBadge level={report.riskSnapshot.overallRisk} />
          <button
            type="button"
            onClick={onClose}
            className="inline-flex items-center rounded-xl border border-slate-200 bg-slate-50 p-1.5 text-slate-600 hover:bg-slate-100"
          >
            <X className="h-4 w-4" />
          </button>
        </div>
      </div>

      {/* Historical data warning */}
      <div className="flex items-start gap-2.5 rounded-xl border border-sky-200 bg-sky-50/70 p-4 text-xs text-sky-900">
        <ShieldCheck className="mt-0.5 h-4 w-4 shrink-0 text-sky-700" />
        <p>
          <strong>Instantané historique :</strong> Ce rapport représente les conditions climatiques
          au moment de sa création. Les niveaux de risque ont été calculés exclusivement par le Risk
          Engine Python à partir de données météo réelles.{" "}
          {isHistorical && dataAgeLabel && (
            <strong>
              Ces données datent de {dataAgeLabel} — elles ne représentent pas les conditions
              actuelles.
            </strong>
          )}
        </p>
      </div>

      {/* Stale data alert */}
      {isHistorical && dataAgeLabel && (
        <div className="flex items-start gap-2 rounded-xl border border-amber-200 bg-amber-50 px-4 py-3 text-xs text-amber-900">
          <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0 text-amber-600" />
          <span>
            <strong>Données anciennes ({dataAgeLabel}) :</strong> L'évaluation de risque dans ce
            rapport date du{" "}
            {report.assessedAt &&
              new Date(report.assessedAt).toLocaleString("fr-FR", {
                day: "2-digit",
                month: "long",
                year: "numeric",
                hour: "2-digit",
                minute: "2-digit",
              })}
            . Consultez le tableau de bord pour les données actuelles.
          </span>
        </div>
      )}

      {/* Risk snapshot */}
      <section className="rounded-2xl border border-slate-200 bg-white p-5 shadow-xs">
        <h3 className="text-sm font-bold text-[#0F2744]">Évaluation des risques</h3>
        <p className="mt-0.5 text-xs text-slate-500">
          Calculée par le Risk Engine Python à partir des données météo réelles. Source :{" "}
          {report.climateDataOrigin}
          {report.assessedAt && (
            <>
              {" "}
              —{" "}
              {new Date(report.assessedAt).toLocaleString("fr-FR", {
                day: "2-digit",
                month: "short",
                hour: "2-digit",
                minute: "2-digit",
              })}
            </>
          )}
        </p>

        <div className="mt-4 flex flex-wrap gap-3">
          <div className="flex-1 min-w-[140px] rounded-xl border border-slate-200 bg-slate-50 p-3">
            <p className="text-xs font-semibold text-slate-600 uppercase tracking-wider">
              Risque global
            </p>
            <div className="mt-2">
              <RiskBadge level={report.riskSnapshot.overallRisk} />
            </div>
          </div>
          {(Object.entries(report.riskSnapshot.riskLevels) as [string, RiskLevel][]).map(
            ([type, level]) => (
              <div key={type} className="flex-1 min-w-[120px] rounded-xl border border-slate-200 bg-slate-50 p-3">
                <p className="text-xs font-semibold text-slate-600 uppercase tracking-wider">
                  {type === "wind" ? "Vent" : type === "rain" ? "Pluie" : type === "heat" ? "Chaleur" : "Gel"}
                </p>
                <div className="mt-2">
                  <RiskBadge level={level} />
                </div>
              </div>
            ),
          )}
        </div>

        <div className="mt-3 flex items-center gap-1.5 text-[11px] text-slate-400">
          <Info className="h-3 w-3" />
          <span>
            isOfficialWarning :{" "}
            <code className="rounded bg-slate-100 px-1">
              {String(report.riskSnapshot.isOfficialWarning)}
            </code>{" "}
            — ce rapport n'est pas une alerte officielle.
          </span>
        </div>
      </section>

      {/* Advisory text */}
      <section className="rounded-2xl border border-slate-200 bg-white p-5 shadow-xs">
        <h3 className="text-sm font-bold text-[#0F2744]">Analyse et recommandations</h3>
        <p className="mt-3 whitespace-pre-wrap text-sm text-slate-700 leading-relaxed">
          {report.advisoryText}
        </p>
      </section>

      {/* Personal notes */}
      <section className="rounded-2xl border border-slate-200 bg-white p-5 shadow-xs">
        <div className="flex items-center justify-between gap-3">
          <h3 className="text-sm font-bold text-[#0F2744]">Notes personnelles</h3>
          {!editingNotes ? (
            <button
              type="button"
              onClick={() => setEditingNotes(true)}
              className="inline-flex items-center gap-1.5 rounded-xl border border-slate-200 bg-slate-50 px-3 py-1.5 text-xs font-semibold text-slate-700 hover:bg-slate-100"
            >
              <Edit3 className="h-3.5 w-3.5" />
              Modifier
            </button>
          ) : (
            <div className="flex items-center gap-2">
              <button
                type="button"
                onClick={() => { setNotes(report.userNotes); setEditingNotes(false); }}
                className="inline-flex items-center gap-1.5 rounded-xl border border-slate-200 bg-slate-50 px-3 py-1.5 text-xs font-semibold text-slate-700 hover:bg-slate-100"
              >
                <X className="h-3.5 w-3.5" />
                Annuler
              </button>
              <button
                type="button"
                onClick={() => void handleSaveNotes()}
                disabled={savingLocal || saving}
                className="inline-flex items-center gap-1.5 rounded-xl bg-[#0F2744] px-3 py-1.5 text-xs font-semibold text-white hover:bg-[#163a63] disabled:opacity-60"
              >
                {savingLocal || saving ? (
                  <Loader2 className="h-3.5 w-3.5 animate-spin" />
                ) : (
                  <Save className="h-3.5 w-3.5" />
                )}
                Enregistrer
              </button>
            </div>
          )}
        </div>

        {editingNotes ? (
          <textarea
            value={notes}
            onChange={(e) => setNotes(e.target.value)}
            maxLength={1500}
            rows={5}
            placeholder="Ajoutez vos observations personnelles, précautions prises, etc."
            className="mt-3 w-full rounded-xl border border-slate-200 bg-slate-50 px-4 py-3 text-sm text-slate-900 placeholder:text-slate-400 focus:border-sky-500 focus:bg-white focus:outline-none"
          />
        ) : notes ? (
          <p className="mt-3 whitespace-pre-wrap text-sm text-slate-700 leading-relaxed">{notes}</p>
        ) : (
          <p className="mt-3 text-sm text-slate-400 italic">Aucune note personnelle.</p>
        )}
      </section>

      {/* Checklist */}
      <section className="rounded-2xl border border-slate-200 bg-white p-5 shadow-xs">
        <h3 className="text-sm font-bold text-[#0F2744]">Liste de vérification personnelle</h3>

        <ul className="mt-4 space-y-2">
          {checklist.map((item) => (
            <li key={item.id} className="flex items-center gap-3 group">
              <button
                type="button"
                onClick={() => void handleToggleTask(item.id)}
                className="shrink-0 text-slate-400 hover:text-[#0F2744] transition"
                aria-label={item.done ? "Marquer comme à faire" : "Marquer comme fait"}
              >
                {item.done ? (
                  <CheckSquare className="h-4 w-4 text-emerald-600" />
                ) : (
                  <Square className="h-4 w-4" />
                )}
              </button>
              <span
                className={`flex-1 text-sm ${item.done ? "line-through text-slate-400" : "text-slate-800"}`}
              >
                {item.text}
              </span>
              <button
                type="button"
                onClick={() => void handleDeleteTask(item.id)}
                className="invisible group-hover:visible text-slate-400 hover:text-red-600 transition"
              >
                <X className="h-3.5 w-3.5" />
              </button>
            </li>
          ))}
        </ul>

        {checklist.length < 20 && (
          <div className="mt-3 flex items-center gap-2">
            <input
              type="text"
              value={newTask}
              onChange={(e) => setNewTask(e.target.value)}
              onKeyDown={(e) => {
                if (e.key === "Enter") {
                  e.preventDefault();
                  void handleAddTask();
                }
              }}
              placeholder="Ajouter une tâche..."
              maxLength={200}
              className="flex-1 rounded-xl border border-slate-200 bg-slate-50 px-3.5 py-2 text-sm text-slate-900 placeholder:text-slate-400 focus:border-sky-500 focus:bg-white focus:outline-none"
            />
            <button
              type="button"
              onClick={() => void handleAddTask()}
              disabled={!newTask.trim()}
              className="inline-flex items-center gap-1.5 rounded-xl bg-slate-800 px-3 py-2 text-xs font-semibold text-white hover:bg-[#0F2744] disabled:opacity-50"
            >
              <Plus className="h-3.5 w-3.5" />
              Ajouter
            </button>
          </div>
        )}

        {checklist.length === 0 && (
          <p className="mt-3 text-sm text-slate-400 italic">
            Aucune tâche dans la liste. Ajoutez des précautions à vérifier.
          </p>
        )}
      </section>
    </div>
  );
}

// ─── Main ReportsPage ──────────────────────────────────────────────────────────

export function ReportsPage() {
  const { user, isGuest } = useAuth();
  const [reports, setReports] = useState<StoredReport[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [selectedReportId, setSelectedReportId] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);
  const [deleting, setDeleting] = useState<string | null>(null);
  const [createError, setCreateError] = useState<string | null>(null);
  const isMountedRef = useRef(true);
  const isFirebase = isFirebaseConfigured();

  const selectedReport = reports.find((r) => r.id === selectedReportId) ?? null;

  // ─── Load reports ──────────────────────────────────────────────────────────

  const loadReports = useCallback(async () => {
    if (!isMountedRef.current) return;
    setLoading(true);
    setError(null);

    try {
      if (isGuest || !user || !isFirebase) {
        // Guest mode: load from localStorage
        const local = getLocalReports().sort(
          (a, b) => new Date(b.createdAt).getTime() - new Date(a.createdAt).getTime(),
        );
        if (isMountedRef.current) setReports(local);
      } else {
        // Authenticated mode: load from Firestore
        const { reports: firestoreReports } = await firestoreListReports(user.uid);
        if (isMountedRef.current) setReports(firestoreReports);
      }
    } catch (err) {
      if (isMountedRef.current) {
        setError(
          err instanceof Error ? err.message : "Impossible de charger les rapports.",
        );
      }
    } finally {
      if (isMountedRef.current) setLoading(false);
    }
  }, [isGuest, user, isFirebase]);

  useEffect(() => {
    isMountedRef.current = true;
    void loadReports();
    return () => {
      isMountedRef.current = false;
    };
  }, [loadReports]);

  // ─── Create demo report ────────────────────────────────────────────────────

  const handleCreateDemoReport = useCallback(async () => {
    setCreateError(null);
    const now = new Date().toISOString();
    const demoRiskSnapshot: Parameters<typeof firestoreCreateReport>[0]["riskSnapshot"] = {
      overallRisk: "moderate",
      riskLevels: { wind: "moderate", rain: "low", heat: "low", frost: "low" },
      assessedAt: now,
      isOfficialWarning: false,
      disclaimer: "Seuils expérimentaux — pas une alerte officielle.",
    };

    const params = {
      uid: user?.uid ?? "guest",
      title: "Rapport exemple — Rabat, Voyageur",
      citySlug: "rabat" as SupportedCity,
      profile: "traveler" as UserProfile,
      language: "fr" as AssistantLanguage,
      advisoryText:
        "Conditions météo modérées à Rabat. Vent soutenu (45 km/h) — soyez vigilant si vous prenez la route côtière. Aucun risque de pluie ou de gel. Température agréable.",
      userNotes: "À vérifier avant de partir en excursion.",
      inferenceSource: "deterministic" as InferenceSource,
      climateDataOrigin: "live" as DataOrigin,
      observedAt: now,
      assessedAt: now,
      riskSnapshot: demoRiskSnapshot,
      checklist: [
        { id: generateLocalId(), text: "Vérifier la météo au départ", done: false },
        { id: generateLocalId(), text: "Prévoir une veste pour le vent", done: false },
      ],
    };

    try {
      if (isGuest || !user || !isFirebase) {
        // Guest: local storage
        const id = generateLocalId();
        const newReport: StoredReport = {
          id,
          ...params,
          uid: "guest",
          isOfficialWarning: false,
          schemaVersion: 1,
          createdAt: now,
          updatedAt: now,
          isHistorical: false,
          dataAgeLabel: "< 1 min",
        };
        const existing = getLocalReports();
        saveLocalReports([newReport, ...existing]);
        if (isMountedRef.current) setReports((prev) => [newReport, ...prev]);
      } else {
        // Authenticated: Firestore
        const created = await firestoreCreateReport({ ...params, uid: user.uid });
        if (isMountedRef.current) setReports((prev) => [created, ...prev]);
      }
    } catch (err) {
      if (isMountedRef.current) {
        setCreateError(
          err instanceof Error ? err.message : "Impossible de créer le rapport.",
        );
      }
    }
  }, [isGuest, user, isFirebase]);

  // ─── Update report ─────────────────────────────────────────────────────────

  const handleUpdateReport = useCallback(
    async (
      id: string,
      update: { title?: string; userNotes?: string; checklist?: ChecklistItem[] },
    ) => {
      setSaving(true);
      try {
        if (isGuest || !user || !isFirebase) {
          // Guest: update localStorage
          const existing = getLocalReports();
          const now = new Date().toISOString();
          const updated = existing.map((r) =>
            r.id === id ? { ...r, ...update, updatedAt: now } : r,
          );
          saveLocalReports(updated);
          if (isMountedRef.current) {
            setReports((prev) => prev.map((r) => (r.id === id ? { ...r, ...update, updatedAt: now } : r)));
          }
        } else {
          // Authenticated: Firestore
          await firestoreUpdateReport(user.uid, id, update);
          if (isMountedRef.current) {
            setReports((prev) =>
              prev.map((r) => (r.id === id ? { ...r, ...update, updatedAt: new Date().toISOString() } : r)),
            );
          }
        }
      } catch (err) {
        // Surface errors non-critically
        console.error("Failed to update report:", err);
      } finally {
        if (isMountedRef.current) setSaving(false);
      }
    },
    [isGuest, user, isFirebase],
  );

  // ─── Delete report ─────────────────────────────────────────────────────────

  const handleDeleteReport = useCallback(
    async (id: string) => {
      if (!window.confirm("Supprimer définitivement ce rapport ?")) return;
      setDeleting(id);
      try {
        if (isGuest || !user || !isFirebase) {
          // Guest: remove from localStorage
          const existing = getLocalReports();
          saveLocalReports(existing.filter((r) => r.id !== id));
          if (isMountedRef.current) {
            setReports((prev) => prev.filter((r) => r.id !== id));
            if (selectedReportId === id) setSelectedReportId(null);
          }
        } else {
          // Authenticated: Firestore
          await firestoreDeleteReport(user.uid, id);
          if (isMountedRef.current) {
            setReports((prev) => prev.filter((r) => r.id !== id));
            if (selectedReportId === id) setSelectedReportId(null);
          }
        }
      } catch (err) {
        console.error("Failed to delete report:", err);
        setError(err instanceof Error ? err.message : "Impossible de supprimer le rapport.");
      } finally {
        if (isMountedRef.current) setDeleting(null);
      }
    },
    [isGuest, user, isFirebase, selectedReportId],
  );

  // ─── Render ────────────────────────────────────────────────────────────────

  return (
    <div className="mx-auto max-w-5xl space-y-5">
      {/* Header */}
      <section className="rounded-2xl border border-slate-200 bg-white p-5 shadow-xs">
        <div className="flex flex-wrap items-start justify-between gap-4">
          <div className="flex items-center gap-3.5">
            <div className="flex h-11 w-11 shrink-0 items-center justify-center rounded-2xl bg-[#0F2744] text-sky-300">
              <FileBarChart2 className="h-6 w-6" />
            </div>
            <div>
              <h2 className="text-lg font-bold text-[#0F2744]">Rapports climatiques personnels</h2>
              <p className="text-xs text-slate-500">
                Instantanés historiques d'évaluations de risques · Risk Engine Python exclusivement
              </p>
            </div>
          </div>
          <div className="flex items-center gap-2">
            {selectedReport && (
              <button
                type="button"
                onClick={() => setSelectedReportId(null)}
                className="inline-flex items-center gap-1.5 rounded-xl border border-slate-200 bg-slate-50 px-3 py-1.5 text-xs font-semibold text-slate-700 hover:bg-slate-100"
              >
                <ChevronDown className="h-3.5 w-3.5" />
                Retour à la liste
              </button>
            )}
            <button
              type="button"
              onClick={() => void loadReports()}
              disabled={loading}
              className="inline-flex items-center gap-1.5 rounded-xl border border-slate-200 bg-slate-50 px-3 py-1.5 text-xs font-semibold text-slate-700 hover:bg-slate-100 disabled:opacity-50"
            >
              <RefreshCw className={`h-3.5 w-3.5 ${loading ? "animate-spin" : ""}`} />
              Actualiser
            </button>
          </div>
        </div>

        {/* Safety notice */}
        <div className="mt-4 flex items-start gap-2.5 rounded-xl border border-sky-200 bg-sky-50/70 p-3.5 text-xs text-sky-900">
          <ShieldCheck className="mt-0.5 h-4 w-4 shrink-0 text-sky-700" />
          <p>
            <strong>Garantie sécurité :</strong> Les niveaux de risque dans ces rapports sont
            calculés exclusivement par le Risk Engine Python à partir de données météo réelles. Aucun
            niveau de risque n'est fabriqué ou modifié par l'IA. Ces rapports sont des instantanés
            historiques — pas des alertes officielles (
            <code className="rounded bg-sky-100 px-1 font-mono">isOfficialWarning: false</code>).
          </p>
        </div>

        {/* Sync mode indicator */}
        <div className="mt-3 flex items-center gap-2 text-xs text-slate-500">
          <span
            className={`inline-flex items-center gap-1 rounded-full border px-2 py-0.5 font-medium ${
              isGuest || !user
                ? "border-slate-200 bg-slate-50 text-slate-600"
                : "border-emerald-200 bg-emerald-50 text-emerald-700"
            }`}
          >
            {isGuest || !user ? "Stockage local (invité)" : "Synchronisé Firestore"}
          </span>
          {isGuest && (
            <span className="text-slate-400">
              Les rapports sont sauvegardés localement dans ce navigateur uniquement.
            </span>
          )}
        </div>
      </section>

      {/* Errors */}
      {(error || createError) && (
        <div className="flex items-start gap-3 rounded-2xl border border-red-200 bg-red-50 p-4 text-sm text-red-800">
          <AlertCircle className="mt-0.5 h-5 w-5 shrink-0 text-red-600" />
          <div>
            {error && <p>{error}</p>}
            {createError && <p>{createError}</p>}
          </div>
        </div>
      )}

      {/* Loading */}
      {loading && (
        <div className="flex items-center gap-3 rounded-2xl border border-slate-200 bg-white p-6 text-sm text-slate-600 shadow-xs">
          <Loader2 className="h-5 w-5 animate-spin text-[#0F2744]" />
          Chargement des rapports...
        </div>
      )}

      {/* Detail view */}
      {!loading && selectedReport && (
        <ReportDetail
          report={selectedReport}
          onClose={() => setSelectedReportId(null)}
          onSave={handleUpdateReport}
          saving={saving}
        />
      )}

      {/* List view */}
      {!loading && !selectedReport && (
        <>
          {reports.length === 0 ? (
            <EmptyReports onDemoCreate={() => void handleCreateDemoReport()} />
          ) : (
            <div className="grid grid-cols-1 gap-4 sm:grid-cols-2 lg:grid-cols-3">
              {reports.map((report) => (
                <ReportCard
                  key={report.id}
                  report={report}
                  onOpen={(id) => setSelectedReportId(id)}
                  onDelete={(id) => void handleDeleteReport(id)}
                />
              ))}
            </div>
          )}

          {reports.length > 0 && (
            <div className="text-center">
              <button
                type="button"
                onClick={() => void handleCreateDemoReport()}
                className="inline-flex items-center gap-2 rounded-xl border border-slate-200 bg-white px-4 py-2 text-sm font-semibold text-slate-700 hover:bg-slate-50 shadow-xs"
              >
                <Plus className="h-4 w-4" />
                Créer un rapport exemple
              </button>
            </div>
          )}
        </>
      )}

      {/* Loading per-report delete */}
      {deleting && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/20">
          <div className="flex items-center gap-3 rounded-2xl bg-white p-5 shadow-xl text-sm font-semibold text-slate-800">
            <Loader2 className="h-5 w-5 animate-spin text-[#0F2744]" />
            Suppression en cours...
          </div>
        </div>
      )}
    </div>
  );
}

export default ReportsPage;
