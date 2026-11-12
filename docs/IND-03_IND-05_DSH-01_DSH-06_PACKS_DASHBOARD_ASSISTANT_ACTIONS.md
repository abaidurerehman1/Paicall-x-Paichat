# IND-03, IND-05, DSH-01, DSH-06: real-estate and construction packs, command dashboard, assistant actions

| Card | What it does | Where |
|---|---|---|
| IND-03 | The real-estate pack becomes a complete set-up: buyer, tenant and landlord pipelines; qualification on budget, area, bedrooms, move-in date and financing; AI employees that book viewings in the agent's own calendar; owner-outreach templates | **Settings → Business → Industry packs → Real estate**, or step 5 of the setup wizard |
| IND-05 | The construction & services pack: a site-visit booking assistant, quote follow-ups that run until the quote is accepted or declined, and the field team's tasks scheduled for every accepted job | **Industry packs → Construction & services**; **CRM → Pipelines → Quotes**; **Automations** |
| DSH-01 | The command dashboard: widgets for what the AI employees do and what needs attention, laid out for the business's industry, each linking to its page; anyone can add, remove and reorder widgets | **Dashboard** (`/app`) → **Customize** |
| DSH-06 | The assistant does the work: it drafts a campaign for chosen leads or for everyone who hasn't replied, asks for quotes from suppliers, and shows its steps. Nothing is sent before a preview and the person's **Confirm** | **Assistant** (header button, Ctrl+J) |

## IND-03: real-estate pack

**What one click installs:**
- **Three pipelines.** Each pipeline's won and lost stages go into the funnel settings.
  - **Buyers:** New, Qualified, Viewing booked, Offer made, Won, Lost.
  - **Tenants:** New, Qualified, Viewing booked, Application, Lease signed, Lost.
  - **Landlords & owners:** New owner lead, Contacted, Valuation booked, Listing signed, Lost.
- **Qualification fields on leads:**
  - Looking to (buy / rent / sell / let), Budget (AED), Property type, Bedrooms, Preferred area;
  - Move-in date, Financing (cash / mortgage pre-approved / mortgage needed), Property of interest.
- **AI employees**, each with a working web-chat chatbot:
  - **Property inquiry assistant** (inbound qualifier). Its playbook asks the qualification questions one at a time, then offers a viewing. It has the **booking** and **record the lead** tools.
  - **Owner outreach caller** books valuations.
- **Templates, as draft messaging campaigns (nothing is sent):**
  - **Owner outreach: holiday-home management offer**;
  - **Owner outreach: listing offer**;
  - the **New inquiry follow-up**.
- A knowledge-base FAQ to fill in.

Every text is in English and Arabic.

**Viewings in the agent's calendar:**
1. The AI checks free times (working hours, existing appointments, busy times in the calendar) and offers only those.
2. It books with the service "Viewing: \<property\>".
3. The booking is pushed to **the calendar of the sales rep assigned to that person's lead** (INB-07 rep with their Google / Outlook calendar, INB-10).
4. Without an assigned rep, it goes to the account's booking calendar.

The event title is "Viewing: Marina Loft 2BR: Omar".

**Chatbots with actions** (a fix found while testing): a chatbot with knowledge used to answer "I don't have information about that in my knowledge base" to anything the documents didn't cover, including "book me a viewing". When the chatbot has actions on the channel (booking, leaving details, handover), the request now goes to the AI, which may use them. Chatbots without actions answer as before.

## IND-05: construction & services pack

**What one click installs:**
- **The Quotes pipeline:** New request → Site visit booked → **Quote sent** → **Accepted** (won) / **Declined** (lost).
- **Fields:** Job type, Quote amount, Site address, Preferred start date.
- **AI employees:**
  - the **Site visit booking assistant** asks about the job, the address and the start date, then books a site visit ("Site visit: \<address\>");
  - the **Quote follow-up assistant** answers questions about a sent quote and books the next step.
- **Field-team task templates**, each assigned to the best available field staff (skills, area, working hours):
  - Job: site preparation (08:00);
  - Job: carry out the work (08:00);
  - Job: final inspection and handover (15:00, with a sign-off checklist).
