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
    steps: [
      "Ask in plain words (\"How many leads came in this week?\", \"How do I run a messaging campaign?\").",
      "Ask it to do things: create an AI employee or voice agent, create a call campaign and choose who it calls, draft and send a messaging campaign, add a lead, create a task, a booking or a maintenance ticket, book a supplier, pause or start a campaign, reply in a conversation.",
      "For a change it shows a card with the real records — press Confirm or Cancel. Nothing changes before you confirm, and your role and approval rules apply.",
      "Your chats are kept under the history button.",
    ],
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
    steps: [
      "Automations → New: choose the trigger (e.g. Manual, lead created, lead moved to a stage), add steps (Notify staff, Wait, Update contact, email, SMS, WhatsApp, call, condition, task, approval).",
      "Under Rules set allowed hours and stop rules (e.g. stop when the contact replies or unsubscribes).",
      "Activate it. A Manual automation starts with Enroll (by tag, list or contact); \"Contacts & log\" shows each step for each contact.",
      "The Replies tab lists replies to campaigns with their intent (interested, out of office, unsubscribe…); correcting an intent updates the lead.",
    ],
  },

  // ── Home ─────────────────────────────────────────────────────────────────────────────
  {
    key: "dashboard",
    title: "Dashboard (command dashboard)",
    keywords: ["dashboard", "home page", "widgets", "customize dashboard", "command dashboard", "start page"],
    where: { label: "Dashboard (sidebar, /app)", link: "/app" },
    summary: "Widgets for what your AI employees did and what needs you, ordered for your industry (e.g. arrivals, cleaning, issues and approvals first for holiday homes). Each widget links to its page.",
    steps: ["Open Dashboard.", "Click Customize to remove, move or add widgets, then Save; the order is kept for you.", "Reset brings back your industry's default."],
  },
  {
    key: "setup-wizard",
    title: "Setup wizard (industry onboarding)",
    keywords: ["setup wizard", "onboarding", "get started", "first setup", "choose industry", "industry"],
    where: { label: "Opens after sign-up (or /app/onboarding)", link: "/app/onboarding" },
    summary: "Sets the account up for your industry in a few steps: business details, which modules are on, and an industry pack with ready AI employees, pipelines and templates.",
    steps: ["Choose your industry (e.g. Real estate, Holiday homes, Clinic, Construction).", "Check the business details and modules, then install the suggested pack.", "Modules you don't need are switched off (you can change them later in Settings → Business)."],
  },
  {
    key: "industry-packs",
    title: "Industry packs",
    keywords: ["industry pack", "packs", "template pack", "real estate pack", "holiday homes pack", "clinic pack", "construction pack", "install pack"],
    where: { label: "Settings → Business → Industry packs", link: "/app/settings?tab=business" },
    summary: "One click installs a complete set-up for an industry: AI employees with working chatbots, pipelines and stages, fields, message templates, task templates and automations — in English or Arabic.",
    steps: [
      "Settings → Business → Industry packs → choose a pack (Real estate, Holiday homes, Clinic / appointments, Construction & services) and its language → Install.",
      "Real estate adds Buyers, Tenants and Landlords & owners pipelines and an assistant that books viewings in the assigned rep's calendar.",
      "Construction adds the Quotes pipeline, quote follow-ups until accepted or declined, and job tasks for the field team.",
      "Test runs the pack's checks (e.g. Tests 6/6).",
    ],
  },
  {
    key: "business-settings",
    title: "Business settings and modules",
    keywords: ["business settings", "modules", "switch off", "turn off module", "feature switch", "business profile", "conversation history", "data retention", "time zone"],
    where: { label: "Settings → Business", link: "/app/settings?tab=business" },
    summary: "Your business profile and which modules are on (e.g. website chatbots, holiday homes, finance). A module switched off disappears from the menu. Also sets how long conversation history and personal data are kept.",
    steps: ["Settings → Business → switch a module off or on; its menu section hides or returns.", "Set Conversation history (e.g. 1 year) and Data retention (e.g. 30 days) to delete older messages automatically."],
  },
  {
    key: "team",
    title: "Team members and roles",
    keywords: ["team", "team member", "add user", "invite", "roles", "permissions", "staff login", "team login"],
    where: { label: "Settings → Team", link: "/app/settings?tab=team" },
    summary: "Add people to your account with a role; each one sees and does only what the role allows (the assistant, search and Needs attention follow the same role). Finance, Holiday homes (properties / maintenance) and Prospecting are hidden until you tick them on the role.",
    steps: ["Settings → Team → add a member with a role.", "To share money, properties or prospects: edit the role and tick Finance, Holiday homes → Properties or Maintenance, or Prospecting (see / create / edit / delete).", "They sign in at /team/login and only see what their role allows."],
  },
  {
    key: "custom-fields",
    title: "Custom fields",
    keywords: ["custom field", "fields", "extra field", "lead field", "contact field"],
    where: { label: "Settings → Custom fields", link: "/app/settings?tab=fields" },
    summary: "Your own fields on leads and contacts (text, number, date, choice…), shown on records, in filters and to the AI.",
    steps: ["Settings → Custom fields → add a field, choose its type and where it shows.", "Fill it on a lead or contact; filter and export by it."],
  },
  {
    key: "integrations",
    title: "Integrations (connected accounts)",
    keywords: ["integration", "integrations", "connect", "google calendar", "outlook", "hubspot", "xero", "quickbooks", "google sheets", "hostaway", "reconnect", "sync now"],
    where: { label: "Settings → Integrations", link: "/app/integrations" },
    summary: "Connects outside accounts — Google / Outlook calendar and mail, HubSpot, Hostaway, Xero, QuickBooks, Google Sheets, Meta lead ads — with health, logs and Sync now.",
    steps: [
      "Integrations → Connect on the service and sign in (an admin must first save the service's keys in Admin → Integrations).",
      "A healthy connection shows green \"Healthy\"; Sync now and the Logs show each sync.",
      "If access is removed it turns red with Reconnect and you get a notification. Disconnect removes it.",
      "Accounting (Xero / QuickBooks / Google Sheets): Sync settings chooses the start date, accounts and whether invoice files are attached.",
    ],
  },
  {
    key: "billing",
    title: "Billing, credits and usage",
    keywords: ["billing", "credits", "plan", "upgrade", "usage", "allowance", "buy credits", "subscription", "invoice for my plan"],
    where: { label: "Finance → Billing & Credits", link: "/app/billing" },
    summary: "Your plan, credit balance, chat messages, chatbots and usage of each allowance (SMS, WhatsApp, email, AI, call minutes, properties), with upgrade and credit purchase.",
    steps: ["Open Billing & Credits to see Your plan and credits.", "The Usage panel shows each allowance (e.g. \"2 emails of 1\") and an upgrade banner when you go over."],
  },
  {
    key: "developer-api",
    title: "API keys (developers)",
    keywords: ["api key", "api", "developer", "rest api", "mcp", "scopes", "integrate my system"],
    where: { label: "Settings → Developer", link: "/app/settings?tab=developer" },
    summary: "API keys with scopes for the REST API and MCP (AI clients), e.g. finance:read and finance:write; changes made by AI clients follow your approval rules.",
    steps: ["Settings → Developer → create a key and tick its scopes.", "Use it with the REST API (e.g. POST /api/v1/leads) or an MCP client."],
  },
  {
    key: "chatbot-api",
    title: "Chatbot API (your own app talks to your chatbot)",
    keywords: ["chatbot api", "chat api", "chat api key", "v1/chat", "chatbot in my app", "my own chat window", "mobile app chatbot"],
    where: { label: "Settings → Integrations → Chatbot API keys", link: "/app/chat/api-keys" },
    summary: "Keys (cbai_…) that let your own app or website send a visitor's message to one of your chatbots and get its reply, instead of using the website widget. Needs a paid plan. They only reach chatbots; REST API and MCP keys are in Settings → Developer.",
    steps: ["Integrations → Chatbot API keys → create a key and copy it (it is shown once).", "POST /api/v1/chat with the X-Api-Key header, your chatbot_id and the message; Chatbot API docs has an example."],
  },

  // ── AI employees ─────────────────────────────────────────────────────────────────────
  {
    key: "ai-employees",
    title: "AI employees",
    keywords: ["ai employee", "ai employees", "employee", "create employee", "new employee", "receptionist", "sales agent", "ai worker", "channels", "playbook", "versions", "roll back"],
    where: { label: "AI Employees → All employees", link: "/app/ai-employees" },
    summary: "One AI employee works on several channels — phone, website chat, WhatsApp, SMS, email, Messenger/Instagram — with the same instructions, knowledge and tools.",
    steps: [
      "AI Employees → All employees → New: name, role, objectives and the channels (e.g. Phone and Website chat).",
      "Build it from the Playbook (objective, questions to ask, objections and approved answers, escalation rules) — no prompt writing needed — or write instructions.",
      "Give it knowledge from the Knowledge library and tools (book appointments, create leads, hand over…).",
      "Phone card: the same settings as the Agents page — engine and voice, language and AI model, first message, call actions — and its phone number (Phone number tab).",
      "Website chat card: the same look as the chatbot builder — welcome message, colour, name & email form, voice, widget.",
      "Versions keeps every save; Roll back restores an earlier playbook on phone and chat.",
      "Or ask the assistant: \"Create an AI receptionist for phone and website chat\".",
    ],
  },
  {
    key: "voice-agents",
    title: "Voice agents (phone)",
    keywords: ["agent", "agents", "voice agent", "create agent", "new agent", "phone agent", "call agent", "incoming agent", "flow agent", "inbound calls"],
    where: { label: "AI Employees → Agents", link: "/app/agents" },
    summary: "AI agents that make and answer phone calls with a chosen voice, first message, knowledge and tools (booking, forms, transfer).",
    steps: [
      "Agents → Create: choose Incoming (prompt + voice) or Flow (a visual flow), the name, voice, language and first message.",
      "Connect a phone number to it in Phone Numbers / Incoming Connections (or in its AI employee's Phone card → Phone number) for inbound calls, or use it in a campaign for outbound calls.",
      "Test it in the sandbox (flask button) before going live.",
      "Or ask the assistant: \"Create a voice agent for appointment booking in English with a female British voice\".",
    ],
  },
  {
    key: "agent-sandbox",
    title: "Agent test sandbox",
    keywords: ["sandbox", "test agent", "test my agent", "scenarios", "run all", "flask"],
    where: { label: "AI Employees → Agents → flask button", link: "/app/agents" },
    summary: "Chat with an agent as a customer with its real greeting and tools — nothing is booked or charged — and run saved scenarios that pass or fail with reasons.",
    steps: ["Agents → flask button → Chat: type as the customer.", "Sandbox → Run all: each scenario shows Passed or Failed; open one for each check and the conversation.", "After you edit and save the agent the scenarios run again; Version history shows \"Scenarios x/y\"."],
  },
  {
    key: "agent-performance",
    title: "AI employee performance",
    keywords: ["agent performance", "performance", "kpi", "agent kpis", "how is my agent doing", "agent results"],
    where: { label: "AI Employees → Performance", link: "/app/agent-performance" },
    summary: "Every AI employee's KPIs and daily trend for chosen dates and channel; click a number to open those conversations.",
    steps: ["Pick dates and a channel.", "Click any KPI number, then Open, to land on that conversation in the Inbox."],
  },
  {
    key: "knowledge",
    title: "Knowledge library",
    keywords: ["knowledge", "knowledge base", "knowledge library", "documents", "upload pdf", "faq", "price list", "rag"],
    where: { label: "AI Employees → Knowledge library", link: "/app/knowledge" },
    summary: "Documents, FAQs and price lists your AI employees answer from on phone and chat, showing the source.",
    steps: ["Upload a PDF or add an item (e.g. a price list).", "Give it to an AI employee; answers then show \"Source: …\".", "Edit and save: the next answer uses the new content."],
  },
  {
    key: "voices",
    title: "Voices and pronunciation",
    keywords: ["voice", "voices", "accent", "preview voice", "pronunciation", "pronounce", "voice per language", "multilingual", "elevenlabs"],
    where: { label: "AI Employees → Voices", link: "/app/voices" },
    summary: "Find voices by language, accent, gender, age and use case and preview them; set how words are pronounced on every call; give a multilingual agent a voice per language.",
    steps: [
      "Voices → Library: filter (e.g. Accent: British) and click Preview.",
      "Voices → Pronunciation: add a word and how to say it (e.g. JBR → J B R) → Save.",
      "Agents → edit → Voice → Voice per language: choose a voice for each extra language → Save.",
    ],
  },
  {
    key: "chatbots",
    title: "Website chatbots and the chat widget",
    keywords: ["chatbot", "chatbots", "website chat", "chat widget", "widget", "embed chat", "proactive message", "chatbot actions", "share chatbot", "visitor upload"],
    where: { label: "AI Employees → Chatbots", link: "/app/chat/chatbots" },
    summary: "Chatbots that answer website visitors from your knowledge, collect leads and take actions (book, create a lead, hand over). The widget can greet visitors on chosen pages and accept photos.",
    steps: [
      "Chatbots → create or open one; add knowledge and the welcome message.",
      "⋮ → Advanced builder → Actions: tick e.g. \"Book appointments\" and save.",
      "Widget tab: proactive message (delay, pages), visitor photo uploads, consent notice, language (Auto / English / Arabic).",
      "Share → copy the Floating chat button code and paste it on your site, or use the public page /chatbot/<id>.",
    ],
  },
  {
    key: "agent-permissions",
    title: "Agent permissions",
    keywords: ["agent permission", "agent permissions", "what the ai may do", "allow agent", "needs approval agent"],
    where: { label: "Approvals → Agent permissions", link: "/app/approvals" },
    summary: "For each AI agent or chatbot, choose which actions it may do alone, which need approval and which are not allowed.",
    steps: ["Approvals → Agent permissions → pick the agent → set e.g. \"Book an appointment\" to Needs approval → Save.", "The AI then tells the customer the team will confirm, and a request appears in Approvals."],
  },

  // ── Conversations ────────────────────────────────────────────────────────────────────
  {
    key: "inbox",
    title: "Inbox (all conversations)",
    keywords: ["inbox", "conversation", "conversations", "reply", "messages", "unified inbox", "snooze", "mention", "note", "whatsapp chat", "take over", "handover", "human handover", "return to ai"],
    where: { label: "Conversations → Inbox", link: "/app/inbox" },
    summary: "Every conversation — website chat, WhatsApp, SMS, email, Messenger/Instagram, guest messages and calls — live in one place, with the contact's history alongside.",
    steps: [
      "New messages appear within about a second; open one and reply on the same channel.",
      "Add a note with @mention, snooze a conversation, set its status and who handles it (AI or a person).",
      "When a customer asks for a person you get an alert; Take over to reply yourself, then Return to AI. Handover rules sets the keywords that hand over.",
    ],
  },
  {
    key: "messaging-channels",
    title: "Messaging channels (WhatsApp, SMS, Messenger, Instagram, email)",
    keywords: ["whatsapp", "connect whatsapp", "sms", "text message", "messenger", "instagram", "facebook page", "mailbox", "gmail", "outlook mail", "imap", "ai answers", "template", "whatsapp template", "messaging settings"],
    where: { label: "Settings → Messaging", link: "/app/settings?tab=messaging" },
    summary: "Connects the channels customers write on and lets an AI employee answer them; STOP opts a person out, START opts back in.",
    steps: [
      "WhatsApp: \"Continue with Facebook\" to connect your number (or paste the Meta keys), then turn on \"AI answers\" with a chatbot. \"New template\" submits a template to Meta (pending until approved).",
      "SMS: connect a number, turn on AI answers and pick a chatbot.",
      "Messenger & Instagram: turn on AI answers and switch your page on.",
      "Mailboxes: connect Gmail, Outlook or IMAP and choose AI drafts or AI answers; replies stay in the same thread.",
    ],
  },
  {
    key: "calls",
    title: "Calls, live calls and callbacks",
    keywords: ["calls", "call history", "recording", "transcript", "live calls", "listen", "whisper", "warm transfer", "callback", "callbacks", "call outcome", "outcomes", "disposition"],
    where: { label: "Conversations → Calls (tabs: History, Live, Callbacks & outcomes)", link: "/app/calls" },
    summary: "Every call with recording, transcript and AI summary; live calls a supervisor can join; callbacks the AI promised and each call's outcome.",
    steps: [
      "Calls: open a call for its recording, transcript, summary and outcome.",
      "Live calls: listen, whisper to the AI, take over, or warm-transfer to a team member.",
      "Callbacks & outcomes: callbacks (\"call me back in 5 minutes\") with reschedule / cancel, and every call's outcome; \"needs follow-up\" calls create a task.",
    ],
  },

  // ── Campaigns ────────────────────────────────────────────────────────────────────────
  {
    key: "call-campaigns",
    title: "Call campaigns (outbound calling)",
    keywords: ["campaign", "campaigns", "call campaign", "outbound", "create campaign", "new campaign", "start campaign", "run campaign", "pause campaign", "recipients", "import contacts", "excel", "csv", "retry", "retries", "daily cap", "concurrency", "voicemail", "answering machine"],
    where: { label: "Campaigns → Campaigns", link: "/app/campaigns" },
    summary: "An AI agent calls a list of people. Each campaign has its agent, recipients, calling hours, retries, limits and results.",
    steps: [
      "Campaigns → New: name, the agent and the number to call from.",
      "Recipients: Import Excel/CSV (odd column names are mapped; only valid, non-duplicate numbers come in) or choose contact lists and segments (\"Leave out\" lists remove people).",
      "Settings: retries (e.g. 3 calls, 4 hours apart), calls at once and per day, voicemail (hang up, leave a recorded or AI message, or retry later).",
      "Start it. Do-not-call, consent and calling hours are respected.",
      "Or ask the assistant: \"Create a call campaign with my sales agent for the list Hot leads\".",
    ],
  },
  {
    key: "campaign-results",
    title: "Campaign analytics, A/B tests and costs",
    keywords: ["campaign analytics", "campaign results", "funnel", "heatmap", "best hours", "cost per appointment", "campaign cost", "a/b test", "ab test", "split test", "compare scripts", "email report"],
    where: { label: "Campaigns → a campaign → Analytics", link: "/app/campaigns" },
    summary: "A funnel matching the call-by-call CSV, best-hours heatmap, cost per appointment, campaign comparison, A/B tests of 2–4 agents or scripts, and a scheduled email report.",
    steps: [
      "Open a campaign → Analytics for the funnel, heatmap and comparison.",
      "Cost → Rates: set the credit value (and exchange rate) to see Total cost and Per appointment in your currency.",
      "A/B test: add 2–4 variants with shares; compare results with a confidence hint and apply the winner.",
      "Email report: schedule it or Send now.",
    ],
  },
  {
    key: "caller-ids",
    title: "Phone numbers and caller IDs",
    keywords: ["phone number", "phone numbers", "buy number", "caller id", "rotate numbers", "local presence", "number health", "spam flagged", "incoming connection"],
    where: { label: "Settings → Phone Numbers", link: "/app/phone-numbers" },
    summary: "Buy and manage numbers, connect them to agents for incoming calls, rotate caller IDs in campaigns and watch each number's health.",
    steps: [
      "Phone Numbers: buy a number; Incoming Connections links it to an agent.",
      "Campaign → Recipients → Caller IDs: switch on Rotate and tick 2+ numbers; each contact is called from the closest number.",
      "Number health → Check now: a number answering less than half your average is Flagged with the reason.",
    ],
  },
  {
    key: "calling-compliance",
    title: "Calling compliance (do-not-call and calling rules)",
    keywords: ["do not call", "dnc", "opt out calls", "calling rules", "calling hours", "consent", "ai disclosure", "call cap", "compliance", "blocked calls"],
    where: { label: "Calls → Compliance", link: "/app/calling-compliance" },
    summary: "A do-not-call list, calling rules (local calling hours, call caps, consent, AI disclosure) and a log of every call blocked or postponed.",
    steps: [
      "Do-not-call list: add a number, import a CSV or export; each entry shows its source, reason and date.",
      "Calling rules: turn on the AI disclosure, set the call cap per day and consent (e.g. Block without consent).",
      "Blocked & postponed shows calls not made and why (e.g. outside the person's local hours).",
    ],
  },
  {
    key: "messaging-campaigns",
    title: "Messaging campaigns (email, SMS, WhatsApp)",
    keywords: ["messaging campaign", "email campaign", "sms campaign", "whatsapp campaign", "newsletter", "bulk email", "sequence", "follow up email", "send to list", "write with ai", "launch campaign", "campaign report", "open rate"],
    where: { label: "Campaigns → Messaging campaigns", link: "/app/messaging-campaigns" },
    summary: "Email, SMS and WhatsApp campaigns and multi-step sequences with AI-written copy, previews, approvals, sending limits and a report per step.",
    steps: [
      "Messaging campaigns → New campaign: pick a list, then \"Write all with AI\" (or write the messages).",
      "Messages: build steps like Email → Wait → Condition \"not replied\" → Email, with send windows in the contact's time zone.",
      "Preview & test shows each message with the person's name and the unsubscribe footer; Send test.",
      "Launch: checks run first (spammy text, sending domain); then it waits for approval in Approvals if your rules say so.",
      "Report: opened, clicked, replied, appointments per step and channel. A high bounce rate pauses it automatically.",
      "Or ask the assistant: \"Follow up with everyone who hasn't responded\" — it drafts, shows the preview and sends only after you confirm.",
    ],
  },
  {
    key: "email-sending",
    title: "Email sending domain",
    keywords: ["email sending", "sending domain", "dns", "spf", "dkim", "dmarc", "verify domain", "bounce", "spam complaint", "deliverability"],
    where: { label: "Settings → Email Setup", link: "/app/email-sending" },
    summary: "Send campaigns from your own domain; bounces and spam complaints put addresses on the suppression list automatically.",
    steps: ["Email Sending → add e.g. mail.yourdomain.com.", "Add the DNS records it shows at your DNS host → Check DNS shows Verified.", "Send a test; it arrives from your domain."],
  },
  {
    key: "consent",
    title: "Unsubscribes and consent",
    keywords: ["unsubscribe", "unsubscribes", "consent", "opt out", "suppression", "stop messages", "gdpr consent"],
    where: { label: "Settings → Email Setup → Unsubscribes & Consent", link: "/app/messaging-consent" },
    summary: "Who unsubscribed or must not be messaged on each channel, and their consent; replies stay possible where the law allows.",
    steps: ["Search a person to see their status per channel.", "Add a manual suppression or record consent."],
  },
  {
    key: "email-designs",
    title: "Email designs",
    keywords: ["email design", "email template", "designer", "brand kit", "newsletter design", "html email"],
    where: { label: "Campaigns → Email designs", link: "/app/email-designs" },
    summary: "Drag-and-edit email designs with your brand kit, AI writing, desktop and mobile previews, used in campaign email steps.",
    steps: ["Set the Brand kit.", "Create a design from a starter, edit the blocks, use \"Write with AI\", check Desktop / Mobile and send a test.", "Pick the design in a campaign's email step."],
  },

  // ── CRM ──────────────────────────────────────────────────────────────────────────────
  {
    key: "contacts",
    title: "Contacts (one record per person)",
    keywords: ["contact", "contacts", "person", "customer record", "merge", "duplicate", "timeline", "export data", "delete data", "gdpr", "lists", "segment", "segments", "contact list"],
    where: { label: "CRM → Contacts", link: "/app/contacts" },
    summary: "Each person once, with their phones, emails, campaigns, conversations and full timeline (calls, chats, appointments). Lists and segments group people for campaigns.",
    steps: [
      "Open a person to see everything about them; Merge combines a duplicate into this person.",
      "Lists and segments: make a static list, or a segment (e.g. interested, not booked, active 30 days) that updates itself; use them in campaigns.",
      "Export data (JSON / CSV) or Delete all data for a person; their opt-out is kept.",
    ],
  },
  {
    key: "leads",
    title: "Leads (CRM board)",
    keywords: ["lead", "leads", "crm", "add lead", "new lead", "create lead", "lead stage", "kanban", "hot lead", "lead score", "chat leads", "duplicate leads", "merge leads", "channel"],
    where: { label: "CRM → Leads", link: "/app/crm" },
    summary: "One list of leads from every channel — calls, website chat, forms, ads, email, API — one lead per person, with its stage, source, qualification, owner and history.",
    steps: [
      "Filters → Channel: only the leads from one channel (e.g. Website chat, Call campaigns); a campaign narrows it to the leads it reached.",
      "Open a lead for its source, UTM, conversations, calls and notes.",
      "Drag it to another stage or use the stage menu.",
      "Duplicates (when shown): merge one person's open leads into one.",
      "Or ask the assistant: \"Add a lead: Sara, +971 50 111 2222, wants a 2-bed in Marina\".",
    ],
  },
  {
    key: "pipelines",
    title: "Pipelines",
    keywords: ["pipeline", "pipelines", "stages", "new pipeline", "sales pipeline", "deal stages"],
    where: { label: "CRM → Pipelines", link: "/app/crm/pipelines" },
    summary: "Separate pipelines with their own stages (e.g. Buyers, Tenants, Owners); a lead lives in one pipeline.",
    steps: ["Pipelines → New pipeline (e.g. \"Owners\") and its stages.", "Move a lead into it with the stage menu; it leaves the other board."],
  },
  {
    key: "lead-qualification",
    title: "Lead qualification",
    keywords: ["qualification", "qualify", "qualified lead", "budget", "lead questions", "scoring"],
    where: { label: "CRM → Lead intake → Qualification", link: "/app/crm/inbound?tab=qualification" },
    summary: "The questions that make a lead qualified (e.g. budget from 500,000); the AI fills them from conversations and forms.",
    steps: ["Add a question (e.g. budget, number, good from 500000) and switch it on.", "A lead whose answers fit shows \"qualified\" and can be assigned automatically."],
  },
  {
    key: "lead-follow-ups",
    title: "Follow-ups for leads who don't reply",
    keywords: ["follow up", "follow-ups", "no response", "no answer", "chase leads", "nurture"],
    where: { label: "CRM → Lead intake → Follow-ups", link: "/app/crm/inbound?tab=followups" },
    summary: "Keeps contacting new leads who don't reply, on a schedule; a lead that never replies ends as no answer with the lost reason \"no response\".",
    steps: ["Follow-ups → Create, set the steps and switch it on."],
  },
  {
    key: "lead-alerts",
    title: "Staff alerts for hot leads",
    keywords: ["staff alert", "hot lead alert", "notify rep", "speak to a person", "lead alert", "alerts"],
    where: { label: "CRM → Lead intake → Alerts", link: "/app/crm/inbound?tab=alerts" },
    summary: "Alerts a rep within seconds (WhatsApp, SMS, email, push) when a lead is hot or asks for a real person.",
    steps: ["On the rep's card turn on WhatsApp alerts with their number.", "Choose which events alert (hot lead, asks for a person…)."],
  },
  {
    key: "lead-funnel",
    title: "Lead funnel report",
    keywords: ["funnel", "lead funnel", "conversion", "lost reasons", "lead report", "source report"],
    where: { label: "CRM → Lead intake → Funnel", link: "/app/crm/inbound?tab=funnel" },
    summary: "Response time, qualified, booked, won and lost for each lead source, plus the lost reasons.",
    steps: ["Pick a date range and split by lead source."],
  },
  {
    key: "ad-lead-forms",
    title: "Ad lead forms (Facebook, Instagram, Google, TikTok, LinkedIn)",
    keywords: ["lead ads", "facebook lead", "instagram lead", "meta lead ads", "google ads", "tiktok", "linkedin", "lead form ads"],
    where: { label: "CRM → Lead intake → Sources", link: "/app/crm/inbound" },
    summary: "Leads from ad lead forms arrive in seconds with the campaign, ad and form they came from.",
    steps: [
      "Facebook / Instagram: Sources → Connect Facebook and switch a form on.",
      "Google Ads, TikTok, LinkedIn: New source of that type → paste the URL and key it shows into the ad platform → Send test data.",
    ],
  },
  {
    key: "appointments",
    title: "Appointments, calendars and reminders",
    keywords: ["appointment", "appointments", "booking", "book", "calendar", "google calendar", "reminder", "reschedule", "viewing", "meeting"],
    where: { label: "CRM → Appointments", link: "/app/flows/appointments" },
    summary: "Appointments booked by you or the AI, synced to your Google / Outlook calendar, with WhatsApp reminders and a reschedule link.",
    steps: ["Appointments → Calendar & reminders: choose your calendar and turn reminders on.", "Set working hours; the AI only offers free times.", "Each sales rep can connect their own calendar (Lead intake → Routing)."],
  },
  {
    key: "prospecting",
    title: "Prospecting (finding new customers)",
    keywords: ["prospecting", "prospect", "prospects", "find leads", "lead search", "web research", "owners", "find emails", "outreach", "brief"],
    where: { label: "CRM → Prospecting", link: "/app/prospecting" },
    summary: "Find new prospects from approved sources (Google Places, Companies House, Apify, imports), research their websites, review them, and run an outreach campaign that handles replies and books meetings.",
    steps: [
      "New search: type a brief (\"1-bed apartment owners in Business Bay, for rent\") → \"Read my brief\" → check the values → Save and search.",
      "Review: duplicates are merged; filter, bulk-approve, edit, merge or export.",
      "Web research: enter a website → Research these; every fact links to its page; unsure facts wait under To review.",
      "Campaign tab: \"Prepare with AI\", then \"Create the campaign\" with a daily limit; replies stop that prospect, \"interested\" gets free times, \"remove me\" opts out.",
    ],
  },

  // ── Operations ───────────────────────────────────────────────────────────────────────
  {
    key: "tasks",
    title: "Tasks",
    keywords: ["task", "tasks", "to do", "create task", "assign task", "follow-up task", "overdue", "escalation", "reminder", "template", "recurring", "repeat", "team performance", "on time"],
    where: { label: "Operations → Tasks", link: "/app/tasks" },
    summary: "Tasks for your team and field staff with assignment, reminders, escalation, templates, repeats and a history of every change.",
    steps: [
      "Add a task (or from a contact → Add task); the task page has Accept, Start, Delay with a reason and Complete.",
      "Not accepted in time: a reminder, then it moves to the next person with an escalation in its history.",
      "Tasks → Templates and repeats: e.g. \"Monthly AC service\" repeated for every property.",
      "Tasks → Team performance: on-time % per person for a period, with export.",
    ],
  },
  {
    key: "staff",
    title: "Staff and the staff app",
    keywords: ["staff", "field staff", "cleaner", "technician", "add staff", "staff app", "whatsapp tasks", "clock in", "mobile app"],
    where: { label: "Operations → Staff", link: "/app/staff" },
    summary: "Your field staff with skills, areas and WhatsApp. They get tasks on WhatsApp (Accept / Done, photos) or in the staff app, which works offline.",
    steps: ["Staff → Add staff (name + WhatsApp, skills, areas).", "On a task, Suggested shows the best people with reasons → Assign.", "📱 on a staff row → Make link: their phone shows today's tasks, clock in/out, checklists and photos."],
  },
  {
    key: "operations-calendar",
    title: "Operations calendar",
    keywords: ["operations calendar", "arrivals", "departures", "today", "cleaning schedule", "turnover", "turnovers", "ready"],
    where: { label: "Operations → Operations calendar", link: "/app/operations" },
    summary: "Today's arrivals, departures and cleans with the cleaner's name; a property turns Ready only after its clean and inspection are done.",
    steps: ["Open Operations calendar and choose Today or a date."],
  },
  {
    key: "properties",
    title: "Properties and reservations (holiday homes)",
    keywords: ["property", "properties", "add property", "reservation", "reservations", "booking", "ical", "airbnb", "booking.com", "hostaway", "pms", "supplies", "inventory", "restock", "owner", "owner statement", "owner portal"],
    where: { label: "Operations → Properties", link: "/app/properties" },
    summary: "Your properties with their details (what the AI knows), reservations from Hostaway or calendar links, supplies, owners and monthly owner statements.",
    steps: [
      "Properties → Add property with its details → Save; \"What the AI knows\" shows what guests can be told.",
      "Reservations → Add reservation, or connect Hostaway in Integrations, or paste an Airbnb / Booking.com iCal link under Calendar links.",
      "Property → Supplies: add items with par level and restock point; low stock creates a restock task.",
      "Owners tab: owners, their portal link and monthly statements.",
    ],
  },
  {
    key: "concierge",
    title: "Guest concierge (AI messaging with guests)",
    keywords: ["concierge", "guest messages", "guest", "wifi password", "early check in", "guest ai", "airbnb messages"],
    where: { label: "Operations → Properties → Concierge", link: "/app/properties?tab=concierge" },
    summary: "The AI answers guests from each property's details; requests it can't decide (e.g. early check-in) go to you, with an approval mode for checking answers first.",
    steps: ["Properties → Concierge → turn it on (approval mode optional).", "Guests asking e.g. \"What's the Wi-Fi password?\" get the answer; \"Can we check in early?\" is passed to you."],
  },
  {
    key: "cleaning",
    title: "Cleaning and turnover automation",
    keywords: ["cleaning", "clean", "turnover", "checkout clean", "housekeeping", "cleaner photos"],
    where: { label: "Operations → Properties → Turnovers", link: "/app/properties?tab=turnovers" },
    summary: "Each checkout creates a clean assigned to a cleaner automatically; the cleaner accepts and finishes on WhatsApp with photos; you're alerted if it isn't done before the next check-in.",
    steps: ["Add cleaners in Staff with their areas.", "Bookings create the cleans; a late one sends a WhatsApp alert with a \"Give to …\" button for a backup cleaner."],
  },
  {
    key: "smart-locks",
    title: "Smart locks and access codes",
    keywords: ["smart lock", "lock", "access code", "door code", "keyless"],
    where: { label: "Operations → Properties → a property → Smart lock", link: "/app/properties" },
    summary: "Time-limited door codes for each reservation, created before check-in and removed after check-out.",
    steps: ["Open a property → Smart lock → add the lock.", "Each reservation gets a code that works only during the stay."],
  },
  {
    key: "maintenance",
    title: "Maintenance, suppliers and quotes",
    keywords: ["maintenance", "ticket", "tickets", "repair", "broken", "supplier", "suppliers", "quote", "quotes", "rfq", "book supplier", "plumber", "electrician", "ac", "spend limit", "emergency"],
    where: { label: "Operations → Maintenance", link: "/app/maintenance" },
    summary: "Guest issues become tickets (emergencies alert you); suppliers get quote requests, the best quote is recommended, bookings over your limit wait for approval, and the supplier confirms and finishes on their job page.",
    steps: [
      "Maintenance → Suppliers: add suppliers (trade, areas, hours) or import a CSV; expired documents are flagged.",
      "On a ticket: Book supplier (only matching suppliers are suggested, with why) or request quotes from several suppliers.",
      "Quotes show price and time; \"Recommended\" explains why; Choose books that supplier.",
      "Spend rules: up to the limit it goes ahead; above it the owner approves (e.g. by WhatsApp).",
      "The supplier clicks Confirm, then Done with the amount and a photo; you Confirm fixed and the ticket closes.",
    ],
  },

  // ── Finance ──────────────────────────────────────────────────────────────────────────
  {
    key: "finance",
    title: "Finance: ledger, invoices and payments",
    keywords: ["finance", "ledger", "expense", "invoice", "payment", "receipt", "vat", "tax", "costs", "upload invoice", "ocr"],
    where: { label: "Finance → Ledger", link: "/app/finance" },
    summary: "Quotes, expenses, invoices and payments linked to tickets, properties and suppliers, with VAT; invoices and receipts can be uploaded and read by AI.",
    steps: [
      "On a ticket's Costs: Add invoice (e.g. VAT 5%) and Record payment.",
      "Finance → Invoices: upload an invoice or receipt; the AI reads supplier, amounts and dates for you to check.",
      "Finance → Ledger: filter by property, supplier, category and date.",
    ],
  },
  {
    key: "expense-approvals",
    title: "Expense approvals",
    keywords: ["expense approval", "approve expense", "approve an expense", "bulk approve", "spending approval"],
    where: { label: "Finance → Expense approvals", link: "/app/finance/approvals" },
    summary: "Expenses waiting for approval; approve one by one or bulk-approve those under your limit.",
    steps: ["Approve an item, or bulk-approve the ones under your limit; they move to Approved."],
  },
  {
    key: "finance-reports",
    title: "Finance reports and export",
    keywords: ["finance report", "profit", "report", "export", "spreadsheet", "excel export", "per property"],
    where: { label: "Finance → Reports", link: "/app/finance/reports" },
    summary: "Income, costs and profit by property, category and period, exported to a spreadsheet.",
    steps: ["Choose the period and grouping, then Export."],
  },
  {
    key: "finance-checks",
    title: "Finance checks (anomalies)",
    keywords: ["finance check", "checks", "missing invoice", "duplicate invoice", "overdue payment", "anomaly", "budget"],
    where: { label: "Finance → Checks", link: "/app/finance/checks" },
    summary: "Finds missing invoices, duplicates, overdue payments and budget overruns, each with a link.",
    steps: ["Check now → each problem shows with a link.", "Dismiss (with a note) or Resolve."],
  },
  {
    key: "accounting-sync",
    title: "Accounting sync (Xero, QuickBooks, Google Sheets)",
    keywords: ["xero", "quickbooks", "connect xero", "connect quickbooks", "accounting", "bills", "google sheet", "sheets", "accountant", "sync finance"],
    where: { label: "Settings → Integrations → Accounting", link: "/app/integrations" },
    summary: "Supplier invoices go to Xero or QuickBooks as bills with the invoice file attached; a Google Sheet \"Finance records\" stays up to date.",
    steps: ["Integrations → Xero / QuickBooks / Google Sheets → Connect.", "Sync settings: start date, draft or approved bills, accounts per category, attach files → Save.", "Each record shows where it was sent in its Accounting box; Sync now runs at once."],
  },
];

const norm = (s: string) => s.toLowerCase().replace(/[^\p{L}\p{N}+ ]/gu, " ").replace(/\s+/g, " ").trim();
const escape = (s: string) => s.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");

/** A keyword as whole words of the question ("lock" is not in "blocked"; "campaign" also matches "campaigns"). */
const keywordPattern = new Map<string, RegExp>();
function hasKeyword(q: string, keyword: string) {
  let re = keywordPattern.get(keyword);
  if (!re) {
    re = new RegExp(`(^| )${escape(norm(keyword))}(s|es)?( |$)`);
    keywordPattern.set(keyword, re);
  }
  return re.test(q);
}

/** The topics that fit a question, best first (an exact key or title wins). Empty question → all topics. */
export function findHelp(question: string | undefined): HelpTopic[] {
  const q = norm(question ?? "");
  if (!q) return [...HELP_TOPICS];
  const scored = HELP_TOPICS.map((t) => {
    let score = 0;
    if (q === t.key.replace(/-/g, " ") || q === norm(t.title)) score += 100;
    for (const k of t.keywords) if (hasKeyword(q, k)) score += 10 + k.length;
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
