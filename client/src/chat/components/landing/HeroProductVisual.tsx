import { useEffect, useLayoutEffect, useRef, useState } from "react";
import { gsap } from "@/chat/lib/gsap";
import { prefersReducedMotion } from "@/chat/lib/landing-motion";

const messages = [
  { role: "user" as const, text: "Do you have this jacket in navy, size M?" },
  {
    role: "agent" as const,
    text: "Yes — navy Medium is in stock. I can reserve it and share free express shipping options.",
  },
  { role: "user" as const, text: "Perfect. Add it and apply any active offer." },
  {
    role: "agent" as const,
    text: "Done. 12% launch discount applied. Ready to checkout whenever you are.",
  },
];

const CHAR_MS = 22;
const PAUSE_BETWEEN_MS = 420;

const PAICHAT_ICON = "/chat-assets/logo.png";
const PERSON_ICON = "/chat-assets/icons/hero/person.svg";

function AgentRow({
  text,
  cursor,
}: {
  text: string;
  cursor?: boolean;
}) {
  return (
    <div className="flex items-end gap-2 justify-start">
      <img
        src={PAICHAT_ICON}
        alt="PaiChat"
        className="h-7 w-7 sm:h-8 sm:w-8 shrink-0 rounded-full object-cover border border-[#E4DFF8] bg-black shadow-sm"
      />
      <p className="max-w-[82%] sm:max-w-[72%] rounded-2xl rounded-bl-md border border-[#E4DFF8] bg-[#F0EDFF] px-4 py-3 text-sm sm:text-[15px] leading-relaxed text-[#141C25] min-h-[2.75rem]">
        {text}
        {cursor && (
          <span
            className="ml-0.5 inline-block h-[0.95em] w-[2px] translate-y-[0.12em] bg-[#595EE5] align-middle animate-pulse"
            aria-hidden
          />
        )}
      </p>
    </div>
  );
}

function UserRow({ text, cursor }: { text: string; cursor?: boolean }) {
  return (
    <div className="flex items-end gap-2 justify-end">
      <p className="max-w-[82%] sm:max-w-[72%] rounded-2xl rounded-br-md bg-[#595EE5] px-4 py-3 text-sm sm:text-[15px] leading-relaxed text-white min-h-[2.75rem]">
        {text}
        {cursor && (
          <span
            className="ml-0.5 inline-block h-[0.95em] w-[2px] translate-y-[0.12em] bg-white/90 align-middle animate-pulse"
            aria-hidden
          />
        )}
      </p>
      <img
        src={PERSON_ICON}
        alt="Customer"
        className="h-7 w-7 sm:h-8 sm:w-8 shrink-0 rounded-full object-cover border border-[#E4DFF8] bg-[#EEF0FF] p-1 shadow-sm"
      />
    </div>
  );
}

const HeroProductVisual = () => {
  const rootRef = useRef<HTMLDivElement>(null);
  const chatBoxRef = useRef<HTMLDivElement>(null);
  const [msgIndex, setMsgIndex] = useState(0);
  const [typed, setTyped] = useState("");
  const [done, setDone] = useState(false);
  const reduced = prefersReducedMotion();

  useEffect(() => {
    if (reduced) {
      setMsgIndex(messages.length);
      setTyped("");
      setDone(true);
      return;
    }

    let cancelled = false;
    let timer: number | undefined;

    setMsgIndex(0);
    setTyped("");
    setDone(false);

    const typeMessage = (index: number) => {
      if (cancelled) return;
      if (index >= messages.length) {
        setDone(true);
        return;
      }

      setMsgIndex(index);
      setTyped("");
      const full = messages[index].text;
      let i = 0;

      const tick = () => {
        if (cancelled) return;
        i += 1;
        setTyped(full.slice(0, i));
        if (i < full.length) {
          timer = window.setTimeout(tick, CHAR_MS);
        } else {
          timer = window.setTimeout(() => typeMessage(index + 1), PAUSE_BETWEEN_MS);
        }
      };

      timer = window.setTimeout(tick, CHAR_MS);
    };

    timer = window.setTimeout(() => typeMessage(0), 500);

    return () => {
      cancelled = true;
      if (timer) window.clearTimeout(timer);
    };
  }, [reduced]);

  useLayoutEffect(() => {
    const ctx = gsap.context(() => {
      if (reduced) return;
      gsap.from("[data-hero-panel]", {
        opacity: 0,
        y: 28,
        duration: 0.9,
        ease: "power3.out",
        delay: 0.35,
      });
    }, rootRef);

    return () => ctx.revert();
  }, [reduced]);

  useEffect(() => {
    const box = chatBoxRef.current;
    if (!box) return;
    box.scrollTop = box.scrollHeight;
  }, [typed, msgIndex]);

  const completed = reduced || done ? messages : messages.slice(0, msgIndex);
  const active = !reduced && !done && msgIndex < messages.length ? messages[msgIndex] : null;

  return (
    <div ref={rootRef} className="relative w-full px-4 sm:px-6 pb-10 sm:pb-14">
      <div
        data-hero-panel
        className="relative mx-auto w-full max-w-3xl overflow-hidden rounded-t-2xl border border-[#D4CFF0] border-b-0 bg-white shadow-[0_-12px_48px_-16px_rgba(89,94,229,0.22),0_20px_40px_-24px_rgba(20,28,37,0.18)]"
      >
        <div className="flex items-center gap-3 border-b border-[#EAE7FE] bg-[#FBFAFF] px-5 py-4 sm:px-6">
          <img
            src={PAICHAT_ICON}
            alt="PaiChat"
            className="h-8 w-8 rounded-full object-cover border border-[#E4DFF8] bg-black shadow-sm"
          />
          <div className="min-w-0 flex-1">
            <p className="font-hero-display text-[15px] font-semibold tracking-tight text-[#141C25]">
              Store Assistant
            </p>
            <p className="text-xs font-medium text-[#595EE5]">Live · trained on your catalog</p>
          </div>
          <span className="relative flex h-2.5 w-2.5 shrink-0" aria-hidden>
            <span className="absolute inset-0 rounded-full bg-[#595EE5]/40 animate-ping" />
            <span className="relative h-2.5 w-2.5 rounded-full bg-[#595EE5]" />
          </span>
        </div>

        <div
          ref={chatBoxRef}
          className="grid min-h-[280px] max-h-[360px] sm:min-h-[320px] sm:max-h-[400px] content-start gap-4 px-5 py-6 sm:px-6 sm:py-7 bg-white overflow-y-auto"
        >
          {completed.map((msg, i) =>
            msg.role === "agent" ? (
              <AgentRow key={`done-${i}`} text={msg.text} />
            ) : (
              <UserRow key={`done-${i}`} text={msg.text} />
            ),
          )}

          {active &&
            (active.role === "agent" ? (
              <AgentRow text={typed} cursor />
            ) : (
              <UserRow text={typed} cursor />
            ))}
        </div>

        <div className="border-t border-[#EAE7FE] bg-[#FBFAFF] px-5 py-4 sm:px-6">
          <div className="flex items-center gap-3">
            <span className="flex-1 rounded-xl border border-[#D9D4F2] bg-white px-3.5 py-3 text-sm text-[#141C25]/45">
              Ask about products, shipping, or returns…
            </span>
            <span className="shrink-0 rounded-xl bg-[#595EE5] px-5 py-3 text-sm font-semibold text-white">
              Send
            </span>
          </div>
        </div>
      </div>
    </div>
  );
};

export default HeroProductVisual;
