# CAL-13, AGT-05, AGT-06, FIN-07: caller IDs, agent performance, test sandbox, campaign costs

| Card | What it does | Where |
|---|---|---|
| CAL-13 | A campaign rotates a pool of numbers and calls from the one closest to each contact (local presence). It skips numbers at their daily cap or flagged. Every caller ID's answer rate is tracked, and a number answering more than 50% below the average is flagged, with registration guidance. | Campaign → Recipients → **Caller IDs** · Phone numbers → **Number health** |
| AGT-05 | Every AI employee side by side for a period: calls and chats. A daily trend, a channel filter, and every number opens the conversations behind it. | **AI employees → Performance** |
| AGT-06 | Chat with an agent in the browser (its real prompt, first words and tools, with tools mocked). Run scenarios played by an AI customer and judged by an AI evaluator against the playbook. Scenarios can run again after every change, and results show per agent version. | Agents → flask button (**Test sandbox**) · Version history |
| FIN-07 | What a campaign cost in the account's currency (calls, SMS, WhatsApp, email and other expenses), with cost per lead, appointment and deal and the return on won deals. Shown in the campaign report, in comparisons and in the email report. | Campaign → **Analytics** → Cost (and **Rates**) |

## CAL-13: caller IDs and number health

**Pool.** `campaigns.number_pool` holds `{ enabled, numberIds, localPresence, skipFlagged }`. The numbers are the account's own numbers for the campaign's engine (Plivo or Twilio + OpenAI). ElevenLabs dials a whole batch from one number, so it can't rotate.

**Picking a number for each call** (`fromNumberFor`, used by both dialers):
1. Only numbers under the per-caller-ID daily cap (CAL-06) are considered.
2. Flagged numbers are left out while others remain.
3. With local presence, the most local number wins: same country, then the most shared digits after the country code (area code). A Dubai landline is called from a Dubai number.
4. Among those, the least used number today; ties go round-robin.

**Pacing (CAL-06).** With a pool, the caller-ID cap counts the pool's freest number, so the campaign only waits for tomorrow when every number is at its cap.

**Number health** (`number_health`, hourly job, or **Check now**):
- Each caller ID's answer rate is taken over the last 7 days of outbound calls on every engine, using the same rules as CAL-05 (answered by a person; not voicemail).
- It is compared with the account's average over numbers with 20+ calls.
- A number answering at less than **half** the average is flagged, the account is notified once (notification type "Caller ID answer rate dropped"), and the flag clears when the rate recovers.

**Guidance per country:**
- US / CA: STIR/SHAKEN attestation and branded caller ID (Twilio Trust Hub, Plivo signing), plus the free caller registry.
- GB: Ofcom CLI rules.
- AE: numbers registered with the operator (TDRA).
- IN: DLT.

## AGT-05: agent performance

**Rows.** One row per AI employee (AGT-01): its voice agent's calls and its chatbot's conversations.

**Period.** Whole days in the account's time zone; the default is the last 30 days. Filters: calls and chats / calls / chats.

| KPI | Calls | Chats |
|---|---|---|
| Conversations | Every call placed or received | Conversations the chatbot answered in the period (web chat, WhatsApp, SMS, email, Messenger…) |
| Connected · rate · avg call | Answered by a person (same rule as CAL-11) | — |
| Qualified | Outcome Interested or Appointment booked | A lead from the chat qualified (INB-06) or booked |
| Appointments | Booked on the call | Booked by the chatbot in the chat |
| Conversion | Appointments ÷ (connected calls + chats) | |
| Positive | Share of calls with a positive sentiment | Chats have no sentiment |
| Escalations | Transferred, or escalated by the AI (AGT-02 / CAL-07) | Handed to a person (CHT-04) |
| Credits | Charged for the calls | — |

- **Reconciles:** the calls are the same call facts as campaign analytics (CAL-11). For an agent used by one campaign, the numbers equal the campaign's funnel for the same period (tested).
- **Drill-down:** clicking a number lists the calls and chats behind it, each with **Open** (its conversation in the inbox).
- **Trend:** per day, conversations, connected calls and appointments for the selected employee.

## AGT-06: agent test sandbox

**The agent as calls run it.**
- **Prompt and tools:** built by the same factory and chain as a Twilio + OpenAI call. That includes knowledge lookup, booking, transfer, end call, email / WhatsApp, and the call wrap-up tools (outcome, callback, escalate). Flow agents use their compiled flow.
- **First words:** the compliance notices (CAL-01) followed by the agent's greeting.
- **ElevenLabs agents:** their prompt and greeting with the equivalent tools, with a note that ElevenLabs may answer slightly differently.

**Chat.**
- The user is the customer. Each answer may call tools.
- Tools are mocked: nothing is booked, sent, transferred or recorded. Only knowledge lookups run for real, because they only read.
- No call is placed and no credits are used.

**Scenarios.**
- **Built in:** angry customer, price objection, wants a human, not interested, ready to book, off-topic question.
- **Your own:** who the customer is, their first words, what the agent must do (one per line), and optionally which tool it must use. Your own scenarios apply to all agents.
- **A run:**
  1. An AI plays the customer for up to 8 turns.
  2. The **tool check** is decided from what the agent actually did, for example "Uses transfer_call or escalate". When the agent has none of the expected tools, that check becomes an expectation for the evaluator.
  3. An **AI evaluator** judges each expectation against the transcript and the agent's **playbook** (AGT-02), with a reason. An expectation it skips fails.
  4. **Pass** = every check passes. The report shows each check with its reason, the conversation and the tools used.