- **Two live automations:**

| Automation | Starts when | What it does | Stops |
|---|---|---|---|
| Quote follow-up until accepted or declined | a lead moves to **Quote sent** in the Quotes pipeline | 2 days → email "Your quote" → 3 days → email "Shall we book the start date?" → 3 days → a call task for the team | as soon as the lead moves to **Accepted** or **Declined**, or the person unsubscribes |
| Accepted job: tasks for the field team | a lead moves to **Accepted** | creates the job's tasks for the customer from the templates: site preparation tomorrow, the work in 2 days, inspection in 5 days, each at the template's time | — |

Assigned field staff get their tasks on WhatsApp / SMS (OPS-03).

**Automation engine additions** (usable in any automation):
- the trigger **Lead moved to stage**, optionally limited to one pipeline;
- the stop rule **are lost (lost stage)**;
- the step **Tasks from template**: a task template's tasks for the contact, due in N days.

The lead-stage event now carries the pipeline and stage.

## DSH-01: command dashboard

**Widgets.** Each widget's title opens its page.

| Widget | Shows | Opens |
|---|---|---|
| Needs attention | items waiting (approvals, emergencies, handovers, overdue tasks, alerts) | Needs attention |
| Pipeline | leads per stage in each pipeline, new leads this week / today | CRM → Pipelines |
| Campaign performance | messaging campaigns running / awaiting approval / drafts, recent ones (sent, engaged, replies), AI calls this week | Messaging campaigns |
| Appointments | today, the next 7 days, the next appointments and viewings | Appointments |
| Conversations | waiting for you, unread, open | Inbox |
| AI employees | conversations, qualified and booked this week, per employee | Agent performance |
| Tasks | overdue, due today, the next ones | Tasks |
| Pending approvals | approvals and expenses waiting | Approvals |
| Today's arrivals & departures | check-ins and check-outs today | Operations |
| Cleaning status | today's turnovers and cleans: done, unassigned, who | Operations |
| Guest issues | open issues, emergencies, today's maintenance, new issues | Maintenance |
| Suppliers & quotes | open quote requests (quoted / asked) | Maintenance |
| Expenses | to approve, yesterday's spend, finance checks open | Finance → Approvals |
| AI calls | calls, answered, booked this week, per campaign | Calls |

**Default layout by the industry in the business profile:**
- **Holiday homes:** arrivals, cleaning, issues, approvals, attention, tasks, conversations, quotes, expenses, AI employees.
- **Real estate:** pipeline, campaigns, appointments, attention, conversations, AI employees, tasks, approvals, calls.
- **Construction:** pipeline, appointments, tasks, attention, campaigns, conversations, approvals, AI employees.
- **Others:** attention, pipeline, conversations, appointments, campaigns, AI employees, tasks, approvals, calls.

Widgets of modules that are switched off are hidden. A team member sees only widgets whose pages their role may open.

**Customize:**
- Each person can add, remove and move widgets up or down; the layout is saved per person.
- **Default** goes back to the industry's layout.

**Speed:**
- All widgets load in **one request**, in parallel, reusing what the app already computes (briefing, attention list, agent performance).
- Each widget has its own time limit (4 s, `DASHBOARD_WIDGET_TIMEOUT_MS`), so one slow source never blocks the page.
- It refreshes every minute.
- Measured: the widgets' data in about 60–80 ms; the page in the browser under 1 s.

The previous call-centred dashboard is still available at `/app/call-dashboard` (linked from the AI calls widget).

## DSH-06: assistant actions

**The three instructions:**
- **"Create a campaign for these leads"**
  - Without a clear audience, the assistant asks which leads and which channel.
  - With one (e.g. "my hot leads", leads found earlier in the chat), it **drafts** the campaign: a contact list, the messages written by the AI in the brand voice, a follow-up if wanted.
  - It shows the preview: who it goes to and who can be reached, each message, and any blocking check.
- **"Follow up with everyone who hasn't responded"**
  - It finds the people the business messaged who haven't written back since. Automatic replies don't count, and unsubscribed people are left out.
  - It drafts the follow-up for them, with the same preview.
