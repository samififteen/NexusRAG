import type { AuthSession, DocumentItem } from "@/types";

export const API_BASE_URL = (process.env.NEXT_PUBLIC_API_URL || "http://localhost:8000").replace(/\/+$/, "");
const API_ROOT = `${API_BASE_URL}/api`;

let accessToken: string | null = null;
let refreshPromise: Promise<AuthSession | null> | null = null;

export function setAccessToken(token: string | null) {
  accessToken = token;
}

export function getAccessToken(): string | null {
  return accessToken;
}

export class ApiError extends Error {
  status: number;
  code: string;

  constructor(message: string, status = 0, code = "request_failed") {
    super(message);
    this.name = "ApiError";
    this.status = status;
    this.code = code;
  }
}

function notifyUnauthorized() {
  if (typeof window !== "undefined") {
    window.dispatchEvent(new CustomEvent("nexus:unauthorized"));
  }
}

function extractError(data: any, fallback: string): { message: string; code: string } {
  const detail = data?.detail;
  if (typeof detail === "string") return { message: detail, code: "error" };
  if (detail && typeof detail === "object") {
    if (Array.isArray(detail)) {
      const first = detail[0];
      const field = Array.isArray(first?.loc) ? first.loc.filter((part: any) => part !== "body").join(".") : "";
      return { message: field ? `${field}: ${first?.msg ?? fallback}` : (first?.msg ?? fallback), code: "validation_error" };
    }
    return { message: detail.message || fallback, code: detail.code || "error" };
  }
  return { message: fallback, code: "error" };
}

async function parseError(response: Response, fallback: string): Promise<ApiError> {
  let data: any = null;
  try {
    data = await response.json();
  } catch {
    // non-JSON error body
  }
  const { message, code } = extractError(data, fallback || `Request failed (${response.status})`);
  return new ApiError(message, response.status, code);
}

/** Refresh the access token using the HttpOnly refresh cookie. Single-flight. */
export async function refreshSession(): Promise<AuthSession | null> {
  if (!refreshPromise) {
    refreshPromise = (async () => {
      try {
        const response = await fetch(`${API_ROOT}/auth/refresh`, { method: "POST", credentials: "include" });
        if (!response.ok) {
          accessToken = null;
          return null;
        }
        const data = (await response.json()) as AuthSession;
        accessToken = data.access_token;
        return data;
      } catch {
        return null;
      } finally {
        refreshPromise = null;
      }
    })();
  }
  return refreshPromise;
}

export async function loginRequest(email: string, password: string): Promise<AuthSession> {
  const response = await fetch(`${API_ROOT}/auth/login`, {
    method: "POST",
    credentials: "include",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ email, password }),
  });
  if (!response.ok) throw await parseError(response, "Sign in failed.");
  const data = (await response.json()) as AuthSession;
  accessToken = data.access_token;
  return data;
}

export async function registerRequest(fullName: string, email: string, password: string): Promise<AuthSession> {
  const response = await fetch(`${API_ROOT}/auth/register`, {
    method: "POST",
    credentials: "include",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ full_name: fullName, email, password }),
  });
  if (!response.ok) throw await parseError(response, "Account creation failed.");
  const data = (await response.json()) as AuthSession;
  accessToken = data.access_token;
  return data;
}

export async function logoutRequest(): Promise<void> {
  try {
    await fetch(`${API_ROOT}/auth/logout`, { method: "POST", credentials: "include" });
  } finally {
    accessToken = null;
  }
}

interface FetchOptions extends Omit<RequestInit, "body"> {
  body?: BodyInit | Record<string, unknown> | unknown[];
  retry?: boolean;
}

/** Typed fetch to the NexusRAG API with automatic access-token refresh on 401. */
export async function apiFetch<T>(path: string, options: FetchOptions = {}): Promise<T> {
  const { body, retry = true, ...rest } = options;
  const headers = new Headers(rest.headers);
  let requestBody: BodyInit | undefined;
  if (body instanceof FormData || typeof body === "string" || body instanceof Blob || body instanceof URLSearchParams) {
    requestBody = body;
  } else if (body !== undefined) {
    headers.set("Content-Type", "application/json");
    requestBody = JSON.stringify(body);
  }
  if (accessToken) headers.set("Authorization", `Bearer ${accessToken}`);

  let response: Response;
  try {
    response = await fetch(`${API_ROOT}${path}`, { ...rest, headers, body: requestBody, credentials: "include" });
  } catch (error) {
    if (error instanceof DOMException && error.name === "AbortError") throw error;
    throw new ApiError("Could not reach the NexusRAG API. Check that the backend is running.", 0, "network_error");
  }

  if (response.status === 401 && retry && !path.startsWith("/auth/")) {
    const session = await refreshSession();
    if (session) return apiFetch<T>(path, { ...options, retry: false });
    notifyUnauthorized();
    throw new ApiError("Your session has expired. Sign in again.", 401, "unauthorized");
  }
  if (!response.ok) throw await parseError(response, `Request failed (${response.status}).`);
  if (response.status === 204) return undefined as T;
  const contentType = response.headers.get("content-type") || "";
  if (contentType.includes("application/json")) return (await response.json()) as T;
  return (await response.text()) as T;
}

