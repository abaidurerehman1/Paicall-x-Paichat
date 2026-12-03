/**
 * CAL-03: the import wizard — upload an .xlsx / .csv, match its columns to contact fields (suggested, or the
 * mapping saved for these headers), check every row (phone to E.164, duplicates, already there, Do-not-call) with
 * a preview of the first 20 rows and their greeting, then import and download the report.
 */
import { useMemo, useState } from "react";
import { useMutation } from "@tanstack/react-query";
import { AlertTriangle, CheckCircle2, Download, FileSpreadsheet, Loader2, Upload } from "lucide-react";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { apiRequest, queryClient } from "@/lib/queryClient";
import { AuthStorage } from "@/lib/auth-storage";
import { useToast } from "@/hooks/use-toast";
import { errText } from "@/components/calling/api";
import {
  IMPORT_FIELD_LABEL, IMPORT_FIELDS, ROW_ISSUE_LABEL, SAMPLE_IMPORT_CSV, SAMPLE_IMPORT_FILE_NAME,
  type ImportField, type ImportMapping, type RowIssue,
} from "@shared/contact-import";

export type ImportTarget = { type: "campaign" | "list"; id: string; name: string };
type Upload = {
  id: string; sheets: Array<{ name: string; headerRow: number; headers: string[]; rowCount: number }>;
  mapping: ImportMapping; mappingSource: "saved" | "suggested"; defaultCountry: string | null;
};
/** What happens to a row's email: none, already the person's, replaces their old main one, or moves from a duplicate. */
type EmailNote = { kind: "none" | "ok" } | { kind: "replaces" | "moves"; from: string };
type PreviewRow = { row: number; firstName: string; lastName: string; phone: string | null; rawPhone: string; email: string | null; issues: RowIssue[]; importable: boolean; greeting: string; emailNote?: EmailNote };
type Preview = {
  summary: { total: number; importable: number; issues: Record<string, number> };
  fileCountry: string | null;
  preview: PreviewRow[];
  noEmail?: number;
  problems: Array<{ row: number; rawPhone: string; name: string; issues: RowIssue[]; kept: boolean }>;
};
type Report = { imported: number; skipped: number; total: number; seconds: number; issues: Record<string, number> };

const BASE = "/api/contact-imports";

/** A row's email, and what importing does with it. */
function EmailCell({ email, note }: { email: string | null; note?: EmailNote }) {
  if (!email) return <span className="text-amber-700 dark:text-amber-400">No email (email steps skip)</span>;
  return (
    <div className="space-y-0.5">
      <div className="break-all">{email}</div>
      {note?.kind === "replaces" && <div className="text-muted-foreground">Becomes the main email (was {note.from})</div>}
      {note?.kind === "moves" && <div className="text-amber-700 dark:text-amber-400">Moves here from the contact "{note.from}" (saved twice)</div>}
    </div>
  );
}

/** Hands the browser a file to save. */
function saveFile(blob: Blob, name: string) {
  const a = document.createElement("a");
  a.href = URL.createObjectURL(blob);
  a.download = name;
  a.click();
  URL.revokeObjectURL(a.href);
}

