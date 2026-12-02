/**
 * CAL-03: the contact import wizard's rules — which columns go to which field (suggested from the header names,
 * remembered per set of headers), phone numbers to E.164 with a default country, and each row's problems. Pure;
 * unit-tested in server/tests/cal03-06.test.ts. The service is server/contact-imports/service.ts.
 */
import { callingCodeOf, countryForDigits, toInternationalDigits } from "./phone-timezone";

export const IMPORT_FIELDS = ["firstName", "lastName", "fullName", "phone", "email", "company", "timezone"] as const;
export type ImportField = (typeof IMPORT_FIELDS)[number] | `custom:${string}` | "skip";
export const IMPORT_FIELD_LABEL: Record<(typeof IMPORT_FIELDS)[number], string> = {
  firstName: "First name", lastName: "Last name", fullName: "Full name (split)", phone: "Phone", email: "Email", company: "Company", timezone: "Time zone",
};

/** Column index → field. Columns not listed are skipped. */
export type ImportMapping = Record<string, ImportField>;

const SYNONYMS: Array<[RegExp, (typeof IMPORT_FIELDS)[number]]> = [
  [/^(first|given|fore)[ _-]?name$|^fname$|^first$|^الاسم الأول$/i, "firstName"],
  [/^(last|family|sur)[ _-]?name$|^surname$|^lname$|^last$/i, "lastName"],
  [/^(full[ _-]?)?name$|^contact([ _-]?name)?$|^customer([ _-]?name)?$|^client([ _-]?name)?$|^lead([ _-]?name)?$|^الاسم$/i, "fullName"],
  [/phone|mobile|cell|whats ?app|tel(ephone)?|number|contact[ _-]?no|^msisdn$|رقم|هاتف|جوال/i, "phone"],
  [/e-?mail|البريد/i, "email"],
  [/company|organi[sz]ation|business|employer|firm/i, "company"],
  [/time[ _-]?zone|^tz$/i, "timezone"],
];

/**
 * A sample import file: the column names the import recognises (each matched to its field), plus one column
 * of your own (kept as a custom field), with two example rows. Phone is the only required column.
 */
export const SAMPLE_IMPORT_FILE_NAME = "contacts-sample.csv";
export const SAMPLE_IMPORT_CSV = [
  "First name,Last name,Phone,Email,Company,Time zone,Notes",
  "Sara,Khan,+971501234567,sara@example.com,Palm Villas,Asia/Dubai,Interested in a 2-bedroom",
  "James,Miller,+14155550123,james@example.com,,America/New_York,",
].join("\r\n");

/** A custom field key from a header ("Budget (AED)" → "budget_aed"). */
export const customKey = (header: string) =>
  header.trim().toLowerCase().replace(/[^a-z0-9]+/g, "_").replace(/^_+|_+$/g, "").slice(0, 40) || "field";

/** Suggested mapping: known names to fields (each field once), the rest to custom fields. */
export function suggestMapping(headers: string[]): ImportMapping {
  const out: ImportMapping = {};
  const used = new Set<string>();
  headers.forEach((h, i) => {
    const name = String(h ?? "").trim();
    if (!name) return;
    const hit = SYNONYMS.find(([re, field]) => !used.has(field) && re.test(name));
    if (hit) {
      out[String(i)] = hit[1];
      used.add(hit[1]);
    } else out[String(i)] = `custom:${customKey(name)}`;
  });
  // A "Name" column next to first / last name columns is the full name only when they are missing.
  if (used.has("fullName") && (used.has("firstName") || used.has("lastName"))) {
    for (const [k, v] of Object.entries(out)) if (v === "fullName") out[k] = "skip";
  }
  return out;
}

/** The same set of headers (order and case aside) → the same key, so a saved mapping is found again. */
export function headerKey(headers: string[]): string {
  const norm = headers.map((h) => String(h ?? "").trim().toLowerCase().replace(/\s+/g, " ")).filter(Boolean);
  return norm.join("|");
}

export class ImportInputError extends Error {}

export function normalizeMapping(raw: unknown, columns: number): ImportMapping {
  if (!raw || typeof raw !== "object") throw new ImportInputError("Map the columns");
  const out: ImportMapping = {};
  const seen = new Set<string>();
  for (const [k, v] of Object.entries(raw as Record<string, unknown>)) {
    const i = Number(k);
    if (!Number.isInteger(i) || i < 0 || i >= columns) continue;
    const f = String(v ?? "skip");
    if (f === "skip") continue;
    const ok = (IMPORT_FIELDS as readonly string[]).includes(f) || /^custom:[a-z0-9_]{1,40}$/.test(f);
    if (!ok) throw new ImportInputError(`Column ${i + 1}: unknown field "${f}"`);
    if (seen.has(f)) throw new ImportInputError(`Two columns are mapped to ${f.startsWith("custom:") ? `"${f.slice(7)}"` : IMPORT_FIELD_LABEL[f as keyof typeof IMPORT_FIELD_LABEL]}`);
    seen.add(f);
    out[String(i)] = f as ImportField;
  }
  if (!Object.values(out).includes("phone")) throw new ImportInputError("Choose the column with the phone number");
  return out;
}

