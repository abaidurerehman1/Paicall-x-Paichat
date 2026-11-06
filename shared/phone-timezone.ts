/**
 * CAL-02: where a phone number is, from its digits alone (libphonenumber data, generated into
 * phone-timezones.data.ts).
 *
 * A number can map to several time zones (an area code that spans two zones, a country with
 * several). Callers that enforce calling hours must treat every zone as possible and only call
 * when the time is allowed in all of them.
 */
import { ZONES, PREFIX_ZONES, CALLING_CODE_REGION, NANP_AREA_REGION } from "./phone-timezones.data";

export type PhoneLocation = {
  /** International digits without "+", e.g. "14155550100"; null when the number can't be read. */
  e164: string | null;
  /** ISO 3166 alpha-2, e.g. "US"; null when unknown. */
  country: string | null;
  /** IANA zones the number may be in; empty when unknown. */
  zones: string[];
};

const MAX_PREFIX = 9;

/** Fixed national number lengths, by calling code (the +1 plan is always 10 digits). */
const NATIONAL_LENGTH: Record<string, number> = { "1": 10 };

export function callingCodeOf(country: string | null | undefined): string | null {
  if (!country) return null;
  const upper = country.toUpperCase();
  for (const [code, region] of Object.entries(CALLING_CODE_REGION)) if (region === upper) return code;
  return null;
}

/**
 * Digits in international form. "+44 7911 123456", "0044 7911…" and "447911…" are read as
 * international. A national number ("07911 123456", "(415) 555-0100") needs the workspace's
 * country to be read.
 */
export function toInternationalDigits(phone: string, defaultCountry?: string | null): string | null {
  const raw = (phone ?? "").trim();
  if (!raw) return null;
  let digits = raw.replace(/\D/g, "");
  if (!digits) return null;
  if (raw.startsWith("+")) return digits.length >= 8 ? digits : null;
  if (digits.startsWith("00")) return digits.length >= 10 ? digits.slice(2) : null;

  const cc = callingCodeOf(defaultCountry);
  if (cc) {
    if (digits.startsWith("0") && cc !== "1") return cc + digits.replace(/^0+/, "");
    if (cc === "1" && digits.length === NATIONAL_LENGTH["1"]) return "1" + digits;
    if (digits.startsWith(cc) && digits.length > (NATIONAL_LENGTH[cc] ?? 9)) return digits;
    if (digits.length <= 10) return cc + digits;
  }
  // No country to go on: long numbers are taken as already international.
  return digits.length >= 11 ? digits : null;
}

export function countryForDigits(digits: string): string | null {
  if (digits.startsWith("1")) return digits.length >= 4 ? NANP_AREA_REGION[digits.slice(1, 4)] ?? "US" : "US";
  for (let len = 3; len >= 1; len--) {
    const region = CALLING_CODE_REGION[digits.slice(0, len)];
    if (region) return region;
  }
  return null;
}

export function zonesForDigits(digits: string): string[] {
  for (let len = Math.min(MAX_PREFIX, digits.length); len >= 1; len--) {
    const hit = PREFIX_ZONES[digits.slice(0, len)];
    if (hit) return hit.map((i) => ZONES[i]);
  }
  return [];
}

export function locatePhone(phone: string, defaultCountry?: string | null): PhoneLocation {
  const e164 = toInternationalDigits(phone, defaultCountry);
  if (!e164) return { e164: null, country: null, zones: [] };
  return { e164, country: countryForDigits(e164), zones: zonesForDigits(e164) };
}

/** True for a zone name the runtime can format times in. */
export function isValidTimeZone(zone: string): boolean {
  try {
    new Intl.DateTimeFormat("en-US", { timeZone: zone });
    return true;
  } catch {
    return false;
  }
}
