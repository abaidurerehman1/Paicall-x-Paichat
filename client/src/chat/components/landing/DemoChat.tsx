import { useEffect, useLayoutEffect, useRef, useState } from "react";
import { Send, Volume2, Mic } from "lucide-react";
import { gsap } from "@/chat/lib/gsap";
import { prefersReducedMotion } from "@/chat/lib/landing-motion";

const PAICHAT_ICON = "/chat-assets/logo.png";
const PERSON_ICON = "/chat-assets/icons/hero/person.svg";

const CHAR_MS = 18;
const PAUSE_BETWEEN_MS = 380;

const WELCOME =
  "Hi! 👋 Welcome to the store. I'm your AI shopping assistant. I can help you find products, answer questions, and even take your order. Try asking me something!";

const presetResponses: Record<string, string> = {
  "Show me your best sellers":
    "🔥 Here are our top 3 best sellers!\n\n1. **Pro Wireless Earbuds** — $79.99 (⭐ 4.8)\n2. **Smart Watch Ultra** — $199.99 (⭐ 4.9)\n3. **Noise Cancel Headphones** — $149.99 (⭐ 4.7)\n\nWould you like details on any of these? I can also help you find the perfect match!",
  "Do you have a return policy?":
    "Absolutely! We offer a **30-day hassle-free return policy** on all products. Simply reach out and we'll process your return within 24 hours. Your satisfaction is our top priority! 🎉",
  "I want to buy the earbuds":
    "Great choice! The **Pro Wireless Earbuds** are amazing — 40hr battery, noise cancellation, and IPX7 waterproof.\n\n✅ **Price: $79.99** (Free shipping today!)\n\nTo complete your order, could you share your **name and email**? I'll set everything up for you!",
};

const suggestions = Object.keys(presetResponses);

type ChatMsg = { role: "user" | "bot"; text: string };

const renderText = (text: string) =>
  text.split(/(\*\*[^*]+\*\*)/).map((part, j) =>
    part.startsWith("**") && part.endsWith("**") ? (
      <strong key={j}>{part.slice(2, -2)}</strong>
    ) : (
      part
    ),
  );

function MessageRow({
  role,
  text,
  cursor,
}: {
  role: "user" | "bot";
  text: string;
  cursor?: boolean;
}) {
  const isUser = role === "user";
  return (
    <div className={`flex gap-2.5 items-end ${isUser ? "justify-end" : "justify-start"}`}>
      {!isUser && (
        <img
          src={PAICHAT_ICON}
          alt="PaiChat"
          className="h-7 w-7 shrink-0 rounded-full object-cover border border-[#E4DFF8] bg-black shadow-sm"
        />
      )}
      <div
        className={`max-w-[80%] sm:max-w-[75%] rounded-2xl px-4 py-2.5 text-sm leading-relaxed whitespace-pre-line font-hero-body min-h-[2.5rem] ${
          isUser
            ? "bg-[#595EE5] text-white rounded-br-md"
            : "bg-[#F2F0FF] text-[#141C25] rounded-bl-md border border-[#EAE7FE]"
        }`}
      >
        {renderText(text)}
        {cursor && (
          <span
            className={`ml-0.5 inline-block h-[0.95em] w-[2px] translate-y-[0.12em] align-middle animate-pulse ${
              isUser ? "bg-white/90" : "bg-[#595EE5]"
            }`}
            aria-hidden
          />
        )}
      </div>
      {isUser && (
        <img
          src={PERSON_ICON}
          alt="Customer"
          className="h-7 w-7 shrink-0 rounded-full object-cover border border-[#E4DFF8] bg-[#EEF0FF] p-1 shadow-sm"
        />
      )}
    </div>
  );
}