**Regression.** Opening the sandbox turns "Run every scenario again after each change" on for that agent (it can be switched off). Saving the agent or rolling back to a version runs every scenario 60 s later.

**Versions.**
- Each run is tagged with the version number of the configuration it tested.
- A version (`agent_versions`) is the snapshot taken *before* an edit, so the live configuration is the highest number + 1.
- **Version history** shows "Scenarios passed/run" on every version and on the current one.

**Models.** `SANDBOX_AGENT_MODEL`, `SANDBOX_CUSTOMER_MODEL` and `SANDBOX_EVAL_MODEL` all default to gpt-4o-mini. They use the platform's `OPENAI_API_KEY`.

## FIN-07: campaign cost

| Line | How |
|---|---|
| Calls | Credits charged for the campaign's calls (the CAL-11 facts) × the **value of a credit**: the account's own value, else the median price per credit of the active credit packs (USD) at the exchange rate |
| SMS / WhatsApp | `sms_usage` / `whatsapp_message_usage` costs (USD) × the exchange rate (the account's currency per 1 USD; 1 for USD accounts) |
| Email | Emails × the account's cost per email (default 0) |
| Other | Expenses recorded in **Finance against the campaign** (data providers, lists, ads…), in the account's currency, not void or cancelled |

- **Which messages count:** the messages counted are those sent to the people the campaign called. Each message belongs to the campaign that last called that person in the 2 days before it, and counts once.
- **Results:**
  - appointments as in CAL-11;
  - leads = leads of the campaign;
  - deals = its leads in a "won" stage (lead funnel settings), with their deal value giving the **return** (deal value ÷ cost).
- **No wrong totals:** when a rate is missing (an exchange rate for a non-USD account, or a credit value), the total is not shown, and the card says what to set under **Rates**.
- **Shown in:**
  - the campaign's Analytics → **Cost**;
  - **Compare campaigns** (total and per appointment);
  - the scheduled **email report** (Total cost, Cost per appointment);
  - `GET /api/campaigns/:id/costs`.

## API

| Area | Endpoints |
|---|---|
| CAL-13 | `GET PUT /api/campaigns/:id/number-pool` · `GET /api/caller-ids/health` · `POST /api/caller-ids/health/check` |
| AGT-05 | `GET /api/agent-performance?from&to&channel` · `GET /:employeeId/trend` · `GET /:employeeId/items?kpi=conversations\|connected\|qualified\|appointments\|escalations\|negative` |
| AGT-06 | `/api/agent-sandbox`: `GET POST /scenarios` · `DELETE /scenarios/:id` · `GET /:agentId` · `POST /:agentId/chat` · `POST /:agentId/run { keys? }` · `GET /:agentId/runs` · `GET /:agentId/versions` · `PUT /:agentId/settings { autoRun }` |
| FIN-07 | `GET /api/campaigns/:id/costs?from&to` · `GET PUT /api/campaign-analytics/cost-settings { creditPrice, usdRate, emailCost }` |

## Data (migration `0057`)

| Table / column | Purpose |
|---|---|
| `campaigns.number_pool`, `number_health` | CAL-13 |
| `agent_test_scenarios`, `agent_test_runs`, `agent_test_settings` | AGT-06 |
| `workspaces.campaign_cost_settings` | FIN-07 |

## Settings (env, all optional)

| Variable | Default | Purpose |
|---|---|---|
| `NUMBER_HEALTH_DAYS` / `NUMBER_HEALTH_JOB_MS` | 7 days / 1 h | Number health window and check interval |
| `SANDBOX_AGENT_MODEL` / `SANDBOX_CUSTOMER_MODEL` / `SANDBOX_EVAL_MODEL` | gpt-4o-mini | Sandbox models |
| `SANDBOX_REGRESSION_DELAY_MS` | 60 s | Wait after a change before the scenarios run again |

## Code

| File | Contents |
|---|---|
| `shared/caller-id.ts`, `server/caller-id/` | CAL-13 (used by both batch dialers; the gate in `server/campaign-dialing/service.ts`) |
| `shared/agent-performance.ts`, `server/agent-performance/` | AGT-05 (call facts from `server/campaign-analytics/service.ts`, now scoped by campaign and / or agent) |
| `shared/agent-scenarios.ts`, `server/agent-sandbox/` | AGT-06 (hooked into `PATCH /api/agents/:id` and version rollback) |
| `shared/campaign-costs.ts`, `server/campaign-costs/` | FIN-07 |
| UI | `components/campaigns/CallerIds.tsx`, `pages/AgentPerformancePage.tsx`, `pages/AgentSandboxPage.tsx`, `components/AgentVersionHistory.tsx` (scenario results), `components/campaigns/CampaignAnalytics.tsx` (cost, rates) |
| Tests | `server/tests/cal13-agt05-06-fin07.test.ts` (18 unit tests); end to end (50 checks, mock OpenAI as agent / customer / evaluator); browser (10 checks) |
