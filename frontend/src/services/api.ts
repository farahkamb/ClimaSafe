import type { CityRiskResponse, HealthResponse, WeatherResponse } from "../types/climate";

const DEFAULT_API_BASE_URL = import.meta.env.DEV ? "http://localhost:8000" : "";

export const API_BASE_URL = (
  import.meta.env.VITE_API_BASE_URL ?? DEFAULT_API_BASE_URL
).replace(/\/+$/, "");

export class ApiClientError extends Error {
  readonly statusCode: number | null;
  readonly isCancelled: boolean;

  constructor(
    message: string,
    statusCode: number | null = null,
    isCancelled: boolean = false,
  ) {
    super(message);
    this.name = "ApiClientError";
    this.statusCode = statusCode;
    this.isCancelled = isCancelled;
  }
}

function isAbortLikeError(error: unknown): boolean {
  if (typeof DOMException !== "undefined" && error instanceof DOMException) {
    return error.name === "AbortError";
  }
  return error instanceof Error && error.name === "AbortError";
}

async function requestJson<T>(path: string, signal?: AbortSignal): Promise<T> {
  const controller = new AbortController();
  let didTimeout = false;
  let cancelledByParent = false;

  const timeoutId = window.setTimeout(() => {
    didTimeout = true;
    controller.abort();
  }, 15000);

  const onParentAbort = () => {
    cancelledByParent = true;
    controller.abort();
  };
  if (signal) {
    if (signal.aborted) {
      window.clearTimeout(timeoutId);
      throw new ApiClientError("Request was cancelled.", null, true);
    }
    signal.addEventListener("abort", onParentAbort, { once: true });
  }

  try {
    const response = await fetch(`${API_BASE_URL}${path}`, {
      method: "GET",
      headers: {
        Accept: "application/json",
      },
      signal: controller.signal,
    });

    if (!response.ok) {
      let detail = `Backend returned HTTP ${response.status}`;
      try {
        const body = (await response.json()) as { detail?: string };
        if (body && typeof body.detail === "string" && body.detail.trim()) {
          detail = body.detail;
        }
      } catch {
        // Keep generic HTTP error message when body is not JSON.
      }
      throw new ApiClientError(detail, response.status);
    }

    return (await response.json()) as T;
  } catch (err) {
    if (err instanceof ApiClientError) {
      throw err;
    }
    if (cancelledByParent || signal?.aborted) {
      throw new ApiClientError("Request was cancelled.", null, true);
    }
    if (didTimeout || isAbortLikeError(err)) {
      throw new ApiClientError("Request timed out after 15 seconds.", 504);
    }
    throw new ApiClientError(
      "Unable to reach ClimaSafe backend API. Verify the FastAPI server is running.",
    );
  } finally {
    window.clearTimeout(timeoutId);
    if (signal) {
      signal.removeEventListener("abort", onParentAbort);
    }
  }
}

export function fetchHealth(signal?: AbortSignal): Promise<HealthResponse> {
  return requestJson<HealthResponse>("/api/health", signal);
}

export function fetchCityWeather(
  citySlug: string,
  signal?: AbortSignal,
): Promise<WeatherResponse> {
  return requestJson<WeatherResponse>(
    `/api/weather/${encodeURIComponent(citySlug)}`,
    signal,
  );
}

export function fetchCityRisk(
  citySlug: string,
  signal?: AbortSignal,
): Promise<CityRiskResponse> {
  return requestJson<CityRiskResponse>(
    `/api/risk/${encodeURIComponent(citySlug)}`,
    signal,
  );
}
