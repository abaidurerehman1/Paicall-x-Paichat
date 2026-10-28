import { useCallback, useEffect, useRef, useState } from "react";
import { useNavigate, useParams } from "@/chat/lib/router";
import { useAuth } from "@/chat/contexts/AuthContext";
import { api, authFetch, getApiBase } from "@/chat/lib/api";
import { getChatSessionId, mapApiMessages } from "@/chat/lib/chatSession";
import { Button } from "@/chat/components/ui/button";
import { Input } from "@/chat/components/ui/input";
import { ScrollArea } from "@/chat/components/ui/scroll-area";
import { ArrowLeft, Loader2, Mic, MicOff, Volume2, VolumeX, Send } from "lucide-react";
import { useToast } from "@/chat/hooks/use-toast";
import { useVoiceChat } from "@/chat/hooks/use-voice-chat";
import { cn } from "@/chat/lib/utils";

type Msg = { role: "user" | "assistant"; content: string };

const ChatPage = () => {
  const { chatbotId } = useParams<{ chatbotId: string }>();
  const { user } = useAuth();
  const navigate = useNavigate();
  const { toast } = useToast();
  const [botName, setBotName] = useState("Chatbot");
  const [messages, setMessages] = useState<Msg[]>([]);
  const [input, setInput] = useState("");
  const [streaming, setStreaming] = useState(false);
  const [loadingHistory, setLoadingHistory] = useState(true);
  const [autoSpeak, setAutoSpeak] = useState(false);
  const [voicePreferred, setVoicePreferred] = useState(false);
  const endRef = useRef<HTMLDivElement>(null);
  const sessionId = useRef("");
  const streamingRef = useRef(false);
  const sendTextRef = useRef<(text: string) => Promise<void>>(async () => {});
  const messagesRef = useRef<Msg[]>([]);

  const {
    isListening,
    isSpeaking,
    voiceSupported,
    micError,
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
    if (micError) toast({ title: "Voice", description: micError, variant: "destructive" });
  }, [micError, toast]);

  useEffect(() => {
    messagesRef.current = messages;
  }, [messages]);

  useEffect(() => {
    if (!chatbotId || !user?.id) return;
    let cancelled = false;
    setLoadingHistory(true);
    setMessages([]);
    // Stable per user+bot so the same account sees the same thread on every device.
    sessionId.current = getChatSessionId("dash", chatbotId, user.id);

    (async () => {
      try {
        const r = await api<{ data: any; settings: any }>(`/api/chatbots/${chatbotId}`);
        if (cancelled) return;
        setBotName(r.data?.name || "Chatbot");
        const welcomeMsg = r.settings?.welcome_message || "Hi! How can I help?";
        const appearance = r.settings?.appearance || {};
        const preferVoice =
          r.data?.chatbot_type === "voice" ||
          appearance.voice_enabled === true ||
          r.settings?.voice_enabled === true;
        setVoicePreferred(preferVoice);
        if (preferVoice) setAutoSpeak(true);

        try {
          const hist = await api<{ data: Array<{ role?: string; content?: string }> }>(
            `/api/chatbots/${chatbotId}/messages?session_id=${encodeURIComponent(sessionId.current)}`,
          );
          if (cancelled) return;
          const mapped = mapApiMessages(hist.data || []);
          setMessages(mapped.length ? mapped : [{ role: "assistant", content: welcomeMsg }]);
        } catch {
          if (!cancelled) setMessages([{ role: "assistant", content: welcomeMsg }]);
        }
      } catch (e: any) {
        if (!cancelled) {
          toast({ title: "Error", description: e.message, variant: "destructive" });
        }
      } finally {
        if (!cancelled) setLoadingHistory(false);
      }
    })();

    return () => {
      cancelled = true;
    };
  }, [chatbotId, user?.id, toast]);

  useEffect(() => {
    endRef.current?.scrollIntoView({ behavior: "smooth" });
  }, [messages, isSpeaking]);

  const sendText = useCallback(
    async (raw: string) => {
      const userMsg = raw.trim();
      if (!userMsg || streamingRef.current || !chatbotId || !sessionId.current) return;
      stopListening();
      stopSpeaking();

      const history = [...messagesRef.current, { role: "user" as const, content: userMsg }];
      setMessages(history);
      setInput("");
      streamingRef.current = true;
      setStreaming(true);
      let assistant = "";
      setMessages((m) => [...m, { role: "assistant", content: "" }]);

      try {
        const res = await authFetch(`${getApiBase()}/api/chat-platform/chat`, {
          method: "POST",
          headers: {
            "Content-Type": "application/json",
          },
          body: JSON.stringify({
            chatbot_id: chatbotId,
            messages: history.filter((m) => m.content).map(({ role, content }) => ({ role, content })),
            session_id: sessionId.current,
            stream: true,
            include_sources: true,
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
        if (!assistant) {
          assistant = "No response. Check OPENAI_API_KEY on the server.";
          setMessages((prev) => {
            const copy = [...prev];
            copy[copy.length - 1] = { role: "assistant", content: assistant };
            return copy;
          });
        } else if (autoSpeak) {
          speak(assistant);
        }
      } catch (e: any) {
        toast({ title: "Chat error", description: e.message, variant: "destructive" });
        setMessages((prev) => prev.slice(0, -1));
      } finally {
        streamingRef.current = false;
        setStreaming(false);
      }
    },
    [chatbotId, autoSpeak, speak, stopListening, stopSpeaking, toast],
  );

  useEffect(() => {
    sendTextRef.current = sendText;
  }, [sendText]);

  // Height fits under the platform header, page padding and chat search bar.
  return (
    <div className="flex flex-col h-[calc(100dvh-13rem)] min-h-[420px] max-w-3xl mx-auto">
      <div className="flex items-center gap-3 mb-4">
        <Button variant="ghost" size="icon" onClick={() => navigate("/dashboard/chatbots")}>
          <ArrowLeft className="h-4 w-4" />
        </Button>
        <h1 className="font-display font-bold text-lg flex-1">{botName}</h1>
        {voiceSupported && (
          <div className="flex items-center gap-1">
            <Button
              type="button"
              size="icon"
              variant={autoSpeak ? "default" : "outline"}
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
          </div>
        )}
      </div>

      {voicePreferred && voiceSupported && (
        <p className="text-xs text-muted-foreground mb-2">
          Voice mode ready — tap the mic to talk, speaker icon toggles spoken replies.
        </p>
      )}

      <ScrollArea className="flex-1 rounded-xl border border-border p-4 mb-4">
        <div className="space-y-4">
          {loadingHistory ? (
            <div className="flex justify-center py-8 text-muted-foreground">
              <Loader2 className="h-5 w-5 animate-spin" />
            </div>
          ) : (
            messages.map((m, i) => (
              <div key={i} className={`flex ${m.role === "user" ? "justify-end" : "justify-start"}`}>
                <div
                  className={`max-w-[85%] rounded-2xl px-4 py-2 text-sm whitespace-pre-wrap ${
                    m.role === "user" ? "bg-primary text-primary-foreground" : "bg-muted"
                  }`}
                >
                  {m.content || (streaming && i === messages.length - 1 ? "…" : "")}
                </div>
              </div>
            ))
          )}
          <div ref={endRef} />
        </div>
      </ScrollArea>

      {isSpeaking && (
        <div className="text-xs text-muted-foreground mb-2 flex items-center gap-2">
          <span className="inline-flex gap-0.5">
            <span className="w-1 h-3 bg-primary animate-pulse rounded" />
            <span className="w-1 h-4 bg-primary animate-pulse rounded delay-75" />
            <span className="w-1 h-2 bg-primary animate-pulse rounded delay-150" />
          </span>
          Speaking…
        </div>
      )}

      <form
        className="flex gap-2"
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
            title={isListening ? "Stop listening" : "Speak"}
            disabled={streaming || loadingHistory}
            onClick={toggleListening}
          >
            {isListening ? <MicOff className="h-4 w-4" /> : <Mic className="h-4 w-4" />}
          </Button>
        )}
        <Input
          value={input}
          onChange={(e) => setInput(e.target.value)}
          placeholder={isListening ? "Listening…" : "Ask about your documents…"}
          disabled={streaming || loadingHistory}
          className={cn(isListening && "border-destructive ring-2 ring-destructive/30")}
        />
        <Button type="submit" disabled={streaming || loadingHistory || !input.trim()}>
          {streaming ? <Loader2 className="h-4 w-4 animate-spin" /> : <Send className="h-4 w-4" />}
        </Button>
      </form>
    </div>
  );
};

export default ChatPage;
