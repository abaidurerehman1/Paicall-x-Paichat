import { useQuery, useMutation, useQueryClient } from "@tanstack/react-query";
import { api, getApiBase } from "@/chat/lib/api";
import { Switch } from "@/chat/components/ui/switch";
import { Label } from "@/chat/components/ui/label";
import { Input } from "@/chat/components/ui/input";
import { Button } from "@/chat/components/ui/button";
import { Textarea } from "@/chat/components/ui/textarea";
import {
  Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle,
} from "@/chat/components/ui/dialog";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/chat/components/ui/tabs";
import { Copy, Check, Globe, Lock } from "lucide-react";
import { useMemo, useRef, useState } from "react";
import { Link } from "@/chat/lib/router";
import { useToast } from "@/chat/hooks/use-toast";
import { useSubscription } from "@/chat/hooks/use-subscription";
import { copyText } from "@/chat/lib/utils";

interface ShareChatbotDialogProps {
  chatbotId: string;
  chatbotName: string;
  open: boolean;
  onOpenChange: (open: boolean) => void;
}

const ShareChatbotDialog = ({ chatbotId, chatbotName, open, onOpenChange }: ShareChatbotDialogProps) => {
  const { toast } = useToast();
  const queryClient = useQueryClient();
  const [copied, setCopied] = useState<string | null>(null);
  const linkRef = useRef<HTMLInputElement>(null);
  const iframeRef = useRef<HTMLTextAreaElement>(null);
  const scriptRef = useRef<HTMLTextAreaElement>(null);
  // Publishing off-platform is the paid unlock; the API rejects it on Free, so
  // don't hand out snippets that would only fail on the customer's site.
  const { canEmbed, loading: planLoading } = useSubscription();

  const { data } = useQuery({
    queryKey: ["chatbot-share", chatbotId],
    queryFn: () => api<{ data: any; settings: any }>(`/api/chatbots/${chatbotId}`),
    enabled: open,
  });

  const settings = data?.settings;
  const color = settings?.primary_color || "#0f766e";
  const appOrigin = typeof window !== "undefined" ? window.location.origin : "";
  const apiBase = getApiBase();

  const snippets = useMemo(() => {
    const publicUrl = `${appOrigin}/chatbot/${chatbotId}`;
    const sameOrigin = !apiBase || apiBase === appOrigin;
    const apiParam = sameOrigin ? "" : `&api=${encodeURIComponent(apiBase)}`;
    const widgetPage = `${appOrigin}/widget-chat.html?id=${encodeURIComponent(chatbotId)}&color=${encodeURIComponent(color)}${apiParam}`;
    const iframe = `<iframe
  src="${widgetPage}"
  width="400"
  height="600"
  style="border:none;border-radius:16px;"
  allow="microphone *; autoplay *"
  title="${chatbotName.replace(/"/g, "")}"
></iframe>`;
    const apiLine = sameOrigin ? "" : `,\n      api_url:"${apiBase}"`;
    const script = `<script>
(function(){
  var d=document,s=d.createElement("script");
  s.src="${appOrigin}/widget.js";
  s.onload=function(){
    ChatbotWidget.init({
      chatbot_id:"${chatbotId}",
      position:"bottom-right",
      color:"${color}",
      base_url:"${appOrigin}"${apiLine}
    });
  };
  d.body.appendChild(s);
})();
<\/script>`;
    return { publicUrl, widgetPage, iframe, script };
  }, [appOrigin, apiBase, chatbotId, chatbotName, color]);

  const updatePublic = useMutation({
    mutationFn: async (is_public: boolean) => {
      await api(`/api/chatbots/${chatbotId}`, {
        method: "PATCH",
        body: JSON.stringify({ is_public }),
      });
    },
    onSuccess: () => queryClient.invalidateQueries({ queryKey: ["chatbot-share", chatbotId] }),
  });

  const copy = async (
    key: string,
    text: string,
    field?: HTMLInputElement | HTMLTextAreaElement | null,
  ) => {
    try {
      await copyText(text, field);
      setCopied(key);
      window.setTimeout(() => setCopied(null), 2000);
      toast({ title: "Copied" });
    } catch {
      toast({
        title: "Could not copy",
        description: "Select the text and copy it with Ctrl+C.",
        variant: "destructive",
      });
    }
  };

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="max-w-lg">
        <DialogHeader>
          <DialogTitle className="flex items-center gap-2">
            <Globe className="h-5 w-5" /> Share "{chatbotName}"
          </DialogTitle>
          <DialogDescription>
            Share a public link or embed this chatbot on your website.
          </DialogDescription>
        </DialogHeader>

        {!planLoading && !canEmbed ? (
          <div className="space-y-4 py-2">
            <div className="flex items-start gap-3 rounded-lg border border-primary/40 bg-primary/5 p-4">
              <Lock className="mt-0.5 h-5 w-5 shrink-0 text-primary" />
              <div className="space-y-1">
                <p className="font-medium text-foreground">Publishing needs a paid plan</p>
                <p className="text-sm text-muted-foreground">
                  Your free chatbot works right here in the dashboard. To put it on your own
                  website — as a public link, an iframe, or the floating widget — upgrade to
                  Starter ($5/month) or higher.
                </p>
              </div>
            </div>
            <Button asChild className="w-full">
              <Link to="/dashboard/billing">View plans</Link>
            </Button>
          </div>
        ) : (
        <>
        <div className="flex items-center justify-between py-2">
          <Label>Public access</Label>
          <Switch
            checked={settings?.is_public !== false}
            onCheckedChange={(v) => updatePublic.mutate(v)}
          />
        </div>

        <Tabs defaultValue="link">
          <TabsList className="grid w-full grid-cols-3">
            <TabsTrigger value="link">Link</TabsTrigger>
            <TabsTrigger value="iframe">Iframe</TabsTrigger>
            <TabsTrigger value="script">Widget</TabsTrigger>
          </TabsList>

          <TabsContent value="link" className="space-y-3">
            <p className="text-sm text-muted-foreground">Anyone with the link can chat when public is on.</p>
            <div className="flex gap-2">
              <Input ref={linkRef} readOnly value={snippets.publicUrl} />
              <Button type="button" variant="outline" onClick={() => copy("link", snippets.publicUrl, linkRef.current)}>
                {copied === "link" ? <Check className="h-4 w-4" /> : <Copy className="h-4 w-4" />}
              </Button>
            </div>
          </TabsContent>

          <TabsContent value="iframe" className="space-y-3">
            <p className="text-sm text-muted-foreground">
              Paste into any site. Uses your app host + local API.
            </p>
            <Textarea ref={iframeRef} readOnly rows={7} value={snippets.iframe} className="font-mono text-xs" />
            <Button type="button" variant="outline" size="sm" onClick={() => copy("iframe", snippets.iframe, iframeRef.current)}>
              {copied === "iframe" ? <Check className="h-4 w-4 mr-1" /> : <Copy className="h-4 w-4 mr-1" />}
              Copy iframe
            </Button>
          </TabsContent>

          <TabsContent value="script" className="space-y-3">
            <p className="text-sm text-muted-foreground">
              Floating chat button. Loads <code className="text-xs">/widget.js</code> from this app.
            </p>
            <Textarea ref={scriptRef} readOnly rows={12} value={snippets.script} className="font-mono text-xs" />
            <Button type="button" variant="outline" size="sm" onClick={() => copy("script", snippets.script, scriptRef.current)}>
              {copied === "script" ? <Check className="h-4 w-4 mr-1" /> : <Copy className="h-4 w-4 mr-1" />}
              Copy script
            </Button>
          </TabsContent>
        </Tabs>
        </>
        )}
      </DialogContent>
    </Dialog>
  );
};

export default ShareChatbotDialog;
