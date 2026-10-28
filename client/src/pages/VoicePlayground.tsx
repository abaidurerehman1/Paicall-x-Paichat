import { useParams, useLocation } from "wouter";
import { useQuery } from "@tanstack/react-query";
import { useEffect, useRef, useState, useCallback } from "react";
import { Card } from "@/components/ui/card";
import { Button } from "@/components/ui/button";
import { Badge } from "@/components/ui/badge";
import { PageHeader } from "@/components/layout/PageHeader";
import { LoadingState } from "@/components/layout/LoadingState";
import { apiRequest, queryClient } from "@/lib/queryClient";
import { useToast } from "@/hooks/use-toast";
import {
  ArrowLeft,
  Mic,
  MicOff,
  Phone,
  PhoneOff,
  Bot,
  User,
  Loader2,
  Radio,
  Timer,
  Activity,
  AlertCircle,
} from "lucide-react";

interface Agent {
  id: string;
  name: string;
  type: "incoming" | "flow";
  systemPrompt: string | null;
  elevenLabsAgentId: string | null;
  openaiVoice: string | null;
}

type ConnectionStatus = "idle" | "connecting" | "connected" | "error" | "ended";
type AgentActivity = "idle" | "listening" | "thinking" | "speaking";

interface TranscriptEntry {
  id: string;
  role: "user" | "assistant" | "system";
  text: string;
  final: boolean;
}

interface LatencyMetrics {
  sttMs: number | null;
  llmTtftMs: number | null;
  ttsFirstAudioMs: number | null;
  endToEndMs: number | null;
}

const EMPTY_METRICS: LatencyMetrics = {
  sttMs: null,
  llmTtftMs: null,
  ttsFirstAudioMs: null,
  endToEndMs: null,
};

function formatDuration(totalSeconds: number): string {
  const m = Math.floor(totalSeconds / 60);
  const s = totalSeconds % 60;
  return `${m.toString().padStart(2, "0")}:${s.toString().padStart(2, "0")}`;
}

function formatMs(ms: number | null): string {
  if (ms === null) return "—";
  return `${Math.round(ms)}ms`;
}

/**
 * Turns a WebSocket CloseEvent into something a user can act on.
 *
 * The socket previously closed silently: the UI printed a bare "Ended" and the code/reason were
 * discarded, so a call that cut at 21s was indistinguishable from one the agent ended on purpose.
 * 1000 with no reason is the normal path (including the agent's own end_call tool), so it stays
 * quiet; everything else gets named.
 */
function describeSocketClose(event: CloseEvent): string | null {
  const reason = (event.reason || "").trim();
  if (event.code === 1000 && !reason) return null;
  if (reason) return `Voice service closed the call: ${reason} (code ${event.code}).`;
  switch (event.code) {
    case 1002:
      // What ElevenLabs sends for a dependency_error, most commonly
      // "This request exceeds your quota limit." on an exhausted account.
      return "The voice service ended the call (code 1002). This is usually an exhausted ElevenLabs quota or a billing limit on the account.";
    case 1001:
      return "The voice service went away (code 1001). This usually means the session was ended upstream.";
    case 1006:
      return "The connection dropped unexpectedly (code 1006) — often a network interruption or the voice service closing without a reason.";
    case 1008:
      return "The voice service rejected the session (code 1008). This is typically a plan or quota limit on the ElevenLabs account.";
    case 1011:
      return "The voice service hit an internal error (code 1011).";
    case 1013:
      return "The voice service asked us to try again later (code 1013) — it is rate limiting or over capacity.";
    default:
      return `The call ended unexpectedly (code ${event.code}).`;
  }
}

/**
 * Whether an ElevenLabs socket close looks like an account-level fault that retrying ElevenLabs
 * cannot fix — chiefly "This request exceeds your quota limit." (delivered as code 1002,
 * error_type dependency_error). Those are worth switching engines for; a normal hangup or a
 * transient network blip is not.
 */
function shouldFallbackToOpenAI(event: CloseEvent): boolean {
  const reason = (event.reason || "").toLowerCase();
  if (/quota|exceed|limit|billing|credit|payment|unauthor|subscription/.test(reason)) return true;
  return event.code === 1002 || event.code === 1008 || event.code === 1011;
}

