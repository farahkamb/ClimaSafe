import {
  CloudRain,
  Flame,
  Snowflake,
  Wind,
  type LucideIcon,
} from "lucide-react";
import type { RiskLevel, RiskThresholdSpec, RiskType } from "../types/climate";

interface RiskVisualMeta {
  label: string;
  hex: string;
  badgeClass: string;
  dotClass: string;
}

export const RISK_VISUAL_META: Record<RiskLevel, RiskVisualMeta> = {
  low: {
    label: "Low Risk",
    hex: "#16a34a",
    badgeClass: "bg-emerald-50 text-emerald-700 border-emerald-200",
    dotClass: "bg-emerald-500",
  },
  moderate: {
    label: "Moderate Risk",
    hex: "#ea580c",
    badgeClass: "bg-orange-50 text-orange-700 border-orange-200",
    dotClass: "bg-orange-500",
  },
  high: {
    label: "High Risk",
    hex: "#dc2626",
    badgeClass: "bg-red-50 text-red-700 border-red-200",
    dotClass: "bg-red-600",
  },
};

export const UNAVAILABLE_MARKER_HEX = "#64748b";

export function getRiskColorHex(level: RiskLevel | null | undefined): string {
  if (!level) {
    return UNAVAILABLE_MARKER_HEX;
  }
  return RISK_VISUAL_META[level].hex;
}

export interface RiskTypeMeta {
  title: string;
  Icon: LucideIcon;
  accentBg: string;
  accentText: string;
}

export const RISK_TYPE_META: Record<RiskType, RiskTypeMeta> = {
  wind: {
    title: "Strong Wind",
    Icon: Wind,
    accentBg: "bg-sky-50",
    accentText: "text-sky-700",
  },
  rain: {
    title: "Heavy Rain",
    Icon: CloudRain,
    accentBg: "bg-blue-50",
    accentText: "text-blue-700",
  },
  heat: {
    title: "Extreme Heat",
    Icon: Flame,
    accentBg: "bg-amber-50",
    accentText: "text-amber-700",
  },
  frost: {
    title: "Frost",
    Icon: Snowflake,
    accentBg: "bg-indigo-50",
    accentText: "text-indigo-700",
  },
};

export function formatClimateNumber(value: number): string {
  if (!Number.isFinite(value)) {
    return String(value);
  }
  const normalized = Object.is(value, -0) || value === 0 ? 0 : value;
  if (Number.isInteger(normalized)) {
    return normalized.toFixed(0);
  }
  return String(Number(normalized.toPrecision(12)));
}

export function formatRiskThresholdsLabel(
  thresholds: RiskThresholdSpec,
  unit: string,
): string {
  const mod = formatClimateNumber(thresholds.moderate);
  const high = formatClimateNumber(thresholds.high);
  const trimmedUnit = unit.trim();
  const unitSuffix = trimmedUnit ? ` ${trimmedUnit}` : "";

  if (thresholds.direction === "lower") {
    return `Low > ${mod} · Moderate ${high} to ${mod} · High < ${high}${unitSuffix}`;
  }

  return `Low < ${mod} · Moderate ${mod} to < ${high} · High >= ${high}${unitSuffix}`;
}

interface RiskBadgeProps {
  level: RiskLevel | null | undefined;
  size?: "sm" | "md";
}

export function RiskBadge({ level, size = "md" }: RiskBadgeProps) {
  const paddingClass =
    size === "sm" ? "px-2 py-0.5 text-xs" : "px-2.5 py-1 text-xs";

  if (!level) {
    return (
      <span
        className={`inline-flex items-center gap-1.5 rounded-full border border-slate-200 bg-slate-100 font-semibold text-slate-600 ${paddingClass}`}
      >
        <span className="h-2 w-2 rounded-full bg-slate-400" />
        Unavailable
      </span>
    );
  }

  const meta = RISK_VISUAL_META[level];
  return (
    <span
      className={`inline-flex items-center gap-1.5 rounded-full border font-semibold ${meta.badgeClass} ${paddingClass}`}
    >
      <span className={`h-2 w-2 rounded-full ${meta.dotClass}`} />
      {meta.label}
    </span>
  );
}
