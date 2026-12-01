import { describe, expect, it, vi } from "vitest";

vi.mock("../storage", () => ({
  storage: { getGlobalSetting: vi.fn(async (key: string) => (key === "app_name" ? { value: "Atlas AI" } : key === "logo_url" ? { value: "/uploads/logo.png" } : undefined)) },
}));

import {
  button, callout, dataTable, escapeHtml, getEmailBrand, heading, html, htmlToText, keyValues, list, multiline, paragraph, renderEmail, stats,
} from "../services/email-layout";
import { briefingEmail } from "../dashboard/briefing-email";
import { otpEmail } from "../services/email-service";
import type { Briefing } from "@shared/briefing";

const brand = { appName: "Atlas AI", baseUrl: "https://app.example.com", supportUrl: "https://app.example.com/contact" };
const evil = `<script>alert("x")</script> & 'quotes'`;

describe("email layout helpers", () => {
  it("escapes every dynamic value, in helpers and in html``", () => {
    expect(escapeHtml(evil)).toBe("&lt;script&gt;alert(&quot;x&quot;)&lt;/script&gt; &amp; &#39;quotes&#39;");
    expect(escapeHtml(null)).toBe("");
    for (const out of [heading(evil), paragraph(evil), list([evil]), callout(evil), keyValues([[evil, evil]]), dataTable([evil], [[evil]]), stats([{ label: evil, value: evil }])]) {
      expect(out.value).not.toContain("<script>");
      expect(out.value).toContain("&lt;script&gt;");
    }
    expect(html`<b>${evil}</b>`.value).toBe(`<b>${escapeHtml(evil)}</b>`);
    // helper output nested in html`` is kept as markup, not escaped twice
    expect(html`<div>${paragraph("a & b")}</div>`.value).toContain("a &amp; b</p>");
    expect(multiline("one <b>\ntwo").value).toBe("one &lt;b&gt;<br>two");
  });

  it("button: a styled link, with only safe URLs", () => {
    const b = button("Open", "https://app.example.com/app?a=1&b=2").value;
    expect(b).toContain('href="https://app.example.com/app?a=1&amp;b=2"');
    expect(b).toContain(">Open</a>");
    expect(b).toContain("background:#2563eb");
    expect(button("Bad", "javascript:alert(1)").value).toContain('href="#"');
    expect(button("Mail", "mailto:a@b.co").value).toContain('href="mailto:a@b.co"');
  });

  it("renderEmail: hidden preheader, brand header, body, footer reason", () => {
    const out = renderEmail(brand, { preheader: `3 approvals <waiting>`, reason: "you asked for it.", body: [heading("Hello"), paragraph("World")] });
    expect(out.startsWith("<!DOCTYPE html>")).toBe(true);
    expect(out).toMatch(/<div class="em-preheader" style="display:none[^"]*">3 approvals &lt;waiting&gt;/);
    expect(out).toContain("Atlas AI");
    expect(out).toContain(">Hello</h1>");
    expect(out).toContain("You get this email because you asked for it.");
    expect(out).toContain('href="https://app.example.com/contact"');
    expect(out).toContain('name="color-scheme" content="light dark"');
    expect(out).not.toContain("<img"); // no logo: the app name as a text wordmark
  });

  it("uses the logo only as an absolute http(s) address", () => {
    expect(renderEmail({ ...brand, logoUrl: "/uploads/l.png" }, { preheader: "", body: "" })).toContain('src="https://app.example.com/uploads/l.png"');
    expect(renderEmail({ ...brand, baseUrl: "", logoUrl: "/uploads/l.png" }, { preheader: "", body: "" })).not.toContain("<img");
    expect(renderEmail({ ...brand, logoUrl: "data:image/png;base64,xx" }, { preheader: "", body: "" })).not.toContain("<img");
  });

  it("getEmailBrand reads Admin → Branding", async () => {
    vi.stubEnv("APP_DOMAIN", "app.example.com");
    const b = await getEmailBrand();
    vi.unstubAllEnvs();
    expect(b.appName).toBe("Atlas AI");
    expect(b.logoUrl).toBe("/uploads/logo.png");
    expect(b.baseUrl).toBe("https://app.example.com");
    expect(b.supportUrl).toBe("https://app.example.com/contact");
  });

  it("htmlToText: readable text without the preheader or markup", () => {
    const out = renderEmail(brand, { preheader: "PREVIEW", body: [heading("Payment Confirmed"), keyValues([["Amount", "USD 10 & up"]]), button("View", "https://x.co/b")] });
    const text = htmlToText(out);
    expect(text).toContain("Payment Confirmed");
    expect(text).toContain("Amount USD 10 & up");
    expect(text).toContain("View (https://x.co/b)");
    expect(text).not.toContain("PREVIEW");
    expect(text).not.toMatch(/<[a-z]/i);
  });

  it("built-in templates use the layout and escape names", () => {
    const out = otpEmail("123456", { ...brand, tagline: "", logoUrl: null, faviconUrl: null, dashboardUrl: "", loginUrl: "", billingUrl: "", privacyUrl: "", termsUrl: "", fromEmail: "", fromName: "" }, "<b>Sam</b>", 10);
    expect(out).toContain("em-preheader");
    expect(out).toContain("123456");
    expect(out).toContain("Valid for 10 minutes");
    expect(out).toContain("Hi &lt;b&gt;Sam&lt;/b&gt;,");
  });
});

