/**
 * CAL-03: the contact import wizard.
 *
 *   1. Upload    .xlsx or .csv (up to 20 MB, 50,000 rows): the sheets are kept for 7 days; the header row is found;
 *                the mapping is the one saved for the same headers, else suggested from the header names.
 *   2. Preview   with a sheet, header row, mapping and default country: every row is mapped, its phone normalised to
 *                E.164, and checked — missing / invalid phone, duplicate in the file, already in the target, on DNC.
 *                The first 20 rows are shown with the agent's greeting filled in.
 *   3. Import    into a campaign (its contacts) or a contact list (people, CAL-04). Rows with problems are left out
 *                (duplicates and invalid numbers by default; DNC always). The mapping is saved for these headers,
 *                and the import report (every row and what happened) can be downloaded as CSV.
 */
import { pool } from "../db";
import { utcQuery } from "../utils/utc-query";
import { getWorkspaceSettings } from "../services/workspace";
import { detectHeaderRow, readSpreadsheet, SpreadsheetError } from "./spreadsheet";
import {
  BLOCKING, fileCountry, greetingFor, headerKey, ImportInputError, isImportable, mapRow, markDuplicates, normalizeMapping, reportCsv, suggestMapping,
  type ImportMapping, type ImportRow,
} from "@shared/contact-import";

export class ImportError extends Error {
  constructor(public status: number, message: string) { super(message); }
}

const ID = /^[0-9a-f-]{36}$/i;
const KEEP_DAYS = 7;

const COUNTRY = /^[A-Z]{2}$/;

async function own(userId: string, id: string) {
  if (!ID.test(id)) throw new ImportError(404, "Import not found");
  const { rows } = await utcQuery(pool, `SELECT * FROM contact_imports WHERE id = $1 AND user_id = $2`, [id, userId]);
  if (!rows[0]) throw new ImportError(404, "Import not found (uploads are kept for 7 days)");
  return rows[0];
}

/** The account's country, used for numbers written without a country code. */
async function defaultCountryOf(userId: string): Promise<string | null> {
  const ws = await getWorkspaceSettings(userId).catch(() => null) as any;
  const c = String(ws?.country ?? "").toUpperCase();
  return COUNTRY.test(c) ? c : null;
}

async function savedMapping(userId: string, headers: string[]) {
  const { rows } = await utcQuery(pool, `SELECT mapping, default_country FROM import_mappings WHERE user_id = $1 AND header_key = $2`, [userId, headerKey(headers)]);
  return rows[0] ? { mapping: rows[0].mapping as ImportMapping, defaultCountry: rows[0].default_country as string | null } : null;
}

function sheetView(sheet: { name: string; rows: string[][] }) {
  const headerRow = detectHeaderRow(sheet.rows);
  return { name: sheet.name, headerRow, headers: sheet.rows[headerRow] ?? [], rowCount: Math.max(0, sheet.rows.length - headerRow - 1) };
}

// ── 1. Upload ────────────────────────────────────────────────────────────────────────

export async function uploadImport(userId: string, file: { buffer: Buffer; originalname: string; size: number }) {
  if (!file?.buffer?.length) throw new ImportError(400, "Choose a file");
  let sheets;
  try {
    sheets = await readSpreadsheet(file.buffer, file.originalname);
  } catch (e) {
    if (e instanceof SpreadsheetError) throw new ImportError(400, e.message);
    throw e;
  }
  sheets = sheets.filter((s) => s.rows.some((r) => r.some(Boolean)));
  if (!sheets.length) throw new ImportError(400, "The file has no rows");
  await utcQuery(pool, `DELETE FROM contact_imports WHERE user_id = $1 AND created_at < (now() AT TIME ZONE 'UTC') - make_interval(days => $2)`, [userId, KEEP_DAYS]);
  const { rows } = await utcQuery(pool,
    `INSERT INTO contact_imports (user_id, file_name, sheets) VALUES ($1, $2, $3::jsonb) RETURNING id`,
    [userId, file.originalname.slice(0, 200), JSON.stringify(sheets)]);
  return describeImport(userId, rows[0].id, sheets);
}

