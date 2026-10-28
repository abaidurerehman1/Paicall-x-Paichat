import { clsx, type ClassValue } from "clsx";
import { twMerge } from "tailwind-merge";

export function cn(...inputs: ClassValue[]) {
  return twMerge(clsx(inputs));
}

/**
 * Copy text. Do not trust navigator.clipboard on insecure HTTP (LAN IPs):
 * writeText can resolve without putting anything on the clipboard.
 */
export async function copyText(
  text: string,
  field?: HTMLInputElement | HTMLTextAreaElement | null,
): Promise<void> {
  const selectField = (el: HTMLInputElement | HTMLTextAreaElement) => {
    el.focus();
    el.select();
    el.setSelectionRange(0, el.value.length);
  };

  if (field) selectField(field);

  const secure = typeof window !== "undefined" && window.isSecureContext;
  if (secure && navigator.clipboard?.writeText) {
    await navigator.clipboard.writeText(text);
    return;
  }

  if (field && document.execCommand("copy")) return;

  const el = document.createElement("textarea");
  el.value = text;
  el.setAttribute("readonly", "");
  el.style.position = "fixed";
  el.style.top = "0";
  el.style.left = "0";
  el.style.opacity = "0";
  document.body.appendChild(el);
  selectField(el);
  const ok = document.execCommand("copy");
  document.body.removeChild(el);
  if (!ok) throw new Error("Could not copy");
}