describe("briefing email", () => {
  const full: Briefing = {
    date: "2026-12-01", timezone: "Asia/Dubai",
    holidayHomes: {
      checkIns: [{ id: "r1", guest: "Sara <Khan>", property: "Palm Villa", time: "15:00", guests: 2, channel: "airbnb" }],
      checkOuts: [],
      cleaning: [{ id: "t1", number: 12, title: "Turnover", type: "turnover", property: "Palm Villa", assignee: null, status: "pending", dueAt: null }],
      unassignedCleaning: 1, newIssues: [], openIssues: 3, emergencies: 1, maintenanceToday: [], quoteRoundsOpen: 2, lowStockProperties: 0,
    },
    sales: {
      period: { from: "2026-11-30", to: "2026-11-30", label: "yesterday, 2026-11-30" },
      campaigns: [{ campaignId: "c1", name: "Winter promo", status: "active", calls: 40, completed: 30, connected: 20, failed: 5, interested: 6, appointments: 2, followUps: 3, needsHuman: 1, avgDurationSec: 90 }],
      totals: { calls: 40, completed: 30, connected: 20, failed: 5, interested: 6, appointments: 2, followUps: 3, needsHuman: 1 },
      newLeads: 7, hotLeads: 2,
    },
    work: { pendingApprovals: 2, expensesToApprove: 1, overdueTasks: 3, tasksDueToday: 4, conversationsWaiting: 0, financeFlagsOpen: 5, expensesYesterday: { count: 2, totals: [{ currency: "AED", amount: 450.5 }] } },
  };

  it("renders every section with its numbers, and the text version", () => {
    const { html: out, text } = briefingEmail(full, brand);
    for (const s of ["Your daily briefing", "Tuesday, December 1, 2026", "Holiday homes", "Calling · yesterday, 2026-11-30", "Waiting for you", "Winter promo", "Not assigned", "Open today&#39;s briefing"]) {
      expect(out).toContain(s);
    }
    expect(out).toContain("Sara &lt;Khan&gt;");
    expect(out).toContain("Needs you today:");
    expect(out).toContain("1 emergency open");
    expect(out).toContain('href="https://app.example.com/app/briefing"');
    expect(out).toMatch(/em-preheader[^>]*>1 emergency open · 3 overdue tasks/);
    expect(out).toContain("450.5 AED");
    expect(text).toContain("Atlas AI — briefing for 2026-12-01");
    expect(text).toContain("HOLIDAY HOMES");
  });

  it("leaves out sections without data and says when all is clear", () => {
    const quiet: Briefing = { ...full, holidayHomes: null, sales: null, work: { ...full.work, pendingApprovals: 0, overdueTasks: 0 } };
    const { html: out } = briefingEmail(quiet, { ...brand, appName: "" });
    expect(out).not.toContain("Holiday homes");
    expect(out).not.toContain("Calling ·");
    expect(out).toContain("Waiting for you");
    expect(out).toContain("All clear.");
    expect(out).toContain("Your business"); // no app name set: same fallback as the text version
  });
});
