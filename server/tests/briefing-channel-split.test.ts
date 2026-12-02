import { describe, it, expect } from "vitest";
import { splitChosenChannels } from "@shared/briefing";

const ok = { ready: true, reason: null };
const no = { ready: false, reason: "WhatsApp is not connected (Settings → Messaging)" };

describe("which chosen briefing channels can send", () => {
  it("email ready, WhatsApp not: offer email only", () => {
    expect(splitChosenChannels({ email: true, whatsapp: true }, { email: ok, whatsapp: no })).toEqual({ ready: ["email"], notReady: ["whatsapp"] });
  });
  it("only channels that are switched on count", () => {
    expect(splitChosenChannels({ email: true, whatsapp: false }, { email: ok, whatsapp: no })).toEqual({ ready: ["email"], notReady: [] });
    expect(splitChosenChannels({ email: false, whatsapp: true }, { email: ok, whatsapp: no })).toEqual({ ready: [], notReady: ["whatsapp"] });
  });
});
