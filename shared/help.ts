/**
 * The in-app guide: what each feature does, where it is and how to use it. The assistant answers "how does X work?"
 * from here (get_platform_help), so answers about the product are as exact as answers about the data.
 * Keep it to what is built; one entry per feature. Unit-tested in server/tests/inbound.test.ts.
 */

export interface HelpTopic {
  key: string;
  title: string;
  /** Words people use for it (matched case-insensitively). */
  keywords: string[];
  where: { label: string; link: string };
  summary: string;
  steps: string[];
}

export const HELP_TOPICS: readonly HelpTopic[] = [
  {
    key: "lead-intake",
    title: "Lead intake (lead sources)",
    keywords: ["intake", "lead source", "sources", "webhook", "zapier", "make", "api lead", "inbound", "capture leads", "import leads", "new leads come"],
    where: { label: "CRM → Lead intake → Sources", link: "/app/crm/inbound" },
    summary: "Brings leads in from other systems and your website. Each lead keeps where it came from (source, UTM tags, form, page) and the same person is never a second lead: their open lead is updated instead.",
    steps: [
      "Webhook URL: add a source of type Webhook URL (e.g. \"Facebook ads via Zapier\"), copy its private URL and use it in Zapier / Make / your ad platform (POST, JSON or form fields).",
      "API: create a key with the \"Send Leads\" scope in Settings → Developer and POST leads to /api/v1/leads.",
      "Fields like name, phone, email, message, utm_source… are recognised automatically; unusual payloads can be mapped (e.g. phone ← data.contact.mobile).",
      "Every lead shows its source and UTM in the CRM lead drawer; repeat enquiries are listed on the same lead.",
    ],
  },
  {
    key: "website-forms",
    title: "Website forms and chatbot leads",
    keywords: ["website form", "form", "embed", "lead form", "snippet", "chatbot lead", "chat lead", "captcha", "spam", "turnstile"],
    where: { label: "CRM → Lead intake → Sources (Website form)", link: "/app/crm/inbound" },
    summary: "A form on your website (ready-made or your own form captured) sends leads straight into the CRM with source \"Website form\". Leads your website chatbot collects become CRM leads linked to the chat transcript.",
    steps: [
      "Add a source of type Website form, choose its fields and texts, and paste the code it shows on your site.",
      "Or keep your own HTML form: add data-paicall-capture=\"…\" to it and the same script.",
      "Spam protection is built in (hidden honeypot field, timing, rate limit); you can limit it to your websites and add a Cloudflare Turnstile captcha.",
      "Chatbot leads need nothing: they appear as \"Website chat\" leads with a link to the transcript.",
    ],
  },
  {
    key: "instant-response",
    title: "Instant response (speed to lead)",
    keywords: ["instant response", "speed to lead", "auto reply", "respond to leads", "after hours", "business hours", "first response", "response time"],
    where: { label: "CRM → Lead intake → Instant response", link: "/app/crm/inbound?tab=response" },
    summary: "Answers every new lead within seconds on the best channel — AI call, WhatsApp template, SMS or email — trying the next one when a channel can't reach them. In business hours and after hours can use different channels and texts.",
    steps: [
      "Turn on \"Answer new leads automatically\" and set business hours.",
      "Put the channels in order for in hours and after hours (e.g. call → WhatsApp → SMS); add different orders per source if needed.",
      "Set each channel: the campaign whose agent calls, the approved WhatsApp template, the SMS number and texts, the email texts.",
      "Each lead shows its first response (channel and seconds) and every channel tried. Do-not-call, opt-outs and calling hours are respected.",
    ],
  },
  {
    key: "lead-routing",
    title: "Lead routing (assigning leads to sales reps)",
    keywords: ["routing", "assign", "assignment", "round robin", "sales rep", "reps", "sla", "reassign", "who gets the lead", "off shift"],
    where: { label: "CRM → Lead intake → Routing", link: "/app/crm/inbound?tab=routing" },
    summary: "Gives each new lead to the right sales rep automatically by rules (round robin or fewest open leads), skipping reps who are off shift, away or at their limit, and moves it on when it isn't contacted in time (SLA).",
    steps: [
      "Add reps (you or team members) with working hours, languages, countries, products and an optional limit.",
      "Add rules: which leads (source, language, country, product, value) and which reps; the first matching rule wins.",
      "Turn on automatic assignment, choose every new lead or only AI-qualified ones, and set the SLA minutes.",
      "Not contacted in time → the next rep and an alert; \"Mark contacted\" on the lead stops the timer.",
    ],
  },
  {
    key: "assistant",
    title: "The assistant",
    keywords: ["assistant", "ai assistant", "chat with ai", "ask ai", "ctrl+j", "confirm"],
    where: { label: "Assistant button in the top bar (Ctrl+J)", link: "/app" },
    summary: "Answers questions from your data with links to the records, and does things for you; every change waits for your Confirm and follows your role and approval rules.",
    steps: ["Ask in plain words (\"How many leads came in this week?\").", "For a change it shows a card with the real records — press Confirm or Cancel.", "Your chats are kept under the history button."],
  },
  {
    key: "briefing",
    title: "Briefing",
    keywords: ["briefing", "what's happening today", "daily summary", "morning report", "campaign performance"],
    where: { label: "Briefing (sidebar)", link: "/app/briefing" },
    summary: "Today at a glance: check-ins and check-outs, cleaning, guest issues, maintenance, yesterday's calling results and what waits for you. Can be sent every morning by email or WhatsApp.",
    steps: ["Open Briefing, or ask the assistant \"What's happening today?\".", "Turn on Morning briefing at the bottom, choose the time, days and channels."],
  },
  {
    key: "attention",
    title: "Needs attention",
    keywords: ["needs attention", "attention", "pending decisions", "to do", "alerts list"],
    where: { label: "Needs attention (⚠ in the top bar)", link: "/app/attention" },
    summary: "One list of everything waiting for a person across the business — approvals, emergencies, conversations waiting, overdue tasks, finance checks, hot leads — most urgent first, with Approve / Reject / Resolve buttons.",
    steps: ["Open it from the ⚠ icon; filter by kind; act on items or open them."],
  },
  {
    key: "notifications",
    title: "Notification settings",
    keywords: ["notification", "notifications", "alerts", "quiet hours", "digest", "push", "email alerts", "whatsapp alerts"],
    where: { label: "Settings → Notifications", link: "/app/settings?tab=notifications" },
    summary: "For each kind of notification choose in-app, email (instant or daily digest), WhatsApp, SMS and push; set quiet hours (critical alerts still go out) and where alerts go.",
    steps: ["Set the channels per type and Save.", "Turn on push in your browser with the button.", "Recent sends shows what went out and why something did not."],
  },
  {
    key: "search",
    title: "Global search",
    keywords: ["search", "find", "ctrl+k", "look up"],
    where: { label: "Search box in the top bar (Ctrl+K)", link: "/app" },
    summary: "Finds contacts, leads, calls, conversations, properties, bookings, tasks, tickets, invoices, suppliers and campaigns by name, email, phone number (any format) or #number.",
    steps: ["Press Ctrl+K and type.", "Recently opened records show when the box is empty."],
  },
  {
    key: "approvals",
    title: "Approvals",
    keywords: ["approval", "approvals", "approve", "rules", "audit log"],
    where: { label: "Approvals (sidebar)", link: "/app/approvals" },
    summary: "Decides which AI actions run on their own, need a person's approval or are forbidden; every decision and AI action is in the audit log.",
    steps: ["Set rules per action (and per AI agent).", "Approve or reject requests on the Approvals page, by email or WhatsApp."],
  },
  {
    key: "automations",
    title: "Automations",
    keywords: ["automation", "automations", "workflow", "sequence", "trigger"],
    where: { label: "Automations (sidebar)", link: "/app/automations" },
    summary: "Workflows that react to events (a new lead, a message, a call, a booking, an overdue task) with steps like email, SMS, WhatsApp, a call, waits, conditions, tasks and approvals.",
    steps: ["Create an automation, choose its trigger, add steps, then activate it."],
  },
];

const norm = (s: string) => s.toLowerCase().replace(/[^\p{L}\p{N}+ ]/gu, " ").replace(/\s+/g, " ").trim();

/** The topics that fit a question, best first (an exact key or title wins). Empty question → all topics. */
export function findHelp(question: string | undefined): HelpTopic[] {
  const q = norm(question ?? "");
  if (!q) return [...HELP_TOPICS];
  const scored = HELP_TOPICS.map((t) => {
    let score = 0;
    if (q === t.key.replace(/-/g, " ") || q === norm(t.title)) score += 100;
    for (const k of t.keywords) if (q.includes(norm(k))) score += 10 + k.length;
    for (const word of q.split(" ").filter((w) => w.length > 3)) {
      if (norm(t.title).includes(word)) score += 3;
      if (t.keywords.some((k) => norm(k).includes(word))) score += 2;
    }
    return { t, score };
  }).filter((x) => x.score > 0);
  scored.sort((a, b) => b.score - a.score);
  // Only topics nearly as relevant as the best one (a passing word must not pull in another feature).
  return scored.filter((x) => x.score >= scored[0]?.score * 0.6).map((x) => x.t);
}
