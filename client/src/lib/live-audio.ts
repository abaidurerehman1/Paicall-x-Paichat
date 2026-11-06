/**
 * CAL-10: call audio in the browser — G.711 μ-law (8 kHz, as phone networks carry it) decoded for listening, and
 * the microphone encoded for taking over a call.
 */

const BIAS = 0x84;
const CLIP = 32635;

const DECODE = (() => {
  const t = new Float32Array(256);
  for (let i = 0; i < 256; i++) {
    const u = ~i & 0xff;
    const sign = u & 0x80;
    const exponent = (u >> 4) & 0x07;
    const mantissa = u & 0x0f;
    let sample = ((mantissa << 3) + BIAS) << exponent;
    sample -= BIAS;
    t[i] = (sign ? -sample : sample) / 32768;
  }
  return t;
})();

export function encodeMulawSample(pcm: number): number {
  let s = Math.max(-1, Math.min(1, pcm)) * 32767;
  const sign = s < 0 ? 0x80 : 0;
  if (s < 0) s = -s;
  s = Math.min(CLIP, s) + BIAS;
  let exponent = 7;
  for (let mask = 0x4000; (s & mask) === 0 && exponent > 0; mask >>= 1) exponent--;
  const mantissa = (s >> (exponent + 3)) & 0x0f;
  return ~(sign | (exponent << 4) | mantissa) & 0xff;
}

const fromB64 = (b64: string) => Uint8Array.from(atob(b64), (c) => c.charCodeAt(0));
const toB64 = (bytes: Uint8Array) => {
  let s = "";
  for (let i = 0; i < bytes.length; i++) s += String.fromCharCode(bytes[i]);
  return btoa(s);
};

/** Plays the caller and the agent side by side, each on its own timeline (agent audio arrives in bursts). */
export class CallPlayer {
  private ctx = new AudioContext();
  private next: Record<"caller" | "agent", number> = { caller: 0, agent: 0 };
  private queued: AudioBufferSourceNode[] = [];

  async resume() {
    if (this.ctx.state === "suspended") await this.ctx.resume();
  }

  play(who: "caller" | "agent", b64: string) {
    const bytes = fromB64(b64);
    if (!bytes.length) return;
    const buf = this.ctx.createBuffer(1, bytes.length, 8000);
    const ch = buf.getChannelData(0);
    for (let i = 0; i < bytes.length; i++) ch[i] = DECODE[bytes[i]];
    const src = this.ctx.createBufferSource();
    src.buffer = buf;
    src.connect(this.ctx.destination);
    const now = this.ctx.currentTime;
    // A small cushion against network jitter; a timeline that fell far behind restarts now.
    const start = Math.max(now + 0.08, this.next[who]);
    src.start(start);
    this.next[who] = start + buf.duration;
    if (who === "agent") {
      this.queued.push(src);
      src.onended = () => { this.queued = this.queued.filter((s) => s !== src); };
    }
  }

  /** The agent was interrupted: drop what it had queued. */
  clearAgent() {
    for (const s of this.queued) { try { s.stop(); } catch { /* already stopped */ } }
    this.queued = [];
    this.next.agent = 0;
  }

  close() {
    this.clearAgent();
    void this.ctx.close();
  }
}

/** The microphone as μ-law 8 kHz frames (20 ms, base64). */
export class MicStream {
  private ctx: AudioContext | null = null;
  private stream: MediaStream | null = null;
  private node: ScriptProcessorNode | null = null;

  async start(onFrame: (b64: string) => void) {
    this.stream = await navigator.mediaDevices.getUserMedia({ audio: { echoCancellation: true, noiseSuppression: true, channelCount: 1 } });
    this.ctx = new AudioContext();
    const source = this.ctx.createMediaStreamSource(this.stream);
    this.node = this.ctx.createScriptProcessor(2048, 1, 1);
    const ratio = this.ctx.sampleRate / 8000;
    let pending: number[] = [];
    let acc = 0, accN = 0, pos = 0;
    this.node.onaudioprocess = (e) => {
      const input = e.inputBuffer.getChannelData(0);
      // Average the input over each 1/8000 s step (a simple low-pass while down-sampling).
      for (let i = 0; i < input.length; i++) {
        acc += input[i];
        accN++;
        pos += 1;
        if (pos >= ratio) {
          pos -= ratio;
          pending.push(encodeMulawSample(acc / accN));
          acc = 0;
          accN = 0;
        }
      }
      while (pending.length >= 160) {
        onFrame(toB64(Uint8Array.from(pending.slice(0, 160))));
        pending = pending.slice(160);
      }
    };
    source.connect(this.node);
    // ScriptProcessor only runs while connected; its output is silent.
    this.node.connect(this.ctx.destination);
  }

  stop() {
    this.node?.disconnect();
    this.stream?.getTracks().forEach((t) => t.stop());
    void this.ctx?.close();
    this.node = null;
    this.stream = null;
    this.ctx = null;
  }
}
