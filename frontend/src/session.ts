import type { Profile } from "./types";
// Keep production requests on the Vercel origin through its Render rewrite.
export const API_BASE_URL = import.meta.env?.DEV
  ? (import.meta.env.VITE_API_BASE || "http://localhost:8000").replace(/\/+$/, "")
  : "/api";

export const requestHeaders = { "X-Nexus-Request": "1" };

export function apiFetch(url: string, options: RequestInit & {headers?: Record<string,string>} = {}) {
  return fetch(url, {
    ...options, credentials: "include", cache: "no-store",
    headers: { ...options.headers, ...requestHeaders },
  });
}

export async function currentUser(signal?: AbortSignal): Promise<Profile | null> {
  const response = await apiFetch(API_BASE_URL + "/auth/me", { signal });
  if (response.status === 401) return null;
  if (!response.ok) throw new Error("Could not verify your session. Please retry.");
  return response.json();
}

export async function logoutUser() {
  const response = await apiFetch(API_BASE_URL + "/auth/logout", {
    method: "POST", signal: AbortSignal.timeout(15000),
  });
  if (!response.ok && response.status !== 401) throw new Error("Could not sign out");
}
