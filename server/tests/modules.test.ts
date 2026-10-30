import { describe, expect, it } from "vitest";
import { MODULE_IDS, moduleForApiPath, moduleForRoute, resolveModuleStates } from "@shared/modules";

describe("PLT-04 module rules (resolveModuleStates)", () => {
  it("plan without a module list + no switches = every module on (existing accounts)", () => {
    const s = resolveModuleStates(null, {}, {});
    for (const id of MODULE_IDS) expect(s[id]).toMatchObject({ enabled: true, available: true, reason: null });
  });

  it("owner can switch a module off", () => {
    const s = resolveModuleStates(null, { chat: false }, {});
    expect(s.chat).toMatchObject({ enabled: false, available: true, reason: "owner" });
    expect(s.calling.enabled).toBe(true);
  });

  it("a module the plan lacks is locked even if the owner switch is on", () => {
    const s = resolveModuleStates(["calling"], { chat: true }, {});
    expect(s.calling.enabled).toBe(true);
    expect(s.chat).toMatchObject({ enabled: false, available: false, reason: "plan" });
  });

  it("admin 'on' unlocks a module the plan lacks; the owner can still switch it off", () => {
    expect(resolveModuleStates(["calling"], {}, { chat: "on" }).chat).toMatchObject({ enabled: true, available: true });
    expect(resolveModuleStates(["calling"], { chat: false }, { chat: "on" }).chat).toMatchObject({ enabled: false, reason: "owner" });
  });

  it("admin 'off' wins over plan and owner", () => {
    expect(resolveModuleStates(null, { chat: true }, { chat: "off" }).chat).toMatchObject({ enabled: false, available: false, reason: "admin" });
  });

  it("garbage overrides are ignored", () => {
    expect(resolveModuleStates(null, {}, { chat: "maybe" } as any).chat.enabled).toBe(true);
  });
});

describe("PLT-04 path mapping", () => {
  it("maps signed-in API paths to modules", () => {
    expect(moduleForApiPath("/api/campaigns")).toBe("calling");
    expect(moduleForApiPath("/api/campaigns/abc/contacts")).toBe("calling");
    expect(moduleForApiPath("/api/chat-platform/chatbots")).toBe("chat");
    expect(moduleForApiPath("/api/messaging/conversations")).toBe("messaging");
  });

  it("never maps webhooks, public chat, auth or other modules' look-alikes", () => {
    for (const p of [
      "/api/webhooks/twilio/status", "/api/webhooks/messaging/meta/x", "/api/chat", "/api/v1/chat", "/api/chatbots/x",
      "/api/leads", "/api/auth/me", "/api/campaigns-export", "/api/callsx", "/api/dashboard", "/api/contacts", "/api/global-contacts",
    ]) expect(moduleForApiPath(p)).toBeNull();
  });

  it("maps client routes", () => {
    expect(moduleForRoute("/app/chat")).toBe("chat");
    expect(moduleForRoute("/app/chat/chatbots")).toBe("chat");
    expect(moduleForRoute("/app/calls/123")).toBe("calling");
    expect(moduleForRoute("/app/contacts")).toBeNull();
    expect(moduleForRoute("/app/chatx")).toBeNull();
  });
});
