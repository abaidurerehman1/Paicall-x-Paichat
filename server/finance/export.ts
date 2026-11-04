/**
 * FIN-04: report exports that open cleanly in Excel and Google Sheets.
 *   CSV   UTF-8 with a byte-order mark (Excel reads accents correctly), CRLF lines, every text
 *         field quoted, numbers with a dot and no thousands separator; formula-like text is
 *         prefixed with ' so a cell can never run as a formula.
 *   XLSX  a minimal Office Open XML workbook (JSZip): inline strings, real numbers with a 2-decimal
 *         format, a bold header, one sheet per table.
 */
import JSZip from "jszip";
import { DIMENSION_LABEL, categoryLabel, type ReportDimension, type ReportEntry, type ReportRow, type ReportTotals } from "@shared/finance-reports";
import { RECORD_TYPE_LABEL, type RecordType } from "@shared/finance";

export type Cell = string | number | null;
export type Sheet = { name: string; rows: Cell[][] };

const safeText = (s: string) => (/^[=+\-@\t\r]/.test(s) ? `'${s}` : s);

export function toCsv(rows: Cell[][]) {
  const cell = (v: Cell) => (v == null ? "" : typeof v === "number" ? String(v) : `"${safeText(v).replace(/"/g, '""')}"`);
  return `﻿${rows.map((r) => r.map(cell).join(",")).join("\r\n")}\r\n`;
}

const xml = (s: string) => s.replace(/[\u0000-\u0008\u000B\u000C\u000E-\u001F]/g, "").replace(/[&<>"]/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" })[c]!);
const column = (i: number) => { let s = ""; for (let n = i + 1; n > 0; n = Math.floor((n - 1) / 26)) s = String.fromCharCode(65 + ((n - 1) % 26)) + s; return s; };

function sheetXml(rows: Cell[][]) {
  const body = rows.map((r, ri) => `<row r="${ri + 1}">${r.map((v, ci) => {
    const ref = `${column(ci)}${ri + 1}`;
    if (v == null || v === "") return "";
    if (typeof v === "number") return `<c r="${ref}" s="${ri === 0 ? 1 : 2}"><v>${Number.isFinite(v) ? v : 0}</v></c>`;
    return `<c r="${ref}" t="inlineStr" s="${ri === 0 ? 1 : 0}"><is><t xml:space="preserve">${xml(v)}</t></is></c>`;
  }).join("")}</row>`).join("");
  const widths = (rows[0] ?? []).map((_, ci) => Math.min(60, Math.max(10, ...rows.map((r) => String(r[ci] ?? "").length + 2))));
  const cols = widths.length ? `<cols>${widths.map((w, i) => `<col min="${i + 1}" max="${i + 1}" width="${w}" customWidth="1"/>`).join("")}</cols>` : "";
  return `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<worksheet xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main"><sheetViews><sheetView workbookViewId="0"><pane ySplit="1" topLeftCell="A2" activePane="bottomLeft" state="frozen"/></sheetView></sheetViews>${cols}<sheetData>${body}</sheetData></worksheet>`;
}

export async function toXlsx(sheets: Sheet[]): Promise<Buffer> {
  const zip = new JSZip();
  const names = sheets.map((s, i) => xml(s.name.replace(/[\\/?*[\]:]/g, " ").slice(0, 31) || `Sheet${i + 1}`));
  zip.file("[Content_Types].xml", `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types"><Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/><Default Extension="xml" ContentType="application/xml"/><Override PartName="/xl/workbook.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.sheet.main+xml"/><Override PartName="/xl/styles.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.styles+xml"/>${sheets.map((_, i) => `<Override PartName="/xl/worksheets/sheet${i + 1}.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.worksheet+xml"/>`).join("")}</Types>`);
  zip.file("_rels/.rels", `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/officeDocument" Target="xl/workbook.xml"/></Relationships>`);
  zip.file("xl/workbook.xml", `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<workbook xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main" xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships"><sheets>${names.map((n, i) => `<sheet name="${n}" sheetId="${i + 1}" r:id="rId${i + 1}"/>`).join("")}</sheets></workbook>`);
  zip.file("xl/_rels/workbook.xml.rels", `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">${sheets.map((_, i) => `<Relationship Id="rId${i + 1}" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/worksheet" Target="worksheets/sheet${i + 1}.xml"/>`).join("")}<Relationship Id="rId${sheets.length + 1}" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/styles" Target="styles.xml"/></Relationships>`);
  zip.file("xl/styles.xml", `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<styleSheet xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main"><numFmts count="1"><numFmt numFmtId="164" formatCode="#,##0.00"/></numFmts><fonts count="2"><font><sz val="11"/><name val="Calibri"/></font><font><b/><sz val="11"/><name val="Calibri"/></font></fonts><fills count="2"><fill><patternFill patternType="none"/></fill><fill><patternFill patternType="gray125"/></fill></fills><borders count="1"><border><left/><right/><top/><bottom/><diagonal/></border></borders><cellStyleXfs count="1"><xf numFmtId="0" fontId="0" fillId="0" borderId="0"/></cellStyleXfs><cellXfs count="3"><xf numFmtId="0" fontId="0" fillId="0" borderId="0" xfId="0"/><xf numFmtId="0" fontId="1" fillId="0" borderId="0" xfId="0" applyFont="1"/><xf numFmtId="164" fontId="0" fillId="0" borderId="0" xfId="0" applyNumberFormat="1"/></cellXfs></styleSheet>`);
  sheets.forEach((s, i) => zip.file(`xl/worksheets/sheet${i + 1}.xml`, sheetXml(s.rows)));
  return zip.generateAsync({ type: "nodebuffer", compression: "DEFLATE" });
}

/** The report as two tables: the summary (one row per group, then totals) and the records behind it. */
export function reportSheets(r: { from: string; to: string; groupBy: ReportDimension[]; rows: ReportRow[]; totals: ReportTotals }, entries: ReportEntry[]): Sheet[] {
  const head = [...r.groupBy.map((d) => DIMENSION_LABEL[d]), "Currency", "Revenue", "Costs", "Profit", "Records"];
  const summary: Cell[][] = [head, ...r.rows.map((x) => [...r.groupBy.map((d) => x.keys[d]?.label ?? ""), x.currency, x.revenue, x.cost, x.profit, x.count])];
  for (const t of r.totals) summary.push([...r.groupBy.map((_, i) => (i === 0 ? "Total" : "")), t.currency, t.revenue, t.cost, t.profit, t.count]);
  const records: Cell[][] = [["Date", "Record", "Type", "Counts as", "Description", "Property", "Owner", "Supplier", "Category", "Currency", "Amount"],
    ...entries.map((e) => [e.date, `#${e.number}`, RECORD_TYPE_LABEL[e.type as RecordType] ?? e.type, e.kind === "revenue" ? "Revenue" : "Cost", e.description,
      e.propertyName ?? "", e.ownerName ?? "", e.supplierName ?? "", categoryLabel(e.category), e.currency, e.amount])];
  return [{ name: "Report", rows: summary }, { name: "Records", rows: records }];
}
