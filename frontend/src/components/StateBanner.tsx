import { AlertCircle, Inbox, Loader2, RefreshCw } from "lucide-react";

interface LoadingStateProps {
  message?: string;
}

export function LoadingState({
  message = "Fetching live climate telemetry...",
}: LoadingStateProps) {
  return (
    <div className="flex flex-col items-center justify-center rounded-2xl border border-slate-200 bg-white px-6 py-14 text-center shadow-xs">
      <Loader2 className="h-8 w-8 animate-spin text-[#0F2744]" />
      <p className="mt-3 text-sm font-medium text-slate-700">{message}</p>
    </div>
  );
}

interface ErrorStateProps {
  title?: string;
  message: string;
  onRetry?: () => void;
}

export function ErrorState({
  title = "Unable to load live data",
  message,
  onRetry,
}: ErrorStateProps) {
  return (
    <div className="flex flex-col items-center justify-center rounded-2xl border border-red-200 bg-red-50 px-6 py-12 text-center">
      <AlertCircle className="h-9 w-9 text-red-600" />
      <h3 className="mt-3 text-base font-bold text-red-900">{title}</h3>
      <p className="mt-1.5 max-w-md text-sm text-red-700">{message}</p>
      {onRetry && (
        <button
          type="button"
          onClick={onRetry}
          className="mt-4 inline-flex items-center gap-2 rounded-xl bg-red-600 px-4 py-2 text-sm font-semibold text-white hover:bg-red-700"
        >
          <RefreshCw className="h-4 w-4" />
          Retry Request
        </button>
      )}
    </div>
  );
}

interface EmptyStateProps {
  title: string;
  description: string;
  actionLabel?: string;
  onAction?: () => void;
}

export function EmptyState({
  title,
  description,
  actionLabel,
  onAction,
}: EmptyStateProps) {
  return (
    <div className="flex flex-col items-center justify-center rounded-2xl border border-dashed border-slate-300 bg-white px-6 py-14 text-center">
      <Inbox className="h-9 w-9 text-slate-400" />
      <h3 className="mt-3 text-base font-bold text-slate-800">{title}</h3>
      <p className="mt-1.5 max-w-md text-sm text-slate-500">{description}</p>
      {actionLabel && onAction && (
        <button
          type="button"
          onClick={onAction}
          className="mt-4 rounded-xl bg-[#0F2744] px-4 py-2 text-sm font-semibold text-white hover:bg-[#163a63]"
        >
          {actionLabel}
        </button>
      )}
    </div>
  );
}

interface PartialErrorBannerProps {
  errorCount: number;
  loadedCount: number;
}

export function PartialErrorBanner({
  errorCount,
  loadedCount,
}: PartialErrorBannerProps) {
  if (errorCount <= 0 || loadedCount <= 0) {
    return null;
  }

  return (
    <div
      role="alert"
      className="rounded-xl border border-orange-200 bg-orange-50 px-4 py-3 text-xs text-orange-800"
    >
      <strong>Partial upstream error:</strong> {errorCount} city{" "}
      {errorCount === 1 ? "query" : "queries"} could not be loaded from
      Open-Meteo. Unavailable cities are explicitly marked and never replaced
      with synthetic weather data.
    </div>
  );
}
