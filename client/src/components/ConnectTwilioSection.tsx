import { useState } from "react";
import { useQuery, useMutation } from "@tanstack/react-query";
import { queryClient, apiRequest } from "@/lib/queryClient";
import { invalidateAgentsAndNumbers } from "@/lib/agent-number-lists";
import { useToast } from "@/hooks/use-toast";
import { Card, CardContent, CardHeader, CardTitle, CardDescription } from "@/components/ui/card";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Badge } from "@/components/ui/badge";
import { EmptyState } from "@/components/layout/EmptyState";
import { LoadingState } from "@/components/layout/LoadingState";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import {
  AlertDialog,
  AlertDialogAction,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle,
} from "@/components/ui/alert-dialog";
import { Phone, Plus, Trash2, Download, Loader2, ShieldCheck, ExternalLink } from "lucide-react";

interface TwilioConnection {
  id: string;
  friendlyName: string | null;
  accountSid: string;
  isActive: boolean;
  createdAt: string;
}

interface TwilioAccountNumber {
  sid: string;
  phoneNumber: string;
  friendlyName: string | null;
  alreadyImported: boolean;
}

export function ConnectTwilioSection() {
  const { toast } = useToast();
  const [connectDialogOpen, setConnectDialogOpen] = useState(false);
  const [disconnectTarget, setDisconnectTarget] = useState<TwilioConnection | null>(null);
  const [browsingConnectionId, setBrowsingConnectionId] = useState<string | null>(null);
  const [form, setForm] = useState({ friendlyName: "", accountSid: "", authToken: "" });

  const { data: connections = [], isLoading: connectionsLoading } = useQuery<TwilioConnection[]>({
    queryKey: ["/api/twilio-connections"],
  });

  const connectMutation = useMutation({
    mutationFn: async () => {
      const res = await apiRequest("POST", "/api/twilio-connections", form);
      return res.json();
    },
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ["/api/twilio-connections"] });
      setConnectDialogOpen(false);
      setForm({ friendlyName: "", accountSid: "", authToken: "" });
      toast({ title: "Twilio account connected" });
    },
    onError: (error: any) => {
      toast({ title: "Connection failed", description: error.message, variant: "destructive" });
    },
  });

  const disconnectMutation = useMutation({
    mutationFn: async (id: string) => apiRequest("DELETE", `/api/twilio-connections/${id}`),
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ["/api/twilio-connections"] });
      setDisconnectTarget(null);
      toast({ title: "Twilio account disconnected" });
    },
    onError: (error: any) => {
      toast({ title: "Error", description: error.message, variant: "destructive" });
    },
  });

  return (
    <div className="space-y-4">
      <div className="flex items-start justify-between gap-4 flex-wrap">
        <div>
          <h3 className="text-base font-semibold text-foreground">Your Twilio Accounts</h3>
          <p className="text-sm text-muted-foreground max-w-xl">
            Connect a Twilio account you already own to import numbers you've already purchased there,
            instead of buying a new number through this platform.
          </p>
        </div>
        <Button onClick={() => setConnectDialogOpen(true)} data-testid="button-connect-twilio">
          <Plus className="h-4 w-4 mr-2" />
          Connect Twilio Account
        </Button>
      </div>

      {connectionsLoading ? (
        <LoadingState />
      ) : connections.length === 0 ? (
        <EmptyState
          icon={Phone}
          title="No Twilio accounts connected"
          description="Connect your own Twilio account to import numbers you already own."
          action={
            <Button onClick={() => setConnectDialogOpen(true)}>
              <Plus className="h-4 w-4 mr-2" />
              Connect Twilio Account
            </Button>
          }
        />
      ) : (
        <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
          {connections.map((conn) => (
            <Card key={conn.id} data-testid={`card-twilio-connection-${conn.id}`}>
              <CardHeader className="pb-3">
                <div className="flex items-start justify-between gap-2">
                  <div className="min-w-0">
                    <CardTitle className="text-base truncate">{conn.friendlyName || conn.accountSid}</CardTitle>
                    <CardDescription className="truncate font-mono text-xs">{conn.accountSid}</CardDescription>
                  </div>
                  <Button
                    variant="ghost"
                    size="icon"
                    className="h-8 w-8 shrink-0 text-destructive"
                    onClick={() => setDisconnectTarget(conn)}
                    aria-label="Disconnect"
                    data-testid={`button-disconnect-twilio-${conn.id}`}
                  >
                    <Trash2 className="h-4 w-4" />
                  </Button>
                </div>
              </CardHeader>
              <CardContent>
                <Button
                  variant="outline"
                  size="sm"
                  className="w-full"
                  onClick={() => setBrowsingConnectionId(conn.id)}
                  data-testid={`button-import-numbers-${conn.id}`}
                >
                  <Download className="h-4 w-4 mr-2" />
                  Import a Number
                </Button>
              </CardContent>
            </Card>
          ))}
        </div>
      )}

      {/* Connect dialog */}
      <Dialog open={connectDialogOpen} onOpenChange={setConnectDialogOpen}>
        <DialogContent>
          <DialogHeader>
            <DialogTitle>Connect Your Twilio Account</DialogTitle>
            <DialogDescription>
              Find your Account SID and Auth Token on your{" "}
              <a
                href="https://console.twilio.com"
                target="_blank"
                rel="noreferrer"
                className="text-primary underline inline-flex items-center gap-1"
              >
                Twilio Console <ExternalLink className="h-3 w-3" />
              </a>{" "}
              dashboard.
            </DialogDescription>
          </DialogHeader>
          <div className="space-y-4 py-2">
            <div className="space-y-2">
              <Label htmlFor="twilio-friendly-name">Label (optional)</Label>
              <Input
                id="twilio-friendly-name"
                placeholder="My Company Twilio"
                value={form.friendlyName}
                onChange={(e) => setForm({ ...form, friendlyName: e.target.value })}
                data-testid="input-twilio-friendly-name"
              />
            </div>
            <div className="space-y-2">
              <Label htmlFor="twilio-account-sid">Account SID</Label>
              <Input
                id="twilio-account-sid"
                placeholder="ACxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxx"
                value={form.accountSid}
                onChange={(e) => setForm({ ...form, accountSid: e.target.value })}
                data-testid="input-twilio-account-sid"
              />
            </div>
            <div className="space-y-2">
              <Label htmlFor="twilio-auth-token">Auth Token</Label>
              <Input
                id="twilio-auth-token"
                type="password"
                placeholder="Your Twilio Auth Token"
                value={form.authToken}
                onChange={(e) => setForm({ ...form, authToken: e.target.value })}
                data-testid="input-twilio-auth-token"
              />
            </div>
            <p className="flex items-start gap-1.5 text-xs text-muted-foreground">
              <ShieldCheck className="h-3.5 w-3.5 shrink-0 mt-0.5" />
              We verify these against Twilio before saving. Your Auth Token is never shown again after this.
            </p>
          </div>
          <DialogFooter>
            <Button variant="outline" onClick={() => setConnectDialogOpen(false)}>
              Cancel
            </Button>
            <Button
              onClick={() => connectMutation.mutate()}
              disabled={!form.accountSid.trim() || !form.authToken.trim() || connectMutation.isPending}
              data-testid="button-confirm-connect-twilio"
            >
              {connectMutation.isPending ? <Loader2 className="h-4 w-4 mr-2 animate-spin" /> : null}
              Connect
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>

      {/* Disconnect confirmation */}
      <AlertDialog open={!!disconnectTarget} onOpenChange={(open) => !open && setDisconnectTarget(null)}>
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle>Disconnect "{disconnectTarget?.friendlyName || disconnectTarget?.accountSid}"?</AlertDialogTitle>
            <AlertDialogDescription>
              Numbers you've already imported from this account keep working — they just won't be able to
              get their webhook reconfigured through this connection anymore. This doesn't change anything
              on your actual Twilio account.
            </AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel>Cancel</AlertDialogCancel>
            <AlertDialogAction
              onClick={() => disconnectTarget && disconnectMutation.mutate(disconnectTarget.id)}
              disabled={disconnectMutation.isPending}
              className="bg-destructive text-destructive-foreground hover:bg-destructive/90"
              data-testid="button-confirm-disconnect-twilio"
            >
              {disconnectMutation.isPending ? "Disconnecting…" : "Disconnect"}
            </AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>

      {/* Browse & import numbers dialog */}
      <ImportNumbersDialog connectionId={browsingConnectionId} onClose={() => setBrowsingConnectionId(null)} />
    </div>
  );
}

