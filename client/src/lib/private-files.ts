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

/** POSTs one file as multipart field "file"; returns the stored file. */
export async function uploadPrivateFile(url: string, file: File) {
  const form = new FormData();
  form.append("file", file);
  const res = await authedFetch(url, { method: "POST", body: form });
  const body = await res.json().catch(() => ({}));
  if (!res.ok) throw new Error(body.error ?? "Upload failed");
  return body.data as StoredFile;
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
