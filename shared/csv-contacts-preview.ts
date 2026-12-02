/**
 * A quick look at a contacts CSV before it is uploaded to a campaign: how many contacts it has, the first few
 * (name and phone), and the rows that won't be added (no phone, or a number Excel turned into "9.23E+11").
 * The column names follow the campaign upload (server/services/contact-upload-service.ts).
 */
import { isExcelScientificPhone } from "./contact-import";

export interface CsvContactsPreview {
  total: number;
  sample: Array<{ name: string; phone: string }>;
  missingPhone: number;
  excelPhones: number;
  /** No phone column was found at all. */
  noPhoneColumn: boolean;
}

// Exactly the names the upload reads (case matters there too), so the preview never promises a row it drops.
const PHONE_COLUMNS = ["phone", "Phone", "phone_number"];
const FIRST_COLUMNS = ["firstName", "FirstName", "first_name"];
const LAST_COLUMNS = ["lastName", "LastName", "last_name"];
const FULL_COLUMNS = ["name", "Name", "contact_name", "contactName", "Contact_Name"];

/** One CSV line into cells (quoted cells may hold commas and doubled quotes). */
function cells(line: string): string[] {
  const out: string[] = [];
  let cur = "", quoted = false;
  for (let i = 0; i < line.length; i++) {
    const ch = line[i];
    if (quoted) {
      if (ch === '"' && line[i + 1] === '"') { cur += '"'; i++; }
      else if (ch === '"') quoted = false;
      else cur += ch;
    } else if (ch === '"') quoted = true;
    else if (ch === ",") { out.push(cur.trim()); cur = ""; }
    else cur += ch;
  }
  out.push(cur.trim());
  return out;
}

export function previewCsvContacts(text: string, sampleSize = 5): CsvContactsPreview {
  const lines = text.replace(/^\uFEFF/, "").split(/\r?\n/).filter((l) => l.trim());
  const empty: CsvContactsPreview = { total: 0, sample: [], missingPhone: 0, excelPhones: 0, noPhoneColumn: false };
  if (!lines.length) return empty;

  const header = cells(lines[0]);
  const col = (names: string[]) => header.findIndex((h) => names.includes(h));
  const phoneAt = col(PHONE_COLUMNS), firstAt = col(FIRST_COLUMNS), lastAt = col(LAST_COLUMNS), fullAt = col(FULL_COLUMNS);
  if (phoneAt < 0) return { ...empty, total: lines.length - 1, noPhoneColumn: true };

  const preview = { ...empty };
  for (const line of lines.slice(1)) {
    const row = cells(line);
    const phone = row[phoneAt] ?? "";
    preview.total++;
    if (!phone) { preview.missingPhone++; continue; }
    if (isExcelScientificPhone(phone)) { preview.excelPhones++; continue; }
    if (preview.sample.length < sampleSize) {
      const name = [row[firstAt], row[lastAt]].filter(Boolean).join(" ") || row[fullAt] || "";
      preview.sample.push({ name, phone });
    }
  }
  return preview;
}
