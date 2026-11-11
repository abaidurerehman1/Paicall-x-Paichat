/**
 * PRO-05 web research helpers (page reading, allow-list, page choice, evidence check); CMP-08 email designs (rendering
 * for email clients, safety, checks); INB-04 ad platform lead payloads; PRO-07 meeting times and reply rules. Pure.
 */
import { describe, expect, it } from "vitest";
import { checkDesign, DEFAULT_BRAND_KIT, designText, normalizeBrandKit, normalizeDesign, renderDesign, safeUrl, STARTER_DESIGNS, DesignInputError } from "@shared/email-design";
import { onDomain, parsePage, pickPages, ruleFindings, siteDomain, verifyFindings } from "@shared/web-research";
import { parseGoogleAdsLead, parseLinkedInLead, parseTikTokLead, toLeadPayload, urnId } from "@shared/ad-leads";
import { normalizeLead } from "@shared/inbound";
import { chooseSlots, normalizeProspectReplyPolicy, offerText, pickSlot, slotLabel, statusForIntent } from "@shared/prospect-replies";

const HOME = `<html><head><title>Acme Lets &amp; Homes</title><script>var x = "hidden@acme-lets.example"</script></head><body>
<nav><a href="/about-us">About us</a> <a href="https://www.acme-lets.example/contact">Contact</a> <a href="/team">Our team</a>
<a href="https://linkedin.com/company/acme">LinkedIn</a> <a href="/brochure.pdf">Brochure</a> <a href="/login">Log in</a> <a href="#top">Top</a></nav>
<h1>Holiday lets in Dubai</h1><p>Call us on <a href="tel:+971 4 555 1234">+971 4 555 1234</a> or write to <a href="mailto:Info@Acme-Lets.example?subject=Hi">info</a>.</p>
<footer>Acme Lets LLC, Bay Square 3, Business Bay</footer></body></html>`;

describe("PRO-05 reading a page", () => {
  const p = parsePage(HOME, "https://www.acme-lets.example/");
  it("gets the title, visible text, links, mailto and tel (not scripts)", () => {
    expect(p.title).toBe("Acme Lets & Homes");
    expect(p.text).toContain("Holiday lets in Dubai");
    expect(p.text).not.toContain("hidden@");
    expect(p.emails).toEqual(["info@acme-lets.example"]);
    expect(p.phones).toEqual(["+97145551234"]);
    expect(p.links.some((l) => l.url === "https://www.acme-lets.example/about-us")).toBe(true);
  });
  it("only picks contact / about / team pages on the allowed domain", () => {
    const pages = pickPages(p, "acme-lets.example");
    expect(pages[0]).toBe("https://www.acme-lets.example/contact");
    expect(pages).toEqual(expect.arrayContaining(["https://www.acme-lets.example/about-us", "https://www.acme-lets.example/team"]));
    expect(pages.some((u) => /linkedin|pdf|login/.test(u))).toBe(false);
  });
  it("matches domains and subdomains only", () => {
    expect(onDomain("www2.acme-lets.example", "acme-lets.example")).toBe(true);
    expect(onDomain("acme-lets.example.evil.com", "acme-lets.example")).toBe(false);
    expect(siteDomain("https://www.Acme.ae/x")).toBe("acme.ae");
    expect(siteDomain("sara@acme.ae")).toBe("acme.ae");
  });
  it("keeps only findings whose value is on the page they cite", () => {
    const out = verifyFindings([
      { field: "email", value: "info@acme-lets.example", confidence: 95, url: "https://www.acme-lets.example", quote: "" },
      { field: "company", value: "Acme Lets LLC", confidence: 90, url: "https://www.acme-lets.example/", quote: "Acme Lets LLC" },
      { field: "name", value: "John Invented", confidence: 99, url: "https://www.acme-lets.example/", quote: "" },
      { field: "phone", value: "04 555 1234", confidence: 80, url: "https://www.acme-lets.example/", quote: "" },
      { field: "email", value: "x@other.example", confidence: 90, url: "https://elsewhere.example/", quote: "" },
      { field: "address", value: "Bay Square Building 3", confidence: 85, url: "https://www.acme-lets.example/", quote: "Bay Square 3, Business Bay" },
    ], [p]);
    expect(out.map((f) => f.field).sort()).toEqual(["address", "company", "email", "phone"]);
    expect(out.find((f) => f.field === "address")!.confidence).toBe(60); // only the quote is on the page
    expect(out.every((f) => f.url === p.url)).toBe(true);
  });
  it("finds emails on the company's own domain without AI", () => {
    const f = ruleFindings([p], "acme-lets.example");
    expect(f.find((x) => x.field === "email")).toMatchObject({ value: "info@acme-lets.example", confidence: 90 });
  });
});

