import { useState } from "react";
import { useNavigate } from "@/chat/lib/router";
import { useAuth } from "@/chat/contexts/AuthContext";
import { api } from "@/chat/lib/api";
import { useQuery, useMutation, useQueryClient } from "@tanstack/react-query";
import { Bot, Plus, MoreVertical, Trash2, MessageSquare, Share2, Lock, FileText } from "lucide-react";
import ShareChatbotDialog from "@/chat/components/dashboard/ShareChatbotDialog";
import { Button } from "@/chat/components/ui/button";
import { Card, CardContent } from "@/chat/components/ui/card";
import { Badge } from "@/chat/components/ui/badge";
import { Switch } from "@/chat/components/ui/switch";
import { Skeleton } from "@/chat/components/ui/skeleton";
import { useToast } from "@/chat/hooks/use-toast";
import { useSubscription } from "@/chat/hooks/use-subscription";
import {
  AlertDialog, AlertDialogAction, AlertDialogCancel, AlertDialogContent,
  AlertDialogDescription, AlertDialogFooter, AlertDialogHeader, AlertDialogTitle,
} from "@/chat/components/ui/alert-dialog";
import {
  DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuTrigger,
} from "@/chat/components/ui/dropdown-menu";

const ChatbotsPage = () => {
  const navigate = useNavigate();
  const { user } = useAuth();
  const { toast } = useToast();
  const queryClient = useQueryClient();
  const [deleteId, setDeleteId] = useState<string | null>(null);
  const [shareBot, setShareBot] = useState<{ id: string; name: string } | null>(null);
  const { plan, limits, loading: subLoading } = useSubscription();

  const { data: chatbots, isLoading } = useQuery({
    queryKey: ["chatbots", user?.id],
    queryFn: async () => {
      const res = await api<{ data: any[] }>("/api/chatbots");
      return res.data;
    },
    enabled: !!user,
  });

  const toggleMutation = useMutation({
    mutationFn: async ({ id, status }: { id: string; status: boolean }) => {
      await api(`/api/chatbots/${id}`, { method: "PATCH", body: JSON.stringify({ status }) });
    },
    onSuccess: () => queryClient.invalidateQueries({ queryKey: ["chatbots"] }),
  });

  const deleteMutation = useMutation({
    mutationFn: async (id: string) => {
      await api(`/api/chatbots/${id}`, { method: "DELETE" });
    },
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ["chatbots"] });
      setDeleteId(null);
      toast({ title: "Chatbot Deleted" });
    },
    onError: (e: Error) => toast({ title: "Error", description: e.message, variant: "destructive" }),
  });

  const chatbotCount = chatbots?.length || 0;
  // Free includes 1 chatbot, so creation is never blocked outright — only once
  // the plan's allowance is used up.
  const canCreate = chatbotCount < limits.chatbots;
  const limitLabel = limits.chatbots >= 999999 ? "Unlimited" : `${chatbotCount}/${limits.chatbots}`;

  const handleCreate = () => {
    if (!canCreate) {
      toast({
        title: "Chatbot limit reached",
        description:
          plan === "free"
            ? `The free plan includes ${limits.chatbots} chatbot. Upgrade on Billing to create more.`
            : `Your ${plan} plan allows ${limits.chatbots} chatbot(s). Upgrade on Billing.`,
      });
      navigate("/dashboard/billing");
      return;
    }
    navigate("/dashboard/chatbots/simple");
  };

  return (
    <div className="space-y-6">
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
        <div>
          <h1 className="text-xl sm:text-2xl font-display font-bold">My Chatbots</h1>
          <p className="text-sm text-muted-foreground mt-1">
            Create a bot from your details or documents.
            {!subLoading && <Badge variant="outline" className="ml-2 text-xs">{limitLabel} chatbots</Badge>}
          </p>
        </div>
        <Button onClick={handleCreate} disabled={!canCreate && !subLoading}>
          {canCreate ? <Plus className="h-4 w-4 mr-1" /> : <Lock className="h-4 w-4 mr-1" />}
          {canCreate ? "Create Chatbot" : "Limit reached"}
        </Button>
      </div>

      {isLoading ? (
        <div className="grid sm:grid-cols-2 lg:grid-cols-3 gap-4">
          {[1, 2, 3].map((i) => <Skeleton key={i} className="h-48 w-full rounded-xl" />)}
        </div>
      ) : chatbots && chatbots.length > 0 ? (
        <div className="grid sm:grid-cols-2 lg:grid-cols-3 gap-4">
          {chatbots.map((bot) => (
            <Card key={bot.id}>
              <CardContent className="pt-6">
                <div className="flex items-start justify-between mb-4">
                  <div className="flex items-center gap-3">
                    <div className="h-10 w-10 rounded-lg bg-primary/10 flex items-center justify-center">
                      <Bot className="h-5 w-5 text-primary" />
                    </div>
                    <div>
                      <p className="font-medium">{bot.name}</p>
                      <p className="text-xs text-muted-foreground">{new Date(bot.created_at).toLocaleDateString()}</p>
                    </div>
                  </div>
                  <DropdownMenu>
                    <DropdownMenuTrigger asChild>
                      <Button variant="ghost" size="icon" className="h-8 w-8"><MoreVertical className="h-4 w-4" /></Button>
                    </DropdownMenuTrigger>
                    <DropdownMenuContent align="end">
                      <DropdownMenuItem onClick={() => navigate(`/dashboard/chatbots/chat/${bot.id}`)}>
                        <MessageSquare className="h-4 w-4 mr-2" /> Open Chat
                      </DropdownMenuItem>
                      <DropdownMenuItem onClick={() => navigate(`/dashboard/chatbots/builder/${bot.id}`)}>
                        <FileText className="h-4 w-4 mr-2" /> Advanced builder
                      </DropdownMenuItem>
                      <DropdownMenuItem onClick={() => navigate(`/dashboard/chatbots/simple/${bot.id}`)}>
                        <FileText className="h-4 w-4 mr-2" /> Add documents
                      </DropdownMenuItem>
                      <DropdownMenuItem onClick={() => setShareBot({ id: bot.id, name: bot.name })}>
                        <Share2 className="h-4 w-4 mr-2" /> Share
                      </DropdownMenuItem>
                      <DropdownMenuItem className="text-destructive" onClick={() => setDeleteId(bot.id)}>
                        <Trash2 className="h-4 w-4 mr-2" /> Delete
                      </DropdownMenuItem>
                    </DropdownMenuContent>
                  </DropdownMenu>
                </div>
                <p className="text-sm text-muted-foreground mb-4 line-clamp-2">{bot.description || "Document chatbot"}</p>
                <div className="flex items-center justify-between mb-3">
                  <Badge variant={bot.status ? "default" : "secondary"}>{bot.status ? "Active" : "Inactive"}</Badge>
                  <Switch checked={!!bot.status} onCheckedChange={(checked) => toggleMutation.mutate({ id: bot.id, status: checked })} />
                </div>
                <Button className="w-full" size="sm" onClick={() => navigate(`/dashboard/chatbots/chat/${bot.id}`)}>
                  <MessageSquare className="h-4 w-4 mr-1" /> Open Chat
                </Button>
              </CardContent>
            </Card>
          ))}
        </div>
      ) : (
        <Card>
          <CardContent className="py-16 text-center">
            <Bot className="h-12 w-12 mx-auto text-muted-foreground mb-4" />
            <h3 className="font-semibold mb-2">No chatbots yet</h3>
            <p className="text-sm text-muted-foreground mb-6">Add your company details or documents — we build a chatbot from that.</p>
            <Button onClick={handleCreate}><Plus className="h-4 w-4 mr-1" /> Create Chatbot</Button>
          </CardContent>
        </Card>
      )}

      <AlertDialog open={!!deleteId} onOpenChange={() => setDeleteId(null)}>
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle>Delete Chatbot?</AlertDialogTitle>
            <AlertDialogDescription>This cannot be undone.</AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel>Cancel</AlertDialogCancel>
            <AlertDialogAction onClick={() => deleteId && deleteMutation.mutate(deleteId)}>Delete</AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>

      {shareBot && (
        <ShareChatbotDialog
          chatbotId={shareBot.id}
          chatbotName={shareBot.name}
          open={!!shareBot}
          onOpenChange={(open) => !open && setShareBot(null)}
        />
      )}
    </div>
  );
};

export default ChatbotsPage;
