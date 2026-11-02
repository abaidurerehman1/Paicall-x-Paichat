/** CAL-01 / CAL-02 client helpers for the calls apiRequest can't make (file upload, CSV download). */
import { AuthStorage } from "@/lib/auth-storage";

function authHeaders(): Record<string, string> {
  const auth = AuthStorage.getAuthHeader();
  return auth ? { Authorization: auth } : {};
}

export async function uploadCsv<T>(url: string, file: File): Promise<T> {
  const body = new FormData();
  body.append("file", file);
  const res = await fetch(url, { method: "POST", headers: authHeaders(), body });
  const data = await res.json().catch(() => ({}));
  if (!res.ok) throw new Error(data.error || data.message || "Upload failed");
  return data as T;
}

export async function downloadCsv(url: string, fallbackName: string): Promise<void> {
  const res = await fetch(url, { headers: authHeaders() });
  if (!res.ok) throw new Error("Download failed");
  const name = /filename="([^"]+)"/.exec(res.headers.get("Content-Disposition") ?? "")?.[1] ?? fallbackName;
  const href = URL.createObjectURL(await res.blob());
  const a = Object.assign(document.createElement("a"), { href, download: name });
  document.body.appendChild(a);
  a.click();
  a.remove();
  URL.revokeObjectURL(href);
}

export const errText = (e: unknown) => (e instanceof Error ? e.message.replace(/^\d+:\s*/, "").replace(/^\{"success":false,"error":"(.*)"\}$/, "$1") : "Something went wrong");

export const SOURCE_LABEL: Record<string, string> = {
  manual: "Added by hand",
  import: "Imported",
  registry: "DNC registry",
  call_classification: "Call: classified do-not-call",
  call_transcript: "Call: asked not to be called",
  whatsapp_stop: "WhatsApp STOP",
  admin: "Platform admin",
};

export const REASON_LABEL: Record<string, string> = {
  dnc: "Do-not-call list",
  no_consent: "No consent / opted out",
  frequency_cap: "Call cap reached",
  outside_hours: "Outside calling hours",
};