async function describeImport(userId: string, id: string, sheets: Array<{ name: string; rows: string[][] }>) {
  const views = sheets.map(sheetView);
  const first = views[0];
  const saved = await savedMapping(userId, first.headers);
  const mapping = saved?.mapping ?? suggestMapping(first.headers);
  const sheet = sheets.find((s) => s.name === first.name) ?? sheets[0];
  return {
    id, sheets: views.map((v) => ({ name: v.name, headerRow: v.headerRow, headers: v.headers, rowCount: v.rowCount })),
    mapping,
    mappingSource: saved ? "saved" : "suggested",
    // The file's own country (from its +code numbers) beats the account's: a UAE list from a PK account is UAE.
    defaultCountry: saved?.defaultCountry ?? countryOfSheet(sheet.rows, first.headerRow, mapping) ?? (await defaultCountryOf(userId)),
  };
}

/** The suggested (or saved) mapping for another sheet / header row of the same upload. */
export async function sheetMapping(userId: string, id: string, sheetName: unknown, headerRowRaw: unknown) {
  const imp = await own(userId, id);
  const sheet = (imp.sheets as Array<{ name: string; rows: string[][] }>).find((s) => s.name === sheetName) ?? imp.sheets[0];
  const headerRow = Number.isInteger(Number(headerRowRaw)) ? Math.max(0, Math.min(Number(headerRowRaw), sheet.rows.length - 1)) : detectHeaderRow(sheet.rows);
  const headers = sheet.rows[headerRow] ?? [];
  const saved = await savedMapping(userId, headers);
  return { sheet: sheet.name, headerRow, headers, mapping: saved?.mapping ?? suggestMapping(headers), mappingSource: saved ? "saved" : "suggested" };
}

// ── 2. Preview / checks ──────────────────────────────────────────────────────────────

interface Settings { sheet: string; headerRow: number; mapping: ImportMapping; defaultCountry: string | null; target: { type: "campaign" | "list"; id: string } }

function settingsOf(imp: any, raw: any): { settings: Settings; sheet: { name: string; rows: string[][] } } {
  const sheets = imp.sheets as Array<{ name: string; rows: string[][] }>;
  const sheet = sheets.find((s) => s.name === raw?.sheet) ?? sheets[0];
  const headerRow = Number.isInteger(Number(raw?.headerRow)) ? Math.max(0, Math.min(Number(raw.headerRow), sheet.rows.length - 1)) : detectHeaderRow(sheet.rows);
  const columns = Math.max(0, ...sheet.rows.slice(headerRow, headerRow + 50).map((r) => r.length));
  let mapping: ImportMapping;
  try {
    mapping = normalizeMapping(raw?.mapping, columns);
  } catch (e) {
    if (e instanceof ImportInputError) throw new ImportError(400, e.message);
    throw e;
  }
  const dc = raw?.defaultCountry ? String(raw.defaultCountry).toUpperCase() : null;
  if (dc && !COUNTRY.test(dc)) throw new ImportError(400, "Default country: a 2-letter code like AE");
  const t = raw?.target ?? {};
  if ((t.type !== "campaign" && t.type !== "list") || !ID.test(String(t.id ?? ""))) throw new ImportError(400, "Choose the campaign or list to import into");
  return { settings: { sheet: sheet.name, headerRow, mapping, defaultCountry: dc, target: { type: t.type, id: String(t.id) } }, sheet };
}

/** Phone keys (last 10 digits) already in the target. */
async function existingKeys(userId: string, target: Settings["target"]): Promise<Set<string>> {
  if (target.type === "campaign") {
    const { rows } = await utcQuery(pool, `SELECT gc_phone_key(k.phone) AS k FROM contacts k JOIN campaigns c ON c.id = k.campaign_id WHERE c.id = $1 AND c.user_id = $2`, [target.id, userId]);
    return new Set(rows.map((r) => r.k).filter(Boolean));
  }
  const { rows } = await utcQuery(pool,
    `SELECT gc_phone_key(c.primary_phone) AS k FROM contact_list_members m JOIN global_contacts c ON c.id = m.global_contact_id
     JOIN contact_lists l ON l.id = m.list_id WHERE l.id = $1 AND l.user_id = $2`, [target.id, userId]);
  return new Set(rows.map((r) => r.k).filter(Boolean));
}