export default function VoicePlayground() {
  const params = useParams<{ id: string }>();
  const [, setLocation] = useLocation();
  const { toast } = useToast();
  const agentId = params.id;

  const { data: agent, isLoading: agentLoading } = useQuery<Agent>({
    queryKey: [`/api/agents/${agentId}`],
    enabled: !!agentId,
  });

  // Surfaced so the page can warn before the user goes through a mic-permission prompt only
  // to have the server reject the session for insufficient credits — same balance shown in
  // the sidebar, refreshed after every test call via the invalidation in handleEnd.
  const { data: currentUser } = useQuery<{ credits: number }>({
    queryKey: ["/api/auth/me"],
  });
  const hasNoCredits = typeof currentUser?.credits === "number" && currentUser.credits <= 0;

  const [status, setStatus] = useState<ConnectionStatus>("idle");
  const [activity, setActivity] = useState<AgentActivity>("idle");
  const [isMuted, setIsMuted] = useState(false);
  const [errorMessage, setErrorMessage] = useState<string | null>(null);
  const [transcript, setTranscript] = useState<TranscriptEntry[]>([]);
  const [elapsedSeconds, setElapsedSeconds] = useState(0);
  const [micLevel, setMicLevel] = useState(0);
  const [aiLevel, setAiLevel] = useState(0);
  const [metrics, setMetrics] = useState<LatencyMetrics>(EMPTY_METRICS);
  const [engine, setEngine] = useState<"openai" | "elevenlabs" | null>(null);
  const [maxDurationSeconds, setMaxDurationSeconds] = useState<number | null>(null);

  // Mirrors `status` for code that runs inside event handlers/callbacks closed over at
  // session-start time (WebSocket/RTCPeerConnection callbacks) — those closures capture
  // whatever `status` was when the session started, not its live value, so reading `status`
  // directly there would always see a stale value instead of the current connection state.
  const statusRef = useRef<ConnectionStatus>("idle");
  const updateStatus = useCallback((next: ConnectionStatus) => {
    statusRef.current = next;
    setStatus(next);
  }, []);
  // Set by handleEnd so an in-flight startOpenAISession/startElevenLabsSession call (still
  // running when the user cancels mid-connect) knows to stop touching refs cleanup() already
  // nulled out, instead of throwing and getting misreported as a connection failure.
  const sessionAbortedRef = useRef(false);
  // The server mints this per test-session so credits can be charged exactly once for it
  // (see POST .../test-session/end). Also mirrors elapsedSeconds into a ref since handleEnd
  // is a stable useCallback that would otherwise close over a stale state value.
  const sessionIdRef = useRef<string | null>(null);
  const elapsedSecondsRef = useRef(0);
  const billedSessionIdRef = useRef<string | null>(null);
  // startElevenLabsSession's socket handlers are created before handleEnd exists in this scope,
  // so they reach it through a ref rather than closing over an uninitialised binding.
  const handleEndRef = useRef<((opts?: { failed?: boolean }) => void) | null>(null);
  const handleStartRef = useRef<((opts?: { forceEngine?: "openai" }) => void) | null>(null);
  // One automatic ElevenLabs -> OpenAI switch per Start click. Without this guard an account
  // that fails on both engines would reconnect in a loop, minting a session each time.
  const fallbackAttemptedRef = useRef(false);

  // Live refs for everything that needs to survive across event callbacks without re-renders
  const mediaStreamRef = useRef<MediaStream | null>(null);
  const peerConnectionRef = useRef<RTCPeerConnection | null>(null);
  const dataChannelRef = useRef<RTCDataChannel | null>(null);
  const audioElRef = useRef<HTMLAudioElement | null>(null);
  const wsRef = useRef<WebSocket | null>(null);
  const audioContextRef = useRef<AudioContext | null>(null);
  const micAnalyserRef = useRef<AnalyserNode | null>(null);
  const aiAnalyserRef = useRef<AnalyserNode | null>(null);
  const rafRef = useRef<number | null>(null);
  const timerRef = useRef<ReturnType<typeof setInterval> | null>(null);
  const assistantMsgIdRef = useRef<string | null>(null);
  const speechStoppedAtRef = useRef<number | null>(null);
  const responseCreatedAtRef = useRef<number | null>(null);
  const firstTextDeltaAtRef = useRef<number | null>(null);
  const elevenLabsPlaybackRef = useRef<{
    audioQueue: Float32Array[];
    isPlaying: boolean;
    nextStartTime: number;
    inputProcessor: ScriptProcessorNode | AudioWorkletNode | null;
  }>({ audioQueue: [], isPlaying: false, nextStartTime: 0, inputProcessor: null });

  const cleanup = useCallback(() => {
    if (rafRef.current) cancelAnimationFrame(rafRef.current);
    rafRef.current = null;
    if (timerRef.current) clearInterval(timerRef.current);
    timerRef.current = null;

    dataChannelRef.current?.close();
    dataChannelRef.current = null;
    peerConnectionRef.current?.close();
    peerConnectionRef.current = null;

    wsRef.current?.close();
    wsRef.current = null;

    mediaStreamRef.current?.getTracks().forEach((t) => t.stop());
    mediaStreamRef.current = null;

    if (audioElRef.current) {
      audioElRef.current.srcObject = null;
      audioElRef.current.remove();
      audioElRef.current = null;
    }

    if (audioContextRef.current && audioContextRef.current.state !== "closed") {
      audioContextRef.current.close().catch(() => {});
    }
    audioContextRef.current = null;
    micAnalyserRef.current = null;
    aiAnalyserRef.current = null;

    elevenLabsPlaybackRef.current = { audioQueue: [], isPlaying: false, nextStartTime: 0, inputProcessor: null };
    setMicLevel(0);
    setAiLevel(0);
  }, []);

  useEffect(() => cleanup, [cleanup]);

  const startTimer = useCallback(() => {
    setElapsedSeconds(0);
    elapsedSecondsRef.current = 0;
    timerRef.current = setInterval(() => {
      setElapsedSeconds((s) => {
        const next = s + 1;
        elapsedSecondsRef.current = next;
        return next;
      });
    }, 1000);
  }, []);

  const runLevelMeter = useCallback(() => {
    const readLevel = (analyser: AnalyserNode | null): number => {
      if (!analyser) return 0;
      const data = new Uint8Array(analyser.frequencyBinCount);
      analyser.getByteFrequencyData(data);
      const avg = data.reduce((a, b) => a + b, 0) / data.length;
      return Math.min(1, avg / 128);
    };
    setMicLevel(readLevel(micAnalyserRef.current));
    setAiLevel(readLevel(aiAnalyserRef.current));
    rafRef.current = requestAnimationFrame(runLevelMeter);
  }, []);

  const appendOrUpdateAssistant = useCallback((delta: string) => {
    setTranscript((prev) => {
      if (assistantMsgIdRef.current) {
        return prev.map((entry) =>
          entry.id === assistantMsgIdRef.current
            ? { ...entry, text: entry.text + delta }
            : entry
        );
      }
      const id = `assistant-${Date.now()}`;
      assistantMsgIdRef.current = id;
      return [...prev, { id, role: "assistant", text: delta, final: false }];
    });
  }, []);

  const finalizeAssistant = useCallback((finalText?: string) => {
    setTranscript((prev) =>
      prev.map((entry) =>
        entry.id === assistantMsgIdRef.current
          ? { ...entry, text: finalText ?? entry.text, final: true }
          : entry
      )
    );
    assistantMsgIdRef.current = null;
  }, []);

  const addUserTranscript = useCallback((text: string) => {
    setTranscript((prev) => [...prev, { id: `user-${Date.now()}`, role: "user", text, final: true }]);
  }, []);

  // ---------- OpenAI Realtime (WebRTC) path ----------
  const handleOpenAIEvent = useCallback(
    (msg: any) => {
      switch (msg.type) {
        case "session.created":
          updateStatus("connected");
          setActivity("listening");
          break;

        case "input_audio_buffer.speech_started":
          setActivity("listening");
          break;

        case "input_audio_buffer.speech_stopped":
          speechStoppedAtRef.current = performance.now();
          setActivity("thinking");
          break;

        case "conversation.item.input_audio_transcription.completed": {
          const text = (msg.transcript || "").trim();
          if (text) addUserTranscript(text);
          if (speechStoppedAtRef.current !== null) {
            setMetrics((m) => ({
              ...m,
              sttMs: performance.now() - speechStoppedAtRef.current!,
            }));
          }
          break;
        }

        case "response.created":
          responseCreatedAtRef.current = performance.now();
          firstTextDeltaAtRef.current = null;
          break;

        case "response.audio_transcript.delta":
        case "response.text.delta":
          if (firstTextDeltaAtRef.current === null) {
            firstTextDeltaAtRef.current = performance.now();
            if (responseCreatedAtRef.current !== null) {
              setMetrics((m) => ({
                ...m,
                llmTtftMs: performance.now() - responseCreatedAtRef.current!,
              }));
            }
          }
          appendOrUpdateAssistant(msg.delta || "");
          break;

        case "response.audio.delta":
        case "response.output_audio.delta": {
          setActivity("speaking");
          const now = performance.now();
          if (firstTextDeltaAtRef.current !== null) {
            setMetrics((m) =>
              m.ttsFirstAudioMs === null
                ? { ...m, ttsFirstAudioMs: now - firstTextDeltaAtRef.current! }
                : m
            );
          }
          if (speechStoppedAtRef.current !== null) {
            setMetrics((m) =>
              m.endToEndMs === null ? { ...m, endToEndMs: now - speechStoppedAtRef.current! } : m
            );
          }
          break;
        }

        case "response.audio_transcript.done":
          finalizeAssistant((msg.transcript || "").trim() || undefined);
          break;

        // The agent decided to call a tool (book_appointment / lookup_knowledge_base — see
        // server/routes/agent-routes.ts's test-session route). The Playground doesn't perform
        // the real side effect (you don't want a test conversation creating a real appointment),
        // but it still needs to answer the model's function call or the conversation stalls
        // waiting for a result — so it sends back a clearly-labeled simulated result and lets
        // the agent continue, while surfacing the call itself in the transcript.
        case "response.function_call_arguments.done": {
          const fnName = msg.name || "tool";
          const callId = msg.call_id;
          const label =
            fnName === "book_appointment"
              ? "Agent attempted to book an appointment (simulated — no real appointment was created in the Playground)."
              : fnName === "lookup_knowledge_base"
              ? "Agent searched the knowledge base (simulated — no real lookup was run in the Playground)."
              : `Agent called tool "${fnName}" (simulated in the Playground).`;
          setTranscript((prev) => [...prev, { id: `system-${Date.now()}`, role: "system", text: label, final: true }]);

          const dc = dataChannelRef.current;
          if (dc && dc.readyState === "open" && callId) {
            dc.send(
              JSON.stringify({
                type: "conversation.item.create",
                item: {
                  type: "function_call_output",
                  call_id: callId,
                  output: JSON.stringify({ simulated: true, note: "This is the Voice Playground — no real action was taken." }),
                },
              })
            );
            dc.send(JSON.stringify({ type: "response.create" }));
          }
          break;
        }

        case "response.done":
          setActivity("listening");
          speechStoppedAtRef.current = null;
          responseCreatedAtRef.current = null;
          firstTextDeltaAtRef.current = null;
          setMetrics(EMPTY_METRICS);
          break;

        case "error":
          console.error("[VoicePlayground] OpenAI realtime error:", msg.error);
          break;
      }
    },
    [addUserTranscript, appendOrUpdateAssistant, finalizeAssistant, updateStatus]
  );

  const startOpenAISession = useCallback(
    async (ephemeralKey: string, model: string) => {
      if (sessionAbortedRef.current) return;

      const pc = new RTCPeerConnection();
      peerConnectionRef.current = pc;

      // Detects a dropped/failed connection after the initial handshake (network blip,
      // server-side hangup) — without this, a lost connection just silently stays showing
      // "Connected" forever, the most misleading state a diagnostics tool can show.
      pc.oniceconnectionstatechange = () => {
        if (sessionAbortedRef.current) return;
        if (
          (pc.iceConnectionState === "failed" ||
            pc.iceConnectionState === "disconnected" ||
            pc.iceConnectionState === "closed") &&
          statusRef.current === "connected"
        ) {
          console.warn("[VoicePlayground] WebRTC connection lost:", pc.iceConnectionState);
          setErrorMessage(
            pc.iceConnectionState === "failed"
              ? "The voice connection failed — this is usually a network or firewall problem."
              : "The voice connection dropped unexpectedly."
          );
          // Finalize, don't just relabel: cleanup() has to release the mic and the session end
          // has to be reported, or the server's abandon sweep bills the full elapsed time.
          handleEndRef.current?.();
        }
      };

      const audioEl = document.createElement("audio");
      audioEl.autoplay = true;
      audioElRef.current = audioEl;

      pc.ontrack = (event) => {
        audioEl.srcObject = event.streams[0];
        audioEl.play().catch(() => {});

        const ctx = audioContextRef.current || new (window.AudioContext || (window as any).webkitAudioContext)();
        audioContextRef.current = ctx;
        const analyser = ctx.createAnalyser();
        analyser.fftSize = 256;
        ctx.createMediaStreamSource(event.streams[0]).connect(analyser);
        aiAnalyserRef.current = analyser;
      };

      mediaStreamRef.current!.getTracks().forEach((track) => pc.addTrack(track, mediaStreamRef.current!));

      const micCtx = audioContextRef.current || new (window.AudioContext || (window as any).webkitAudioContext)();
      audioContextRef.current = micCtx;
      const micAnalyser = micCtx.createAnalyser();
      micAnalyser.fftSize = 256;
      micCtx.createMediaStreamSource(mediaStreamRef.current!).connect(micAnalyser);
      micAnalyserRef.current = micAnalyser;

      const dc = pc.createDataChannel("oai-events");
      dataChannelRef.current = dc;
      dc.onmessage = (event) => {
        try {
          handleOpenAIEvent(JSON.parse(event.data));
        } catch {
          // ignore malformed events
        }
      };

      const offer = await pc.createOffer();
      await pc.setLocalDescription(offer);

      await new Promise<void>((resolve) => {
        if (pc.iceGatheringState === "complete") return resolve();
        pc.onicegatheringstatechange = () => {
          if (pc.iceGatheringState === "complete") resolve();
        };
        setTimeout(resolve, 3000);
      });

      if (sessionAbortedRef.current) {
        pc.close();
        return;
      }

      // GA endpoint. The old beta URL (/v1/realtime?model=) now answers 400 with
      // "The Realtime Beta API is no longer supported. Please use /v1/realtime/calls for the GA
      // API." The model is chosen when the ephemeral secret is minted, so it is not a query
      // parameter here any more.
      const sdpResponse = await fetch("https://api.openai.com/v1/realtime/calls", {
        method: "POST",
        headers: {
          Authorization: `Bearer ${ephemeralKey}`,
          "Content-Type": "application/sdp",
        },
        body: pc.localDescription!.sdp,
      });

      if (!sdpResponse.ok) {
        // Surface OpenAI's own words — "Failed to connect" alone sent us hunting the wrong
        // problem when the real answer was a retired endpoint.
        const detail = await sdpResponse.text().catch(() => "");
        let message = `OpenAI Realtime refused the connection (HTTP ${sdpResponse.status}).`;
        try {
          const parsed = JSON.parse(detail);
          if (parsed?.error?.message) message = `OpenAI Realtime: ${parsed.error.message}`;
        } catch {
          if (detail.trim()) message = `OpenAI Realtime: ${detail.trim().slice(0, 200)}`;
        }
        throw new Error(message);
      }

      if (sessionAbortedRef.current) {
        pc.close();
        return;
      }

      const answerSdp = await sdpResponse.text();
      await pc.setRemoteDescription({ type: "answer", sdp: answerSdp });

      runLevelMeter();
    },
    [handleOpenAIEvent, runLevelMeter, updateStatus]
  );

  // ---------- ElevenLabs (WebSocket) path ----------
  const startElevenLabsSession = useCallback(
    async (signedUrl: string) => {
      if (sessionAbortedRef.current) return;

      return new Promise<void>((resolve, reject) => {
        const ws = new WebSocket(signedUrl);
        wsRef.current = ws;

        const ctx = new (window.AudioContext || (window as any).webkitAudioContext)();
        audioContextRef.current = ctx;
        const aiAnalyser = ctx.createAnalyser();
        aiAnalyser.fftSize = 256;
        aiAnalyser.connect(ctx.destination);
        aiAnalyserRef.current = aiAnalyser;

        const SOURCE_SAMPLE_RATE = 16000;
        const targetSampleRate = ctx.sampleRate;
        const playback = elevenLabsPlaybackRef.current;

        function resamplePCM(pcm16: Int16Array, fromRate: number, toRate: number): Float32Array {
          const ratio = fromRate / toRate;
          const newLength = Math.round(pcm16.length / ratio);
          const result = new Float32Array(newLength);
          for (let i = 0; i < newLength; i++) {
            const srcIndex = i * ratio;
            const srcFloor = Math.floor(srcIndex);
            const srcCeil = Math.min(srcFloor + 1, pcm16.length - 1);
            const t = srcIndex - srcFloor;
            result[i] = (pcm16[srcFloor] / 32768) * (1 - t) + (pcm16[srcCeil] / 32768) * t;
          }
          return result;
        }

        function playNextChunk() {
          if (playback.audioQueue.length === 0) {
            playback.isPlaying = false;
            setActivity("listening");
            return;
          }
          playback.isPlaying = true;
          setActivity("speaking");
          const floatData = playback.audioQueue.shift()!;
          const buffer = ctx.createBuffer(1, floatData.length, targetSampleRate);
          buffer.getChannelData(0).set(floatData);
          const source = ctx.createBufferSource();
          source.buffer = buffer;
          source.connect(aiAnalyser);
          const currentTime = ctx.currentTime;
          if (playback.nextStartTime < currentTime) playback.nextStartTime = currentTime;
          source.start(playback.nextStartTime);
          playback.nextStartTime += buffer.duration;
          source.onended = playNextChunk;
        }

        function queueAudioChunk(pcm16: Int16Array) {
          const floatData = resamplePCM(pcm16, SOURCE_SAMPLE_RATE, targetSampleRate);
          playback.audioQueue.push(floatData);
          if (!playback.isPlaying) {
            if (ctx.state === "suspended") ctx.resume().then(playNextChunk);
            else playNextChunk();
          }
        }

        const micSource = ctx.createMediaStreamSource(mediaStreamRef.current!);
        const micAnalyser = ctx.createAnalyser();
        micAnalyser.fftSize = 256;
        micSource.connect(micAnalyser);
        micAnalyserRef.current = micAnalyser;

        function sendAudio(float32: Float32Array) {
          if (!wsRef.current || wsRef.current.readyState !== WebSocket.OPEN) return;
          const inputRate = ctx.sampleRate;
          let downsampled: Float32Array;
          if (inputRate === 16000) {
            downsampled = float32;
          } else {
            const ratio = inputRate / 16000;
            const newLen = Math.floor(float32.length / ratio);
            downsampled = new Float32Array(newLen);
            for (let j = 0; j < newLen; j++) {
              const srcIdx = j * ratio;
              const srcFloor = Math.floor(srcIdx);
              const srcCeil = Math.min(srcFloor + 1, float32.length - 1);
              const t = srcIdx - srcFloor;
              downsampled[j] = float32[srcFloor] * (1 - t) + float32[srcCeil] * t;
            }
          }
          const pcm16 = new Int16Array(downsampled.length);
          for (let i = 0; i < downsampled.length; i++) {
            const s = Math.max(-1, Math.min(1, downsampled[i]));
            pcm16[i] = s < 0 ? Math.round(s * 32768) : Math.round(s * 32767);
          }
          const bytes = new Uint8Array(pcm16.buffer);
          let binary = "";
          for (let k = 0; k < bytes.length; k++) binary += String.fromCharCode(bytes[k]);
          const base64 = btoa(binary);
          ws.send(JSON.stringify({ user_audio_chunk: base64 }));
        }

        const bufferSize = 4096;
        const processor = ctx.createScriptProcessor(bufferSize, 1, 1);
        micSource.connect(processor);
        processor.connect(ctx.destination);
        processor.onaudioprocess = (e) => sendAudio(new Float32Array(e.inputBuffer.getChannelData(0)));
        playback.inputProcessor = processor;

        ws.onopen = () => {
          if (sessionAbortedRef.current) {
            ws.close();
            return;
          }
          ws.send(JSON.stringify({ type: "conversation_initiation_client_data" }));
          updateStatus("connected");
          setActivity("listening");
          resolve();
        };

        ws.onmessage = (event) => {
          try {
            const msg = JSON.parse(event.data);

            if (msg.type === "ping" && msg.ping_event?.event_id) {
              setTimeout(() => {
                if (wsRef.current?.readyState === WebSocket.OPEN) {
                  wsRef.current.send(JSON.stringify({ type: "pong", event_id: msg.ping_event.event_id }));
                }
              }, msg.ping_event.ping_ms || 0);
            }

            if (msg.type === "interruption") {
              playback.audioQueue.length = 0;
              playback.isPlaying = false;
            }

            if (msg.type === "user_transcript" && msg.user_transcription_event?.user_transcript) {
              speechStoppedAtRef.current = speechStoppedAtRef.current ?? performance.now();
              addUserTranscript(msg.user_transcription_event.user_transcript.trim());
              setMetrics((m) => ({
                ...m,
                sttMs: speechStoppedAtRef.current ? performance.now() - speechStoppedAtRef.current : m.sttMs,
              }));
              setActivity("thinking");
              responseCreatedAtRef.current = performance.now();
            }

            if (msg.type === "agent_response" && msg.agent_response_event?.agent_response) {
              finalizeAssistant(msg.agent_response_event.agent_response.trim());
              if (responseCreatedAtRef.current !== null) {
                setMetrics((m) => ({
                  ...m,
                  llmTtftMs: m.llmTtftMs ?? performance.now() - responseCreatedAtRef.current!,
                }));
              }
            }

            let audioB64: string | null = null;
            if (msg.audio_event?.audio_base_64) audioB64 = msg.audio_event.audio_base_64;
            else if (msg.audio?.chunk) audioB64 = msg.audio.chunk;

            if (audioB64) {
              const now = performance.now();
              setMetrics((m) => {
                const next = { ...m };
                if (next.ttsFirstAudioMs === null && responseCreatedAtRef.current !== null) {
                  next.ttsFirstAudioMs = now - responseCreatedAtRef.current;
                }
                if (next.endToEndMs === null && speechStoppedAtRef.current !== null) {
                  next.endToEndMs = now - speechStoppedAtRef.current;
                }
                return next;
              });

              const binaryString = atob(audioB64);
              let bytes = new Uint8Array(binaryString.length);
              for (let i = 0; i < binaryString.length; i++) bytes[i] = binaryString.charCodeAt(i);
              if (bytes.length % 2 !== 0) bytes = bytes.slice(0, bytes.length - 1);
              queueAudioChunk(new Int16Array(bytes.buffer));
            }
          } catch {
            // ignore malformed events
          }
        };

        ws.onerror = () => reject(new Error("ElevenLabs connection failed"));
        ws.onclose = (event) => {
          if (sessionAbortedRef.current) return;
          const explanation = describeSocketClose(event);
          if (explanation) {
            console.warn("[VoicePlayground] ElevenLabs socket closed:", event.code, event.reason);
            setErrorMessage(explanation);
          }
          // Finalize rather than only flipping the label. Without this cleanup() never runs (the
          // mic and AudioContext stay open) and the end is never reported, so the server's
          // abandon sweep bills the full elapsed time — up to the 10-minute cap — for a call that
          // actually died seconds in. Report failed=true when it never reached "connected".
          const wasConnected = statusRef.current === "connected";

          // ElevenLabs died on something retrying it will not fix (quota being the common one).
          // Settle this session at zero, then bring the same agent up on OpenAI Realtime — the
          // server builds that session from the agent's own prompt/voice/tools, so the only
          // thing that changes is which engine speaks.
          if (shouldFallbackToOpenAI(event) && !fallbackAttemptedRef.current) {
            fallbackAttemptedRef.current = true;
            handleEndRef.current?.({ failed: true });
            setErrorMessage(null);
            toast({
              title: "Switching to OpenAI",
              description: "ElevenLabs could not continue this call, so the agent is reconnecting on OpenAI Realtime.",
            });
            // Let handleEnd's cleanup settle before the next session grabs the mic.
            setTimeout(() => handleStartRef.current?.({ forceEngine: "openai" }), 400);
            return;
          }

          handleEndRef.current?.({ failed: !wasConnected });
        };
      });
    },
    [addUserTranscript, finalizeAssistant, updateStatus, toast]
  );

  const handleStart = useCallback(async (opts?: { forceEngine?: "openai" }) => {
    if (!agentId) return;
    const forceEngine = opts?.forceEngine;
    if (!forceEngine) fallbackAttemptedRef.current = false;
    sessionAbortedRef.current = false;
    sessionIdRef.current = null;
    billedSessionIdRef.current = null;
    setErrorMessage(null);
    setTranscript([]);
    setMetrics(EMPTY_METRICS);
    setMaxDurationSeconds(null);
    assistantMsgIdRef.current = null;
    updateStatus("connecting");
    setActivity("idle");

    try {
      const audioConstraints: MediaTrackConstraints = {};
      try {
        const supported = navigator.mediaDevices.getSupportedConstraints();
        if (supported.echoCancellation) audioConstraints.echoCancellation = true;
        if (supported.noiseSuppression) audioConstraints.noiseSuppression = true;
        if (supported.autoGainControl) audioConstraints.autoGainControl = true;
      } catch {
        // use defaults
      }
      const stream = await navigator.mediaDevices.getUserMedia({ audio: audioConstraints });
      if (sessionAbortedRef.current) {
        stream.getTracks().forEach((t) => t.stop());
        return;
      }
      mediaStreamRef.current = stream;

      const res = await apiRequest(
        "POST",
        `/api/agents/${agentId}/test-session/ephemeral-token`,
        forceEngine ? { forceEngine } : {}
      );
      const tokenData = await res.json();
      if (sessionAbortedRef.current) return;

      setEngine(tokenData.engine);
      if (typeof tokenData.sessionId === "string") {
        sessionIdRef.current = tokenData.sessionId;
        billedSessionIdRef.current = null;
      }
      if (typeof tokenData.maxDuration === "number" && tokenData.maxDuration > 0) {
        setMaxDurationSeconds(tokenData.maxDuration);
      }

      if (tokenData.engine === "elevenlabs") {
        await startElevenLabsSession(tokenData.signed_url);
      } else {
        const ephemeralKey = tokenData.client_secret?.value || tokenData.client_secret;
        if (!ephemeralKey || typeof ephemeralKey !== "string") {
          throw new Error("Invalid session token received");
        }
        await startOpenAISession(ephemeralKey, tokenData.model || "gpt-realtime");
      }

      if (sessionAbortedRef.current) return;
      startTimer();
    } catch (err: any) {
      if (sessionAbortedRef.current) return;
      console.error("[VoicePlayground] Failed to start session:", err);
      updateStatus("error");
      const message =
        err?.name === "NotAllowedError" || err?.name === "PermissionDeniedError"
          ? "Microphone permission was denied. Please allow microphone access and try again."
          : err?.message || "Failed to start the conversation. Please try again.";
      setErrorMessage(message);
      toast({ title: "Connection failed", description: message, variant: "destructive" });

      // Tell the server this session never connected so it settles at zero instead of being
      // swept later and billed for the full session cap.
      const failedSessionId = sessionIdRef.current;
      if (failedSessionId && agentId && billedSessionIdRef.current !== failedSessionId) {
        billedSessionIdRef.current = failedSessionId;
        apiRequest("POST", `/api/agents/${agentId}/test-session/end`, {
          sessionId: failedSessionId,
          durationSeconds: 0,
          failed: true,
        }).catch(() => {
          // Best effort — the server's abandon sweep is the backstop either way.
        });
      }

      cleanup();
    }
  }, [agentId, cleanup, startElevenLabsSession, startOpenAISession, startTimer, toast, updateStatus]);

  // ws.onclose is created before handleStart exists in this scope, so the engine switch reaches
  // it through this ref.
  handleStartRef.current = handleStart;

  const handleEnd = useCallback((opts?: { failed?: boolean }) => {
    sessionAbortedRef.current = true;

    // Always report the end once a session has been minted — including when the connection never
    // came up. The server starts the clock at mint and sweeps abandoned sessions at the full
    // ten-minute cap, so staying silent after a failed connection is what would bill someone ten
    // credits for a call that never happened. Reporting failed=true settles it at zero instead.
    const sessionId = sessionIdRef.current;
    const duration = elapsedSecondsRef.current;
    const failed = opts?.failed === true;
    if (sessionId && (failed || duration > 0) && billedSessionIdRef.current !== sessionId && agentId) {
      billedSessionIdRef.current = sessionId;
      apiRequest("POST", `/api/agents/${agentId}/test-session/end`, { sessionId, durationSeconds: duration, failed })
        .then((res) => res.json())
        .then((data: { creditsDeducted?: number }) => {
          queryClient.invalidateQueries({ queryKey: ["/api/auth/me"] });
          if (data.creditsDeducted) {
            toast({
              title: "Test call ended",
              description: `${data.creditsDeducted} credit${data.creditsDeducted === 1 ? "" : "s"} used for this call.`,
            });
          }
        })
        .catch((err) => {
          console.error("[VoicePlayground] Failed to report test session end:", err);
        });
    }

    cleanup();
    updateStatus("ended");
    setActivity("idle");
  }, [agentId, cleanup, updateStatus, toast]);

  // Socket handlers created earlier in the render reach handleEnd through this ref.
  handleEndRef.current = handleEnd;

  // Server-side cap on how long a Playground session may run (see PLAYGROUND_MAX_DURATION_SECONDS
  // in server/routes/agent-routes.ts) — without a client-side backstop too, a forgotten/backgrounded
  // tab could leave a live OpenAI/ElevenLabs session burning API credits indefinitely.
  useEffect(() => {
    if (maxDurationSeconds && status === "connected" && elapsedSeconds >= maxDurationSeconds) {
      toast({
        title: "Session limit reached",
        description: `Voice Playground sessions are capped at ${Math.round(maxDurationSeconds / 60)} minutes.`,
      });
      handleEnd();
    }
  }, [elapsedSeconds, maxDurationSeconds, status, handleEnd, toast]);

  // Warn before an accidental tab close/refresh drops a live test call.
  useEffect(() => {
    const handler = (e: BeforeUnloadEvent) => {
      if (statusRef.current === "connected" || statusRef.current === "connecting") {
        e.preventDefault();
        e.returnValue = "";
      }
    };
    window.addEventListener("beforeunload", handler);
    return () => window.removeEventListener("beforeunload", handler);
  }, []);

  const toggleMute = useCallback(() => {
    if (!mediaStreamRef.current) return;
    const nextMuted = !isMuted;
    mediaStreamRef.current.getAudioTracks().forEach((track) => (track.enabled = !nextMuted));
    setIsMuted(nextMuted);
  }, [isMuted]);

  if (agentLoading) {
    return <LoadingState />;
  }

  if (!agent) {
    return (
      <div className="space-y-6">
        {/* Navigation row */}
        <div className="flex items-center justify-between">
          <Button
            variant="ghost"
            onClick={() => setLocation("/app/agents")}
            className="-ml-2"
            data-testid="button-back"
          >
            <ArrowLeft className="h-4 w-4 mr-2" />
            Back to Agents
          </Button>
        </div>
        <PageHeader title="Voice Playground" description="Agent not found" icon={Bot} />
      </div>
    );
  }

  const isActive = status === "connected";
  const isConnecting = status === "connecting";

  const statusBadge = () => {
    switch (status) {
      case "connected":
        return (
          <Badge className="bg-emerald-500/10 text-emerald-600 dark:text-emerald-400 border-emerald-500/30 gap-1.5">
            <Radio className="h-3 w-3" /> Connected
          </Badge>
        );
      case "connecting":
        return (
          <Badge variant="outline" className="gap-1.5">
            <Loader2 className="h-3 w-3 animate-spin" /> Connecting
          </Badge>
        );
      case "error":
        return (
          <Badge variant="destructive" className="gap-1.5">
            <AlertCircle className="h-3 w-3" /> Connection error
          </Badge>
        );
      case "ended":
        return (
          <Badge variant="outline" className="gap-1.5 text-muted-foreground">
            <Radio className="h-3 w-3 opacity-50" /> Ended
          </Badge>
        );
      default:
        return (
          <Badge variant="outline" className="gap-1.5 text-muted-foreground">
            <Radio className="h-3 w-3 opacity-50" /> Idle
          </Badge>
        );
    }
  };

  const activityLabel: Record<AgentActivity, string> = {
    idle: "Idle",
    listening: "Listening",
    thinking: "Thinking",
    speaking: "Speaking",
  };

  return (
    <div className="space-y-6">
      {/* Navigation row */}
      <div className="flex items-center justify-between">
        <Button
          variant="ghost"
          onClick={() => setLocation("/app/agents")}
          className="-ml-2"
          data-testid="button-back"
        >
          <ArrowLeft className="h-4 w-4 mr-2" />
          Back to Agents
        </Button>
      </div>

      <PageHeader
        title="Voice Playground"
        description={`Test ${agent.name} live in your browser`}
        icon={Mic}
      />

      <div className="grid grid-cols-1 lg:grid-cols-[1fr_320px] gap-6">
        {/* Main conversation panel */}
        <Card className="p-6 flex flex-col gap-6">
          <div className="flex items-center justify-between flex-wrap gap-3">
            <div className="flex items-center gap-3">
              <div className="h-11 w-11 rounded-xl bg-primary/10 text-primary flex items-center justify-center">
                <Bot className="h-5 w-5" />
              </div>
              <div>
                <div className="flex items-center gap-2">
                  <p className="font-semibold" data-testid="text-agent-name">{agent.name}</p>
                  <Badge variant="outline" className="text-[10px] px-1.5 py-0 h-4 capitalize" data-testid="badge-agent-type">
                    {agent.type}
                  </Badge>
                </div>
                <p className="text-xs text-muted-foreground">{activityLabel[activity]}</p>
              </div>
            </div>
            <div className="flex items-center gap-3">
              {statusBadge()}
              <div className="flex items-center gap-1.5 text-sm text-muted-foreground" data-testid="text-session-timer">
                <Timer className="h-4 w-4" />
                {formatDuration(elapsedSeconds)}
              </div>
            </div>
          </div>

          {/* Audio activity indicator */}
          <div className="rounded-xl border border-border bg-muted/30 p-6 flex items-center justify-center gap-8">
            <div className="flex flex-col items-center gap-2">
              <div
                className="h-16 w-16 rounded-full bg-primary/10 flex items-center justify-center transition-transform"
                style={{ transform: `scale(${1 + micLevel * 0.35})` }}
              >
                <Mic className={`h-6 w-6 ${isMuted ? "text-muted-foreground" : "text-primary"}`} />
              </div>
              <span className="text-xs text-muted-foreground">You</span>
            </div>
            <div className="flex flex-col items-center gap-2">
              <div
                className="h-16 w-16 rounded-full bg-violet-500/10 flex items-center justify-center transition-transform"
                style={{ transform: `scale(${1 + aiLevel * 0.35})` }}
              >
                <Bot className="h-6 w-6 text-violet-500" />
              </div>
              <span className="text-xs text-muted-foreground">{agent.name}</span>
            </div>
          </div>

          {errorMessage && (
            <div className="rounded-lg border border-destructive/30 bg-destructive/10 text-destructive text-sm px-4 py-3 flex items-start gap-2" data-testid="text-error-message">
              <AlertCircle className="h-4 w-4 mt-0.5 flex-shrink-0" />
              <span>{errorMessage}</span>
            </div>
          )}

          {!errorMessage && hasNoCredits && !isActive && !isConnecting && (
            <div className="rounded-lg border border-warning/30 bg-warning/10 text-warning text-sm px-4 py-3 flex items-start gap-2" data-testid="text-no-credits">
              <AlertCircle className="h-4 w-4 mt-0.5 flex-shrink-0" />
              <span>You're out of credits. Test calls use real credits, same as a live call — add credits to try this agent.</span>
            </div>
          )}

          {/* Controls */}
          <div className="flex items-center justify-center gap-3">
            {!isActive && !isConnecting ? (
              <Button
                size="lg"
                onClick={() => handleStart()}
                disabled={hasNoCredits}
                className="gap-2"
                data-testid="button-start-conversation"
              >
                <Phone className="h-4 w-4" />
                Start Conversation
              </Button>
            ) : (
              <>
                <Button
                  size="icon"
                  variant="outline"
                  onClick={toggleMute}
                  disabled={!isActive}
                  aria-label={isMuted ? "Unmute microphone" : "Mute microphone"}
                  data-testid="button-toggle-mic"
                >
                  {isMuted ? <MicOff className="h-4 w-4" /> : <Mic className="h-4 w-4" />}
                </Button>
                <Button
                  size="lg"
                  variant="destructive"
                  onClick={() => handleEnd()}
                  className="gap-2"
                  data-testid="button-end-conversation"
                >
                  {isConnecting ? <Loader2 className="h-4 w-4 animate-spin" /> : <PhoneOff className="h-4 w-4" />}
                  {isConnecting ? "Connecting…" : "End Conversation"}
                </Button>
              </>
            )}
          </div>

          {/* Live transcript */}
          <div className="flex-1 min-h-[280px] rounded-xl border border-border bg-background/50 p-4 overflow-y-auto space-y-3" data-testid="container-transcript">
            {transcript.length === 0 ? (
              <div className="h-full flex items-center justify-center text-sm text-muted-foreground">
                Transcript will appear here once the conversation starts.
              </div>
            ) : (
              transcript.map((entry) =>
                entry.role === "system" ? (
                  <div key={entry.id} className="flex justify-center" data-testid="transcript-entry-system">
                    <span className="text-[11px] text-muted-foreground bg-muted/60 rounded-full px-3 py-1 text-center">
                      {entry.text}
                    </span>
                  </div>
                ) : (
                  <div
                    key={entry.id}
                    className={`flex gap-2.5 ${entry.role === "user" ? "flex-row-reverse" : ""}`}
                    data-testid={`transcript-entry-${entry.role}`}
                  >
                    <div
                      className={`h-7 w-7 rounded-full flex items-center justify-center flex-shrink-0 ${
                        entry.role === "user" ? "bg-primary/10 text-primary" : "bg-violet-500/10 text-violet-500"
                      }`}
                    >
                      {entry.role === "user" ? <User className="h-3.5 w-3.5" /> : <Bot className="h-3.5 w-3.5" />}
                    </div>
                    <div
                      className={`max-w-[75%] rounded-2xl px-3.5 py-2 text-sm ${
                        entry.role === "user"
                          ? "bg-primary text-primary-foreground rounded-tr-sm"
                          : "bg-muted text-foreground rounded-tl-sm"
                      } ${!entry.final ? "opacity-70" : ""}`}
                    >
                      {entry.text || (entry.role === "assistant" ? "…" : "")}
                    </div>
                  </div>
                )
              )
            )}
          </div>
        </Card>

        {/* Sidebar: connection + latency metrics */}
        <div className="space-y-6">
          <Card className="p-5 space-y-3">
            <h3 className="text-sm font-semibold flex items-center gap-2">
              <Radio className="h-4 w-4 text-muted-foreground" />
              Connection
            </h3>
            <div className="space-y-2 text-sm">
              <div className="flex items-center justify-between">
                <span className="text-muted-foreground">Status</span>
                {statusBadge()}
              </div>
              <div className="flex items-center justify-between">
                <span className="text-muted-foreground">Engine</span>
                <span className="capitalize" data-testid="text-engine">{engine || "—"}</span>
              </div>
              <div className="flex items-center justify-between">
                <span className="text-muted-foreground">Session time</span>
                <span data-testid="text-elapsed">{formatDuration(elapsedSeconds)}</span>
              </div>
            </div>
          </Card>

          <Card className="p-5 space-y-3">
            <h3 className="text-sm font-semibold flex items-center gap-2">
              <Activity className="h-4 w-4 text-muted-foreground" />
              Latency (last turn)
            </h3>
            <div className="space-y-2 text-sm">
              <div className="flex items-center justify-between">
                <span className="text-muted-foreground">STT finalization</span>
                <span data-testid="text-metric-stt">{formatMs(metrics.sttMs)}</span>
              </div>
              <div className="flex items-center justify-between">
                <span className="text-muted-foreground">LLM time-to-first-token</span>
                <span data-testid="text-metric-llm">{formatMs(metrics.llmTtftMs)}</span>
              </div>
              <div className="flex items-center justify-between">
                <span className="text-muted-foreground">TTS first audio</span>
                <span data-testid="text-metric-tts">{formatMs(metrics.ttsFirstAudioMs)}</span>
              </div>
              <div className="h-px bg-border my-1" />
              <div className="flex items-center justify-between font-medium">
                <span>End-to-end (speech → audio)</span>
                <span
                  className={
                    metrics.endToEndMs !== null && metrics.endToEndMs > 1000
                      ? "text-amber-500"
                      : "text-emerald-500"
                  }
                  data-testid="text-metric-e2e"
                >
                  {formatMs(metrics.endToEndMs)}
                </span>
              </div>
            </div>
            <p className="text-xs text-muted-foreground pt-1">
              Measured from realtime API event timestamps for the most recent conversational turn.
            </p>
          </Card>
        </div>
      </div>
    </div>
  );
}
