/** One CSV cell: quoted when needed, and safe to open in Excel / Sheets (no formulas). */
export function escapeCSV(value: string | number): string {
  if (typeof value === "number") return value.toString();
  if (!value) return "";

  let stringValue = value.toString();

  // Neutralize CSV/Excel formula injection: a field starting with =, +, -, or @ is
  // interpreted as a formula by Excel/Sheets when the exported file is opened, letting
  // attacker-controlled data (e.g. a lead's name or note) execute as a formula
  // (e.g. "=HYPERLINK(...)") on whoever opens the export. Prefixing with a tab makes
  // spreadsheet apps treat it as literal text instead of a formula, while leaving the
  // visible value unchanged.
  if (/^[=+\-@]/.test(stringValue)) {
    stringValue = `\t${stringValue}`;
  }

  if (stringValue.includes(",") || stringValue.includes('"') || stringValue.includes("\n") || stringValue.includes("\t")) {
    return `"${stringValue.replace(/"/g, '""')}"`;
  }
  return stringValue;
}