describe("CMP-08 email designs", () => {
  const kit = normalizeBrandKit({ logoUrl: "https://cdn.example/logo.png", primaryColor: "#0EA5E9", font: "Georgia", footerText: "Palm Homes, Dubai", social: { instagram: "https://instagram.com/palm", facebook: "javascript:alert(1)" } });
  const design = normalizeDesign(STARTER_DESIGNS.find((s) => s.key === "newsletter")!.design);
  const html = renderDesign(design, kit, { title: "News" });

  it("renders a table-based, inline-styled, 600px email with mobile and Outlook rules", () => {
    expect(html).toMatch(/^<!DOCTYPE html/);
    expect(html).toContain('class="container" width="600"');
    expect(html).toContain("@media only screen and (max-width:620px)");
    expect(html).toContain("<!--[if mso]>");
    expect(html).toContain('src="https://cdn.example/logo.png"');
    expect(html).toContain("Georgia, 'Times New Roman', serif");
    expect(html).not.toMatch(/display\s*:\s*(flex|grid)/);
    expect(checkDesign(design, html).filter((i) => i.level === "error")).toEqual([]);
  });
  it("makes Outlook-safe buttons and keeps tokens for personalisation", () => {
    const d = normalizeDesign({ preheader: "Hi", blocks: [{ type: "text", text: "Hi {{contact.firstName|there}}, **bold** and [our site](https://palm.example)" }, { type: "button", label: "Book a viewing", url: "https://palm.example/book" }] });
    const h = renderDesign(d, kit);
    expect(h).toContain("v:roundrect");
    expect(h).toContain('href="https://palm.example/book"');
    expect(h).toContain("{{contact.firstName|there}}");
    expect(h).toContain("<strong>bold</strong>");
    expect(h).toContain('<a href="https://palm.example" style="color:#0ea5e9;');
  });
  it("never lets scripts or unsafe links in", () => {
    const d = normalizeDesign({ preheader: "", blocks: [{ type: "text", text: "<script>alert(1)</script> [x](javascript:alert(1))" }, { type: "button", label: "Go", url: "javascript:alert(1)" }] });
    const h = renderDesign(d, kit);
    expect(h).not.toContain("<script>");
    expect(h).not.toContain("javascript:");
    expect(kit.social.facebook).toBe("");
    expect(safeUrl("data:text/html;base64,xx")).toBe("");
    expect(checkDesign(d, h).some((i) => /has no link/.test(i.message))).toBe(true);
  });
  it("checks for what breaks in inboxes", () => {
    const imgOnly = normalizeDesign({ preheader: "", blocks: [{ type: "image", src: "https://x.example/a.png" }] });
    const issues = checkDesign(imgOnly, renderDesign(imgOnly, kit)).map((i) => i.message).join(" ");
    expect(issues).toMatch(/no text/);
    expect(issues).toMatch(/alt text/);
    const big = normalizeDesign({ preheader: "x", blocks: Array.from({ length: 30 }, () => ({ type: "text", text: "word ".repeat(900) })) });
    expect(checkDesign(big, renderDesign(big, kit)).some((i) => /Gmail cuts/.test(i.message))).toBe(true);
  });
  it("validates designs and brand kits", () => {
    expect(() => normalizeDesign({ blocks: [{ type: "video" }] })).toThrow(DesignInputError);
    expect(normalizeBrandKit({ primaryColor: "red", font: "Comic Sans" })).toMatchObject({ primaryColor: DEFAULT_BRAND_KIT.primaryColor, font: "Arial" });
    expect(designText(design, kit)).toContain("Read more (https://example.com)");
  });
});

// ── INB-04 ───────────────────────────────────────────────────────────────────────────