/** Download an authenticated binary/text resource (CSV export, source file). */
export async function apiBlob(path: string, retry = true): Promise<Blob> {
  const headers = new Headers();
  if (accessToken) headers.set("Authorization", `Bearer ${accessToken}`);
  let response: Response;
  try {
    response = await fetch(`${API_ROOT}${path}`, { headers, credentials: "include" });
  } catch {
    throw new ApiError("Could not reach the NexusRAG API.", 0, "network_error");
  }
  if (response.status === 401 && retry) {
    const session = await refreshSession();
    if (session) return apiBlob(path, false);
    notifyUnauthorized();
    throw new ApiError("Your session has expired. Sign in again.", 401, "unauthorized");
  }
  if (!response.ok) throw await parseError(response, "The file could not be downloaded.");
  return response.blob();
}

function triggerDownload(url: string, fileName: string) {
  const anchor = document.createElement("a");
  anchor.href = url;
  anchor.download = fileName;
  anchor.rel = "noopener";
  document.body.appendChild(anchor);
  anchor.click();
  anchor.remove();
}

export async function downloadApiFile(path: string, fileName: string): Promise<void> {
  const blob = await apiBlob(path);
  const url = URL.createObjectURL(blob);
  try {
    triggerDownload(url, fileName);
  } finally {
    setTimeout(() => URL.revokeObjectURL(url), 1500);
  }
}

export async function downloadText(content: string, fileName: string, mime = "text/csv;charset=utf-8"): Promise<void> {
  const blob = new Blob([content], { type: mime });
  const url = URL.createObjectURL(blob);
  triggerDownload(url, fileName);
  setTimeout(() => URL.revokeObjectURL(url), 1500);
}

/** Fetch a stored source file with auth. PDFs open in a new tab; other types download. */
export async function openSourceFile(documentId: string, fileName: string): Promise<void> {
  const blob = await apiBlob(`/documents/${documentId}/file`);
  const url = URL.createObjectURL(blob);
  const isPdf = fileName.toLowerCase().endsWith(".pdf");
  const isText = /\.(txt|md|csv)$/i.test(fileName);
  if (isPdf || isText) {
    const win = window.open(url, "_blank", "noopener,noreferrer");
    if (!win) {
      const anchor = document.createElement("a");
      anchor.href = url;
      anchor.target = "_blank";
      anchor.rel = "noopener noreferrer";
      document.body.appendChild(anchor);
      anchor.click();
      anchor.remove();
    }
    setTimeout(() => URL.revokeObjectURL(url), 60_000);
  } else {
    triggerDownload(url, fileName);
    setTimeout(() => URL.revokeObjectURL(url), 2000);
  }
}

export async function downloadSourceFile(document: Pick<DocumentItem, "id" | "file_name">): Promise<void> {
  await downloadApiFile(`/documents/${document.id}/file`, document.file_name);
}

export interface StreamChatPayload {
  conversation_id: string;
  question?: string;
  kb_ids?: string[];
  document_ids?: string[];
  top_k?: number;
  use_hybrid?: boolean;
  rerank?: boolean;
  temperature?: number;
  regenerate_message_id?: string;
}

export interface StreamHandlers {
  onEvent: (event: string, data: any) => void;
}

/** Stream an SSE chat response from POST /api/chat/stream. */
export async function streamChat(
  payload: StreamChatPayload,
  handlers: StreamHandlers,
  signal?: AbortSignal,
): Promise<void> {
  const doFetch = async () => {
    const headers: Record<string, string> = { "Content-Type": "application/json" };
    if (accessToken) headers.Authorization = `Bearer ${accessToken}`;
    return fetch(`${API_ROOT}/chat/stream`, {
      method: "POST",
      credentials: "include",
      headers,
      body: JSON.stringify(payload),
      signal,
    });
  };

  let response = await doFetch();
  if (response.status === 401) {
    const session = await refreshSession();
    if (!session) {
      notifyUnauthorized();
      throw new ApiError("Your session has expired. Sign in again.", 401, "unauthorized");
    }
    response = await doFetch();
  }
  if (!response.ok) throw await parseError(response, "The chat request failed.");
  if (!response.body) throw new ApiError("Streaming is not supported by this browser.", 0, "stream_unsupported");

  const reader = response.body.getReader();
  const decoder = new TextDecoder();
  let buffer = "";

  const dispatchBlock = (block: string) => {
    let event = "message";
    const dataLines: string[] = [];
    for (const line of block.split("\n")) {
      if (line.startsWith("event:")) event = line.slice(6).trim();
      else if (line.startsWith("data:")) dataLines.push(line.slice(5).trim());
    }
    if (!dataLines.length) return;
    try {
      handlers.onEvent(event, JSON.parse(dataLines.join("\n")));
    } catch {
      // Ignore malformed keep-alive chunks.
    }
  };

  while (true) {
    const { done, value } = await reader.read();
    if (done) break;
    buffer += decoder.decode(value, { stream: true }).replace(/\r\n/g, "\n");
    let separator = buffer.indexOf("\n\n");
    while (separator !== -1) {
      const block = buffer.slice(0, separator);
      buffer = buffer.slice(separator + 2);
      if (block.trim()) dispatchBlock(block);
      separator = buffer.indexOf("\n\n");
    }
  }
  if (buffer.trim()) dispatchBlock(buffer);
}
