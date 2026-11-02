/**
 * HHO-07 / HHO-12: pure parts — the guest-issue classifier, follow-up detection, troubleshooting
 * text and choosing the spend rule.
 */
import { describe, expect, it, vi } from "vitest";

// spend-rules.ts imports the database pool; these tests only use its pure parts.
vi.mock("../db", () => ({ pool: { query: vi.fn() }, db: {} }));

import { classifyFollowUp, classifyIssue } from "../holiday-homes/issues/classify";
import { troubleshootingSteps } from "../holiday-homes/issues/troubleshoot";
import { pickSpendRule } from "../holiday-homes/maintenance/spend-rules";

const issue = (text: string, opts?: Parameters<typeof classifyIssue>[1]) => {
  const c = classifyIssue(text, opts);
  if (!c.isIssue) throw new Error(`expected an issue: ${text}`);
  return c;
};

describe("guest issue classifier", () => {
  it("recognises appliance faults and names the appliance", () => {
    const c = issue("The washing machine is broken");
    expect(c).toMatchObject({ category: "appliance", appliance: "washing machine", urgency: "can_wait", troubleshootFirst: false, safetyFlags: [] });
    expect(issue("the dishwasher won't start, it shows an error").appliance).toBe("dishwasher");
    expect(issue("Fridge is not cold at all").urgency).toBe("same_day");
    expect(issue("The Nespresso keeps beeping", { applianceNames: ["Nespresso"] })).toMatchObject({ category: "appliance", appliance: "nespresso" });
  });

  it("sends Wi-Fi and AC problems to troubleshooting first", () => {
    expect(issue("The wifi isn't working")).toMatchObject({ category: "wifi", troubleshootFirst: true, urgency: "same_day" });
    expect(issue("internet is very slow")).toMatchObject({ category: "wifi", troubleshootFirst: true });
    expect(issue("The AC is not cooling")).toMatchObject({ category: "ac", troubleshootFirst: true });
    expect(issue("It's too hot in the bedroom")).toMatchObject({ category: "ac" });
  });

  it("treats water leaks, gas, fire and night lockouts as emergencies", () => {
    expect(issue("Water is leaking from the ceiling!")).toMatchObject({ urgency: "emergency", safetyFlags: ["water_leak"], category: "plumbing" });
    expect(issue("There's a pipe burst in the bathroom, water everywhere").urgency).toBe("emergency");
    expect(issue("I smell gas in the kitchen").safetyFlags).toContain("gas");
    expect(issue("sparks coming from the socket").safetyFlags).toContain("electrical_hazard");
    expect(issue("We are locked out, the door code doesn't work", { localHour: 23 })).toMatchObject({ category: "lock_access", urgency: "emergency", safetyFlags: ["lockout_night"] });
    expect(issue("We are locked out", { localHour: 14 })).toMatchObject({ category: "lock_access", urgency: "same_day", safetyFlags: [] });
    expect(issue("I lost the key", { localHour: 2 }).urgency).toBe("emergency");
    expect(issue("The washing machine is leaking water everywhere")).toMatchObject({ category: "appliance", urgency: "emergency" });
  });

  it("recognises plumbing, electrical, pest and cleaning problems", () => {
    expect(issue("There is no hot water")).toMatchObject({ category: "plumbing", urgency: "same_day" });
    expect(issue("the toilet is blocked").category).toBe("plumbing");
    expect(issue("No power in the apartment").category).toBe("electrical");
    expect(issue("lights in the kitchen are not working").category).toBe("electrical");
    expect(issue("I saw a cockroach in the kitchen").category).toBe("pest");
    expect(issue("The sheets are dirty and stained").category).toBe("cleaning");
  });

  it("does not treat questions or small talk as problems", () => {
    for (const text of [
      "How do I use the washing machine?", "What's the wifi password?", "Where is the router?", "Is there a dishwasher?",
      "Thanks, see you tomorrow!", "Can we check in early?", "How do I turn on the AC?", "What time is check-out?", "ok",
    ]) expect(classifyIssue(text).isIssue, text).toBe(false);
  });

  it("reads whether troubleshooting helped", () => {
    expect(classifyFollowUp("It's working now, thanks!")).toBe("fixed");
    expect(classifyFollowUp("that worked")).toBe("fixed");
    expect(classifyFollowUp("Still not working")).toBe("failed");
    expect(classifyFollowUp("I tried that, it didn't help")).toBe("failed");
    expect(classifyFollowUp("no luck")).toBe("failed");
    expect(classifyFollowUp("what time is checkout?")).toBe("unclear");
  });
});

describe("troubleshooting steps", () => {
  it("uses the property's own Wi-Fi details", () => {
    const text = troubleshootingSteps("wifi", { wifiName: "PalmVilla", wifiPassword: "coconut-42", appliances: [] });
    expect(text).toContain("PalmVilla");
    expect(text).toContain("coconut-42");
    expect(text).toMatch(/router/i);
    expect(troubleshootingSteps("ac", { wifiName: null, wifiPassword: null, appliances: [{ name: "Air conditioner", notes: "Remote is in the TV drawer" }] }))
      .toContain("Remote is in the TV drawer");
  });
});

describe("spend rule choice", () => {
  const rules = [
    { id: "account", propertyId: null, ownerId: null, category: null },
    { id: "account-ac", propertyId: null, ownerId: null, category: "ac" },
    { id: "owner", propertyId: null, ownerId: "o1", category: null },
    { id: "property", propertyId: "p1", ownerId: null, category: null },
    { id: "property-plumbing", propertyId: "p1", ownerId: null, category: "plumbing" },
  ];
  it("picks the most specific rule", () => {
    expect(pickSpendRule(rules, { propertyId: "p1", ownerId: "o1", category: "plumbing" })?.id).toBe("property-plumbing");
    expect(pickSpendRule(rules, { propertyId: "p1", ownerId: "o1", category: "ac" })?.id).toBe("property");
    expect(pickSpendRule(rules, { propertyId: "p2", ownerId: "o1", category: "ac" })?.id).toBe("owner");
    expect(pickSpendRule(rules, { propertyId: "p2", ownerId: null, category: "ac" })?.id).toBe("account-ac");
    expect(pickSpendRule(rules, { propertyId: "p2", ownerId: "o9", category: "wifi" })?.id).toBe("account");
    expect(pickSpendRule([], { propertyId: "p2", ownerId: null, category: "wifi" })).toBeNull();
  });
});