async function targetInfo(userId: string, target: Settings["target"]) {
  if (target.type === "campaign") {
    const { rows } = await utcQuery(pool,
      `SELECT c.id, c.name, c.status, c.total_contacts, a.first_message FROM campaigns c LEFT JOIN agents a ON a.id = c.agent_id WHERE c.id = $1 AND c.user_id = $2 AND c.deleted_at IS NULL`,
      [target.id, userId]);
    if (!rows[0]) throw new ImportError(404, "Campaign not found");
    return { name: rows[0].name as string, greeting: rows[0].first_message as string | null, total: Number(rows[0].total_contacts ?? 0) };
  }
  const { rows } = await utcQuery(pool, `SELECT id, name, kind FROM contact_lists WHERE id = $1 AND user_id = $2`, [target.id, userId]);
  if (!rows[0]) throw new ImportError(404, "List not found");
  if (rows[0].kind !== "static") throw new ImportError(409, "Import into a static list (a segment's people come from its filter)");
  return { name: rows[0].name as string, greeting: null, total: 0 };
}

/** The country of the numbers with a +code in the mapped phone column. */
function countryOfSheet(rows: string[][], headerRow: number, mapping: ImportMapping): string | null {
  const col = Object.entries(mapping).find(([, f]) => f === "phone")?.[0];
  if (col === undefined) return null;
  return fileCountry(rows.slice(headerRow + 1).map((r) => String(r?.[Number(col)] ?? "")));
}

/** Every row mapped and checked. */
async function checkRows(userId: string, s: Settings, sheet: { rows: string[][] }): Promise<ImportRow[]> {
  const rows: ImportRow[] = [];
  const hint = countryOfSheet(sheet.rows, s.headerRow, s.mapping);
  for (let i = s.headerRow + 1; i < sheet.rows.length; i++) {
    const cells = sheet.rows[i];
    if (!cells || cells.every((c) => !String(c ?? "").trim())) continue;
    rows.push(mapRow(cells, i + 1, s.mapping, s.defaultCountry, hint));
  }
  markDuplicates(rows);
  const existing = await existingKeys(userId, s.target);
  const phones = rows.map((r) => r.phone).filter((p): p is string => !!p);
  const [{ getCallingRules }, { dncKeysAmong }, { phoneMatchKey }] = await Promise.all([
    import("../calling/settings"), import("../calling/dnc"), import("../calling/compliance"),
  ]);
  const dnc = await dncKeysAmong(userId, phones, (await getCallingRules(userId)).platformDnc);
  for (const r of rows) {
    if (!r.phone) continue;
    const key = phoneMatchKey(r.phone) ?? "";
    if (existing.has(key) && !r.issues.includes("duplicate_in_file")) r.issues.push("already_in_target");
    if (dnc.has(key)) r.issues.push("do_not_call");
  }
  return rows;
}

function summary(rows: ImportRow[]) {
  const counts: Record<string, number> = {};
  for (const r of rows) for (const i of r.issues) counts[i] = (counts[i] ?? 0) + 1;
  return { total: rows.length, importable: rows.filter(isImportable).length, issues: counts };
}

export async function previewImport(userId: string, id: string, raw: any) {
  const imp = await own(userId, id);
  const { settings, sheet } = settingsOf(imp, raw);
  const target = await targetInfo(userId, settings.target);
  const rows = await checkRows(userId, settings, sheet);
  return {
    settings, target: { ...settings.target, name: target.name },
    summary: summary(rows),
    fileCountry: countryOfSheet(sheet.rows, settings.headerRow, settings.mapping),
    // A list import shows what happens to each email (campaign imports keep the file's email on the campaign contact).
    preview: await (async () => {
      const shown = rows.slice(0, 20);
      const notes = settings.target.type === "list" ? await emailNotes(userId, shown).catch(() => null) : null;
      return shown.map((r, i) => ({ ...r, importable: isImportable(r), greeting: greetingFor(target.greeting, r), emailNote: notes?.[i] ?? (r.email ? { kind: "ok" } : { kind: "none" }) }));
    })(),
    noEmail: rows.filter((r) => isImportable(r) && !r.email?.trim()).length,
    problems: rows.filter((r) => r.issues.length).slice(0, 500).map((r) => ({ row: r.row, rawPhone: r.rawPhone, name: [r.firstName, r.lastName].filter(Boolean).join(" "), issues: r.issues, kept: isImportable(r) })),
  };
}