function ImportNumbersDialog({ connectionId, onClose }: { connectionId: string | null; onClose: () => void }) {
  const { toast } = useToast();
  const [importingSid, setImportingSid] = useState<string | null>(null);

  const { data: numbers = [], isLoading } = useQuery<TwilioAccountNumber[]>({
    queryKey: [`/api/twilio-connections/${connectionId}/numbers`],
    enabled: !!connectionId,
  });

  const importMutation = useMutation({
    mutationFn: async (sid: string) => {
      setImportingSid(sid);
      const res = await apiRequest("POST", `/api/twilio-connections/${connectionId}/import`, { sid });
      return res.json();
    },
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: [`/api/twilio-connections/${connectionId}/numbers`] });
      invalidateAgentsAndNumbers();
      toast({ title: "Number imported", description: "You can now assign an agent to it from your phone numbers list." });
    },
    onError: (error: any) => {
      toast({ title: "Import failed", description: error.message, variant: "destructive" });
    },
    onSettled: () => setImportingSid(null),
  });

  return (
    <Dialog open={!!connectionId} onOpenChange={(open) => !open && onClose()}>
      <DialogContent className="sm:max-w-lg max-h-[80vh] overflow-y-auto">
        <DialogHeader>
          <DialogTitle>Import a Number</DialogTitle>
          <DialogDescription>Numbers from this Twilio account. Already-imported numbers are shown as disabled.</DialogDescription>
        </DialogHeader>

        {isLoading ? (
          <LoadingState />
        ) : numbers.length === 0 ? (
          <p className="text-sm text-muted-foreground text-center py-8">No numbers found in this Twilio account.</p>
        ) : (
          <div className="space-y-2">
            {numbers.map((n) => (
              <div
                key={n.sid}
                className="flex items-center justify-between gap-3 rounded-lg border border-border p-3"
                data-testid={`row-twilio-number-${n.sid}`}
              >
                <div className="min-w-0">
                  <p className="font-mono text-sm truncate">{n.phoneNumber}</p>
                  {n.friendlyName && <p className="text-xs text-muted-foreground truncate">{n.friendlyName}</p>}
                </div>
                {n.alreadyImported ? (
                  <Badge variant="outline" className="shrink-0">
                    Imported
                  </Badge>
                ) : (
                  <Button
                    size="sm"
                    className="shrink-0"
                    onClick={() => importMutation.mutate(n.sid)}
                    disabled={importMutation.isPending}
                    data-testid={`button-import-${n.sid}`}
                  >
                    {importMutation.isPending && importingSid === n.sid ? (
                      <Loader2 className="h-4 w-4 animate-spin" />
                    ) : (
                      "Import"
                    )}
                  </Button>
                )}
              </div>
            ))}
          </div>
        )}
      </DialogContent>
    </Dialog>
  );
}
