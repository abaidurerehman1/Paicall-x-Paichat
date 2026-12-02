/** CAL-01 / CAL-02 messages shown after a contact upload or a campaign launch. */

import { EXCEL_PHONE_HELP } from "@shared/contact-import";

type UploadResult = { removedDnc?: number; removedExcelPhones?: number; consentUpdated?: number; invalidComplianceValues?: string[] };

/** "2 numbers on the do-not-call list were removed. Consent saved for 5 contacts." or null. */
export function describeUpload(r: UploadResult | null | undefined): string | null {
  if (!r) return null;
  const parts: string[] = [];
  if (r.removedExcelPhones) parts.push(`${r.removedExcelPhones} number${r.removedExcelPhones === 1 ? " was" : "s were"} not added: ${EXCEL_PHONE_HELP}`);
  if (r.removedDnc) parts.push(`${r.removedDnc} number${r.removedDnc === 1 ? " is" : "s are"} on the do-not-call list and ${r.removedDnc === 1 ? "was" : "were"} not added.`);
  if (r.consentUpdated) parts.push(`Consent / time zone saved for ${r.consentUpdated} contact${r.consentUpdated === 1 ? "" : "s"}.`);
  if (r.invalidComplianceValues?.length) parts.push(`Could not read: ${r.invalidComplianceValues.join(", ")}.`);
  return parts.length ? parts.join(" ") : null;
}

/** Warnings returned with a started campaign (contacts that won't be called, missing consent). */
export function describeLaunch(data: { compliance?: { warnings?: string[] } } | null | undefined): string | null {
  const w = data?.compliance?.warnings ?? [];
  return w.length ? w.join(" ") : null;
}

/** The launch was refused because contacts have no consent basis (calling rules: block). */
export function isConsentBlock(error: any): boolean {
  return error?.data?.code === "CONSENT_REQUIRED";
}