describe("INB-04 ad platform leads", () => {
  it("reads a Google Ads lead form webhook with its attribution", () => {
    const g = parseGoogleAdsLead({
      lead_id: "TeSter-123", api_version: "1.0", form_id: 4000, campaign_id: 5000, adgroup_id: 6000, creative_id: 7000, gcl_id: "gcl-abc", google_key: "k1", is_test: true,
      user_column_data: [
        { column_name: "Full Name", string_value: "Sara Khan", column_id: "FULL_NAME" }, { column_name: "User Email", string_value: "sara@example.com", column_id: "EMAIL" },
        { column_name: "User Phone", string_value: "+971501112222", column_id: "PHONE_NUMBER" }, { column_name: "Budget range?", string_value: "1-2M", column_id: "budget_range" },
      ],
    });
    expect(g).toMatchObject({ externalId: "TeSter-123", key: "k1", fields: { name: "Sara Khan", email: "sara@example.com", phone: "+971501112222", budget_range: "1-2M" } });
    expect(g.ad).toEqual({ platform: "google_ads", campaignId: "5000", adGroupId: "6000", adId: "7000", formId: "4000", clickId: "gcl-abc", test: true });
    const lead = normalizeLead(toLeadPayload(g));
    expect(lead).toMatchObject({ firstName: "Sara", lastName: "Khan", email: "sara@example.com", phone: "+971501112222" });
    expect(lead.customFields).not.toHaveProperty("external_id"); // the lead id is the external reference, not a field
    expect(lead.attribution.utm).toMatchObject({ source: "google", medium: "cpc", campaign: "5000", content: "7000", term: "6000" });
    expect(lead.attribution.ad).toMatchObject({ platform: "google_ads", clickId: "gcl-abc", test: true });
    expect(lead.customFields).not.toHaveProperty("_ad");
  });
  it("reads TikTok leads in the shapes TikTok sends", () => {
    const list = parseTikTokLead({ lead_id: "t1", campaign_name: "Spring", ad_name: "Video A", form_name: "Viewing form", fields: [{ name: "Name", value: "Omar" }, { name: "Phone number", value: "+971502223333" }] });
    expect(list).toMatchObject({ externalId: "t1", fields: { name: "Omar", phone: "+971502223333" }, ad: { platform: "tiktok", campaignName: "Spring", adName: "Video A", formName: "Viewing form" } });
    const obj = parseTikTokLead({ data: { lead_id: "t2", user_info: { email: "lina@example.com", "full name": "Lina" } } });
    expect(obj.fields).toEqual({ email: "lina@example.com", name: "Lina" });
    expect(() => parseTikTokLead({ fields: [] })).toThrow(/lead_id/);
  });
  it("reads a LinkedIn lead form response with its form's questions", () => {
    const l = parseLinkedInLead({
      id: "resp-9", testLead: true, versionedLeadGenFormUrn: "urn:li:versionedLeadGenForm:(urn:li:leadGenForm:321,2)",
      leadMetadata: { sponsoredLeadMetadata: { campaign: "urn:li:sponsoredCampaign:654" } },
      formResponse: { answers: [{ questionId: 1, answerDetails: { textQuestionAnswer: { answer: "Jane" } } }, { questionId: 2, answerDetails: { textQuestionAnswer: { answer: "jane@corp.example" } } }, { questionId: 3, answerDetails: { textQuestionAnswer: { answer: "Corp" } } }] },
    }, [{ questionId: 1, predefinedField: "FIRST_NAME" }, { questionId: 2, predefinedField: "EMAIL" }, { questionId: 3, predefinedField: "COMPANY_NAME" }]);
    expect(l).toMatchObject({ externalId: "resp-9", fields: { first_name: "Jane", email: "jane@corp.example", company: "Corp" }, ad: { platform: "linkedin", campaignId: "654", formId: "321", test: true } });
    expect(urnId("urn:li:organization:42")).toBe("42");
  });
});

// ── PRO-07 ───────────────────────────────────────────────────────────────────────────

describe("PRO-07 reply handling", () => {
  const days = [{ date: "2026-11-16", slots: ["09:00", "10:00", "14:00", "15:00"] }, { date: "2026-11-17", slots: ["10:00", "14:00"] }, { date: "2026-11-18", slots: ["11:00"] }];
  const slots = chooseSlots(days, 3);
  it("offers 3 times on different days, mornings and afternoons", () => {
    expect(slots.map((s) => `${s.date} ${s.time}`)).toEqual(["2026-11-16 10:00", "2026-11-17 14:00", "2026-11-18 11:00"]);
    expect(slotLabel("2026-11-16", "14:30")).toBe("Monday 16 Nov at 2:30 pm");
    expect(chooseSlots(days, 3, { date: "2026-11-16", time: "12:00" })[0]).toMatchObject({ date: "2026-11-16", time: "14:00" });
    expect(offerText({ firstName: "Ali", slots, minutes: 30, title: "Introduction call", business: "Palm Homes" })).toMatch(/1\. Monday 16 Nov at 10 am/);
  });
  it("understands which time a reply picks, and doesn't guess", () => {
    expect(pickSlot("2", slots)).toBe(1);
    expect(pickSlot("Option 3 please", slots)).toBe(2);
    expect(pickSlot("The first one works", slots)).toBe(0);
    expect(pickSlot("Tuesday at 2pm is good", slots)).toBe(1);
    expect(pickSlot("wednesday", slots)).toBe(2);
    expect(pickSlot("None of these, next week?", slots)).toBeNull();
    expect(pickSlot("Can you call me?", slots)).toBeNull();
  });
  it("maps reply types to statuses and keeps the policy within limits", () => {
    expect([statusForIntent("interested"), statusForIntent("not_interested"), statusForIntent("wrong_person"), statusForIntent("not_now")]).toEqual(["interested", "lost", "lost", null]);
    expect(normalizeProspectReplyPolicy({ answerQuestions: "maybe", meetingMinutes: 500 })).toMatchObject({ answerQuestions: "auto", meetingMinutes: 120 });
  });
});
