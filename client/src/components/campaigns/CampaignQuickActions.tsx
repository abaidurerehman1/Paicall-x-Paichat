/**
 * Campaign page actions: a test call to one number, and adding contacts from a CSV file.
 * (The campaign API already had both; no page offered them.)
 */
import { useState } from "react";
import { useMutation } from "@tanstack/react-query";
import { useTranslation } from "react-i18next";
import { Loader2, PhoneCall, Upload } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { describeUpload } from "@/components/calling/messages";
import { apiRequest, queryClient } from "@/lib/queryClient";
import { AuthStorage } from "@/lib/auth-storage";
import { useToast } from "@/hooks/use-toast";

const E164 = /^\+[1-9]\d{6,14}$/;
const normalizePhone = (raw: string) => raw.replace(/[\s()-]/g, "");

/** Refreshes the campaign, its contacts and the campaign lists. */
const refreshCampaign = (campaignId: string) =>
  queryClient.invalidateQueries({
    predicate: (q) => {
      const key = String(q.queryKey[0]);
      return key === "/api/campaigns" || key.startsWith(`/api/campaigns/${campaignId}`);
    },
  });

export function CampaignQuickActions({ campaignId, canAddContacts }: { campaignId: string; canAddContacts: boolean }) {
  const { t } = useTranslation();
  const { toast } = useToast();
  const [testOpen, setTestOpen] = useState(false);
  const [phone, setPhone] = useState("");
  const [uploadOpen, setUploadOpen] = useState(false);
  const [file, setFile] = useState<File | null>(null);

  const testCall = useMutation({
    mutationFn: async (phoneNumber: string) => (await apiRequest("POST", `/api/campaigns/${campaignId}/test-call`, { phoneNumber })).json(),
    onSuccess: (_data, phoneNumber) => {
      toast({ title: t("campaigns.toast.testCallInitiated", "Test call initiated"), description: phoneNumber });
      setTestOpen(false);
      setPhone("");
    },
    onError: (error: Error) => {
      toast({ title: t("campaigns.toast.testCallFailed", "Test call failed"), description: error.message, variant: "destructive" });
    },
  });

  const uploadContacts = useMutation({
    mutationFn: async (csv: File) => {
      const body = new FormData();
      body.append("file", csv);
      const authHeader = AuthStorage.getAuthHeader();
      const res = await fetch(`/api/campaigns/${campaignId}/contacts/upload`, {
        method: "POST",
        headers: authHeader ? { Authorization: authHeader } : {},
        body,
      });
      const json = await res.json().catch(() => ({}));
      if (!res.ok) throw new Error(json.error || json.message || t("campaignDetail.addContacts.failed", "The contacts could not be added"));
      return json;
    },
    onSuccess: (result) => {
      refreshCampaign(campaignId);
      toast({ title: t("campaignDetail.addContacts.added", "Contacts added"), description: describeUpload(result) ?? undefined });
      setUploadOpen(false);
      setFile(null);
    },
    onError: (error: Error) => {
      toast({ title: t("campaignDetail.addContacts.failed", "The contacts could not be added"), description: error.message, variant: "destructive" });
    },
  });

  const phoneValid = E164.test(normalizePhone(phone));

  return (
    <>
      <Button variant="outline" onClick={() => setTestOpen(true)} data-testid="button-test-call">
        <PhoneCall className="h-4 w-4 mr-2" />
        {t("campaigns.actions.testCall", "Test Call")}
      </Button>
      {canAddContacts && (
        <Button variant="outline" onClick={() => setUploadOpen(true)} data-testid="button-add-contacts">
          <Upload className="h-4 w-4 mr-2" />
          {t("campaignDetail.addContacts.button", "Add contacts")}
        </Button>
      )}

      <Dialog open={testOpen} onOpenChange={(open) => { setTestOpen(open); if (!open) setPhone(""); }}>
        <DialogContent>
          <DialogHeader>
            <DialogTitle>{t("campaigns.actions.testCall", "Test Call")}</DialogTitle>
            <DialogDescription>
              {t("campaignDetail.testCall.description", "Calls this number now with the campaign's agent and phone number, so you can hear it before starting.")}
            </DialogDescription>
          </DialogHeader>
          <form
            className="space-y-2"
            onSubmit={(e) => { e.preventDefault(); if (phoneValid) testCall.mutate(normalizePhone(phone)); }}
          >
            <Label htmlFor="test-call-phone">{t("campaignDetail.testCall.phone", "Phone number")}</Label>
            <Input
              id="test-call-phone"
              value={phone}
              onChange={(e) => setPhone(e.target.value)}
              placeholder="+923001234567"
              autoFocus
              data-testid="input-test-call-phone"
            />
            <p className="text-xs text-muted-foreground">
              {t("campaignDetail.testCall.phoneHint", "With the country code, e.g. +1 for the USA.")}
            </p>
            <DialogFooter className="pt-2">
              <Button type="button" variant="outline" onClick={() => setTestOpen(false)}>{t("common.cancel")}</Button>
              <Button type="submit" disabled={!phoneValid || testCall.isPending} data-testid="button-start-test-call">
                {testCall.isPending ? <Loader2 className="h-4 w-4 mr-2 animate-spin" /> : <PhoneCall className="h-4 w-4 mr-2" />}
                {t("campaignDetail.testCall.start", "Call now")}
              </Button>
            </DialogFooter>
          </form>
        </DialogContent>
      </Dialog>

      <Dialog open={uploadOpen} onOpenChange={(open) => { setUploadOpen(open); if (!open) setFile(null); }}>
        <DialogContent>
          <DialogHeader>
            <DialogTitle>{t("campaignDetail.addContacts.button", "Add contacts")}</DialogTitle>
            <DialogDescription>
              {t("campaignDetail.addContacts.description", "Upload a CSV file with a phone column (and optionally firstName, lastName, email). Numbers on your do-not-call list are skipped.")}
            </DialogDescription>
          </DialogHeader>
          <div className="space-y-2">
            <Label htmlFor="contacts-csv">{t("campaignDetail.addContacts.file", "CSV file")}</Label>
            <Input
              id="contacts-csv"
              type="file"
              accept=".csv,text/csv"
              onChange={(e) => setFile(e.target.files?.[0] ?? null)}
              data-testid="input-contacts-csv"
            />
          </div>
          <DialogFooter>
            <Button variant="outline" onClick={() => setUploadOpen(false)}>{t("common.cancel")}</Button>
            <Button onClick={() => file && uploadContacts.mutate(file)} disabled={!file || uploadContacts.isPending} data-testid="button-upload-contacts">
              {uploadContacts.isPending ? <Loader2 className="h-4 w-4 mr-2 animate-spin" /> : <Upload className="h-4 w-4 mr-2" />}
              {t("campaignDetail.addContacts.upload", "Upload")}
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </>
  );
}
