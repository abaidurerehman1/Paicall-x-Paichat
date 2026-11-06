/**
 * PLT-14: privacy — how long call data and messages are kept, and the format of a person's data export.
 * Pure; unit-tested in server/tests/privacy.test.ts. The service is server/privacy/service.ts.
 */

/** Days a kind of data is kept; null = kept until deleted. */
export const RETENTION_CHOICES = [30, 60, 90, 180, 365, 730, 1095] as const;

export interface RetentionSettings {
  /** Call recordings (deleted here and, where we can, at the provider). */
  recordingsDays: number | null;
  /** Call transcripts. */
  transcriptsDays: number | null;
  /** Messages: WhatsApp, SMS, email, chat, Messenger / Instagram (with their attachments). */
  messagesDays: number | null;
}

export const DEFAULT_RETENTION: RetentionSettings = { recordingsDays: null, transcriptsDays: null, messagesDays: null };

export class PrivacyInputError extends Error {}

export function normalizeRetentionSettings(raw: unknown, base: RetentionSettings = DEFAULT_RETENTION): RetentionSettings {
  const r = (raw && typeof raw === "object" ? raw : {}) as Record<string, unknown>;
  const days = (v: unknown, d: number | null, what: string): number | null => {
    if (v === undefined) return d;
    if (v === null || v === "" || v === "forever") return null;
    const n = Number(v);
    if (!(RETENTION_CHOICES as readonly number[]).includes(n)) throw new PrivacyInputError(`${what}: ${RETENTION_CHOICES.join(", ")} days, or keep`);
    return n;
  };
  return {
    recordingsDays: days(r.recordingsDays, base.recordingsDays, "Recordings"),
    transcriptsDays: days(r.transcriptsDays, base.transcriptsDays, "Transcripts"),
    messagesDays: days(r.messagesDays, base.messagesDays, "Messages"),
  };
}

/** The cutoff for a retention period: data older than this goes. */
export function retentionCutoff(days: number | null, now: Date = new Date()): Date | null {
  return days ? new Date(now.getTime() - days * 86_400_000) : null;
}

// ── Export ───────────────────────────────────────────────────────────────────────────

export type ExportSections = Record<string, Array<Record<string, unknown>>>;

const csvCell = (v: unknown) => {
  if (v === null || v === undefined) return "";
  let s = typeof v === "object" ? JSON.stringify(v) : String(v);
  // Spreadsheet formula injection: a cell starting with = + - @ (or tab / CR) is shown as text.
  if (/^[=+\-@\t\r]/.test(s) && !/^[+-]?\d[\d ().-]*$/.test(s)) s = `'${s}`; // a plain number like "+971…" stays a number
  return /[",\r\n]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s;
};

/** One CSV for all sections: section, record id, date, and the record as JSON. */
export function exportToCsv(sections: ExportSections): string {
  const lines = ["section,record_id,date,data"];
  for (const [section, rows] of Object.entries(sections)) {
    for (const row of rows) {
      const date = row.created_at ?? row.occurred_at ?? row.createdAt ?? row.started_at ?? null;
      lines.push([section, row.id ?? "", date, row].map(csvCell).join(","));
    }
  }
  return lines.join("\r\n") + "\r\n";
}

/** What a person's erasure does with each kind of record (shown before deleting, and in the docs). */
export const ERASURE_RULES: Array<{ what: string; done: "deleted" | "anonymised" | "kept" }> = [
  { what: "Contact, identities, merge history, memory", done: "deleted" },
  { what: "Leads with their notes, activities, touches and alerts", done: "deleted" },
  { what: "Conversations and messages on every channel, attachments and media files", done: "deleted" },
  { what: "Calls with transcripts; recordings (also at ElevenLabs / Twilio where possible)", done: "deleted" },
  { what: "Appointments and reminders, form submissions, chat leads and chat messages", done: "deleted" },
  { what: "Campaign contacts, automation runs, campaign replies, CRM sync links", done: "deleted" },
  { what: "Reservations (guest name, phone, email) and tasks / finance records' link to the person", done: "anonymised" },
  { what: "Delivery logs and SMS usage (the address)", done: "anonymised" },
  { what: "Opt-outs, do-not-call entries and consent proof (the law requires keeping them)", done: "kept" },
];
