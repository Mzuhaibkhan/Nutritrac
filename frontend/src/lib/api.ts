import { getToken } from "@clerk/nextjs";

const API_BASE = process.env.NEXT_PUBLIC_API_URL ?? "http://localhost:5000";

async function fetchClerkToken(skipCache = false): Promise<string | null> {
  if (typeof window === "undefined") {
    return null;
  }
  try {
    return (await getToken({ skipCache })) ?? null;
  } catch {
    return null;
  }
}

function buildHeaders(
  token: string | null,
  isFormData: boolean,
  customHeaders?: HeadersInit
): Record<string, string> {
  const headers: Record<string, string> = {};
  if (!isFormData) {
    headers["Content-Type"] = "application/json";
  }
  if (token) {
    headers["Authorization"] = `Bearer ${token}`;
  }
  if (customHeaders) {
    const normalized = new Headers(customHeaders);
    normalized.forEach((value, key) => {
      headers[key] = value;
    });
  }
  return headers;
}

export async function apiFetch(path: string, options: RequestInit = {}, isFormData = false) {
  const url = path.startsWith("http") ? path : `${API_BASE}${path}`;
  const hasExplicitAuth =
    options.headers !== undefined && new Headers(options.headers).has("Authorization");

  const initialToken = hasExplicitAuth ? null : await fetchClerkToken(false);
  const response = await fetch(url, {
    ...options,
    headers: buildHeaders(initialToken, isFormData, options.headers),
  });

  // If Clerk just finalized or rotated the session after password reset, retry once with a fresh token
  const canRetryBody =
    typeof ReadableStream === "undefined" || !(options.body instanceof ReadableStream);
  if (response.status === 401 && !hasExplicitAuth && canRetryBody) {
    const refreshedToken = await fetchClerkToken(true);
    if (refreshedToken && refreshedToken !== initialToken) {
      return fetch(url, {
        ...options,
        headers: buildHeaders(refreshedToken, isFormData, options.headers),
      });
    }
  }

  return response;
}

export async function apiPost(path: string, body: unknown, options: RequestInit = {}) {
  const isFormData = body instanceof FormData;
  return apiFetch(
    path,
    {
      ...options,
      method: "POST",
      body: isFormData ? body : JSON.stringify(body),
    },
    isFormData
  );
}

export async function apiDelete(path: string, options: RequestInit = {}) {
  return apiFetch(path, {
    ...options,
    method: "DELETE",
  });
}
