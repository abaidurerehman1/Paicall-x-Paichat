/**
 * The assistant's module guide (shared/help.ts): every module has a guide, common questions find the right one,
 * keywords match whole words only, and every guide links to a page that exists in the app. Pure.
 */
import { describe, expect, it } from "vitest";
import fs from "fs";
import path from "path";
import { findHelp, HELP_TOPICS } from "@shared/help";

const top = (q: string) => findHelp(q)[0]?.key;

describe("assistant module guide", () => {
  it("covers every module", () => {
    const keys = HELP_TOPICS.map((t) => t.key);
    expect(new Set(keys).size).toBe(keys.length);
    for (const k of [
      "dashboard", "setup-wizard", "industry-packs", "business-settings", "team", "custom-fields", "integrations", "billing", "developer-api",
      "ai-employees", "voice-agents", "agent-sandbox", "agent-performance", "knowledge", "voices", "chatbots", "agent-permissions",
      "inbox", "messaging-channels", "calls", "call-campaigns", "campaign-results", "caller-ids", "calling-compliance", "messaging-campaigns",
      "email-sending", "consent", "email-designs", "contacts", "leads", "pipelines", "lead-intake", "website-forms", "instant-response",
      "lead-routing", "lead-qualification", "lead-follow-ups", "lead-alerts", "lead-funnel", "ad-lead-forms", "appointments", "prospecting",
      "tasks", "staff", "operations-calendar", "properties", "concierge", "cleaning", "smart-locks", "maintenance",
      "finance", "expense-approvals", "finance-reports", "finance-checks", "accounting-sync",
      "assistant", "briefing", "attention", "notifications", "search", "approvals", "automations",
    ]) expect(keys).toContain(k);
    for (const t of HELP_TOPICS) {
      expect(t.steps.length, t.key).toBeGreaterThan(0);
      expect(t.summary.length, t.key).toBeGreaterThan(20);
    }
  });

  it("finds the right guide for common questions", () => {
    const cases: Array<[string, string]> = [
      ["how can I run a call campaign?", "call-campaigns"],
      ["how do I create an agent", "voice-agents"],
      ["how do I add a team member", "team"],
      ["how to connect whatsapp", "messaging-channels"],
      ["how do I send an email campaign to my list", "messaging-campaigns"],
      ["how to add a property", "properties"],
      ["my AC is broken how do I book a supplier", "maintenance"],
      ["how do I set up the website chatbot", "chatbots"],
      ["how can I change the voice accent", "voices"],
      ["how do I import contacts from excel into a campaign", "call-campaigns"],
      ["how do I stop calling someone, do not call", "calling-compliance"],
      ["how does prospecting work", "prospecting"],
      ["how do I connect xero", "accounting-sync"],
      ["how do I customize my dashboard", "dashboard"],
      ["how do I test my agent", "agent-sandbox"],
      ["how to merge duplicate contacts", "contacts"],
      ["how to create a pipeline", "pipelines"],
      ["how do I install the real estate pack", "industry-packs"],
      ["how do I approve expenses", "expense-approvals"],
      ["how do I upload a pdf to the knowledge base", "knowledge"],
      ["how do I take over a conversation from the ai", "inbox"],
      ["how do I verify my email domain", "email-sending"],
      ["how do smart locks work", "smart-locks"],
    ];
    for (const [q, key] of cases) expect(top(q), q).toBe(key);
  });

  it("matches keywords as whole words (plurals too), never inside other words", () => {
    expect(findHelp("what are blocked calls").map((t) => t.key)).not.toContain("smart-locks"); // "lock" ⊄ "blocked"
    expect(findHelp("show my contacts").map((t) => t.key)).not.toContain("maintenance"); // "ac" ⊄ "contacts"
    expect(top("campaigns")).toBe("call-campaigns"); // "campaign" + s
    expect(findHelp("quantum physics")).toEqual([]);
  });

  it("links every guide to a page that exists in the app", () => {
    const app = fs.readFileSync(path.resolve(__dirname, "../../client/src/App.tsx"), "utf-8");
    const routes = [...app.matchAll(/path="(\/app[^"]*)"/g)].map((m) => m[1]);
    const exists = (link: string) => routes.some((r) => {
      if (r.endsWith("/*")) return link.startsWith(r.slice(0, -1));
      return new RegExp(`^${r.replace(/:[^/]+/g, "[^/]+")}$`).test(link);
    });
    for (const t of HELP_TOPICS) {
      const link = t.where.link.split("?")[0];
      expect(exists(link), `${t.key}: ${t.where.link}`).toBe(true);
    }
  });
});
