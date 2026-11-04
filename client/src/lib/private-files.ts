/**
 * Uploading and opening private files (finance records, tasks). They need the signed-in user's
 * token, which plain links and apiRequest's JSON body cannot carry.
 */
import { ensureValidToken } from "@/lib/queryClient";
import { AuthStorage } from "@/lib/auth-storage";

export type StoredFile = { id: string; name: string; mime: string; size: number; uploadedAt: string };

async function authedFetch(url: string, init: RequestInit = {}) {
  await ensureValidToken();
  const auth = AuthStorage.getAuthHeader();
  return fetch(url, { ...init, credentials: "include", headers: { ...(init.headers ?? {}), ...(auth ? { Authorization: auth } : {}) } });
}

/** POSTs one file as multipart field "file" (with optional text fields, sent first); returns what the server answers. */
export async function uploadPrivateFile<T = StoredFile>(url: string, file: File, fields: Record<string, string> = {}) {
  const form = new FormData();
  for (const [k, v] of Object.entries(fields)) form.append(k, v);
  form.append("file", file);
  const res = await authedFetch(url, { method: "POST", body: form });
  const body = await res.json().catch(() => ({}));
  if (!res.ok) throw new Error(body.error ?? "Upload failed");
  return body.data as T;
}

/** Opens a private file in a new tab (PDFs and images display; nothing else is accepted). */
export async function openPrivateFile(url: string) {
  const tab = window.open("", "_blank");
  const res = await authedFetch(url);
  if (!res.ok) { tab?.close(); throw new Error("The file could not be opened"); }
  const blobUrl = URL.createObjectURL(await res.blob());
  if (tab) tab.location.href = blobUrl;
  else window.location.assign(blobUrl);
  setTimeout(() => URL.revokeObjectURL(blobUrl), 60_000);
}

/** Downloads a signed-in file (an export: CSV, Excel, PDF) under the given name. */
export async function downloadPrivateFile(url: string, filename: string) {
  const res = await authedFetch(url);
  if (!res.ok) {
    const body = await res.json().catch(() => ({}));
    throw new Error(body.error ?? "The file could not be downloaded");
  }
  const blobUrl = URL.createObjectURL(await res.blob());
  const a = document.createElement("a");
  a.href = blobUrl;
  a.download = filename;
  document.body.appendChild(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(blobUrl), 60_000);
}
