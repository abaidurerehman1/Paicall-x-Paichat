import { useEffect, useRef, useState } from "react";
import { useNavigate, useParams } from "@/chat/lib/router";
import { api, authFetch, getApiBase } from "@/chat/lib/api";
import { useToast } from "@/chat/hooks/use-toast";
import { Button } from "@/chat/components/ui/button";
import { Input } from "@/chat/components/ui/input";
import { Label } from "@/chat/components/ui/label";
import { Textarea } from "@/chat/components/ui/textarea";
import { Card, CardContent } from "@/chat/components/ui/card";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/chat/components/ui/tabs";
import { Checkbox } from "@/chat/components/ui/checkbox";
import { Slider } from "@/chat/components/ui/slider";
import { ArrowLeft, Save, Send, Loader2 } from "lucide-react";
import { DOCS_ONLY_HINT } from "@/chat/lib/docsPrompt";
import { CHAT_TOOL_INFO, CHAT_TOOL_NAMES } from "@shared/chat-tools";
import { DEFAULT_WIDGET, widgetOf, type WidgetSettings } from "@shared/chat-widget";
import { WidgetSettingsPanel } from "@/chat/components/dashboard/WidgetSettingsPanel";

type Msg = { role: "user" | "assistant"; content: string };

const ChatbotBuilderPage = () => {
  const { id } = useParams<{ id: string }>();
  const isNew = id === "new";
  const navigate = useNavigate();
  const { toast } = useToast();
  const endRef = useRef<HTMLDivElement>(null);

  const [loading, setLoading] = useState(!isNew);
  const [saving, setSaving] = useState(false);
  const [botId, setBotId] = useState(isNew ? "" : id!);
  const [name, setName] = useState("");
  const [description, setDescription] = useState("");
  const [systemPrompt, setSystemPrompt] = useState(DOCS_ONLY_HINT);
  const [temperature, setTemperature] = useState(0.2);
  const [welcomeMessage, setWelcomeMessage] = useState("Hi! How can I help?");
  const [primaryColor, setPrimaryColor] = useState("#0f766e");
  const [leadCapture, setLeadCapture] = useState(false);
  const [tools, setTools] = useState<string[]>([]);
  const [widget, setWidget] = useState<WidgetSettings>(DEFAULT_WIDGET);
  const [isPublic, setIsPublic] = useState(true);
  const [voiceEnabled, setVoiceEnabled] = useState(false);
  const [chatbotType, setChatbotType] = useState("knowledge");
  const [knowledge, setKnowledge] = useState<any[]>([]);
  const [linked, setLinked] = useState<Set<string>>(new Set());
  const [chat, setChat] = useState<Msg[]>([]);
  const [input, setInput] = useState("");
  const [streaming, setStreaming] = useState(false);

  useEffect(() => {
    (async () => {
      const kb = await api<{ data: any[] }>("/api/knowledge");
      setKnowledge(kb.data || []);
      if (isNew) return;
      try {
        const r = await api<{ data: any; settings: any }>(`/api/chatbots/${id}`);
        setName(r.data.name || "");
        setDescription(r.data.description || "");
        setSystemPrompt(r.data.system_prompt || DOCS_ONLY_HINT);
        setTemperature(Number(r.data.temperature ?? 0.2));
        setWelcomeMessage(r.settings?.welcome_message || "Hi! How can I help?");
        setPrimaryColor(r.settings?.primary_color || "#0f766e");
        setLeadCapture(Boolean(r.settings?.lead_capture_enabled));
        setTools(Array.isArray(r.settings?.tools) ? r.settings.tools : []);
        setWidget(widgetOf(r.settings?.widget));
        setIsPublic(r.settings?.is_public !== false);
        const appearance = r.settings?.appearance || {};
        setVoiceEnabled(
          Boolean(appearance.voice_enabled || r.data?.chatbot_type === "voice" || r.settings?.voice_enabled),
        );
        setChatbotType(r.data?.chatbot_type || "knowledge");
        const links = await api<{ data: string[] }>(`/api/chatbots/${id}/knowledge`);
        setLinked(new Set(links.data || []));
        setChat([{ role: "assistant", content: r.settings?.welcome_message || "Hi!" }]);
      } catch (e: any) {
        toast({ title: "Error", description: e.message, variant: "destructive" });
      } finally {
        setLoading(false);
      }
    })();
  }, [id, isNew, toast]);

  const save = async () => {
    if (!name.trim()) {
      toast({ title: "Name required", variant: "destructive" });
      return;
    }
    setSaving(true);
    try {
      let currentId = botId;
      if (isNew || !currentId) {
        const created = await api<{ data: { id: string } }>("/api/chatbots", {
          method: "POST",
          body: JSON.stringify({
            name,
            description,
            system_prompt: systemPrompt,
            temperature,
            welcome_message: welcomeMessage,
            primary_color: primaryColor,
          }),
        });
        currentId = created.data.id;
        setBotId(currentId);
      }
      await api(`/api/chatbots/${currentId}`, {
        method: "PATCH",
        body: JSON.stringify({
          name,
          description,
          system_prompt: systemPrompt,
          temperature,
          chatbot_type: voiceEnabled ? "voice" : chatbotType || "knowledge",
          welcome_message: welcomeMessage,
          primary_color: primaryColor,
          lead_capture_enabled: leadCapture,
          tools,
          widget,
          is_public: isPublic,
          appearance: { builder: true, voice_enabled: voiceEnabled },
        }),
      });
      for (const k of knowledge) {
        const shouldLink = linked.has(k.id);
        await api(`/api/chatbots/${currentId}/knowledge/link`, {
          method: "POST",
          body: JSON.stringify({ knowledge_id: k.id, linked: shouldLink }),
        });
      }
      toast({ title: "Saved" });
      if (isNew) navigate(`/dashboard/chatbots/builder/${currentId}`, { replace: true });
    } catch (e: any) {
      toast({ title: "Error", description: e.message, variant: "destructive" });
    } finally {
      setSaving(false);
    }
  };

  const sendPreview = async () => {
    if (!input.trim() || !botId || streaming) return;
    const history = [...chat, { role: "user" as const, content: input.trim() }];
    setChat(history);
    setInput("");
    setStreaming(true);
    setChat((m) => [...m, { role: "assistant", content: "" }]);
    try {
      const res = await authFetch(`${getApiBase()}/api/chat-platform/chat`, {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
        },
        body: JSON.stringify({
          chatbot_id: botId,
          messages: history,
          stream: true,
          public_access: false,
        }),
      });
      if (!res.ok) throw new Error((await res.json().catch(() => ({}))).error || "Chat failed");
      const reader = res.body!.getReader();
      const decoder = new TextDecoder();
      let full = "";
      // SSE lines can be split across chunks: keep the unfinished tail for the next read.
      let pending = "";
      while (true) {
        const { done, value } = await reader.read();
        if (done) break;
        const parts = (pending + decoder.decode(value, { stream: true })).split("\n");
        pending = parts.pop() ?? "";
        for (const line of parts) {
          if (!line.startsWith("data: ")) continue;
          const payload = line.slice(6).trim();
          if (payload === "[DONE]") continue;
          try {
            const parsed = JSON.parse(payload);
            const piece = parsed.choices?.[0]?.delta?.content;
            if (piece) {
              full += piece;
              setChat((m) => {
                const copy = [...m];
                copy[copy.length - 1] = { role: "assistant", content: full };
                return copy;
              });
            }
          } catch {
            /* ignore */
          }
        }
      }
    } catch (e: any) {
      toast({ title: "Preview failed", description: e.message, variant: "destructive" });
    } finally {
      setStreaming(false);
      endRef.current?.scrollIntoView({ behavior: "smooth" });
    }
  };

  if (loading) {
    return (
      <div className="flex justify-center p-12">
        <Loader2 className="h-6 w-6 animate-spin" />
      </div>
    );
  }

  return (
    <div className="space-y-4">
      <div className="flex items-center justify-between gap-2">
        <Button variant="ghost" onClick={() => navigate("/dashboard/chatbots")}>
          <ArrowLeft className="h-4 w-4 mr-1" /> Back
        </Button>
        <Button onClick={save} disabled={saving}>
          {saving ? <Loader2 className="h-4 w-4 animate-spin mr-1" /> : <Save className="h-4 w-4 mr-1" />}
          Save
        </Button>
      </div>

      <div className="grid lg:grid-cols-2 gap-4">
        <Card>
          <CardContent className="pt-6">
            <Tabs defaultValue="config">
              <TabsList>
                <TabsTrigger value="config">Config</TabsTrigger>
                <TabsTrigger value="appearance">Appearance</TabsTrigger>
                <TabsTrigger value="knowledge">Knowledge</TabsTrigger>
                <TabsTrigger value="actions" data-testid="tab-chatbot-actions">Actions</TabsTrigger>
                <TabsTrigger value="widget" data-testid="tab-chatbot-widget">Widget</TabsTrigger>
              </TabsList>
              <TabsContent value="widget" className="mt-4">
                <WidgetSettingsPanel value={widget} onChange={setWidget} />
              </TabsContent>
              <TabsContent value="config" className="space-y-3 mt-4">
                <div className="space-y-2">
                  <Label>Name</Label>
                  <Input value={name} onChange={(e) => setName(e.target.value)} />
                </div>
                <div className="space-y-2">
                  <Label>Description</Label>
                  <Input value={description} onChange={(e) => setDescription(e.target.value)} />
                </div>
                <div className="space-y-2">
                  <Label>System prompt</Label>
                  <Textarea rows={5} value={systemPrompt} onChange={(e) => setSystemPrompt(e.target.value)} />
                </div>
                <div className="space-y-2">
                  <Label>Temperature ({temperature})</Label>
                  <Slider
                    value={[temperature]}
                    min={0}
                    max={1}
                    step={0.05}
                    onValueChange={(v) => setTemperature(v[0])}
                  />
                </div>
              </TabsContent>
              <TabsContent value="appearance" className="space-y-3 mt-4">
                <div className="space-y-2">
                  <Label>Welcome message</Label>
                  <Input value={welcomeMessage} onChange={(e) => setWelcomeMessage(e.target.value)} />
                </div>
                <div className="space-y-2">
                  <Label>Primary color</Label>
                  <Input type="color" value={primaryColor} onChange={(e) => setPrimaryColor(e.target.value)} />
                </div>
                <label className="flex items-center gap-2 text-sm">
                  <Checkbox checked={isPublic} onCheckedChange={(v) => setIsPublic(Boolean(v))} />
                  Public chatbot
                </label>
                <label className="flex items-center gap-2 text-sm">
                  <Checkbox checked={leadCapture} onCheckedChange={(v) => setLeadCapture(Boolean(v))} />
                  Collect name & email before chat
                </label>
                <label className="flex items-center gap-2 text-sm">
                  <Checkbox
                    checked={voiceEnabled}
                    onCheckedChange={(v) => setVoiceEnabled(Boolean(v))}
                  />
                  Enable voice (mic + spoken replies by default)
                </label>
              </TabsContent>
              <TabsContent value="actions" className="space-y-2 mt-4" data-testid="chatbot-actions">
                <p className="text-xs text-muted-foreground">
                  What this chatbot may do in website chat, WhatsApp and SMS. Each action is logged in the conversation (Inbox).
                  Approvals → Agent permissions sets, per chatbot, what runs on its own, what needs approval (and daily limits); "Off" removes the action.
                </p>
                {CHAT_TOOL_NAMES.map((name) => (
                  <label key={name} className="flex items-start gap-2 text-sm border rounded p-2">
                    <Checkbox
                      checked={tools.includes(name)}
                      onCheckedChange={(v) => setTools((prev) => (v ? [...new Set([...prev, name])] : prev.filter((t) => t !== name)))}
                      data-testid={`checkbox-tool-${name}`}
                    />
                    <span>
                      <span className="font-medium">{CHAT_TOOL_INFO[name].label}</span>
                      <span className="block text-xs text-muted-foreground">{CHAT_TOOL_INFO[name].description}</span>
                    </span>
                  </label>
                ))}
                <p className="text-xs text-muted-foreground">Booking offers only free times from Appointments → Calendar & reminders. Actions don't run in this preview.</p>
              </TabsContent>
              <TabsContent value="knowledge" className="space-y-2 mt-4 max-h-80 overflow-y-auto">
                {knowledge.map((k) => (
                  <label key={k.id} className="flex items-center gap-2 text-sm border rounded p-2">
                    <Checkbox
                      checked={linked.has(k.id)}
                      onCheckedChange={(v) => {
                        setLinked((prev) => {
                          const next = new Set(prev);
                          if (v) next.add(k.id);
                          else next.delete(k.id);
                          return next;
                        });
                      }}
                    />
                    <span className="flex-1 truncate">{k.file_name}</span>
                    <span className="text-xs text-muted-foreground">{k.status}</span>
                  </label>
                ))}
                {!knowledge.length && (
                  <p className="text-sm text-muted-foreground">Upload docs in Knowledge Base first.</p>
                )}
              </TabsContent>
            </Tabs>
          </CardContent>
        </Card>

        <Card>
          <CardContent className="pt-6 flex flex-col h-[520px]">
            <p className="text-sm font-medium mb-2">Live preview</p>
            <div className="flex-1 overflow-y-auto space-y-2 rounded-lg border p-3" style={{ borderColor: primaryColor }}>
              {chat.map((m, i) => (
                <div
                  key={i}
                  className={`text-sm rounded-lg px-3 py-2 max-w-[85%] ${
                    m.role === "user" ? "ml-auto text-white" : "bg-muted"
                  }`}
                  style={m.role === "user" ? { background: primaryColor } : undefined}
                >
                  {m.content || "…"}
                </div>
              ))}
              <div ref={endRef} />
            </div>
            <div className="flex gap-2 mt-3">
              <Input
                value={input}
                onChange={(e) => setInput(e.target.value)}
                onKeyDown={(e) => e.key === "Enter" && sendPreview()}
                placeholder={botId ? "Ask a question…" : "Save the bot to preview"}
                disabled={!botId || streaming}
              />
              <Button onClick={sendPreview} disabled={!botId || streaming}>
                <Send className="h-4 w-4" />
              </Button>
            </div>
          </CardContent>
        </Card>
      </div>
    </div>
  );
};

export default ChatbotBuilderPage;
