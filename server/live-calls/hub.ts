/**
 * CAL-10: live calls in this process. The Plivo and Twilio + OpenAI bridges register each call when its audio
 * stream starts and report the audio both ways (μ-law 8 kHz, base64) and the transcript; supervisors' browsers
 * subscribe to a call (server/live-calls/realtime.ts) to listen, and one supervisor at a time can take it over:
 * the AI is silenced, the caller's audio no longer reaches it, and the supervisor's microphone goes to the caller.
 *
 * Calls live in the memory of the server process that carries their audio stream (one process per deployment
 * today); the call list itself comes from the database, so every call shows, listenable or not.
 */

export type LiveEngine = "twilio-openai" | "plivo";

/** What the bridge lets the hub do to its call. */
export interface LiveControl {
  engine: LiveEngine;
  /** Our call row, when the bridge knows it (Plivo); else looked up by `key`. */
  recordId: string | null;
  sendToCaller(mulawBase64: string): void;
  /** Stops the AI's current answer and drops the audio queued for the caller. */
  interruptAi(): void;
  /** A note for the AI only (whisper): it reads it before its next answer, the caller hears nothing. */
  note(text: string): void;
  /** Tells the AI to say / do something now. */
  prompt(text: string): void;
  transcript(): Array<{ role: "user" | "assistant"; text: string; timestamp: Date }>;
  startedAt: Date;
}

export type LiveEvent =
  | { type: "audio"; who: "caller" | "agent"; b64: string }
  | { type: "clear" }
  | { type: "transcript"; role: "user" | "assistant"; text: string }
  | { type: "takeover"; by: string | null }
  | { type: "ended" };

export interface LiveListener { id: string; name: string; send(e: LiveEvent): void }

interface LiveCall { key: string; control: LiveControl; listeners: Set<LiveListener>; takenOverBy: LiveListener | null }

const calls = new Map<string, LiveCall>();

export const liveHub = {
  register(key: string, control: LiveControl) {
    const existing = calls.get(key);
    calls.set(key, { key, control, listeners: existing?.listeners ?? new Set(), takenOverBy: null });
  },

  unregister(key: string) {
    const c = calls.get(key);
    if (!c) return;
    calls.delete(key);
    for (const l of c.listeners) l.send({ type: "ended" });
  },

  has(key: string | null | undefined) {
    return !!key && calls.has(key);
  },

  /** The live call for a call row: by its provider key, else by the row id the bridge registered. */
  find(key: string | null | undefined, recordId: string): { key: string; control: LiveControl } | null {
    if (key && calls.has(key)) return calls.get(key)!;
    for (const c of calls.values()) if (c.control.recordId === recordId) return c;
    return null;
  },

  control(key: string) {
    return calls.get(key)?.control ?? null;
  },

  // ── From the bridges (hot path: return at once when nobody listens) ──

  callerAudio(key: string, b64: string) {
    const c = calls.get(key);
    if (!c || !c.listeners.size) return;
    for (const l of c.listeners) l.send({ type: "audio", who: "caller", b64 });
  },

  agentAudio(key: string, b64: string) {
    const c = calls.get(key);
    if (!c || !c.listeners.size) return;
    for (const l of c.listeners) l.send({ type: "audio", who: "agent", b64 });
  },

  agentInterrupted(key: string) {
    const c = calls.get(key);
    if (!c) return;
    for (const l of c.listeners) l.send({ type: "clear" });
  },

  transcript(key: string, role: "user" | "assistant", text: string) {
    const c = calls.get(key);
    if (!c || !c.listeners.size || !text) return;
    for (const l of c.listeners) l.send({ type: "transcript", role, text });
  },

  /** While a supervisor has the call, the AI neither hears nor speaks. */
  isTakenOver(key: string) {
    return !!calls.get(key)?.takenOverBy;
  },

  // ── From supervisors ──

  listen(key: string, l: LiveListener) {
    const c = calls.get(key);
    if (!c) return false;
    c.listeners.add(l);
    l.send({ type: "takeover", by: c.takenOverBy?.name ?? null });
    return true;
  },

  leave(key: string, l: LiveListener) {
    const c = calls.get(key);
    if (!c) return;
    c.listeners.delete(l);
    if (c.takenOverBy === l) this.release(key, l);
  },

  takeover(key: string, l: LiveListener): { ok: true } | { ok: false; error: string } {
    const c = calls.get(key);
    if (!c) return { ok: false, error: "The call has ended" };
    if (c.takenOverBy && c.takenOverBy !== l) return { ok: false, error: `${c.takenOverBy.name} has this call` };
    c.listeners.add(l);
    c.takenOverBy = l;
    c.control.interruptAi();
    for (const x of c.listeners) x.send({ type: "takeover", by: l.name });
    return { ok: true };
  },

  /** Hands the call back to the AI. */
  release(key: string, l: LiveListener) {
    const c = calls.get(key);
    if (!c || c.takenOverBy !== l) return;
    c.takenOverBy = null;
    c.control.note("A member of the team spoke with the caller directly for a moment and has now handed the call back to you. You did not hear that part. Continue politely: ask the caller how you can help further.");
    for (const x of c.listeners) x.send({ type: "takeover", by: null });
  },

  /** The supervisor's microphone (μ-law 8 kHz) to the caller, only while they have the call. */
  supervisorAudio(key: string, l: LiveListener, b64: string) {
    const c = calls.get(key);
    if (!c || c.takenOverBy !== l) return;
    c.control.sendToCaller(b64);
    for (const x of c.listeners) if (x !== l) x.send({ type: "audio", who: "agent", b64 });
  },

  /** For tests and the status page. */
  size() {
    return calls.size;
  },
};
