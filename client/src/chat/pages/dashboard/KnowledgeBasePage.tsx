import { useState } from "react";
import { useAuth } from "@/chat/contexts/AuthContext";
import { api, authFetch, getApiBase } from "@/chat/lib/api";
import { useQuery, useMutation, useQueryClient } from "@tanstack/react-query";
import { FileText, Trash2, Plus, Loader2, CheckCircle2, XCircle, Clock } from "lucide-react";
import { Button } from "@/chat/components/ui/button";
import { Card, CardContent } from "@/chat/components/ui/card";
import { Badge } from "@/chat/components/ui/badge";
import { Input } from "@/chat/components/ui/input";
import { Textarea } from "@/chat/components/ui/textarea";
import { useToast } from "@/chat/hooks/use-toast";
import {
  Dialog, DialogContent, DialogHeader, DialogTitle, DialogFooter,
} from "@/chat/components/ui/dialog";

const KnowledgeBasePage = () => {
  const { user } = useAuth();
  const { toast } = useToast();
  const queryClient = useQueryClient();
  const [open, setOpen] = useState(false);
  const [textName, setTextName] = useState("");
  const [textContent, setTextContent] = useState("");
  const [file, setFile] = useState<File | null>(null);
  const [uploading, setUploading] = useState(false);

  const { data: items = [], isLoading } = useQuery({
    queryKey: ["knowledge_base", user?.id],
    queryFn: async () => {
      const res = await api<{ data: any[] }>("/api/knowledge");
      return res.data;
    },
    enabled: !!user,
    refetchInterval: 4000,
  });

  const deleteMutation = useMutation({
    mutationFn: (id: string) => api(`/api/knowledge/${id}`, { method: "DELETE" }),
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ["knowledge_base"] });
      toast({ title: "Deleted" });
    },
  });

  const upload = async () => {
    setUploading(true);
    try {
      if (file) {
        const fd = new FormData();
        fd.append("file", file);
        const res = await authFetch(`${getApiBase()}/api/chat-platform/knowledge/upload`, {
          method: "POST",
          body: fd,
        });
        const data = await res.json();
        if (!res.ok) throw new Error(data.error || "Upload failed");
      } else if (textName && textContent) {
        await api("/api/knowledge/text", {
          method: "POST",
          body: JSON.stringify({ file_name: textName, content: textContent }),
        });
      } else {
        throw new Error("Provide text or a file");
      }
      toast({ title: "Processed" });
      setOpen(false);
      setFile(null);
      setTextName("");
      setTextContent("");
      queryClient.invalidateQueries({ queryKey: ["knowledge_base"] });
    } catch (e: any) {
      toast({ title: "Failed", description: e.message, variant: "destructive" });
    } finally {
      setUploading(false);
    }
  };

  const statusIcon = (s: string) => {
    if (s === "ready") return <CheckCircle2 className="h-4 w-4 text-green-600" />;
    if (s === "failed") return <XCircle className="h-4 w-4 text-destructive" />;
    if (s === "processing") return <Loader2 className="h-4 w-4 animate-spin" />;
    return <Clock className="h-4 w-4" />;
  };

  return (
    <div className="space-y-6">
      <div className="flex justify-between items-center">
        <div>
          <h1 className="text-xl font-display font-bold">Knowledge</h1>
          <p className="text-sm text-muted-foreground">Documents indexed for RAG (link them via Create chatbot for best results).</p>
        </div>
        <Button onClick={() => setOpen(true)}><Plus className="h-4 w-4 mr-1" /> Add</Button>
      </div>

      {isLoading ? (
        <p className="text-muted-foreground">Loading…</p>
      ) : items.length === 0 ? (
        <Card><CardContent className="py-12 text-center text-muted-foreground">No documents yet.</CardContent></Card>
      ) : (
        <div className="space-y-2">
          {items.map((item) => (
            <Card key={item.id}>
              <CardContent className="py-4 flex items-center justify-between gap-3">
                <div className="flex items-center gap-3 min-w-0">
                  <FileText className="h-5 w-5 shrink-0" />
                  <div className="min-w-0">
                    <p className="font-medium truncate">{item.file_name}</p>
                    <div className="flex items-center gap-2 text-xs text-muted-foreground">
                      {statusIcon(item.status)} <Badge variant="outline">{item.status}</Badge> · {item.file_type}
                    </div>
                  </div>
                </div>
                <Button variant="ghost" size="icon" onClick={() => deleteMutation.mutate(item.id)}>
                  <Trash2 className="h-4 w-4" />
                </Button>
              </CardContent>
            </Card>
          ))}
        </div>
      )}

      <Dialog open={open} onOpenChange={setOpen}>
        <DialogContent>
          <DialogHeader><DialogTitle>Add knowledge</DialogTitle></DialogHeader>
          <div className="space-y-3">
            <Input placeholder="Name (for text)" value={textName} onChange={(e) => setTextName(e.target.value)} />
            <Textarea placeholder="Paste text…" rows={5} value={textContent} onChange={(e) => setTextContent(e.target.value)} />
            <Input type="file" accept=".pdf,.docx,.txt,.png,.jpg,.jpeg,.webp" onChange={(e) => setFile(e.target.files?.[0] || null)} />
          </div>
          <DialogFooter>
            <Button onClick={upload} disabled={uploading}>
              {uploading ? <Loader2 className="h-4 w-4 animate-spin" /> : "Upload & process"}
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </div>
  );
};

export default KnowledgeBasePage;
