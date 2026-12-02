/**
 * Removes one contact from a campaign, after a confirmation. Not offered while the campaign is dialling, and not for
 * a contact that was already called (the server keeps those with their call history, and says so if asked).
 */
import { useState } from "react";
import { useMutation } from "@tanstack/react-query";
import { useTranslation } from "react-i18next";
import { Loader2, Trash2 } from "lucide-react";
import { Button } from "@/components/ui/button";
import {
  AlertDialog, AlertDialogAction, AlertDialogCancel, AlertDialogContent, AlertDialogDescription, AlertDialogFooter,
  AlertDialogHeader, AlertDialogTitle,
} from "@/components/ui/alert-dialog";
import { apiRequest, queryClient } from "@/lib/queryClient";
import { useToast } from "@/hooks/use-toast";

/** Campaign states in which the contact list stays as it is (matches the server's rule). */
const LIVE_STATUSES = new Set(["running", "starting", "queued", "in-progress", "in_progress"]);

export const canRemoveContacts = (campaignStatus: string | null | undefined) => !LIVE_STATUSES.has(String(campaignStatus));

export function RemoveContactButton({
  campaignId, contactId, label, disabled, disabledReason,
}: { campaignId: string; contactId: string; label: string; disabled?: boolean; disabledReason?: string }) {
  const { t } = useTranslation();
  const { toast } = useToast();
  const [open, setOpen] = useState(false);

  const remove = useMutation({
    mutationFn: async () => apiRequest("DELETE", `/api/campaigns/${campaignId}/contacts/${contactId}`),
    onSuccess: () => {
      queryClient.invalidateQueries({
        predicate: (q) => {
          const key = String(q.queryKey[0]);
          return key === "/api/campaigns" || key.startsWith(`/api/campaigns/${campaignId}`);
        },
      });
      toast({ title: t("campaignDetail.removeContact.done", "Contact removed"), description: label });
      setOpen(false);
    },
    onError: (error: Error) => {
      toast({ title: t("campaignDetail.removeContact.failed", "The contact could not be removed"), description: error.message, variant: "destructive" });
      setOpen(false);
    },
  });

  return (
    <>
      {/* The hint sits on a wrapper: a disabled button gets no hover, so its own title would never show. */}
      <span title={disabled ? disabledReason : t("campaignDetail.removeContact.button", "Remove")}>
        <Button
          variant="ghost"
          size="sm"
          className="text-destructive hover:text-destructive"
          onClick={() => setOpen(true)}
          disabled={disabled}
          aria-label={t("campaignDetail.removeContact.button", "Remove")}
          data-testid={`button-remove-contact-${contactId}`}
        >
          <Trash2 className="h-4 w-4" />
        </Button>
      </span>
      <AlertDialog open={open} onOpenChange={(next) => !remove.isPending && setOpen(next)}>
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle>{t("campaignDetail.removeContact.title", "Remove this contact?")}</AlertDialogTitle>
            <AlertDialogDescription>
              {t("campaignDetail.removeContact.description", "{{label}} will be removed from this campaign and won't be called. Their record in Contacts stays.", { label })}
            </AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel disabled={remove.isPending}>{t("common.cancel")}</AlertDialogCancel>
            <AlertDialogAction
              className="bg-destructive text-destructive-foreground hover:bg-destructive/90"
              disabled={remove.isPending}
              onClick={(e) => { e.preventDefault(); remove.mutate(); }}
              data-testid="button-confirm-remove-contact"
            >
              {remove.isPending && <Loader2 className="h-4 w-4 mr-2 animate-spin" />}
              {t("campaignDetail.removeContact.confirm", "Remove")}
            </AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
    </>
  );
}
