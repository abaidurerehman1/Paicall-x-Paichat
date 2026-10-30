/** WhatsApp addresses phones as digits with country code, no "+" (e.g. 923001234567). */
export function normalizePhone(input: unknown): string | null {
  if (typeof input !== "string" && typeof input !== "number") return null;
  let digits = String(input).replace(/[^0-9]/g, "");
  if (digits.startsWith("00")) digits = digits.slice(2);
  return digits.length >= 7 && digits.length <= 15 ? digits : null;
}

export function displayPhone(digits: string): string {
  return digits ? `+${digits}` : digits;
}
