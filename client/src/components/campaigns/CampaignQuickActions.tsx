/**
 * Campaign page actions: a test call to one number, and adding contacts (typed in one at a time, or from a CSV file).
 * (The campaign API already had both; no page offered them.)
 */
import { useState, type ChangeEvent } from "react";
import { useMutation } from "@tanstack/react-query";
import { useTranslation } from "react-i18next";
import { Loader2, PhoneCall, Upload, UserPlus } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs";
import { describeUpload } from "@/components/calling/messages";
import { apiRequest, queryClient } from "@/lib/queryClient";
import { AuthStorage } from "@/lib/auth-storage";
import { useToast } from "@/hooks/use-toast";

const E164 = /^\+[1-9]\d{6,14}$/;
const normalizePhone = (raw: string) => raw.replace(/[\s()-]/g, "");

const EMPTY_PERSON = { firstName: "", lastName: "", phone: "", email: "" };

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
  const [person, setPerson] = useState(EMPTY_PERSON);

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
      closeAdd();
    },
    onError: (error: Error) => {
      toast({ title: t("campaignDetail.addContacts.failed", "The contacts could not be added"), description: error.message, variant: "destructive" });
    },
  });

  const addOne = useMutation({
    mutationFn: async (p: typeof EMPTY_PERSON) =>
      (await apiRequest("POST", `/api/campaigns/${campaignId}/contacts`, { ...p, phone: normalizePhone(p.phone) })).json(),
    onSuccess: (_result, p) => {
      refreshCampaign(campaignId);
      toast({ title: t("campaignDetail.addContacts.addedOne", "Contact added"), description: normalizePhone(p.phone) });
      setPerson(EMPTY_PERSON); // stays open, so several numbers can be added in a row
    },
    onError: (error: Error) => {
      toast({ title: t("campaignDetail.addContacts.failedOne", "The contact could not be added"), description: error.message, variant: "destructive" });
    },
  });

  const phoneValid = E164.test(normalizePhone(phone));
  const personPhoneValid = E164.test(normalizePhone(person.phone));
  const closeAdd = () => { setUploadOpen(false); setFile(null); setPerson(EMPTY_PERSON); };
  const field = (key: keyof typeof EMPTY_PERSON) => ({
    value: person[key],
    onChange: (e: ChangeEvent<HTMLInputElement>) => setPerson((cur) => ({ ...cur, [key]: e.target.value })),
  });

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

      <Dialog open={uploadOpen} onOpenChange={(open) => (open ? setUploadOpen(true) : closeAdd())}>
        <DialogContent>
          <DialogHeader>
            <DialogTitle>{t("campaignDetail.addContacts.button", "Add contacts")}</DialogTitle>
            <DialogDescription>
              {t("campaignDetail.addContacts.descriptionBoth", "Type a number, or upload a CSV file. Numbers on your do-not-call list are skipped.")}
            </DialogDescription>
          </DialogHeader>
          <Tabs defaultValue="type">
            <TabsList className="grid w-full grid-cols-2">
              <TabsTrigger value="type" data-testid="tab-add-typed">{t("campaignDetail.addContacts.typeTab", "Type a number")}</TabsTrigger>
              <TabsTrigger value="csv" data-testid="tab-add-csv">{t("campaignDetail.addContacts.csvTab", "Upload CSV")}</TabsTrigger>
            </TabsList>

            <TabsContent value="type">
              <form
                className="space-y-3"
                onSubmit={(e) => { e.preventDefault(); if (personPhoneValid && !addOne.isPending) addOne.mutate(person); }}
              >
                <div className="grid grid-cols-2 gap-3">
                  <div className="space-y-1">
                    <Label htmlFor="add-first-name">{t("campaignDetail.addContacts.firstName", "First name")}</Label>
                    <Input id="add-first-name" maxLength={100} {...field("firstName")} data-testid="input-add-first-name" />
                  </div>
                  <div className="space-y-1">
                    <Label htmlFor="add-last-name">{t("campaignDetail.addContacts.lastName", "Last name")}</Label>
                    <Input id="add-last-name" maxLength={100} {...field("lastName")} data-testid="input-add-last-name" />
                  </div>
                </div>
                <div className="space-y-1">
                  <Label htmlFor="add-phone">{t("campaignDetail.testCall.phone", "Phone number")} *</Label>
                  <Input id="add-phone" placeholder="+923001234567" maxLength={40} {...field("phone")} data-testid="input-add-phone" />
                  <p className="text-xs text-muted-foreground">
                    {t("campaignDetail.testCall.phoneHint", "With the country code, e.g. +1 for the USA.")}
                  </p>
                </div>
                <div className="space-y-1">
                  <Label htmlFor="add-email">{t("campaignDetail.addContacts.email", "Email (optional)")}</Label>
                  <Input id="add-email" type="email" maxLength={200} {...field("email")} data-testid="input-add-email" />
                </div>
                <DialogFooter className="pt-1">
                  <Button type="button" variant="outline" onClick={closeAdd}>{t("common.close", "Close")}</Button>
                  <Button type="submit" disabled={!personPhoneValid || addOne.isPending} data-testid="button-add-typed-contact">
                    {addOne.isPending ? <Loader2 className="h-4 w-4 mr-2 animate-spin" /> : <UserPlus className="h-4 w-4 mr-2" />}
                    {t("campaignDetail.addContacts.addOne", "Add contact")}
                  </Button>
                </DialogFooter>
              </form>
            </TabsContent>

            <TabsContent value="csv">
              <div className="space-y-2">
                <Label htmlFor="contacts-csv">{t("campaignDetail.addContacts.file", "CSV file")}</Label>
                <Input
                  id="contacts-csv"
                  type="file"
                  accept=".csv,text/csv"
                  onChange={(e) => setFile(e.target.files?.[0] ?? null)}
                  data-testid="input-contacts-csv"
                />
                <p className="text-xs text-muted-foreground">
                  {t("campaignDetail.addContacts.csvHint", "A phone column (with the country code), and optionally firstName, lastName, email.")}
                </p>
              </div>
              <DialogFooter className="pt-3">
                <Button variant="outline" onClick={closeAdd}>{t("common.cancel")}</Button>
                <Button onClick={() => file && uploadContacts.mutate(file)} disabled={!file || uploadContacts.isPending} data-testid="button-upload-contacts">
                  {uploadContacts.isPending ? <Loader2 className="h-4 w-4 mr-2 animate-spin" /> : <Upload className="h-4 w-4 mr-2" />}
                  {t("campaignDetail.addContacts.upload", "Upload")}
                </Button>
              </DialogFooter>
            </TabsContent>
          </Tabs>
        </DialogContent>
      </Dialog>
    </>
  );
}