// ── Phone numbers ────────────────────────────────────────────────────────────────────

/** National number lengths for markets we can check (others: 7–12 digits after the country code). */
const NATIONAL_LENGTHS: Record<string, number[]> = {
  "971": [8, 9], "966": [9], "974": [8], "965": [8], "973": [8], "968": [8], "962": [8, 9], "961": [7, 8], "20": [9, 10],
  "44": [10], "1": [10], "91": [10], "92": [10], "61": [9], "33": [9], "49": [10, 11], "34": [9], "39": [9, 10], "27": [9], "234": [10], "63": [10], "62": [9, 10, 11, 12],
};

/**
 * A phone number Excel turned into scientific notation ("9.23161E+11"): its last digits are gone, so it can't be
 * dialled. The fix is to format the column as Text and type the full number again.
 */
export const isExcelScientificPhone = (raw: string) => /^\s*\+?\d(\.\d+)?e\+?\d+\s*$/i.test(String(raw ?? ""));

export const EXCEL_PHONE_HELP =
  "Excel saved the number as e.g. 9.23E+11, so its digits are lost: format the phone column as Text, type the full number with + and the country code, and upload again.";

/** "+971501234567", or null when the number can't be a real one. */
export function normalizePhone(raw: string, defaultCountry: string | null): string | null {
  const cleaned = String(raw ?? "").trim();
  if (!cleaned || isExcelScientificPhone(cleaned) || /[a-z]{3,}/i.test(cleaned.replace(/ext\.?\s*\d+$/i, ""))) return null;
  const digits = toInternationalDigits(cleaned.replace(/(ext\.?|x)\s*\d+$/i, ""), defaultCountry);
  if (!digits || digits.length < 8 || digits.length > 15) return null;
  if (!countryForDigits(digits)) return null;
  for (const cc of [digits.slice(0, 3), digits.slice(0, 2), digits.slice(0, 1)]) {
    const lengths = NATIONAL_LENGTHS[cc];
    if (lengths) return lengths.includes(digits.length - cc.length) ? `+${digits}` : null;
  }
  const national = digits.length - (callingCodeOf(countryForDigits(digits)) ?? "").length;
  return national >= 6 && national <= 12 ? `+${digits}` : null;
}

const INTERNATIONAL = /^\s*(\+|00)/;

/** The country of the file's numbers written with a country code, when most of them (60%+) agree, e.g. "AE". */
export function fileCountry(phones: string[]): string | null {
  const counts = new Map<string, number>();
  let total = 0;
  for (const p of phones) {
    if (!INTERNATIONAL.test(String(p ?? ""))) continue;
    const e164 = normalizePhone(String(p), null);
    const c = e164 ? countryForDigits(e164.slice(1)) : null;
    if (!c) continue;
    total++;
    counts.set(c, (counts.get(c) ?? 0) + 1);
  }
  let best: string | null = null, top = 0;
  for (const [c, k] of counts) if (k > top) { best = c; top = k; }
  return best && top / total >= 0.6 ? best : null;
}

// ── Rows ─────────────────────────────────────────────────────────────────────────────

export type RowIssue = "missing_phone" | "invalid_phone" | "phone_excel_format" | "no_country_code" | "duplicate_in_file" | "already_in_target" | "do_not_call" | "invalid_email";
export const ROW_ISSUE_LABEL: Record<RowIssue, string> = {
  missing_phone: "No phone number", invalid_phone: "Invalid phone number", phone_excel_format: "Phone saved by Excel as 9.23E+11 (digits lost)", no_country_code: "No country code (choose the country)", duplicate_in_file: "Duplicate in this file",
  already_in_target: "Already in the campaign / list", do_not_call: "On the Do-not-call list", invalid_email: "Invalid email (kept, without it)",
};
/** Issues that keep a row out (the others are warnings). */
export const BLOCKING: RowIssue[] = ["missing_phone", "invalid_phone", "phone_excel_format", "no_country_code", "duplicate_in_file", "already_in_target", "do_not_call"];

export interface ImportRow {
  row: number; // 1-based row number in the sheet
  firstName: string;
  lastName: string;
  phone: string | null;
  rawPhone: string;
  email: string | null;
  company: string | null;
  timezone: string | null;
  custom: Record<string, string>;
  issues: RowIssue[];
}

