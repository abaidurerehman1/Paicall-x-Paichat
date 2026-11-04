/**
 * INB-01 / INB-02 / INB-05 / INB-07: reading any payload into a lead, spam and site checks, business hours,
 * the response plan, and routing (rule matching, reps on shift, round robin, fewest open leads).
 */
import { describe, expect, it } from "vitest";
import { findHelp, HELP_TOPICS } from "@shared/help";
import {
  DEFAULT_RESPONSE_SETTINGS, fillTemplate, parseAmount, LeadInputError, looksLikeSpam, normalizeLead, normalizePhone, normalizeResponseSettings,
  normalizeRoutingSettings, originAllowed, pickRep, planResponse, repCanTake, ruleMatches, withinHours, type RepState,
} from "@shared/inbound";

const DUBAI = "Asia/Dubai";
const at = (iso: string) => new Date(iso);

describe("in-app guide (get_platform_help)", () => {
  it("finds the feature people ask about", () => {
    expect(findHelp("can you tell me how intake feature works?").map((t) => t.key)).toEqual(["lead-intake"]);
    expect(findHelp("how do I put a form on my website")[0].key).toBe("website-forms");
    expect(findHelp("what is speed to lead")[0].key).toBe("instant-response");
    expect(findHelp("who gets the lead, round robin?")[0].key).toBe("lead-routing");
    expect(findHelp("").length).toBe(HELP_TOPICS.length);
    expect(findHelp("quantum physics")).toEqual([]);
    expect(HELP_TOPICS.every((t) => t.where.link.startsWith("/app"))).toBe(true);
  });
});

describe("INB-01 payload → lead", () => {
  it("reads the usual field names, splits a full name, keeps the rest as custom fields", () => {
    const l = normalizeLead({ full_name: "Sara Al Mansoori", phone_number: "+971 50 111 2222", Email: "x", email: "SARA@Example.com", budget: "AED 1,500,000", unit_type: "villa" });
    expect(l).toMatchObject({ firstName: "Sara", lastName: "Al Mansoori", phone: "+971501112222", email: "sara@example.com", value: 1500000 });
    expect(l.customFields).toEqual({ Email: "x", unit_type: "villa" });
  });

  it("UTM from fields, a nested utm object or the page URL", () => {
    expect(normalizeLead({ phone: "0501112222", utm_source: "facebook", utm_campaign: "spring" }).attribution).toEqual({ utm: { source: "facebook", campaign: "spring" } });
    expect(normalizeLead({ phone: "0501112222", utm: { source: "google", medium: "cpc" } }).attribution.utm).toEqual({ source: "google", medium: "cpc" });
    const a = normalizeLead({ email: "a@b.co", page_url: "https://site.com/offer?utm_source=tiktok&utm_content=ad7", form_name: "Offer" }).attribution;
    expect(a).toEqual({ utm: { source: "tiktok", content: "ad7" }, formName: "Offer", pageUrl: "https://site.com/offer?utm_source=tiktok&utm_content=ad7" });
  });

  it("Facebook lead ads field_data and a source's own mapping", () => {
    const fb = normalizeLead({ leadgen_id: "L1", field_data: [{ name: "full_name", values: ["Omar K"] }, { name: "phone_number", values: ["+447700900123"] }] });
    expect(fb).toMatchObject({ firstName: "Omar", lastName: "K", phone: "+447700900123", externalId: "L1" });
    const mapped = normalizeLead({ data: { contact: { tel: "00971501112222", who: "Ali" } } }, { phone: "data.contact.tel", name: "data.contact.who" });
    expect(mapped).toMatchObject({ phone: "+971501112222", firstName: "Ali" });
    expect(mapped.customFields).toEqual({}); // the mapped object is not kept again as a custom field
    // A payload without the mapped path still works with the usual names.
    expect(normalizeLead({ phone: "+971501112222" }, { phone: "data.contact.tel" }).phone).toBe("+971501112222");
  });

  it("needs a valid phone or email", () => {
    expect(() => normalizeLead({ name: "Nobody" })).toThrow(LeadInputError);
    expect(() => normalizeLead({ phone: "12", email: "nope" })).toThrow(/not valid/);
    expect(() => normalizeLead("text")).toThrow(/JSON object/);
    expect(normalizePhone("050-111-2222")).toBe("0501112222");
    expect([parseAmount("AED 1,500,000"), parseAmount("250k"), parseAmount("1.5M"), parseAmount("$99.90"), parseAmount("call me")]).toEqual([1500000, 250000, 1500000, 99.9, null]);
    expect(normalizePhone("+1 (415) 555-0100")).toBe("+14155550100");
  });
});

describe("INB-02 spam and allowed sites", () => {
  it("honeypot and too-fast submissions are spam", () => {
    expect(looksLikeSpam({ _hp_website: "http://spam" })).toBe("honeypot");
    expect(looksLikeSpam({ _started: String(Date.now() - 500) })).toBe("too fast");
    expect(looksLikeSpam({ _started: String(Date.now() - 5000), name: "Sara" })).toBeNull();
  });
  it("allowed origins, with wildcard subdomains", () => {
    expect(originAllowed("https://www.palmstays.ae", ["palmstays.ae", "*.palmstays.ae"])).toBe(true);
    expect(originAllowed("https://evil.com", ["palmstays.ae"])).toBe(false);
    expect(originAllowed(null, ["palmstays.ae"])).toBe(false);
    expect(originAllowed("https://anything.com", [])).toBe(true);
  });
});

