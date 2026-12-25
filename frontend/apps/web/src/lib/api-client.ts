import type {
  AiChatRequest,
  ApiErrorDetail,
  ApiResponse,
} from "@clearport/contracts";

export const API_BASE_URL =
  process.env.NEXT_PUBLIC_API_BASE_URL ?? "/api/v1";

export class ApiClientError extends Error {
  public readonly status: number;
  public readonly code: string;
  public readonly details?: ApiErrorDetail[];
  public readonly requestId?: string;

  constructor(
    status: number,
    code: string,
    message: string,
    details?: ApiErrorDetail[],
    requestId?: string,
  ) {
    super(message);
    this.name = "ApiClientError";
    this.status = status;
    this.code = code;
    this.details = details;
    this.requestId = requestId;
  }
}

let csrfTokenCache: string | null = null;

export function setApiCsrfToken(token: string | null): void {
  csrfTokenCache = token;
}

function makeRequestId(): string {
  if (typeof crypto !== "undefined" && typeof crypto.randomUUID === "function") {
    return crypto.randomUUID();
  }
  return `req-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`;
}

export async function apiRequest<T>(
  path: string,
  init: RequestInit = {},
): Promise<T> {
  const method = (init.method ?? "GET").toUpperCase();
  const headers = new Headers(init.headers);
  headers.set("X-Request-Id", makeRequestId());

  if (init.body && !headers.has("Content-Type")) {
    headers.set("Content-Type", "application/json");
  }
  if (!["GET", "HEAD", "OPTIONS"].includes(method) && csrfTokenCache) {
    headers.set("X-CSRF-Token", csrfTokenCache);
  }

  const res = await fetch(`${API_BASE_URL}${path}`, {
    ...init,
    method,
    headers,
    credentials: "include",
    cache: "no-store",
  });

  let parsed: ApiResponse<T> | null = null;
  try {
    parsed = (await res.json()) as ApiResponse<T>;
  } catch {
    throw new ApiClientError(res.status, "INVALID_RESPONSE", "Server returned a non-JSON response.");
  }

  if (!res.ok || !parsed.success) {
    if (parsed && !parsed.success) {
      throw new ApiClientError(
        res.status,
        parsed.error.code,
        parsed.error.message,
        parsed.error.details,
        parsed.meta?.requestId,
      );
    }
    throw new ApiClientError(res.status, "HTTP_ERROR", `Request failed with status ${res.status}`);
  }

  return parsed.data;
}

export async function streamAiChat(
  payload: AiChatRequest,
  onDelta: (accumulated: string) => void,
  signal?: AbortSignal,
): Promise<string> {
  const headers: Record<string, string> = {
    "Content-Type": "application/json",
    "X-Request-Id": makeRequestId(),
  };
  if (csrfTokenCache) {
    headers["X-CSRF-Token"] = csrfTokenCache;
  }

  const res = await fetch(`${API_BASE_URL}/ai/chat`, {
    method: "POST",
    headers,
    credentials: "include",
    body: JSON.stringify(payload),
    signal,
  });

  if (!res.ok || !res.body) {
    const errText = await res.text().catch(() => "AI assistant request failed.");
    throw new ApiClientError(res.status, "AI_STREAM_ERROR", errText || "AI assistant could not respond.");
  }

  const reader = res.body.getReader();
  const decoder = new TextDecoder();
  let accumulated = "";

  for (;;) {
    const { done, value } = await reader.read();
    if (done) break;
    accumulated += decoder.decode(value, { stream: true });
    onDelta(accumulated);
  }

  return accumulated;
}

export interface ExtractedDocumentResponse {
  fileName: string;
  mimeType: string;
  pages: number;
  needsOcr: boolean;
  extractedText: string;
  detectedDocType: string;
  parserUsed?: string;
}

const MAX_UPLOAD_BYTES = Math.floor(4.2 * 1024 * 1024);

export async function extractDocumentFile(file: File): Promise<ExtractedDocumentResponse> {
  if (file.size > MAX_UPLOAD_BYTES) {
    throw new ApiClientError(
      413,
      "PAYLOAD_TOO_LARGE",
      `"${file.name}" is ${(file.size / (1024 * 1024)).toFixed(1)} MB. Max upload size is 4.2 MB per PDF.`,
    );
  }

  const form = new FormData();
  form.append("file", file);

  const headers: Record<string, string> = {
    "X-Request-Id": makeRequestId(),
  };
  if (csrfTokenCache) {
    headers["X-CSRF-Token"] = csrfTokenCache;
  }

  const res = await fetch(`${API_BASE_URL}/documents/extract`, {
    method: "POST",
    headers,
    credentials: "include",
    body: form,
  });

  const rawText = await res.text();
  let parsed: ApiResponse<ExtractedDocumentResponse> | null = null;
  try {
    parsed = rawText ? (JSON.parse(rawText) as ApiResponse<ExtractedDocumentResponse>) : null;
  } catch {
    parsed = null;
  }

  if (!res.ok || !parsed?.success) {
    if (parsed && !parsed.success) {
      throw new ApiClientError(
        res.status,
        parsed.error.code,
        parsed.error.message,
        parsed.error.details,
        parsed.meta?.requestId,
      );
    }
    throw new ApiClientError(
      res.status,
      res.status === 413 ? "PAYLOAD_TOO_LARGE" : "UPLOAD_ERROR",
      res.status === 413
        ? `"${file.name}" exceeds the 4.2 MB upload limit.`
        : `Could not extract "${file.name}" (HTTP ${res.status}).`,
    );
  }

  return parsed.data;
}
