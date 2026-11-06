/**
 * CAL-03: reads an uploaded spreadsheet into rows of text — .xlsx (Office Open XML: a zip of XML parts, read with
 * jszip + fast-xml-parser, no extra dependency) and .csv / .txt (papaparse, delimiter detected). The old binary .xls
 * format is not read: the person is asked to save it as .xlsx or .csv.
 */
import JSZip from "jszip";
import Papa from "papaparse";
import { XMLParser } from "fast-xml-parser";

export interface Sheet { name: string; rows: string[][] }

export class SpreadsheetError extends Error {}

const MAX_ROWS = 50_000;
const MAX_COLS = 200;

export async function readSpreadsheet(buffer: Buffer, fileName: string): Promise<Sheet[]> {
  const ext = (fileName.split(".").pop() ?? "").toLowerCase();
  if (ext === "xls") throw new SpreadsheetError("Old .xls files can't be read. In Excel use File → Save As → Excel Workbook (.xlsx) or CSV, then upload that.");
  if (ext === "xlsx" || ext === "xlsm" || isZip(buffer)) return readXlsx(buffer);
  if (ext === "csv" || ext === "txt" || ext === "tsv" || !ext) return [{ name: "Sheet1", rows: readCsv(buffer) }];
  throw new SpreadsheetError("Upload an .xlsx or .csv file");
}

const isZip = (b: Buffer) => b.length > 4 && b[0] === 0x50 && b[1] === 0x4b && b[2] === 0x03 && b[3] === 0x04;

function readCsv(buffer: Buffer): string[][] {
  let text = buffer.toString("utf8");
  if (text.charCodeAt(0) === 0xfeff) text = text.slice(1); // BOM
  const parsed = Papa.parse<string[]>(text, { skipEmptyLines: "greedy", delimiter: "" });
  const rows = (parsed.data as string[][]).slice(0, MAX_ROWS + 1).map((r) => r.slice(0, MAX_COLS).map((c) => String(c ?? "").trim()));
  if (!rows.length) throw new SpreadsheetError("The file is empty");
  return rows;
}

const xml = new XMLParser({
  ignoreAttributes: false,
  attributeNamePrefix: "@_",
  textNodeName: "#text",
  parseTagValue: false, // keep "0501234567" as text, not a number
  isArray: (name) => ["sheet", "Relationship", "si", "r", "row", "c"].includes(name),
});

/** "AB12" → column index 27 (0-based). */
function columnIndex(ref: string): number {
  const letters = /^[A-Z]+/.exec(ref)?.[0] ?? "A";
  let n = 0;
  for (const ch of letters) n = n * 26 + (ch.charCodeAt(0) - 64);
  return n - 1;
}

/** Text of a shared string / inline string (plain <t> or rich-text runs <r><t>). */
function stringOf(node: any): string {
  if (node == null) return "";
  if (typeof node === "string") return node;
  if (node.t !== undefined) return textOf(node.t);
  if (Array.isArray(node.r)) return node.r.map((r: any) => textOf(r.t)).join("");
  return "";
}
const textOf = (t: any): string => (t == null ? "" : typeof t === "object" ? String(t["#text"] ?? "") : String(t));

async function readXlsx(buffer: Buffer): Promise<Sheet[]> {
  let zip: JSZip;
  try {
    zip = await JSZip.loadAsync(buffer);
  } catch {
    throw new SpreadsheetError("That file isn't a readable .xlsx");
  }
  const part = async (path: string) => {
    const f = zip.file(path) ?? zip.file(path.replace(/^\//, ""));
    return f ? xml.parse(await f.async("string")) : null;
  };
  const workbook = await part("xl/workbook.xml");
  if (!workbook) throw new SpreadsheetError("That file isn't a readable .xlsx");
  const rels = await part("xl/_rels/workbook.xml.rels");
  const targets = new Map<string, string>(
    (rels?.Relationships?.Relationship ?? []).map((r: any) => [r["@_Id"], String(r["@_Target"])]),
  );
  const shared: string[] = ((await part("xl/sharedStrings.xml"))?.sst?.si ?? []).map(stringOf);

  const sheets: Sheet[] = [];
  for (const s of workbook.workbook?.sheets?.sheet ?? []) {
    const rid = s["@_r:id"] ?? s["@_id"];
    let target = targets.get(rid) ?? "";
    if (!target) continue;
    target = target.startsWith("/") ? target.slice(1) : `xl/${target.replace(/^\.\//, "")}`;
    const ws = await part(target);
    const rows: string[][] = [];
    for (const row of ws?.worksheet?.sheetData?.row ?? []) {
      if (rows.length > MAX_ROWS) break;
      const out: string[] = [];
      let next = 0;
      for (const c of row.c ?? []) {
        const col = c["@_r"] ? columnIndex(String(c["@_r"])) : next;
        next = col + 1;
        if (col >= MAX_COLS) continue;
        const type = c["@_t"];
        let v: string;
        if (type === "s") v = shared[Number(textOf(c.v))] ?? "";
        else if (type === "inlineStr") v = stringOf(c.is);
        else if (type === "b") v = textOf(c.v) === "1" ? "TRUE" : "FALSE";
        else v = textOf(c.v);
        // Whole numbers Excel keeps as floats ("971501234567.0") or in exponent form read back as digits.
        if (!type && /^-?\d+(\.0+)?$/.test(v)) v = v.replace(/\.0+$/, "");
        else if (!type && /^\d(\.\d+)?E\+\d+$/i.test(v)) v = BigInt(Math.round(Number(v))).toString();
        out[col] = v.trim();
      }
      // Excel row numbers can skip empty rows; keep their position so "row 12" means row 12.
      const rowNo = Number(row["@_r"]) || rows.length + 1;
      while (rows.length < rowNo - 1) rows.push([]);
      rows.push(Array.from(out, (x) => x ?? ""));
    }
    while (rows.length && rows[rows.length - 1].every((c) => !c)) rows.pop();
    sheets.push({ name: String(s["@_name"] ?? `Sheet${sheets.length + 1}`), rows });
  }
  if (!sheets.length) throw new SpreadsheetError("The workbook has no sheets");
  return sheets;
}

/** The header row: the first of the top rows that looks like labels (mostly text, several filled cells). */
export function detectHeaderRow(rows: string[][]): number {
  const width = Math.max(1, ...rows.slice(0, 20).map((r) => r.filter(Boolean).length));
  for (let i = 0; i < Math.min(rows.length, 10); i++) {
    const cells = rows[i].filter(Boolean);
    if (cells.length < Math.min(2, width)) continue;
    const texty = cells.filter((c) => /[a-z]/i.test(c) && !/@/.test(c) && c.replace(/\D/g, "").length < 7).length;
    if (texty / cells.length >= 0.6 && cells.length >= Math.ceil(width * 0.5)) return i;
  }
  return 0;
}