describe("INB-05 instant response", () => {
  const s = normalizeResponseSettings({
    enabled: true, businessHours: { days: [1, 2, 3, 4, 5], start: "09:00", end: "18:00" },
    rules: [{ sourceIds: ["fb"], inHours: ["call", "whatsapp"], afterHours: ["whatsapp"] }],
  });
  it("business hours and overnight hours in the account's zone", () => {
    expect(withinHours(at("2026-11-04T06:00:00Z"), DUBAI, s.businessHours)).toBe(true); // Wed 10:00
    expect(withinHours(at("2026-11-04T15:00:00Z"), DUBAI, s.businessHours)).toBe(false); // Wed 19:00
    expect(withinHours(at("2026-11-07T06:00:00Z"), DUBAI, s.businessHours)).toBe(false); // Saturday
    const night = { days: [3], start: "22:00", end: "06:00" };
    expect(withinHours(at("2026-11-04T19:00:00Z"), DUBAI, night)).toBe(true); // Wed 23:00
    expect(withinHours(at("2026-11-04T23:00:00Z"), DUBAI, night)).toBe(true); // Thu 03:00 (started Wed)
  });
  it("rule per source, default rule, in and after hours", () => {
    expect(planResponse(s, { sourceId: "fb" }, at("2026-11-04T06:00:00Z"), DUBAI)).toEqual({ flow: "in_hours", channels: ["call", "whatsapp"] });
    expect(planResponse(s, { sourceId: "fb" }, at("2026-11-04T15:00:00Z"), DUBAI)).toEqual({ flow: "after_hours", channels: ["whatsapp"] });
    expect(planResponse(s, { sourceId: "web" }, at("2026-11-04T06:00:00Z"), DUBAI).channels).toEqual(DEFAULT_RESPONSE_SETTINGS.defaultRule.inHours);
  });
  it("validates settings; fills message templates", () => {
    expect(() => normalizeResponseSettings({ delaySeconds: 9999 })).toThrow(/0–600/);
    expect(() => normalizeResponseSettings({ defaultRule: { inHours: ["fax"], afterHours: [] } })).toThrow(/channels are/);
    expect(fillTemplate("Hi {{firstName}} , from {{company}}!", { firstName: "Sara", company: "Palm" })).toBe("Hi Sara, from Palm!");
    expect(fillTemplate("Hi {{firstName}}", {})).toBe("Hi there");
  });
});

describe("INB-07 routing", () => {
  const rep = (id: string, extra: Partial<RepState> = {}): RepState => ({
    id, active: true, away: false, workingHours: { days: [0, 1, 2, 3, 4, 5, 6], start: "08:00", end: "20:00" },
    languages: [], countries: [], products: [], maxOpenLeads: null, openLeads: 0, ...extra,
  });
  const lead = { sourceId: "fb", language: "ar", country: "AE", product: "villa", value: 2_000_000 };
  const noon = at("2026-11-04T08:00:00Z"); // 12:00 Dubai

  it("rule conditions", () => {
    expect(ruleMatches({}, lead)).toBe(true);
    expect(ruleMatches({ sourceIds: ["fb"], languages: ["AR"], minValue: 1_000_000 }, lead)).toBe(true);
    expect(ruleMatches({ countries: ["SA"] }, lead)).toBe(false);
    expect(ruleMatches({ maxValue: 500_000 }, lead)).toBe(false);
    expect(ruleMatches({ minValue: 1 }, { ...lead, value: null })).toBe(false);
  });

  it("who can take it: away, off shift, at their limit, not covering it", () => {
    expect(repCanTake(rep("a"), lead, noon, DUBAI)).toBeNull();
    expect(repCanTake(rep("a", { away: true }), lead, noon, DUBAI)).toBe("away");
    expect(repCanTake(rep("a", { workingHours: { days: [1, 2, 3, 4, 5], start: "14:00", end: "22:00" } }), lead, noon, DUBAI)).toBe("off shift");
    expect(repCanTake(rep("a", { maxOpenLeads: 3, openLeads: 3 }), lead, noon, DUBAI)).toBe("at their limit");
    expect(repCanTake(rep("a", { languages: ["en"] }), lead, noon, DUBAI)).toBe("other language");
  });

  it("round robin skips who is off shift and moves the cursor", () => {
    const reps = [rep("a"), rep("b", { workingHours: { days: [0], start: "08:00", end: "09:00" } }), rep("c")];
    const rule = { strategy: "round_robin" as const, repIds: ["a", "b", "c"], cursor: -1 };
    const first = pickRep(rule, reps, lead, noon, DUBAI)!;
    expect(first).toEqual({ repId: "a", cursor: 0 });
    const second = pickRep({ ...rule, cursor: first.cursor }, reps, lead, noon, DUBAI)!;
    expect(second).toEqual({ repId: "c", cursor: 2 }); // b is off shift
    expect(pickRep({ ...rule, cursor: second.cursor }, reps, lead, noon, DUBAI)).toEqual({ repId: "a", cursor: 0 });
    expect(pickRep(rule, reps, lead, noon, DUBAI, ["a", "c"])).toBeNull(); // SLA: nobody else on shift
  });

  it("fewest open leads", () => {
    const reps = [rep("a", { openLeads: 5 }), rep("b", { openLeads: 1 }), rep("c", { openLeads: 1 })];
    expect(pickRep({ strategy: "least_open", repIds: ["a", "b", "c"], cursor: 0 }, reps, lead, noon, DUBAI)?.repId).toBe("b");
  });

  it("settings", () => {
    expect(normalizeRoutingSettings({ enabled: true, slaMinutes: 10 })).toMatchObject({ enabled: true, slaMinutes: 10, assignOn: "created", whenNobody: "wait" });
    expect(() => normalizeRoutingSettings({ whenNobody: "random" })).toThrow();
  });
});
