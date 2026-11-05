/**
 * INB-03: Facebook / Instagram lead ads rules shared by server and tests — the default field mapping of a lead form
 * and Meta's webhook signature. Pure; unit-tested in server/tests/sms.test.ts.
 */
import crypto from "crypto";
import type { LeadField } from "./inbound";

/** The form's questions → the lead fields they fill (Meta's standard question types; custom ones stay custom fields). */
const QUESTION_FIELD: Record<string, LeadField> = {
  FULL_NAME: "name", FIRST_NAME: "firstName", LAST_NAME: "lastName", EMAIL: "email", PHONE: "phone", COMPANY_NAME: "company",
  CITY: "city", COUNTRY: "country",
};
export function defaultMapping(questions: Array<{ key: string; type: string }>): Record<string, string> {
  const out: Record<string, string> = {};
  for (const q of questions) {
    const field = QUESTION_FIELD[q.type];
    if (field && !out[field]) out[field] = q.key;
  }
  return out;
}

/** Meta's webhook signature (x-hub-signature-256 over the raw body, with the app secret). */
export function validMetaSignature(raw: Buffer | string | undefined, header: unknown, secret: string | undefined) {
  if (!raw || !secret || typeof header !== "string" || !header.startsWith("sha256=")) return false;
  const expected = Buffer.from(`sha256=${crypto.createHmac("sha256", secret).update(raw).digest("hex")}`);
  const got = Buffer.from(header);
  return expected.length === got.length && crypto.timingSafeEqual(expected, got);
}