- **"Find a locksmith and show me the best three quotes"**
  - It finds suppliers for the trade in plain words ("locksmith" → Door / access) who serve the property's area, best first.
  - It asks which property if it isn't clear.
  - It proposes the quote request.
  - Later, "show me the best three quotes" returns the ranked quotes with the recommendation.

**Preview and confirmation:**
- Drafting sends nothing.
- **Launching a campaign** and **requesting quotes** (which messages suppliers) are shown as a **Confirm / Cancel card** listing what will happen:
  - "Campaign: Follow-up: no reply (draft, 1 step, 2 people in its lists)";
  - "Property: Marina Loft · Suppliers: Key Masters, Lock Pro, Door Doctor".
- Nothing runs until **Confirm**.
- The account's approval rule for launching campaigns still applies afterwards: by default the launch waits in Approvals.

**Progress:**
- While it works, the chat lists each step as it happens.
- Every answer keeps its steps:
  - ✓ done;
  - ⚠ didn't work;
  - 🕒 waiting for your Confirm.

**New tools** (also available to external AI clients over MCP, with the same scopes):

| Tool | Risk | What it does |
|---|---|---|
| `find_unresponsive_contacts` | read | messaged N–M days ago, no reply since |
| `list_messaging_campaigns` | read | campaigns and status |
| `draft_messaging_campaign` | low (a draft) | audience (lead ids, contact ids, a stage, or non-responders) → draft with AI copy, preview and checks |
| `launch_messaging_campaign` | high | launches a draft: Confirm in the assistant, approval for MCP clients by default |
| `suggest_suppliers` (+ `trade`) | read | suppliers for a trade in plain words; without a property, the trade's best suppliers |
| `request_quotes_for_job` | medium (Confirm) | opens the ticket and asks the chosen suppliers in one step |

## API

| Endpoint | |
|---|---|
| `GET /api/command-center/layout` · `PUT { widgets }` · `DELETE` | this person's layout (saved, else the industry default) and the widgets they can add |
| `GET /api/command-center/widgets?ids=pipeline,tasks,…` | the widgets' data (each with its data or its error) |
| `GET /api/industry-packs` | now also lists each pack's pipelines, templates, task templates and automations |

## Setup

- Migration `0062_ind03_05_dsh01`:
  - the `dashboard_layouts` table;
  - the lead-stage event now carries the pipeline and stage.
- **Viewings in the agent's calendar:** each agent is a sales rep (Lead intake → Routing) with their own Google / Outlook calendar connected. Set the account's booking calendar and working hours in Scheduling.
- **Construction:**
  - add field staff (Team → Field staff) with skills (maintenance, inspection) and areas, so job tasks get assigned;
  - a verified email sending domain so quote follow-ups go out.
- **Assistant:**
  - campaigns need the email domain (or SMS number / approved WhatsApp templates);
  - quote requests need suppliers with WhatsApp or an email;
  - the platform email (SMTP or Resend) must be set for supplier emails.

## Tests

- **Unit tests** (`server/tests/ind03-05-dsh01-06.test.ts`, 13 tests):
  - the real-estate pipelines, fields, tools and templates;
  - the construction automations (triggers, stop rules, the task templates they use) compiled to valid graphs in both languages;
  - the new trigger, stop rule and step;
  - dashboard layouts per industry and module, and layout validation;
  - trade → supplier category;
  - an answer's steps.
- **End to end over HTTP (56 checks):**
  - the real-estate install, and a viewing booked by the pack's chatbot landing in the rep's own calendar (not the agency's);
  - the construction install;
  - a quote moved to Quote sent: the follow-up email goes out; Accepted stops it and creates 3 field-staff tasks with the right dates; Declined stops it with no tasks;
  - dashboards for holiday homes and real estate in < 2 s, rearranging and reset;
  - the assistant's three instructions, with nothing sent before Confirm and the locksmiths emailed (not the plumber) after it.
- **Browser (22 checks):**
  - both dashboards (load time, order, links, phone width);
  - Customize (remove, move, add, save, reset);
  - the assistant's progress, preview card and Confirm;
  - the construction automation in the builder.
