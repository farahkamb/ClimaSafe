import type { RiskItem } from "../types/climate";
import {
  RISK_TYPE_META,
  RiskBadge,
  formatClimateNumber,
  formatRiskThresholdsLabel,
} from "./RiskBadge";

const CASABLANCA_EVALUATED_FORMATTER = new Intl.DateTimeFormat("en-GB", {
  timeZone: "Africa/Casablanca",
  year: "numeric",
  month: "short",
  day: "2-digit",
  hour: "2-digit",
  minute: "2-digit",
  second: "2-digit",
  hour12: false,
});

function formatEvaluatedTimestamp(isoTimestamp: string): string {
  const parsed = new Date(isoTimestamp);
  if (Number.isNaN(parsed.getTime())) {
    return isoTimestamp;
  }
  return `${CASABLANCA_EVALUATED_FORMATTER.format(parsed)} (Africa/Casablanca)`;
}

interface RiskBreakdownCardProps {
  item: RiskItem;
}

export function RiskBreakdownCard({ item }: RiskBreakdownCardProps) {
  const meta = RISK_TYPE_META[item.risk_type];
  const { Icon } = meta;
  const thresholdsLabel = formatRiskThresholdsLabel(item.thresholds, item.unit);

  return (
    <div className="flex flex-col justify-between rounded-2xl border border-slate-200 bg-white p-5 shadow-xs">
      <div>
        <div className="flex items-start justify-between gap-3">
          <div className="flex items-center gap-3">
            <div
              className={`flex h-10 w-10 items-center justify-center rounded-xl ${meta.accentBg} ${meta.accentText}`}
            >
              <Icon className="h-5 w-5" />
            </div>
            <div>
              <h3 className="text-base font-bold text-[#0F2744]">
                {meta.title}
              </h3>
              <p className="text-xs text-slate-500">{thresholdsLabel}</p>
            </div>
          </div>
          <RiskBadge level={item.risk_level} size="sm" />
        </div>

        <div className="mt-4 flex items-baseline gap-1.5">
          <span className="text-3xl font-bold tracking-tight text-slate-900">
            {formatClimateNumber(item.measured_value)}
          </span>
          <span className="text-sm font-semibold text-slate-500">
            {item.unit}
          </span>
        </div>

        <p className="mt-3 text-sm leading-relaxed text-slate-600">
          {item.explanation}
        </p>
      </div>

      <div className="mt-4 border-t border-slate-100 pt-2.5 text-[11px] text-slate-400">
        Evaluated: {formatEvaluatedTimestamp(item.timestamp)}
      </div>
    </div>
  );
}
