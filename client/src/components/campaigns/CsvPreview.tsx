/** What a chosen contacts CSV holds, before the campaign is created: count, first contacts, rows that won't be added. */
import { AlertTriangle, Users } from "lucide-react";
import type { CsvContactsPreview } from "@shared/csv-contacts-preview";
import { EXCEL_PHONE_HELP } from "@shared/contact-import";

export function CsvPreview({ preview }: { preview: CsvContactsPreview }) {
  if (preview.noPhoneColumn) {
    return (
      <p className="flex items-start gap-2 rounded-md border border-destructive/40 p-3 text-sm text-destructive" data-testid="csv-preview-no-phone">
        <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0" />
        No phone column found. Name the column phone_number (or phone), as in the template below.
      </p>
    );
  }
  const willAdd = preview.total - preview.missingPhone - preview.excelPhones;
  return (
    <div className="space-y-2 rounded-md border p-3 text-sm" data-testid="csv-preview">
      <p className="flex items-center gap-2 font-medium">
        <Users className="h-4 w-4" />{willAdd} contact{willAdd === 1 ? "" : "s"} will be added
      </p>
      {preview.sample.length > 0 && (
        <ul className="space-y-0.5 text-xs text-muted-foreground">
          {preview.sample.map((c, i) => (
            <li key={i} className="flex justify-between gap-3"><span className="truncate">{c.name || "—"}</span><span className="font-mono">{c.phone}</span></li>
          ))}
          {willAdd > preview.sample.length && <li>…and {willAdd - preview.sample.length} more</li>}
        </ul>
      )}
      {preview.missingPhone > 0 && (
        <p className="text-xs text-amber-600 dark:text-amber-400">{preview.missingPhone} row{preview.missingPhone === 1 ? " has" : "s have"} no phone number and won't be added.</p>
      )}
      {preview.excelPhones > 0 && (
        <p className="text-xs text-amber-600 dark:text-amber-400" data-testid="csv-preview-excel">
          {preview.excelPhones} number{preview.excelPhones === 1 ? "" : "s"} won't be added. {EXCEL_PHONE_HELP}
        </p>
      )}
    </div>
  );
}
