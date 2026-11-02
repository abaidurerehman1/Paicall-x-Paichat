/**
 * CAL-02: a contact's call consent record (basis, source, date, proof) and time zone, shown on
 * the contact page. Saving goes through the contact's PATCH (consent.call, timezone).
 */
import { useMemo, useState } from "react";
import { Pencil } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";

export type CallConsent = { status: "granted" | "denied"; at?: string; source?: string; basis?: string; proof?: string };

export const BASIS_LABEL: Record<string, string> = {
  opt_in: "Opted in",
  existing_customer: "Existing customer",
  b2b: "Business contact (B2B)",
  other: "Other",
};

function zones(): string[] {
  try {
    return (Intl as any).supportedValuesOf?.("timeZone") ?? [];
  } catch {
    return [];
  }
}

export function CallConsentEditor({ consent, timezone, onSave, saving }: {
  consent?: CallConsent | null;
  timezone?: string | null;
  onSave: (body: { consent?: { call: Omit<CallConsent, "at"> & { at?: string } | null }; timezone?: string | null }) => void;
  saving?: boolean;
}) {
  const [open, setOpen] = useState(false);
  const [form, setForm] = useState({ status: "granted", basis: "", source: "", at: "", proof: "", timezone: "" });
  const zoneList = useMemo(zones, []);

  const start = () => {
    setForm({
      status: consent?.status ?? "granted",
      basis: consent?.basis ?? "",
      source: consent?.source ?? "",
      at: consent?.at ? consent.at.slice(0, 10) : "",
      proof: consent?.proof ?? "",
      timezone: timezone ?? "",
    });
    setOpen(true);
  };

  const save = () => {
    onSave({
      consent: {
        call: {
          status: form.status as "granted" | "denied",
          ...(form.status === "granted" && form.basis ? { basis: form.basis } : {}),
          ...(form.source.trim() ? { source: form.source.trim() } : {}),
          ...(form.at ? { at: form.at } : {}),
          ...(form.proof.trim() ? { proof: form.proof.trim() } : {}),
        },
      },
      timezone: form.timezone.trim() || null,
    });
    setOpen(false);
  };

  return (
    <div className="rounded-md border p-3 space-y-1 text-sm" data-testid="call-consent">
      <div className="flex items-center justify-between gap-2">
        <span className="font-medium">Call consent record</span>
        <Button size="sm" variant="ghost" onClick={start} data-testid="button-edit-call-consent"><Pencil className="h-3.5 w-3.5 mr-1" />Edit</Button>
      </div>
      {consent ? (
        <dl className="grid grid-cols-[auto,1fr] gap-x-3 gap-y-0.5 text-muted-foreground">
          <dt>Basis</dt><dd className="text-foreground" data-testid="text-consent-basis">{consent.status === "denied" ? "Opted out" : consent.basis ? BASIS_LABEL[consent.basis] ?? consent.basis : "Not recorded"}</dd>
          {consent.source && <><dt>Source</dt><dd className="text-foreground">{consent.source}</dd></>}
          {consent.at && <><dt>Date</dt><dd className="text-foreground">{new Date(consent.at).toLocaleDateString()}</dd></>}
          {consent.proof && <><dt>Proof</dt><dd className="text-foreground break-words">{consent.proof}</dd></>}
        </dl>
      ) : (
        <p className="text-muted-foreground">No consent recorded for calls.</p>
      )}
      <div className="text-muted-foreground">Time zone: <span className="text-foreground" data-testid="text-contact-timezone">{timezone || "From the phone number"}</span></div>

      <Dialog open={open} onOpenChange={setOpen}>
        <DialogContent>
          <DialogHeader>
            <DialogTitle>Call consent</DialogTitle>
            <DialogDescription>Why this person may be called, and where the record is.</DialogDescription>
          </DialogHeader>
          <div className="space-y-3">
            <div className="grid grid-cols-2 gap-3">
              <div className="space-y-1">
                <Label>Calls</Label>
                <Select value={form.status} onValueChange={(v) => setForm({ ...form, status: v })}>
                  <SelectTrigger data-testid="select-consent-status"><SelectValue /></SelectTrigger>
                  <SelectContent>
                    <SelectItem value="granted">Allowed</SelectItem>
                    <SelectItem value="denied">Opted out</SelectItem>
                  </SelectContent>
                </Select>
              </div>
              <div className="space-y-1">
                <Label>Basis</Label>
                <Select value={form.basis || "none"} onValueChange={(v) => setForm({ ...form, basis: v === "none" ? "" : v })} disabled={form.status !== "granted"}>
                  <SelectTrigger data-testid="select-consent-basis"><SelectValue /></SelectTrigger>
                  <SelectContent>
                    <SelectItem value="none">Not recorded</SelectItem>
                    {Object.entries(BASIS_LABEL).map(([k, v]) => <SelectItem key={k} value={k}>{v}</SelectItem>)}
                  </SelectContent>
                </Select>
              </div>
            </div>
            <div className="grid grid-cols-2 gap-3">
              <div className="space-y-1">
                <Label htmlFor="consent-source">Source</Label>
                <Input id="consent-source" placeholder="e.g. website form" value={form.source} onChange={(e) => setForm({ ...form, source: e.target.value })} data-testid="input-consent-source" />
              </div>
              <div className="space-y-1">
                <Label htmlFor="consent-date">Date</Label>
                <Input id="consent-date" type="date" value={form.at} onChange={(e) => setForm({ ...form, at: e.target.value })} data-testid="input-consent-date" />
              </div>
            </div>
            <div className="space-y-1">
              <Label htmlFor="consent-proof">Proof</Label>
              <Input id="consent-proof" placeholder="Link or reference to the signed form, recording, etc." value={form.proof} onChange={(e) => setForm({ ...form, proof: e.target.value })} data-testid="input-consent-proof" />
            </div>
            <div className="space-y-1">
              <Label htmlFor="contact-tz">Time zone</Label>
              <Input id="contact-tz" list="tz-list" placeholder="Leave empty to use the phone number" value={form.timezone} onChange={(e) => setForm({ ...form, timezone: e.target.value })} data-testid="input-contact-timezone" />
              <datalist id="tz-list">{zoneList.map((z) => <option key={z} value={z} />)}</datalist>
            </div>
          </div>
          <DialogFooter>
            <Button variant="outline" onClick={() => setOpen(false)}>Cancel</Button>
            <Button onClick={save} disabled={saving} data-testid="button-save-call-consent">Save</Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </div>
  );
}
