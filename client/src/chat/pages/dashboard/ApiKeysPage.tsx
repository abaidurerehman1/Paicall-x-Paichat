import { useState } from "react";
import { IntegrationsTabs } from "@/components/IntegrationsTabs";
import { useAuth } from "@/chat/contexts/AuthContext";
import { api } from "@/chat/lib/api";
import { useQuery, useMutation, useQueryClient } from "@tanstack/react-query";
import { Key, Plus, Copy, Trash2, Lock } from "lucide-react";
import { Button } from "@/chat/components/ui/button";
import { Card, CardContent, CardHeader, CardTitle } from "@/chat/components/ui/card";
import { Badge } from "@/chat/components/ui/badge";
import { Skeleton } from "@/chat/components/ui/skeleton";
import { Input } from "@/chat/components/ui/input";
import { Label } from "@/chat/components/ui/label";
import { useToast } from "@/chat/hooks/use-toast";
import { useSubscription } from "@/chat/hooks/use-subscription";
import { Link } from "@/chat/lib/router";
import {
  Dialog, DialogContent, DialogHeader, DialogTitle, DialogTrigger, DialogFooter,
} from "@/chat/components/ui/dialog";

const ApiKeysPage = () => {
  const { user } = useAuth();
  const { toast } = useToast();
  const queryClient = useQueryClient();
  const [createOpen, setCreateOpen] = useState(false);
  const [keyName, setKeyName] = useState("Default");
  const [newKey, setNewKey] = useState<string | null>(null);
  // /api/v1/chat needs a paid plan. Keys still list and revoke on Free, but say
  // so up front rather than letting someone mint a key that only answers 402.
  const { canUseApi, loading: planLoading } = useSubscription();

  const { data: keys, isLoading } = useQuery({
    queryKey: ["api_keys"],
    queryFn: async () => {
      const r = await api<{ data: any[] }>("/api/api-keys");
      return r.data;
    },
    enabled: !!user,
  });

  const createMutation = useMutation({
    mutationFn: async () => {
      return api<{ data: any; key: string }>("/api/api-keys", {
        method: "POST",
        body: JSON.stringify({ name: keyName }),
      });
    },
    onSuccess: (data) => {
      setNewKey(data.key);
      queryClient.invalidateQueries({ queryKey: ["api_keys"] });
      toast({ title: "API key created" });
    },
    onError: (e: Error) => toast({ title: "Error", description: e.message, variant: "destructive" }),
  });

  const revokeMutation = useMutation({
    mutationFn: async (id: string) => api(`/api/api-keys/${id}`, { method: "DELETE" }),
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ["api_keys"] });
      toast({ title: "Key revoked" });
    },
  });

  return (
    <div className="space-y-6">
      <IntegrationsTabs active="api-keys" />
      <div className="flex items-center justify-between">
        <div>
          <h1 className="text-2xl font-display font-bold">Chatbot API keys</h1>
          <p className="text-muted-foreground mt-1">
            Let your own app or website talk to your chatbots (POST /api/v1/chat). For the REST API and MCP, use the keys in{" "}
            <Link to="/app/settings?tab=developer" className="underline underline-offset-2">Settings → Developer</Link>.
          </p>
        </div>
        <Dialog open={createOpen} onOpenChange={(o) => { setCreateOpen(o); if (!o) setNewKey(null); }}>
          <DialogTrigger asChild>
            <Button><Plus className="h-4 w-4 mr-1" /> Create key</Button>
          </DialogTrigger>
          <DialogContent>
            <DialogHeader><DialogTitle>{newKey ? "Copy your key" : "New API key"}</DialogTitle></DialogHeader>
            {newKey ? (
              <div className="space-y-3">
                <p className="text-sm text-muted-foreground">This key is shown once.</p>
                <code className="block break-all rounded bg-muted p-3 text-xs">{newKey}</code>
                <Button
                  variant="outline"
                  onClick={() => {
                    navigator.clipboard.writeText(newKey);
                    toast({ title: "Copied" });
                  }}
                >
                  <Copy className="h-4 w-4 mr-1" /> Copy
                </Button>
              </div>
            ) : (
              <div className="space-y-3">
                <Label>Name</Label>
                <Input value={keyName} onChange={(e) => setKeyName(e.target.value)} />
                <DialogFooter>
                  <Button onClick={() => createMutation.mutate()} disabled={createMutation.isPending}>
                    Create
                  </Button>
                </DialogFooter>
              </div>
            )}
          </DialogContent>
        </Dialog>
      </div>

      {!planLoading && !canUseApi && (
        <Card className="border-primary/40 bg-primary/5">
          <CardContent className="flex items-start gap-3 pt-6">
            <Lock className="mt-0.5 h-5 w-5 shrink-0 text-primary" />
            <div className="space-y-1">
              <p className="font-medium text-foreground">The external API needs a paid plan</p>
              <p className="text-sm text-muted-foreground">
                You can create and manage keys here, but calls to{" "}
                <code className="text-xs">/api/v1/chat</code> are rejected until you upgrade.{" "}
                <Link className="underline" to="/dashboard/billing">
                  See plans
                </Link>
                .
              </p>
            </div>
          </CardContent>
        </Card>
      )}

      <Card>
        <CardHeader>
          <CardTitle className="text-base flex items-center gap-2"><Key className="h-4 w-4" /> Your keys</CardTitle>
        </CardHeader>
        <CardContent className="space-y-3">
          {isLoading ? <Skeleton className="h-20 w-full" /> : (keys || []).map((k) => (
            <div key={k.id} className="flex items-center justify-between border rounded-lg p-3">
              <div>
                <p className="font-medium">{k.name}</p>
                <p className="text-xs text-muted-foreground">{k.key_prefix}</p>
              </div>
              <div className="flex items-center gap-2">
                <Badge variant={k.revoked ? "destructive" : "secondary"}>
                  {k.revoked ? "Revoked" : "Active"}
                </Badge>
                {!k.revoked && (
                  <Button size="icon" variant="ghost" onClick={() => revokeMutation.mutate(k.id)}>
                    <Trash2 className="h-4 w-4" />
                  </Button>
                )}
              </div>
            </div>
          ))}
          {!isLoading && !keys?.length && (
            <p className="text-sm text-muted-foreground">No API keys yet.</p>
          )}
        </CardContent>
      </Card>
    </div>
  );
};

export default ApiKeysPage;