const DemoChat = () => {
  const sectionRef = useRef<HTMLElement>(null);
  const chatBoxRef = useRef<HTMLDivElement>(null);
  const timersRef = useRef<number[]>([]);
  const runIdRef = useRef(0);

  const [completed, setCompleted] = useState<ChatMsg[]>([]);
  const [active, setActive] = useState<{ role: "user" | "bot"; typed: string } | null>(null);
  const [busy, setBusy] = useState(false);
  const reduced = prefersReducedMotion();

  const clearTimers = () => {
    timersRef.current.forEach((id) => window.clearTimeout(id));
    timersRef.current = [];
  };

  const schedule = (fn: () => void, ms: number) => {
    const id = window.setTimeout(fn, ms);
    timersRef.current.push(id);
    return id;
  };

  const typeSequence = (queue: ChatMsg[], runId: number) => {
    let qi = 0;

    const typeOne = () => {
      if (runId !== runIdRef.current) return;
      if (qi >= queue.length) {
        setActive(null);
        setBusy(false);
        return;
      }

      const msg = queue[qi];

      // User messages appear instantly; only agent replies type letter-by-letter.
      if (msg.role === "user") {
        setCompleted((prev) => [...prev, msg]);
        setActive(null);
        qi += 1;
        schedule(typeOne, 160);
        return;
      }

      setActive({ role: msg.role, typed: "" });
      let i = 0;

      const tick = () => {
        if (runId !== runIdRef.current) return;
        i += 1;
        setActive({ role: msg.role, typed: msg.text.slice(0, i) });
        if (i < msg.text.length) {
          schedule(tick, CHAR_MS);
        } else {
          setCompleted((prev) => [...prev, msg]);
          setActive(null);
          qi += 1;
          schedule(typeOne, PAUSE_BETWEEN_MS);
        }
      };

      schedule(tick, CHAR_MS);
    };

    typeOne();
  };

  useEffect(() => {
    clearTimers();
    const runId = ++runIdRef.current;

    if (reduced) {
      setCompleted([{ role: "bot", text: WELCOME }]);
      setActive(null);
      setBusy(false);
      return;
    }

    setCompleted([]);
    setBusy(true);
    schedule(() => typeSequence([{ role: "bot", text: WELCOME }], runId), 400);

    return () => {
      runIdRef.current += 1;
      clearTimers();
    };
    // Welcome typing once on mount / reduced-motion change only
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [reduced]);

  useLayoutEffect(() => {
    const ctx = gsap.context(() => {
      if (prefersReducedMotion()) return;

      gsap.fromTo(
        "[data-demo-heading] > *",
        { opacity: 0, y: 12 },
        {
          opacity: 1,
          y: 0,
          duration: 0.7,
          stagger: 0.1,
          ease: "power3.out",
          immediateRender: false,
          scrollTrigger: {
            trigger: sectionRef.current,
            start: "top 80%",
            toggleActions: "play none none none",
            once: true,
          },
        },
      );

      gsap.fromTo(
        "[data-demo-panel]",
        { opacity: 0, y: 18 },
        {
          opacity: 1,
          y: 0,
          duration: 0.75,
          ease: "power3.out",
          immediateRender: false,
          scrollTrigger: {
            trigger: "[data-demo-panel]",
            start: "top 85%",
            toggleActions: "play none none none",
            once: true,
          },
        },
      );
    }, sectionRef);

    return () => ctx.revert();
  }, []);

  useEffect(() => {
    const box = chatBoxRef.current;
    if (!box) return;
    box.scrollTop = box.scrollHeight;
  }, [completed, active]);

  const handleSend = (text: string) => {
    if (busy) return;

    const response =
      presetResponses[text] ||
      "That's a great question! In a real deployment, I'd search through your product catalog and knowledge base to find the perfect answer.";

    if (reduced) {
      setCompleted((prev) => [
        ...prev,
        { role: "user", text },
        { role: "bot", text: response },
      ]);
      return;
    }

    clearTimers();
    const runId = ++runIdRef.current;
    setBusy(true);
    setActive(null);
    typeSequence(
      [
        { role: "user", text },
        { role: "bot", text: response },
      ],
      runId,
    );
  };

  return (
    <section
      id="demo"
      ref={sectionRef}
      className="relative overflow-hidden pt-8 sm:pt-12 pb-14 sm:pb-20 scroll-mt-20"
    >
      <div className="container relative px-4 sm:px-6">
        <div data-demo-heading className="mx-auto mb-10 sm:mb-12 max-w-3xl text-center">
          <p className="mb-4 font-hero-body text-sm font-semibold tracking-wide text-[#595EE5]">
            Live Demo
          </p>
          <h2 className="font-hero-display text-3xl sm:text-4xl md:text-5xl font-semibold tracking-[-0.03em] text-[#141C25] leading-[1.15]">
            See your AI sales agent{" "}
            <span className="text-[#595EE5]">in action</span>
          </h2>
          <p className="mx-auto mt-5 max-w-2xl font-hero-body text-base sm:text-lg leading-relaxed text-[#141C25]/55">
            This is exactly what your customers will experience. Try clicking a question below.
          </p>
        </div>

        <div data-demo-panel className="mx-auto max-w-2xl">
          <div className="overflow-hidden rounded-2xl border border-[#E0DCF2] bg-white/80 shadow-[0_24px_60px_-28px_rgba(89,94,229,0.28)] backdrop-blur-sm">
            <div className="flex items-center gap-3 border-b border-[#EAE7FE] px-4 sm:px-5 py-4">
              <img
                src={PAICHAT_ICON}
                alt="PaiChat"
                className="h-9 w-9 shrink-0 rounded-full object-cover border border-[#E4DFF8] bg-black shadow-sm"
              />
              <div className="flex-1 min-w-0">
                <p className="font-hero-display text-sm font-semibold text-[#141C25]">
                  Store AI Assistant
                </p>
                <p className="text-xs text-[#22A06B] flex items-center gap-1.5">
                  <span className="h-1.5 w-1.5 rounded-full bg-[#22A06B]" />
                  Online
                </p>
              </div>
              <button
                type="button"
                className="h-8 w-8 rounded-full bg-[#F2F0FF] flex items-center justify-center border border-[#E0DCF2]"
                aria-label="Speaker"
              >
                <Volume2 className="h-4 w-4 text-[#595EE5]/80" />
              </button>
            </div>

            <div
              ref={chatBoxRef}
              className="p-4 sm:p-5 space-y-4 min-h-[260px] max-h-[380px] overflow-y-auto"
            >
              {completed.map((msg, i) => (
                <MessageRow key={`done-${i}`} role={msg.role} text={msg.text} />
              ))}
              {active && (
                <MessageRow role={active.role} text={active.typed} cursor />
              )}
            </div>

            <div className="px-4 sm:px-5 pb-3 flex flex-wrap gap-2">
              {suggestions.map((s) => (
                <button
                  key={s}
                  type="button"
                  onClick={() => handleSend(s)}
                  disabled={busy}
                  className="text-xs font-medium px-3 py-1.5 rounded-full border border-[#C5C2F7] text-[#595EE5] bg-[#595EE5]/5 hover:bg-[#595EE5]/12 hover:border-[#595EE5]/40 transition-all duration-200 disabled:opacity-45 disabled:pointer-events-none"
                >
                  {s}
                </button>
              ))}
            </div>

            <div className="border-t border-[#EAE7FE] px-4 sm:px-5 py-3 flex items-center gap-2.5">
              <button
                type="button"
                className="flex h-8 w-8 shrink-0 items-center justify-center rounded-full bg-[#F2F0FF] border border-[#E0DCF2]"
                aria-label="Voice input"
              >
                <Mic className="h-4 w-4 text-[#595EE5]/80" />
              </button>
              <input
                type="text"
                placeholder="Ask about products, pricing, shipping..."
                className="flex-1 bg-transparent text-sm font-hero-body text-[#141C25] placeholder:text-[#141C25]/35 outline-none"
                readOnly
              />
              <button
                type="button"
                className="flex h-8 w-8 items-center justify-center rounded-full bg-[#595EE5] opacity-50"
                aria-label="Send"
                disabled
              >
                <Send className="h-4 w-4 text-white" />
              </button>
            </div>
          </div>
        </div>
      </div>
    </section>
  );
};

export default DemoChat;