const EMAIL = /^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/;

/** One sheet row through the mapping (before the duplicate / DNC checks, which need the whole file and the database). */
/**
 * One sheet row as a contact. A local number ("050 123 4567") is read with `defaultCountry`; when it doesn't fit that
 * country, with `fileCountryHint` (the country the file's other numbers are in), so a UAE file imports correctly
 * from an account set to another country.
 */
export function mapRow(cells: string[], rowNumber: number, mapping: ImportMapping, defaultCountry: string | null, fileCountryHint: string | null = null): ImportRow {
  const r: ImportRow = { row: rowNumber, firstName: "", lastName: "", phone: null, rawPhone: "", email: null, company: null, timezone: null, custom: {}, issues: [] };
  let full = "";
  for (const [col, field] of Object.entries(mapping)) {
    const v = String(cells[Number(col)] ?? "").trim();
    if (!v) continue;
    if (field === "firstName") r.firstName = v.slice(0, 100);
    else if (field === "lastName") r.lastName = v.slice(0, 100);
    else if (field === "fullName") full = v;
    else if (field === "phone") r.rawPhone = v;
    else if (field === "email") r.email = v.toLowerCase().slice(0, 200);
    else if (field === "company") r.company = v.slice(0, 200);
    else if (field === "timezone") r.timezone = v.slice(0, 60);
    else if (field.startsWith("custom:")) r.custom[field.slice(7)] = v.slice(0, 1000);
  }
  if (full && !r.firstName) {
    const parts = full.split(/\s+/);
    r.firstName = parts[0].slice(0, 100);
    if (!r.lastName) r.lastName = parts.slice(1).join(" ").slice(0, 100);
  }
  if (!r.rawPhone) r.issues.push("missing_phone");
  else if (isExcelScientificPhone(r.rawPhone)) r.issues.push("phone_excel_format");
  else {
    const local = !INTERNATIONAL.test(r.rawPhone);
    r.phone = normalizePhone(r.rawPhone, defaultCountry);
    if (!r.phone && local && fileCountryHint && fileCountryHint !== defaultCountry) r.phone = normalizePhone(r.rawPhone, fileCountryHint);
    // A local number can only be read with a country: say so instead of calling it invalid.
    if (!r.phone) r.issues.push(local && !defaultCountry && !fileCountryHint ? "no_country_code" : "invalid_phone");
  }
  if (r.email && !EMAIL.test(r.email)) {
    r.issues.push("invalid_email");
    r.email = null;
  }
  return r;
}

/** Marks repeats of the same phone within the file (the first one is kept). */
export function markDuplicates(rows: ImportRow[]) {
  const seen = new Set<string>();
  for (const r of rows) {
    if (!r.phone) continue;
    if (seen.has(r.phone)) r.issues.push("duplicate_in_file");
    else seen.add(r.phone);
  }
}

export const isImportable = (r: ImportRow) => !r.issues.some((i) => BLOCKING.includes(i));

/** The greeting the agent would use for this row (preview of personalisation). */
export function greetingFor(template: string | null | undefined, r: Pick<ImportRow, "firstName" | "lastName" | "company" | "custom">): string {
  const t = template?.trim() || "Hi {{first_name}}, this is a quick call from our team.";
  const vars: Record<string, string> = {
    first_name: r.firstName, firstName: r.firstName, last_name: r.lastName, lastName: r.lastName, name: [r.firstName, r.lastName].filter(Boolean).join(" "),
    company: r.company ?? "", ...r.custom,
  };
  return t.replace(/\{\{\s*([\w.]+)\s*\}\}/g, (_, k: string) => vars[k.replace(/^(contact|dynamic_data)\./, "")] ?? "").replace(/\s+,/g, ",").replace(/\s{2,}/g, " ").trim();
}

/** The downloadable report: one line per row with what happened to it. */
export function reportCsv(rows: Array<ImportRow & { result: string }>): string {
  const cell = (v: unknown) => {
    let s = String(v ?? "");
    if (/^[=+\-@\t\r]/.test(s) && !/^[+-]?\d[\d ().-]*$/.test(s)) s = `'${s}`; // formulas only; "+971…" stays a number
    return /[",\r\n]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s;
  };
  const lines = ["row,result,first_name,last_name,phone_in_file,phone,email,issues"];
  for (const r of rows) lines.push([r.row, r.result, r.firstName, r.lastName, r.rawPhone, r.phone ?? "", r.email ?? "", r.issues.map((i) => ROW_ISSUE_LABEL[i]).join("; ")].map(cell).join(","));
  return lines.join("\r\n") + "\r\n";
}
