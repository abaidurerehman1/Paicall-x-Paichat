import { useCallback, useEffect, useRef, useState } from "react";
import { useParams } from "@/chat/lib/router";
import { api, getApiBase } from "@/chat/lib/api";
import { getChatSessionId, getVisitorId, mapApiMessages } from "@/chat/lib/chatSession";
import { Button } from "@/chat/components/ui/button";
import { Input } from "@/chat/components/ui/input";
import { Label } from "@/chat/components/ui/label";
import { Loader2, Mic, MicOff, Send, Volume2, VolumeX } from "lucide-react";
import { useVoiceChat } from "@/chat/hooks/use-voice-chat";
import { cn } from "@/chat/lib/utils";

type Msg = { role: "user" | "assistant"; content: string };
/** CHT-04: a person is handling this chat (AI paused), and how long they usually take. */
type HandoverInfo = { state: "ai" | "human"; waiting?: boolean; waitText?: string | null };
type HistoryRow = { id?: string; role?: string; content?: string; sources?: Array<{ type?: string; event?: string }> };

const PublicChatbot = () => {
  const { chatbotId } = useParams<{ chatbotId: string }>();
  const [botName, setBotName] = useState("Chat");
  const [color, setColor] = useState("#0f766e");
  const [messages, setMessages] = useState<Msg[]>([]);
  const [input, setInput] = useState("");
  const [streaming, setStreaming] = useState(false);
  const [error, setError] = useState("");
  const [leadCapture, setLeadCapture] = useState(false);
  const [leadDone, setLeadDone] = useState(false);
  const [leadName, setLeadName] = useState("");
  const [leadEmail, setLeadEmail] = useState("");
  const [leadPhone, setLeadPhone] = useState("");
  const [leadSaving, setLeadSaving] = useState(false);
  const [autoSpeak, setAutoSpeak] = useState(false);
  const sessionId = useRef("");
  const endRef = useRef<HTMLDivElement>(null);
  const streamingRef = useRef(false);
  const sendTextRef = useRef<(text: string) => Promise<void>>(async () => {});
  const messagesRef = useRef<Msg[]>([]);
  // CHT-05: replies typed by staff in the inbox, already shown (by message id).
  const seenStaffIds = useRef<Set<string> | null>(null);
  const [handover, setHandover] = useState<HandoverInfo | null>(null);

  const {
    isListening,
    isSpeaking,
    voiceSupported,
    toggleListening,
    stopListening,
    speak,
    stopSpeaking,
  } = useVoiceChat({
    enabled: true,
    onInterim: (t) => setInput(t),
    onTranscript: (text) => {
      setInput(text);
      setTimeout(() => sendTextRef.current(text), 80);
    },
  });

  useEffect(() => {
    messagesRef.current = messages;
  }, [messages]);

  useEffect(() => {
    if (!chatbotId) return;
    let cancelled = false;
    sessionId.current = getChatSessionId("pub", chatbotId);
    const stored = sessionStorage.getItem(`lead_${chatbotId}`);
    if (stored) setLeadDone(true);

    (async () => {
      try {
        const r = await api<{ data: any; settings: any }>(`/api/chatbots/${chatbotId}`, {
          auth: false,
        });
        if (cancelled) return;
        if (!r.data?.status) {
          setError("This chatbot is inactive.");
          return;
        }
        if (r.settings && r.settings.is_public === false) {
          setError("This chatbot is private.");
          return;
        }
        setBotName(r.data.name);
        setColor(r.settings?.primary_color || "#0f766e");
        setLeadCapture(Boolean(r.settings?.lead_capture_enabled));
        const welcomeMsg = r.settings?.welcome_message || "Hi! How can I help?";
        const appearance = r.settings?.appearance || {};
        const preferVoice =
          r.data?.chatbot_type === "voice" ||
          appearance.voice_enabled === true ||
          r.settings?.voice_enabled === true;
        if (preferVoice) setAutoSpeak(true);

        try {
          const hist = await api<{ data: HistoryRow[]; handover?: HandoverInfo }>(
            `/api/chatbots/${chatbotId}/messages?session_id=${encodeURIComponent(sessionId.current)}`,
            { auth: false },
          );
          if (cancelled) return;
          seenStaffIds.current = new Set((hist.data || []).map((r) => String(r.id)));
          setHandover(hist.handover ?? null);
          const mapped = mapApiMessages(hist.data || []);
          setMessages(mapped.length ? mapped : [{ role: "assistant", content: welcomeMsg }]);
        } catch {
          if (!cancelled) setMessages([{ role: "assistant", content: welcomeMsg }]);
        }
      } catch {
        if (!cancelled) setError("Chatbot not found.");
      }
    })();

    return () => {
      cancelled = true;
    };
  }, [chatbotId]);

  // CHT-05 / CHT-04: a person may answer from the inbox. Every few seconds (tab visible, not
  // mid-answer) append staff replies and handover notices this visitor has not seen yet; check
  // faster while a person is handling the chat.
  const humanMode = handover?.state === "human";
  useEffect(() => {
    if (!chatbotId) return;
    const timer = setInterval(async () => {
      if (!seenStaffIds.current || streamingRef.current || !sessionId.current || document.visibilityState !== "visible") return;
      try {
        const hist = await api<{ data: HistoryRow[]; handover?: HandoverInfo }>(
          `/api/chatbots/${chatbotId}/messages?session_id=${encodeURIComponent(sessionId.current)}`,
          { auth: false },
        );
        const seen = seenStaffIds.current;
        // "started" notices arrive in the chat answer itself; staff replies and "back to the assistant" do not.
        const fresh = (hist.data || []).filter((r) => r.id && !seen.has(String(r.id)) && r.role === "assistant" && r.content
          && Array.isArray(r.sources) && r.sources.some((x) => x?.type === "staff" || (x?.type === "handover" && x?.event !== "started")));
        for (const r of hist.data || []) seen.add(String(r.id));
        if (fresh.length) setMessages((m) => [...m, ...fresh.map((r) => ({ role: "assistant" as const, content: String(r.content) }))]);
        setHandover(hist.handover ?? null);
      } catch {
        // offline for a moment: try again next round
      }
    }, humanMode ? 2000 : 4000);
    return () => clearInterval(timer);
  }, [chatbotId, humanMode]);

  useEffect(() => {
    endRef.current?.scrollIntoView({ behavior: "smooth" });
  }, [messages, isSpeaking]);

  const submitLead = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!chatbotId || !leadEmail.trim()) return;
    setLeadSaving(true);
    try {
      await api("/api/leads", {
        method: "POST",
        auth: false,
        body: JSON.stringify({
          chatbot_id: chatbotId,
          name: leadName || null,
          email: leadEmail,
          phone: leadPhone.trim() || null,
          session_id: sessionId.current || null,
        }),
      });
      sessionStorage.setItem(`lead_${chatbotId}`, "1");
      setLeadDone(true);
    } catch (err: any) {
      setError(err.message || "Could not save contact");
    } finally {
      setLeadSaving(false);
    }
  };

  const sendText = useCallback(
    async (raw: string) => {
      const text = raw.trim();
      if (!text || streamingRef.current || !chatbotId || !sessionId.current) return;
      stopListening();
      stopSpeaking();
      const history = [...messagesRef.current, { role: "user" as const, content: text }];
      setMessages(history);
      setInput("");
      streamingRef.current = true;
      setStreaming(true);
      let assistant = "";
      setMessages((m) => [...m, { role: "assistant", content: "" }]);

      try {
        const res = await fetch(`${getApiBase()}/api/chat`, {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({
            chatbot_id: chatbotId,
            messages: history.map(({ role, content }) => ({ role, content })),
            session_id: sessionId.current,
            visitor_id: getVisitorId(chatbotId),
            stream: true,
          }),
        });
        if (!res.ok) {
          const err = await res.json().catch(() => ({}));
          throw new Error(err.error || "Chat failed");
        }
        const reader = res.body!.getReader();
        const decoder = new TextDecoder();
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
              if (parsed.handover) setHandover(parsed.handover);
              const piece = parsed.choices?.[0]?.delta?.content;
              if (piece) {
                assistant += piece;
                setMessages((prev) => {
                  const copy = [...prev];
                  copy[copy.length - 1] = { role: "assistant", content: assistant };
                  return copy;
                });
              }
            } catch {
              /* ignore */
            }
          }
        }
        // While a person handles the chat there is no AI answer: drop the empty bubble.
        if (!assistant) setMessages((prev) => (prev[prev.length - 1]?.role === "assistant" && !prev[prev.length - 1].content ? prev.slice(0, -1) : prev));
        if (assistant && autoSpeak) speak(assistant);
      } catch (e: any) {
        setMessages((prev) => {
          const copy = [...prev];
          copy[copy.length - 1] = { role: "assistant", content: e.message || "Error" };
          return copy;
        });
      } finally {
        streamingRef.current = false;
        setStreaming(false);
      }
    },
    [chatbotId, autoSpeak, speak, stopListening, stopSpeaking],
  );

  useEffect(() => {
    sendTextRef.current = sendText;
  }, [sendText]);

  if (error) {
    return (
      <div className="min-h-screen flex items-center justify-center p-6">
        <p className="text-muted-foreground">{error}</p>
      </div>
    );
  }

  if (leadCapture && !leadDone) {
    return (
      <div className="min-h-screen flex items-center justify-center p-6">
        <form onSubmit={submitLead} className="w-full max-w-sm space-y-4 border rounded-xl p-6">
          <h1 className="font-semibold text-lg" style={{ color }}>
            {botName}
          </h1>
          <p className="text-sm text-muted-foreground">Enter your details to start chatting.</p>
          <div className="space-y-2">
            <Label>Name</Label>
            <Input value={leadName} onChange={(e) => setLeadName(e.target.value)} />
          </div>
          <div className="space-y-2">
            <Label>Email</Label>
            <Input type="email" required value={leadEmail} onChange={(e) => setLeadEmail(e.target.value)} />
          </div>
          <div className="space-y-2">
            <Label>
              Phone <span className="text-muted-foreground">(optional)</span>
            </Label>
            <Input type="tel" value={leadPhone} onChange={(e) => setLeadPhone(e.target.value)} placeholder="+92 300 1234567" data-testid="input-lead-phone" />
          </div>
          <Button type="submit" className="w-full" style={{ background: color }} disabled={leadSaving}>
            {leadSaving ? <Loader2 className="h-4 w-4 animate-spin" /> : "Start chat"}
          </Button>
        </form>
      </div>
    );
  }

  return (
    <div className="min-h-screen flex flex-col max-w-lg mx-auto border-x border-border bg-background">
      <header className="p-4 border-b font-semibold flex items-center gap-2" style={{ color }}>
        <span className="flex-1">{botName}</span>
        {voiceSupported && (
          <>
            <Button
              type="button"
              size="icon"
              variant="ghost"
              title={autoSpeak ? "Voice replies on" : "Voice replies off"}
              onClick={() => {
                if (autoSpeak) stopSpeaking();
                setAutoSpeak((v) => !v);
              }}
            >
              {autoSpeak ? <Volume2 className="h-4 w-4" /> : <VolumeX className="h-4 w-4" />}
            </Button>
            {isSpeaking && (
              <Button type="button" size="sm" variant="ghost" onClick={stopSpeaking}>
                Stop
              </Button>
            )}
          </>
        )}
      </header>
      <div className="flex-1 overflow-y-auto p-4 space-y-3">
        {messages.map((m, i) => (
          <div key={i} className={`flex ${m.role === "user" ? "justify-end" : "justify-start"}`}>
            <div
              className={`max-w-[85%] rounded-2xl px-3 py-2 text-sm whitespace-pre-wrap ${
                m.role === "user" ? "text-white" : "bg-muted"
              }`}
              style={m.role === "user" ? { background: color } : undefined}
            >
              {m.content || "…"}
            </div>
          </div>
        ))}
        <div ref={endRef} />
      </div>
      {isSpeaking && (
        <div className="px-4 text-xs text-muted-foreground pb-1">Speaking…</div>
      )}
      {handover?.state === "human" && (
        <div className="mx-3 mb-2 rounded-lg border border-border bg-muted/60 px-3 py-2 text-xs text-muted-foreground" data-testid="handover-banner">
          {handover.waiting ? (handover.waitText || "Connecting you to a team member…") : "You are chatting with our team."}
        </div>
      )}
      <form
        className="p-3 border-t flex gap-2"
        onSubmit={(e) => {
          e.preventDefault();
          sendText(input);
        }}
      >
        {voiceSupported && (
          <Button
            type="button"
            size="icon"
            variant={isListening ? "destructive" : "outline"}
            className={cn(isListening && "animate-pulse")}
            disabled={streaming}
            onClick={toggleListening}
            title={isListening ? "Stop" : "Speak"}
          >
            {isListening ? <MicOff className="h-4 w-4" /> : <Mic className="h-4 w-4" />}
          </Button>
        )}
        <Input
          value={input}
          onChange={(e) => setInput(e.target.value)}
          placeholder={isListening ? "Listening…" : "Type a message…"}
          disabled={streaming}
          className={cn(isListening && "border-destructive")}
        />
        <Button type="submit" style={{ background: color }} disabled={streaming || !input.trim()}>
          {streaming ? <Loader2 className="h-4 w-4 animate-spin" /> : <Send className="h-4 w-4" />}
        </Button>
      </form>
    </div>
  );
};

export default PublicChatbot;
