import type { ReactNode } from "react";
import type { LucideIcon } from "lucide-react";

interface SummaryCardProps {
  title: string;
  value: string;
  subtitle: string;
  Icon: LucideIcon;
  iconBgClass?: string;
  iconTextClass?: string;
  badge?: ReactNode;
}

export function SummaryCard({
  title,
  value,
  subtitle,
  Icon,
  iconBgClass = "bg-slate-100",
  iconTextClass = "text-[#0F2744]",
  badge,
}: SummaryCardProps) {
  return (
    <div className="rounded-2xl border border-slate-200 bg-white p-5 shadow-xs">
      <div className="flex items-start justify-between gap-3">
        <div>
          <p className="text-xs font-semibold tracking-wider text-slate-500 uppercase">
            {title}
          </p>
          <div className="mt-2 flex items-center gap-2.5">
            <span className="text-2xl font-bold tracking-tight text-[#0F2744]">
              {value}
            </span>
            {badge}
          </div>
          <p className="mt-1.5 text-xs text-slate-500">{subtitle}</p>
        </div>
        <div
          className={`flex h-10 w-10 shrink-0 items-center justify-center rounded-xl ${iconBgClass} ${iconTextClass}`}
        >
          <Icon className="h-5 w-5" />
        </div>
      </div>
    </div>
  );
}
