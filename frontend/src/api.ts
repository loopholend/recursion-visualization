import type { AnyTraceResponse, TraceRequest, TraceResponse } from "./types";

const API_BASE = (import.meta.env.VITE_API_BASE ?? "/api").replace(/\/$/, "");
const REQUEST_TIMEOUT_MS = 12000;

export interface HealthResponse {
  status: string;
  service: string;
}

export interface SyntaxDiagnostic {
  message: string;
  line: number | null;
  column: number | null;
  end_line: number | null;
  end_column: number | null;
  preview: string | null;
}

export interface SyntaxValidationResponse {
  valid: boolean;
  diagnostics: SyntaxDiagnostic[];
  transformed_code: string | null;
  recursive_functions: string[];
  entrypoint_preview: string | null;
}

export class ApiError extends Error {
  status?: number;
  url: string;
  details?: unknown;

  constructor(message: string, url: string, status?: number, details?: unknown) {
    super(message);
    this.name = "ApiError";
    this.status = status;
    this.url = url;
    this.details = details;
  }
}

function apiUrl(path: string) {
  const normalizedPath = path.startsWith("/") ? path : `/${path}`;
  return `${API_BASE}${normalizedPath}`;
}

function formatBackendDetail(payload: unknown, fallback: string) {
  if (typeof payload === "object" && payload && "detail" in payload) {
    const detail = (payload as { detail: unknown }).detail;
    if (typeof detail === "string") return detail;
    if (typeof detail === "object" && detail && "error" in detail) {
      const error = String((detail as { error: unknown }).error);
      const tb = "traceback" in detail ? `\n\n${String((detail as { traceback: unknown }).traceback)}` : "";
      return `${error}${tb}`;
    }
    return JSON.stringify(detail, null, 2);
  }
  if (typeof payload === "string" && payload.trim()) {
    return payload.trim().slice(0, 1000);
  }
  return fallback;
}

async function fetchJson<T>(path: string, init?: RequestInit): Promise<T> {
  const url = apiUrl(path);
  const controller = new AbortController();
  const timeoutId = window.setTimeout(() => controller.abort(), REQUEST_TIMEOUT_MS);

  console.debug("[api] request", {
    method: init?.method ?? "GET",
    url,
    apiBase: API_BASE,
  });

  try {
    const response = await fetch(url, {
      ...init,
      signal: controller.signal,
      headers: {
        Accept: "application/json",
        ...(init?.headers ?? {}),
      },
    });
    const contentType = response.headers.get("content-type") ?? "";
    const payload = contentType.includes("application/json")
      ? await response.json()
      : await response.text();

    console.debug("[api] response", {
      url,
      status: response.status,
      ok: response.ok,
      contentType,
      payloadPreview: typeof payload === "string" ? payload.slice(0, 240) : payload,
    });

    if (!response.ok) {
      const detail = formatBackendDetail(payload, `HTTP ${response.status}`);
      throw new ApiError(detail, url, response.status, payload);
    }

    if (!contentType.includes("application/json")) {
      throw new ApiError(
        `Expected JSON from ${url}, received ${contentType || "unknown content type"}`,
        url,
        response.status,
        payload,
      );
    }

    return payload as T;
  } catch (error) {
    if (error instanceof ApiError) {
      console.error("[api] backend error", error);
      throw error;
    }

    const message =
      error instanceof DOMException && error.name === "AbortError"
        ? `Request timed out after ${REQUEST_TIMEOUT_MS / 1000}s: ${url}`
        : `Network request failed: ${url}. Verify the FastAPI backend is running on http://127.0.0.1:8000 and Vite proxy is active.`;

    console.error("[api] network failure", {
      url,
      apiBase: API_BASE,
      error,
    });
    throw new ApiError(message, url, undefined, error);
  } finally {
    window.clearTimeout(timeoutId);
  }
}

export function getApiBase() {
  return API_BASE;
}

export async function checkBackendHealth(): Promise<HealthResponse> {
  return fetchJson<HealthResponse>("/health");
}

export async function validateSyntax(code: string, language: string): Promise<SyntaxValidationResponse> {
  return fetchJson<SyntaxValidationResponse>("/validate", {
    method: "POST",
    headers: {
      "Content-Type": "application/json",
    },
    body: JSON.stringify({ code, language }),
  });
}

export async function traceRecursion(request: TraceRequest): Promise<AnyTraceResponse> {
  const response = await fetchJson<AnyTraceResponse>("/trace", {
    method: "POST",
    headers: {
      "Content-Type": "application/json",
    },
    body: JSON.stringify(request),
  });

  // Step mode response — has snapshots[] and total_steps
  if (response && typeof response === "object" && "mode" in response) {
    if (response.mode === "step") {
      if (!Array.isArray((response as { snapshots?: unknown }).snapshots)) {
        throw new ApiError("Step trace response missing snapshots array", apiUrl("/trace"), 200, response);
      }
      return response;
    }
    // Recursion mode — has snapshots[] and final_tree[]
    const rr = response as TraceResponse;
    if (!Array.isArray(rr.snapshots) || !Array.isArray(rr.final_tree)) {
      throw new ApiError("Trace response was JSON but did not contain snapshots/final_tree arrays", apiUrl("/trace"), 200, response);
    }
    return rr;
  }

  // Fallback: no mode field — detect by shape (old recursion response)
  const anyR = response as Record<string, unknown>;
  if (Array.isArray(anyR["snapshots"]) && Array.isArray(anyR["final_tree"])) {
    return { mode: "recursion", ...anyR } as TraceResponse;
  }
  if (Array.isArray(anyR["snapshots"]) && "total_steps" in anyR) {
    return { mode: "step", ...anyR } as AnyTraceResponse;
  }

  throw new ApiError("Unrecognized trace response shape", apiUrl("/trace"), 200, response);
}
