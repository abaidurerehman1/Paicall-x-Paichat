import { useState, useMemo } from "react";
import { useMutation } from "@tanstack/react-query";
import { TimezoneSelect } from "@/components/campaigns/TimezoneSelect";
import { useTranslation } from "react-i18next";
import { queryClient, apiRequest } from "@/lib/queryClient";
import { Button } from "@/components/ui/button";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
  DialogFooter,
} from "@/components/ui/dialog";
import { Label } from "@/components/ui/label";
import { useToast } from "@/hooks/use-toast";
import { Globe, Clock, Loader2 } from "lucide-react";

interface TimezoneEnforcementModalProps {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  onSuccess: () => void;
}


export function TimezoneEnforcementModal({ open, onOpenChange, onSuccess }: TimezoneEnforcementModalProps) {
  const { t } = useTranslation();
  const { toast } = useToast();
  const [selectedTimezone, setSelectedTimezone] = useState("");

  const detectedTimezone = useMemo(() => {
    try {
      return Intl.DateTimeFormat().resolvedOptions().timeZone;
    } catch {
      return "";
    }
  }, []);

  const saveTimezoneMutation = useMutation({
    mutationFn: async (timezone: string) => {
      const res = await apiRequest("PATCH", "/api/auth/me", { timezone });
      return res.json();
    },
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ["/api/auth/me"] });
      toast({ 
        title: t("settings.timezone.saved", "Timezone saved"),
        description: t("settings.timezone.savedDesc", "Your timezone has been saved successfully."),
      });
      onSuccess();
      onOpenChange(false);
    },
    onError: (error: any) => {
      toast({
        title: t("settings.timezone.saveFailed", "Failed to save timezone"),
        description: error.message || t("common.tryAgain", "Please try again."),
        variant: "destructive",
      });
    },
  });

  const handleSave = () => {
    if (!selectedTimezone) {
      toast({
        title: t("settings.timezone.required", "Timezone required"),
        description: t("settings.timezone.requiredDesc", "Please select your timezone to continue."),
        variant: "destructive",
      });
      return;
    }
    saveTimezoneMutation.mutate(selectedTimezone);
  };

  const handleDetectTimezone = () => {
    if (detectedTimezone) {
      setSelectedTimezone(detectedTimezone);
      toast({
        title: t("settings.timezone.detected", "Timezone detected"),
        description: detectedTimezone,
      });
    }
  };

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent 
        className="sm:max-w-md"
        data-testid="dialog-timezone-enforcement"
      >
        <DialogHeader>
          <DialogTitle className="flex items-center gap-2" data-testid="text-timezone-modal-title">
            <Globe className="h-5 w-5 text-primary" />
            {t("settings.timezone.setupTitle", "Set Your Timezone")}
          </DialogTitle>
          <DialogDescription data-testid="text-timezone-modal-description">
            {t("settings.timezone.setupDescription", "Your timezone is required to ensure calls are scheduled at the correct local time for your contacts. This helps avoid calling contacts at inconvenient hours.")}
          </DialogDescription>
        </DialogHeader>

        <div className="space-y-4 py-4">
          <div className="flex items-center gap-2 p-3 bg-muted/50 rounded-lg">
            <Clock className="h-4 w-4 text-muted-foreground" />
            <span className="text-sm text-muted-foreground">
              {t("settings.timezone.currentTime", "Current time")}: {new Date().toLocaleTimeString()}
            </span>
          </div>

          <div className="space-y-2">
            <Label htmlFor="timezone-select">
              {t("settings.timezone.label", "Timezone")}
            </Label>
            <TimezoneSelect value={selectedTimezone} onChange={setSelectedTimezone} testId="select-timezone" hint="time" placeholder={t("settings.timezone.placeholder", "Select your timezone")} />
          </div>

          {detectedTimezone && (
            <Button
              type="button"
              variant="outline"
              size="sm"
              onClick={handleDetectTimezone}
              className="w-full"
              data-testid="button-detect-timezone"
            >
              <Globe className="h-4 w-4 mr-2" />
              {t("settings.timezone.useDetected", "Use detected timezone")}: {detectedTimezone}
            </Button>
          )}
        </div>

        <DialogFooter>
          <Button
            onClick={handleSave}
            disabled={!selectedTimezone || saveTimezoneMutation.isPending}
            className="w-full sm:w-auto"
            data-testid="button-save-timezone"
          >
            {saveTimezoneMutation.isPending && <Loader2 className="h-4 w-4 mr-2 animate-spin" />}
            {t("settings.timezone.continue", "Continue to Create Campaign")}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
