import { useEffect, useState } from "react";
import { useNavigate, useParams } from "@/chat/lib/router";
import { useAuth } from "@/chat/contexts/AuthContext";
import { useSubscription } from "@/chat/hooks/use-subscription";
import { useToast } from "@/chat/hooks/use-toast";
import { Button } from "@/chat/components/ui/button";
import { Input } from "@/chat/components/ui/input";
import { Label } from "@/chat/components/ui/label";
import { Textarea } from "@/chat/components/ui/textarea";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/chat/components/ui/card";
import { Progress } from "@/chat/components/ui/progress";
import { ArrowLeft, Bot, FileText, Loader2, MessageSquare, Upload } from "lucide-react";
import { addKnowledgeFile, addKnowledgeText, addKnowledgeUrl, createSimpleBot } from "@/chat/lib/trainChatbotKnowledge";
import { api } from "@/chat/lib/api";

const SimpleChatbotPage = () => {
  const { id } = useParams<{ id?: string }>();
  const isExisting = Boolean(id && id !== "new");
  const navigate = useNavigate();
  const { user } = useAuth();
  const { toast } = useToast();
  const { limits, loading: subLoading, billingRequired } = useSubscription();

  const [name, setName] = useState("");
  const [details, setDetails] = useState("");
  const [url, setUrl] = useState("");
  const [files, setFiles] = useState<File[]>([]);
  const [welcome, setWelcome] = useState("Hi! Ask me anything about our business.");
  const [saving, setSaving] = useState(false);
  const [progress, setProgress] = useState(0);

  useEffect(() => {
    if (subLoading || isExisting) return;
    if (billingRequired || limits.chatbots <= 0) {
      toast({
        title: "Subscription required",
        description: "Choose Starter ($5), Pro ($49), or Business ($99) on Billing before creating a chatbot.",
        variant: "destructive",
      });
      navigate("/dashboard/billing");
    }
  }, [subLoading, billingRequired, limits.chatbots, isExisting, navigate, toast]);

  useEffect(() => {
    if (!isExisting || !id) return;
    api<{ data: { name: string } }>(`/api/chatbots/${id}`).then((r) => {
      if (r.data?.name) setName(r.data.name);
    }).catch(() => {});
  }, [id, isExisting]);

  const hasContent = details.trim().length > 0 || files.length > 0 || url.trim().length > 0;

  const handleCreate = async () => {
    if (!user) return;
    if (!name.trim()) {
      toast({ title: "Name required", variant: "destructive" });
      return;
    }
    if (!hasContent) {
      toast({ title: "Add your content", description: "Details, URL, or documents required.", variant: "destructive" });
      return;
    }

    setSaving(true);
    setProgress(20);
    try {
      if (!isExisting) {
        const result = await createSimpleBot({
          name: name.trim(),
          details: details.trim() || undefined,
          url: url.trim() || undefined,
          welcome: welcome.trim(),
          files,
        });
        setProgress(100);
        toast({ title: "Chatbot ready", description: "It answers only from what you provided." });
        navigate(`/dashboard/chatbots/chat/${result.data.id}`);
        return;
      }

      if (details.trim()) await addKnowledgeText(id!, `${name} details`, details.trim());
      setProgress(50);
      if (url.trim()) await addKnowledgeUrl(id!, url.trim());
      setProgress(70);
      for (const f of files) await addKnowledgeFile(id!, f);
      setProgress(100);
      toast({ title: "Content added" });
      navigate(`/dashboard/chatbots/chat/${id}`);
    } catch (e: any) {
      toast({
        title: isExisting ? "Setup failed" : "Chatbot not created",
        description: e.message || (isExisting ? "Could not add content." : "Knowledge training failed, so the chatbot was not kept."),
        variant: "destructive",
      });
    } finally {
      setSaving(false);
      setProgress(0);
    }
  };

  return (
    <div className="mx-auto max-w-2xl space-y-6">
      <div className="flex items-center gap-3">
        <Button variant="ghost" size="icon" onClick={() => navigate("/dashboard/chatbots")}>
          <ArrowLeft className="h-4 w-4" />
        </Button>
        <div>
          <h1 className="text-xl sm:text-2xl font-display font-bold">
            {isExisting ? "Add more content" : "Create chatbot"}
          </h1>
          <p className="text-sm text-muted-foreground mt-1">
            Add details or documents. The bot answers only from that.
            {!subLoading &&
              (limits.chatbots > 0
                ? ` (up to ${limits.chatbots} bots on your plan)`
                : " — subscription required")}
          </p>
        </div>
      </div>

      <Card>
        <CardHeader>
          <CardTitle className="flex items-center gap-2 text-lg"><Bot className="h-5 w-5" /> 1. Name</CardTitle>
        </CardHeader>
        <CardContent className="space-y-4">
          <div className="space-y-2">
            <Label>Chatbot name</Label>
            <Input value={name} onChange={(e) => setName(e.target.value)} disabled={saving || isExisting} placeholder="Support / FAQ" />
          </div>
          {!isExisting && (
            <div className="space-y-2">
              <Label>Welcome message</Label>
              <Input value={welcome} onChange={(e) => setWelcome(e.target.value)} disabled={saving} />
            </div>
          )}
        </CardContent>
      </Card>

      <Card>
        <CardHeader>
          <CardTitle className="flex items-center gap-2 text-lg"><FileText className="h-5 w-5" /> 2. Your content</CardTitle>
          <CardDescription>Paste info, add a URL, and/or upload files (PDF, DOCX, images).</CardDescription>
        </CardHeader>
        <CardContent className="space-y-5">
          <Textarea rows={8} placeholder="Business hours, products, policies..." value={details} onChange={(e) => setDetails(e.target.value)} disabled={saving} />
          <Input type="url" placeholder="https://your-site.com/about" value={url} onChange={(e) => setUrl(e.target.value)} disabled={saving} />
          <Input type="file" multiple accept=".pdf,.doc,.docx,.txt,.md,.csv,.png,.jpg,.jpeg,.webp" disabled={saving} onChange={(e) => setFiles(Array.from(e.target.files || []))} />
          {files.length > 0 && (
            <ul className="text-sm text-muted-foreground space-y-1">
              {files.map((f) => (
                <li key={f.name} className="flex items-center gap-2"><Upload className="h-3.5 w-3.5" />{f.name}</li>
              ))}
            </ul>
          )}
        </CardContent>
      </Card>

      {saving && <Progress value={progress} />}

      <Button className="w-full" size="lg" onClick={handleCreate} disabled={saving || !name.trim() || !hasContent}>
        {saving ? <><Loader2 className="h-4 w-4 mr-2 animate-spin" /> Training…</> : <><MessageSquare className="h-4 w-4 mr-2" /> Create & train chatbot</>}
      </Button>
    </div>
  );
};

export default SimpleChatbotPage;
