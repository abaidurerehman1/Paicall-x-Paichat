import { useState, useRef, useCallback, useEffect } from "react";

interface UseVoiceChatOptions {
  enabled?: boolean;
  onTranscript: (text: string) => void;
  language?: string;
  /** When true, fill interim text via onInterim instead of only final */
  onInterim?: (text: string) => void;
}

function cleanForSpeech(text: string) {
  return text
    .replace(/!\[[^\]]*\]\([^)]+\)/g, "")
    .replace(/```[\s\S]*?```/g, " code block ")
    .replace(/\*\*([^*]+)\*\*/g, "$1")
    .replace(/\*([^*]+)\*/g, "$1")
    .replace(/\[([^\]]+)\]\([^)]+\)/g, "$1")
    .replace(/#{1,6}\s/g, "")
    .replace(/[*_~`#>|]/g, "")
    .replace(/\n+/g, ". ")
    .replace(/\s+/g, " ")
    .trim();
}

function chunkText(text: string, maxLen = 180) {
  const sentences = text.split(/(?<=[.!?])\s+/);
  const chunks: string[] = [];
  let current = "";
  for (const s of sentences) {
    if ((current + " " + s).trim().length > maxLen && current) {
      chunks.push(current.trim());
      current = s;
    } else {
      current = (current + " " + s).trim();
    }
  }
  if (current.trim()) chunks.push(current.trim());
  return chunks.length ? chunks : [text];
}

export const useVoiceChat = ({
  enabled = true,
  onTranscript,
  language = "en-US",
  onInterim,
}: UseVoiceChatOptions) => {
  const [isListening, setIsListening] = useState(false);
  const [isSpeaking, setIsSpeaking] = useState(false);
  const [voiceSupported, setVoiceSupported] = useState(false);
  const [micError, setMicError] = useState<string | null>(null);
  const recognitionRef = useRef<any>(null);
  const synthRef = useRef<SpeechSynthesis | null>(null);
  const speakingRef = useRef(false);
  const onTranscriptRef = useRef(onTranscript);
  const onInterimRef = useRef(onInterim);

  useEffect(() => {
    onTranscriptRef.current = onTranscript;
    onInterimRef.current = onInterim;
  }, [onTranscript, onInterim]);

  useEffect(() => {
    if (typeof window === "undefined") return;
    const SpeechRecognition =
      (window as any).SpeechRecognition || (window as any).webkitSpeechRecognition;
    const synth = window.speechSynthesis || null;
    synthRef.current = synth;
    setVoiceSupported(Boolean(SpeechRecognition && synth));

    // Chrome: voices load async
    const warmVoices = () => {
      try {
        synth?.getVoices();
      } catch {
        /* ignore */
      }
    };
    warmVoices();
    synth?.addEventListener?.("voiceschanged", warmVoices);

    return () => {
      try {
        recognitionRef.current?.abort?.();
      } catch {
        /* ignore */
      }
      synth?.cancel();
      synth?.removeEventListener?.("voiceschanged", warmVoices);
    };
  }, []);

  const stopListening = useCallback(() => {
    try {
      recognitionRef.current?.stop?.();
    } catch {
      /* ignore */
    }
    setIsListening(false);
  }, []);

  const startListening = useCallback(() => {
    if (!enabled) return;
    const SpeechRecognition =
      (window as any).SpeechRecognition || (window as any).webkitSpeechRecognition;
    if (!SpeechRecognition) {
      setMicError("Speech recognition is not supported in this browser.");
      return;
    }

    synthRef.current?.cancel();
    speakingRef.current = false;
    setIsSpeaking(false);
    setMicError(null);

    try {
      recognitionRef.current?.abort?.();
    } catch {
      /* ignore */
    }

    const recognition = new SpeechRecognition();
    recognition.lang = language;
    recognition.interimResults = true;
    recognition.continuous = false;
    recognition.maxAlternatives = 1;

    recognition.onresult = (event: any) => {
      let interim = "";
      let finalText = "";
      for (let i = event.resultIndex; i < event.results.length; i++) {
        const piece = event.results[i][0].transcript;
        if (event.results[i].isFinal) finalText += piece;
        else interim += piece;
      }
      if (interim && onInterimRef.current) onInterimRef.current(interim);
      if (finalText.trim()) {
        onTranscriptRef.current(finalText.trim());
        setIsListening(false);
      }
    };

    recognition.onstart = () => setIsListening(true);
    recognition.onend = () => setIsListening(false);
    recognition.onerror = (event: any) => {
      setIsListening(false);
      const err = event?.error || "error";
      if (err === "not-allowed" || err === "service-not-allowed") {
        setMicError("Microphone permission denied. Allow mic access in the browser.");
        setVoiceSupported(false);
      } else if (err !== "aborted" && err !== "no-speech") {
        setMicError(`Voice error: ${err}`);
      }
    };

    recognitionRef.current = recognition;
    try {
      recognition.start();
    } catch (e: any) {
      setMicError(e?.message || "Could not start microphone");
      setIsListening(false);
    }
  }, [enabled, language]);

  const toggleListening = useCallback(() => {
    if (isListening) stopListening();
    else startListening();
  }, [isListening, startListening, stopListening]);

  const stopSpeaking = useCallback(() => {
    speakingRef.current = false;
    synthRef.current?.cancel();
    setIsSpeaking(false);
  }, []);

  const speak = useCallback(
    (text: string) => {
      if (!enabled || !synthRef.current) return;
      const clean = cleanForSpeech(text);
      if (!clean) return;

      synthRef.current.cancel();
      speakingRef.current = true;
      setIsSpeaking(true);

      const chunks = chunkText(clean);
      let i = 0;

      const speakNext = () => {
        if (!speakingRef.current || !synthRef.current) {
          setIsSpeaking(false);
          return;
        }
        if (i >= chunks.length) {
          speakingRef.current = false;
          setIsSpeaking(false);
          return;
        }
        const utterance = new SpeechSynthesisUtterance(chunks[i]);
        utterance.lang = language;
        utterance.rate = 1.05;
        utterance.pitch = 1;
        const voices = synthRef.current.getVoices?.() || [];
        const preferred =
          voices.find((v) => v.lang?.startsWith(language.slice(0, 2)) && /neural|google|premium/i.test(v.name)) ||
          voices.find((v) => v.lang?.startsWith(language.slice(0, 2))) ||
          voices[0];
        if (preferred) utterance.voice = preferred;
        utterance.onend = () => {
          i += 1;
          speakNext();
        };
        utterance.onerror = () => {
          speakingRef.current = false;
          setIsSpeaking(false);
        };
        try {
          synthRef.current.speak(utterance);
        } catch {
          speakingRef.current = false;
          setIsSpeaking(false);
        }
      };

      // Chrome sometimes needs a tick after cancel
      setTimeout(speakNext, 40);
    },
    [enabled, language],
  );

  return {
    isListening,
    isSpeaking,
    voiceSupported,
    micError,
    startListening,
    stopListening,
    toggleListening,
    speak,
    stopSpeaking,
  };
};
