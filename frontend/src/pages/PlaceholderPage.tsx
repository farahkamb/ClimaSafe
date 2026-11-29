import type { LucideIcon } from "lucide-react";
import { Clock, ShieldCheck } from "lucide-react";
import { Link } from "react-router-dom";

interface PlaceholderPageProps {
  title: string;
  subtitle: string;
  Icon: LucideIcon;
  plannedItems: string[];
  safetyNote: string;
}

export function PlaceholderPage({
  title,
  subtitle,
  Icon,
  plannedItems,
  safetyNote,
}: PlaceholderPageProps) {
  return (
    <div className="mx-auto max-w-3xl space-y-6">
      <div className="rounded-2xl border border-slate-200 bg-white p-8 shadow-xs">
        <div className="flex flex-wrap items-start justify-between gap-4">
          <div className="flex items-center gap-4">
            <div className="flex h-12 w-12 items-center justify-center rounded-2xl bg-[#0F2744] text-sky-300">
              <Icon className="h-6 w-6" />
            </div>
            <div>
              <span className="inline-flex items-center gap-1.5 rounded-full bg-slate-100 px-2.5 py-0.5 text-xs font-semibold text-slate-600">
                <Clock className="h-3 w-3" />
                Placeholder · Future Phase
              </span>
              <h2 className="mt-1.5 text-xl font-bold text-[#0F2744]">
                {title}
              </h2>
            </div>
          </div>
        </div>

        <p className="mt-4 text-sm leading-relaxed text-slate-600">{subtitle}</p>

        <div className="mt-6 rounded-xl border border-slate-200 bg-slate-50 p-4">
          <h3 className="text-xs font-bold tracking-wider text-slate-700 uppercase">
            Planned Scope (Not Active in Phases 1–3)
          </h3>
          <ul className="mt-2.5 space-y-1.5 text-sm text-slate-600">
            {plannedItems.map((item) => (
              <li key={item} className="flex items-start gap-2">
                <span className="mt-1.5 h-1.5 w-1.5 shrink-0 rounded-full bg-[#0F2744]" />
                <span>{item}</span>
              </li>
            ))}
          </ul>
        </div>

        <div className="mt-5 flex items-start gap-2.5 rounded-xl border border-sky-200 bg-sky-50/70 p-4 text-xs text-sky-900">
          <ShieldCheck className="mt-0.5 h-4 w-4 shrink-0 text-sky-700" />
          <p>{safetyNote}</p>
        </div>

        <div className="mt-6">
          <Link
            to="/"
            className="inline-flex items-center rounded-xl bg-[#0F2744] px-4 py-2 text-sm font-semibold text-white hover:bg-[#163a63]"
          >
            Return to Live Dashboard
          </Link>
        </div>
      </div>
    </div>
  );
}