// ── 3. Import ────────────────────────────────────────────────────────────────────────

export async function commitImport(userId: string, id: string, raw: any) {
  const imp = await own(userId, id);
  if (imp.status === "imported") throw new ImportError(409, "This file was already imported; upload it again to import again");
  const started = Date.now();
  const { settings, sheet } = settingsOf(imp, raw);
  const target = await targetInfo(userId, settings.target);
  const rows = await checkRows(userId, settings, sheet);
  const good = rows.filter(isImportable);
  let imported = 0;

  if (settings.target.type === "campaign") {
    const { rows: lim } = await utcQuery(pool,
      `SELECT p.max_contacts_per_campaign AS max, p.display_name FROM users u LEFT JOIN plans p ON p.name = coalesce(u.plan_type, 'free') WHERE u.id = $1`, [userId]);
    const max = lim[0]?.max;
    if (max && max > 0 && max < 999_999 && target.total + good.length > max) {
      throw new ImportError(403, `Your plan allows ${max} contacts per campaign; this campaign has ${target.total} and the file adds ${good.length}. Import into a contact list instead, or upgrade.`);
    }
    imported = await insertCampaignContacts(settings.target.id, good);
  } else {
    imported = await insertListMembers(userId, settings.target.id, good);
  }

  // Remember the mapping for files with the same headers.
  const headers = sheet.rows[settings.headerRow] ?? [];
  await utcQuery(pool,
    `INSERT INTO import_mappings (user_id, header_key, headers, mapping, default_country) VALUES ($1, $2, $3, $4::jsonb, $5)
     ON CONFLICT (user_id, header_key) DO UPDATE SET headers = EXCLUDED.headers, mapping = EXCLUDED.mapping, default_country = EXCLUDED.default_country, updated_at = now()`,
    [userId, headerKey(headers), headers.map((h) => String(h ?? "")), JSON.stringify(settings.mapping), settings.defaultCountry]);

  const results = rows.map((r) => ({ ...r, result: isImportable(r) ? "imported" : r.issues.some((i) => BLOCKING.includes(i)) ? "skipped" : "imported" }));
  const report = {
    target: { ...settings.target, name: target.name }, ...summary(rows), imported, skipped: rows.length - imported, seconds: Math.round((Date.now() - started) / 100) / 10,
    rows: results.map((r) => ({ row: r.row, result: r.result, firstName: r.firstName, lastName: r.lastName, rawPhone: r.rawPhone, phone: r.phone, email: r.email, issues: r.issues })),
  };
  await utcQuery(pool, `UPDATE contact_imports SET status = 'imported', settings = $2::jsonb, report = $3::jsonb, imported_at = now() WHERE id = $1`,
    [id, JSON.stringify(settings), JSON.stringify(report)]);
  const { rows: _r, ...counts } = report;
  return counts;
}

/** All rows in one statement each (10,000 rows in a few seconds); the database links each to its person. */
async function insertCampaignContacts(campaignId: string, rows: ImportRow[]) {
  if (!rows.length) return 0;
  const client = await pool.connect();
  try {
    await client.query("BEGIN");
    let n = 0;
    for (let i = 0; i < rows.length; i += 2000) {
      const part = rows.slice(i, i + 2000);
      const custom = part.map((r) => JSON.stringify({ ...r.custom, ...(r.company ? { company: r.company } : {}) }));
      const res = await client.query(
        `INSERT INTO contacts (campaign_id, first_name, last_name, phone, email, custom_fields, status)
         SELECT $1, coalesce(nullif(f, ''), 'there'), nullif(l, ''), p, nullif(e, ''), nullif(c, '{}')::jsonb, 'pending'
         FROM unnest($2::text[], $3::text[], $4::text[], $5::text[], $6::text[]) AS t(f, l, p, e, c)`,
        [campaignId, part.map((r) => r.firstName), part.map((r) => r.lastName), part.map((r) => r.phone), part.map((r) => r.email ?? ""), custom]);
      n += res.rowCount ?? 0;
    }
    await client.query(`UPDATE campaigns SET total_contacts = (SELECT count(*) FROM contacts WHERE campaign_id = $1) WHERE id = $1`, [campaignId]);
    await client.query("COMMIT");
    return n;
  } catch (e) {
    await client.query("ROLLBACK").catch(() => {});
    throw e;
  } finally {
    client.release();
  }
}

