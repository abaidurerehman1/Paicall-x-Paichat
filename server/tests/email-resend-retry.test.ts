import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";

// A failed request (e.g. a DNS lookup that failed) comes back from Resend as a returned application_error, not a
// thrown error, so it used to skip the retries: one network hiccup lost the email (seen with the daily briefing).
const h = vi.hoisted(() => ({ send: null as any }));
vi.mock("resend", () => ({ Resend: class { emails = { send: (...a: any[]) => h.send(...a) }; } }));
vi.mock("../storage", () => ({ storage: { getGlobalSettings: vi.fn(async () => []), getGlobalSetting: vi.fn(async () => null) } }));

const NETWORK = { name: "application_error", message: "Unable to fetch data. The request could not be resolved." };
const saved = { key: process.env.RESEND_API_KEY, from: process.env.SMTP_FROM_EMAIL };
let emailService: typeof import("../services/email-service").emailService;

beforeAll(async () => {
  process.env.RESEND_API_KEY = "re_test";
  process.env.SMTP_FROM_EMAIL = "alerts@atlas.test";
  ({ emailService } = await import("../services/email-service"));
});
afterAll(() => {
  if (saved.key === undefined) delete process.env.RESEND_API_KEY; else process.env.RESEND_API_KEY = saved.key;
  if (saved.from === undefined) delete process.env.SMTP_FROM_EMAIL; else process.env.SMTP_FROM_EMAIL = saved.from;
});

describe("Resend: transient failures are retried", () => {
  beforeEach(() => { vi.useRealTimers(); });

  it("a network failure, then success: sent", async () => {
    h.send = vi.fn().mockResolvedValueOnce({ data: null, error: NETWORK }).mockResolvedValueOnce({ data: { id: "m1" }, error: null });
    const r = await emailService.sendEmail("owner@hotel.test", "Your briefing", "<p>Hi</p>");
    expect(r).toEqual({ success: true, messageId: "m1" });
    expect(h.send).toHaveBeenCalledTimes(2);
  }, 10_000);

  it("failing every time: three tries, then the error", async () => {
    h.send = vi.fn(async () => ({ data: null, error: NETWORK }));
    const r = await emailService.sendEmail("owner@hotel.test", "Your briefing", "<p>Hi</p>");
    expect(r.success).toBe(false);
    expect(r.providerCode).toBe("application_error");
    expect(h.send).toHaveBeenCalledTimes(3);
  }, 10_000);

  it("a permanent error (bad sender) is not retried", async () => {
    h.send = vi.fn(async () => ({ data: null, error: { name: "invalid_from_address", message: "Invalid from" } }));
    const r = await emailService.sendEmail("owner@hotel.test", "Hello", "<p>Hi</p>");
    expect(r.success).toBe(false);
    expect(h.send).toHaveBeenCalledTimes(1);
  });
});