export function ImportWizard({ target, targets, onClose }: { target?: ImportTarget; targets?: ImportTarget[]; onClose: () => void }) {
  const { toast } = useToast();
  const [step, setStep] = useState<"upload" | "map" | "check" | "done">("upload");
  const [busy, setBusy] = useState(false);
  const [up, setUp] = useState<Upload | null>(null);
  const [sheet, setSheet] = useState<string>("");
  const [headerRow, setHeaderRow] = useState(0);
  const [headers, setHeaders] = useState<string[]>([]);
  const [mapping, setMapping] = useState<ImportMapping>({});
  const [country, setCountry] = useState("");
  const [dest, setDest] = useState<ImportTarget | null>(target ?? null);
  const [preview, setPreview] = useState<Preview | null>(null);
  const [report, setReport] = useState<Report | null>(null);

  const body = () => ({ sheet, headerRow, mapping, defaultCountry: country || null, target: dest ? { type: dest.type, id: dest.id } : null });

  const upload = async (file: File) => {
    setBusy(true);
    try {
      const fd = new FormData();
      fd.append("file", file);
      const auth = AuthStorage.getAuthHeader();
      const res = await fetch(BASE, { method: "POST", body: fd, headers: auth ? { Authorization: auth } : {} });
      const json = await res.json().catch(() => ({}));
      if (!res.ok) throw new Error(json.error || "Upload failed");
      const u: Upload = json.data;
      setUp(u);
      setSheet(u.sheets[0].name);
      setHeaderRow(u.sheets[0].headerRow);
      setHeaders(u.sheets[0].headers);
      setMapping(u.mapping);
      setCountry(u.defaultCountry ?? "");
      setStep("map");
    } catch (e) {
      toast({ title: "Upload failed", description: errText(e), variant: "destructive" });
    } finally {
      setBusy(false);
    }
  };

  const reloadSheet = async (name: string, row?: number) => {
    if (!up) return;
    const r = await (await apiRequest("POST", `${BASE}/${up.id}/mapping`, { sheet: name, headerRow: row })).json();
    setSheet(r.data.sheet);
    setHeaderRow(r.data.headerRow);
    setHeaders(r.data.headers);
    setMapping(r.data.mapping);
  };

  const check = useMutation({
    mutationFn: async () => (await apiRequest("POST", `${BASE}/${up!.id}/preview`, body())).json(),
    onSuccess: (r: { data: Preview }) => { setPreview(r.data); setStep("check"); },
    onError: (e) => toast({ title: "Can't check the file", description: errText(e), variant: "destructive" }),
  });
  const run = useMutation({
    mutationFn: async () => (await apiRequest("POST", `${BASE}/${up!.id}/import`, body())).json(),
    onSuccess: (r: { data: Report }) => {
      setReport(r.data);
      setStep("done");
      queryClient.invalidateQueries({ predicate: (q) => /^\/api\/(campaigns|contact-lists|global-contacts)/.test(String(q.queryKey[0])) });
    },
    onError: (e) => toast({ title: "Not imported", description: errText(e), variant: "destructive" }),
  });
  const downloadReport = async () => {
    saveFile(await (await apiRequest("GET", `${BASE}/${up!.id}/report.csv`)).blob(), "import-report.csv");
  };
  const downloadSample = () => saveFile(new Blob([SAMPLE_IMPORT_CSV], { type: "text/csv;charset=utf-8" }), SAMPLE_IMPORT_FILE_NAME);

  const current = up?.sheets.find((s) => s.name === sheet);
  const fieldOptions = useMemo(() => [...IMPORT_FIELDS], []);

  return (
    <Dialog open onOpenChange={(o) => !o && onClose()}>
      <DialogContent className="max-h-[92vh] max-w-4xl overflow-y-auto" data-testid="import-wizard">
        <DialogHeader>
          <DialogTitle>Import contacts{dest ? ` into ${dest.name}` : ""}</DialogTitle>
          <DialogDescription>
            {step === "upload" && "An Excel (.xlsx) or CSV file. Any column names: you match them in the next step."}
            {step === "map" && `${current?.rowCount ?? 0} rows in "${sheet}". ${up?.mappingSource === "saved" ? "Your saved matching for these columns was applied." : "Check how each column is used."}`}
            {step === "check" && "Rows with a problem are left out. Nothing is imported until you confirm."}
            {step === "done" && "Done."}
          </DialogDescription>
        </DialogHeader>

        {step === "upload" && (
          <div className="space-y-4">
            {!target && targets && (
              <div className="space-y-1">
                <Label>Import into</Label>
                <Select value={dest ? `${dest.type}:${dest.id}` : undefined} onValueChange={(v) => setDest(targets.find((t) => `${t.type}:${t.id}` === v) ?? null)}>
                  <SelectTrigger data-testid="select-import-target"><SelectValue placeholder="Choose a list" /></SelectTrigger>
                  <SelectContent>{targets.map((t) => <SelectItem key={`${t.type}:${t.id}`} value={`${t.type}:${t.id}`}>{t.name}</SelectItem>)}</SelectContent>
                </Select>
              </div>
            )}
            <label className={`flex cursor-pointer flex-col items-center gap-2 rounded-lg border-2 border-dashed p-10 text-sm ${!dest ? "pointer-events-none opacity-50" : ""}`} data-testid="import-drop">
              {busy ? <Loader2 className="h-8 w-8 animate-spin" /> : <FileSpreadsheet className="h-8 w-8 text-muted-foreground" />}
              <span>Choose an .xlsx or .csv file (up to 20 MB)</span>
              <input type="file" className="hidden" accept=".xlsx,.csv,.txt" data-testid="input-import-file"
                onChange={(e) => { const f = e.target.files?.[0]; e.target.value = ""; if (f) void upload(f); }} />
            </label>
            <div className="flex flex-wrap items-start justify-between gap-3 rounded-lg bg-muted/50 p-3 text-xs text-muted-foreground" data-testid="import-format-hint">
              <p className="max-w-md">
                One row per contact. <span className="font-medium text-foreground">Phone</span> is required, with the country code (e.g. +971…).
                Columns named First name, Last name, Phone, Email, Company or Time zone are matched for you; any other column is kept as a custom field.
              </p>
              <Button type="button" variant="outline" size="sm" onClick={downloadSample} data-testid="button-download-sample">
                <Download className="mr-2 h-4 w-4" />Download sample CSV
              </Button>
            </div>
          </div>
        )}

        {step === "map" && up && (
          <div className="space-y-4 text-sm">
            <div className="grid gap-3 sm:grid-cols-3">
              {up.sheets.length > 1 && (
                <div className="space-y-1"><Label>Sheet</Label>
                  <Select value={sheet} onValueChange={(v) => void reloadSheet(v)}>
                    <SelectTrigger><SelectValue /></SelectTrigger>
                    <SelectContent>{up.sheets.map((s) => <SelectItem key={s.name} value={s.name}>{s.name} ({s.rowCount} rows)</SelectItem>)}</SelectContent>
                  </Select>
                </div>
              )}
              <div className="space-y-1"><Label>Header row</Label>
                <Input type="number" min={1} value={headerRow + 1} onChange={(e) => void reloadSheet(sheet, Math.max(0, Number(e.target.value) - 1))} data-testid="input-header-row" />
              </div>
              <div className="space-y-1"><Label>Country for numbers without +code</Label>
                <Input value={country} maxLength={2} onChange={(e) => setCountry(e.target.value.toUpperCase())} placeholder="AE" data-testid="input-default-country" />
                {!country && <p className="text-xs text-amber-600 dark:text-amber-400" data-testid="hint-no-country">Needed for numbers like 050 123 4567</p>}
              </div>
            </div>
            <div className="divide-y rounded-md border" data-testid="import-mapping">
              {headers.map((h, i) => (
                <div key={i} className="grid items-center gap-2 p-2 sm:grid-cols-[1fr_220px]">
                  <div className="truncate"><span className="font-medium">{h || `Column ${i + 1}`}</span></div>
                  <Select value={(mapping[String(i)] as string) ?? "skip"} onValueChange={(v) => setMapping({ ...mapping, [String(i)]: v as ImportField })}>
                    <SelectTrigger data-testid={`map-col-${i}`}><SelectValue /></SelectTrigger>
                    <SelectContent>
                      <SelectItem value="skip">Don't import</SelectItem>
                      {fieldOptions.map((f) => <SelectItem key={f} value={f}>{IMPORT_FIELD_LABEL[f]}</SelectItem>)}
                      <SelectItem value={`custom:${(h || `column_${i + 1}`).toLowerCase().replace(/[^a-z0-9]+/g, "_").replace(/^_+|_+$/g, "").slice(0, 40) || "field"}`}>Custom field: {h || `Column ${i + 1}`}</SelectItem>
                    </SelectContent>
                  </Select>
                </div>
              ))}
            </div>
          </div>
        )}

        {step === "check" && preview && (
          <div className="space-y-4 text-sm" data-testid="import-check">
            <div className="flex flex-wrap gap-2">
              <Badge data-testid="import-importable"><CheckCircle2 className="mr-1 h-3.5 w-3.5" />{preview.summary.importable} of {preview.summary.total} rows will be imported</Badge>
              {Object.entries(preview.summary.issues).map(([k, n]) => (
                <Badge key={k} variant={k === "invalid_email" ? "outline" : "destructive"} data-testid={`issue-${k}`}>{ROW_ISSUE_LABEL[k as RowIssue] ?? k}: {n}</Badge>
              ))}
            </div>
            {preview.fileCountry && preview.fileCountry !== country && (
              <p className="text-xs text-muted-foreground" data-testid="import-file-country">Numbers without a +code that don't fit {country || "your country"} were read as {preview.fileCountry}, like the other numbers in this file.</p>
            )}
            {!!preview.summary.issues.no_country_code && (
              <div className="flex flex-wrap items-end gap-2 rounded-md border border-amber-500/40 bg-amber-500/10 p-3" data-testid="import-needs-country">
                <p className="w-full text-xs">{preview.summary.issues.no_country_code} numbers are written without a country code (like 050 123 4567). Choose the country they are in, then check again.</p>
                <Input className="w-24" value={country} maxLength={2} onChange={(e) => setCountry(e.target.value.toUpperCase())} placeholder="AE" data-testid="input-recheck-country" />
                <Button size="sm" onClick={() => check.mutate()} disabled={check.isPending || !/^[A-Z]{2}$/.test(country)} data-testid="button-recheck">{check.isPending && <Loader2 className="mr-2 h-4 w-4 animate-spin" />}Check again</Button>
              </div>
            )}
            <div className="overflow-x-auto rounded-md border">
              <table className="w-full text-xs">
                <thead className="bg-muted/50 text-left"><tr><th className="p-2">Row</th><th className="p-2">Name</th><th className="p-2">Phone</th><th className="p-2">Email</th><th className="p-2">Greeting</th><th className="p-2"></th></tr></thead>
                <tbody>
                  {preview.preview.map((r) => (
                    <tr key={r.row} className={r.importable ? "" : "opacity-60"}>
                      <td className="p-2">{r.row}</td>
                      <td className="p-2">{[r.firstName, r.lastName].filter(Boolean).join(" ")}</td>
                      <td className="whitespace-nowrap p-2">{r.phone ?? <span className="text-destructive">{r.rawPhone || "—"}</span>}</td>
                      <td className="p-2" data-testid={`import-email-${r.row}`}><EmailCell email={r.email} note={r.emailNote} /></td>
                      <td className="p-2 text-muted-foreground">{r.greeting}</td>
                      <td className="p-2">{r.issues.map((i) => <Badge key={i} variant="outline" className="mr-1">{ROW_ISSUE_LABEL[i]}</Badge>)}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
            {!!preview.noEmail && (
              <p className="text-xs text-amber-700 dark:text-amber-400" data-testid="import-no-email">
                {preview.noEmail} {preview.noEmail === 1 ? "contact has" : "contacts have"} no email: email steps of a campaign will skip them.
              </p>
            )}
            {preview.problems.length > 0 && (
              <details className="rounded-md border p-2" data-testid="import-problems">
                <summary className="cursor-pointer"><AlertTriangle className="mr-1 inline h-4 w-4" />{preview.problems.length} {preview.problems.length === 1 ? "row" : "rows"} with a problem</summary>
                <ul className="mt-2 max-h-48 space-y-1 overflow-y-auto text-xs">
                  {preview.problems.map((p) => <li key={p.row}>Row {p.row}: {p.name || "—"} {p.rawPhone} — {p.issues.map((i) => ROW_ISSUE_LABEL[i]).join(", ")}{p.kept ? " (imported)" : " (left out)"}</li>)}
                </ul>
              </details>
            )}
          </div>
        )}

        {step === "done" && report && (
          <div className="space-y-3 text-sm" data-testid="import-report">
            <p className="text-base font-medium"><CheckCircle2 className="mr-1 inline h-5 w-5 text-emerald-600" />{report.imported} imported, {report.skipped} left out ({report.seconds}s)</p>
            <Button variant="outline" onClick={downloadReport} data-testid="button-import-report"><Download className="mr-2 h-4 w-4" />Download the report (CSV)</Button>
          </div>
        )}

        <DialogFooter>
          {step === "map" && <Button onClick={() => check.mutate()} disabled={check.isPending} data-testid="button-import-check">{check.isPending && <Loader2 className="mr-2 h-4 w-4 animate-spin" />}Check rows</Button>}
          {step === "check" && <>
            <Button variant="outline" onClick={() => setStep("map")}>Back</Button>
            <Button onClick={() => run.mutate()} disabled={run.isPending || !preview?.summary.importable} data-testid="button-import-run">
              {run.isPending ? <Loader2 className="mr-2 h-4 w-4 animate-spin" /> : <Upload className="mr-2 h-4 w-4" />}Import {preview?.summary.importable} contacts
            </Button>
          </>}
          {step === "done" && <Button onClick={onClose}>Close</Button>}
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