/** People are found or created (phone / email / name), then added to the list. */
/**
 * The file's email becomes the person's main email. gc_resolve matches a row by phone first; when the row's email was
 * already on another contact (the same person saved twice) or the person had another main email, the file's email was
 * dropped and campaigns wrote to the old address, or skipped the person. The email moves to the contact the row
 * matched and becomes its main one; the contacts it moved from keep their other details. The preview says so first.
 */
export async function adoptFileEmails(client: { query: typeof pool.query }, userId: string, rows: Array<{ id: string | null; email: string | null }>) {
  const pairs = rows.filter((r): r is { id: string; email: string } => Boolean(r.id && r.email?.trim()));
  if (!pairs.length) return;
  const { rows: moved } = await client.query<{ old_contact: string; new_contact: string }>(
    `WITH f AS (
       SELECT DISTINCT ON (k) id, k FROM (
         SELECT t.id, gc_email_key(t.e) AS k, t.n FROM unnest($2::text[], $3::text[]) WITH ORDINALITY AS t(id, e, n)) x
       WHERE k IS NOT NULL ORDER BY k, n DESC),
     owners AS (
       SELECT i.id AS identity_id, i.contact_id AS old_contact, f.id AS new_contact
       FROM global_contact_identities i JOIN f ON i.user_id = $1 AND i.type = 'email' AND i.match_key = f.k)
     UPDATE global_contact_identities i SET contact_id = o.new_contact
     FROM owners o WHERE i.id = o.identity_id AND o.old_contact <> o.new_contact
     RETURNING o.old_contact, o.new_contact`,
    [userId, pairs.map((p) => p.id), pairs.map((p) => p.email)]);
  // The row's email is the main one of its contact (the last row wins when a contact appears twice).
  await client.query(
    `WITH f AS (
       SELECT DISTINCT ON (id) id, gc_email_key(e) AS k FROM unnest($1::text[], $2::text[]) WITH ORDINALITY AS t(id, e, n)
       WHERE gc_email_key(e) IS NOT NULL ORDER BY id, n DESC)
     UPDATE global_contact_identities i SET is_primary = (i.match_key = f.k)
     FROM f WHERE i.contact_id = f.id AND i.type = 'email'`,
    [pairs.map((p) => p.id), pairs.map((p) => p.email)]);
  const touched = Array.from(new Set([...pairs.map((p) => p.id), ...moved.map((m) => m.old_contact)]));
  await client.query(
    `UPDATE global_contacts c SET primary_email = (SELECT value FROM global_contact_identities WHERE contact_id = c.id AND type = 'email'
       ORDER BY is_primary DESC, created_at LIMIT 1), updated_at = now()
     WHERE c.id = ANY ($1::text[])`, [touched]);
}

/** For the preview: per row, what happens to its email (none, already its own, replaces another, moves from a contact). */
async function emailNotes(userId: string, rows: Array<{ phone: string | null; email: string | null }>) {
  const { rows: notes } = await pool.query<{ n: number; phone_contact: string | null; current_email: string | null; email_contact: string | null; email_contact_name: string | null }>(
    `SELECT t.n,
            pc.contact_id AS phone_contact,
            (SELECT primary_email FROM global_contacts WHERE id = pc.contact_id) AS current_email,
            ec.contact_id AS email_contact,
            (SELECT coalesce(display_name, nullif(btrim(concat_ws(' ', first_name, last_name)), ''), primary_phone) FROM global_contacts WHERE id = ec.contact_id) AS email_contact_name
     FROM unnest($2::text[], $3::text[]) WITH ORDINALITY AS t(p, e, n)
     LEFT JOIN global_contact_identities pc ON pc.user_id = $1 AND pc.type = 'phone' AND pc.match_key = gc_phone_key(t.p)
     LEFT JOIN global_contact_identities ec ON ec.user_id = $1 AND ec.type = 'email' AND ec.match_key = gc_email_key(nullif(t.e, ''))`,
    [userId, rows.map((r) => r.phone ?? ""), rows.map((r) => r.email ?? "")]);
  return rows.map((r, i) => {
    const x = notes.find((y) => Number(y.n) === i + 1);
    if (!r.email?.trim()) return { kind: "none" as const };
    if (x?.email_contact && x.phone_contact && x.email_contact !== x.phone_contact) return { kind: "moves" as const, from: x.email_contact_name ?? "another contact" };
    if (x?.phone_contact && x.current_email && x.current_email.toLowerCase() !== r.email.trim().toLowerCase()) return { kind: "replaces" as const, from: x.current_email };
    return { kind: "ok" as const };
  });
}

async function insertListMembers(userId: string, listId: string, rows: ImportRow[]) {
  if (!rows.length) return 0;
  const client = await pool.connect();
  try {
    await client.query("BEGIN");
    let n = 0;
    for (let i = 0; i < rows.length; i += 2000) {
      const part = rows.slice(i, i + 2000);
      // Three statements, not one: gc_resolve updates a person who already exists, and Postgres refuses to update the
      // same row twice in one statement ("tuple to be updated was already modified…"), so re-importing known
      // contacts failed. Find / create the people first, then add custom fields, then the list memberships.
      const { rows: people } = await client.query<{ id: string | null; c: string }>(
        `SELECT gc_resolve($1, p, nullif(e, ''), NULL, NULL, nullif(btrim(concat_ws(' ', f, l)), ''), NULL, 'import', false) AS id, c
         FROM unnest($2::text[], $3::text[], $4::text[], $5::text[], $6::text[]) WITH ORDINALITY AS t(f, l, p, e, c, n) ORDER BY n`,
        [userId, part.map((r) => r.firstName), part.map((r) => r.lastName), part.map((r) => r.phone), part.map((r) => r.email ?? ""),
          part.map((r) => JSON.stringify({ ...r.custom, ...(r.company ? { company: r.company } : {}) }))]);
      await adoptFileEmails(client, userId, people.map((p, k) => ({ id: p.id, email: part[k].email ?? null })));
      const found = people.filter((p): p is { id: string; c: string } => Boolean(p.id));
      const withCustom = found.filter((p) => p.c !== "{}");
      if (withCustom.length) {
        await client.query(
          `UPDATE global_contacts g SET custom_fields = coalesce(g.custom_fields, '{}'::jsonb) || t.c::jsonb
           FROM unnest($1::text[], $2::text[]) AS t(id, c) WHERE g.id = t.id`,
          [withCustom.map((p) => p.id), withCustom.map((p) => p.c)]);
      }
      const res = await client.query(
        `INSERT INTO contact_list_members (list_id, global_contact_id) SELECT $1, id FROM unnest($2::text[]) AS t(id) ON CONFLICT DO NOTHING`,
        [listId, found.map((p) => p.id)]);
      n += res.rowCount ?? 0;
    }
    await client.query(`UPDATE contact_lists SET updated_at = now() WHERE id = $1`, [listId]);
    await client.query("COMMIT");
    return n;
  } catch (e) {
    await client.query("ROLLBACK").catch(() => {});
    throw e;
  } finally {
    client.release();
  }
}

export async function importReport(userId: string, id: string) {
  const imp = await own(userId, id);
  if (!imp.report) throw new ImportError(409, "Not imported yet");
  return { fileName: String(imp.file_name).replace(/\.[^.]+$/, ""), csv: reportCsv(imp.report.rows ?? []) };
}

export async function getImport(userId: string, id: string) {
  const imp = await own(userId, id);
  const { rows: _r, ...report } = (imp.report ?? {}) as Record<string, unknown>;
  return { ...(await describeImport(userId, id, imp.sheets)), status: imp.status, report: imp.report ? report : null, settings: imp.settings };
}
