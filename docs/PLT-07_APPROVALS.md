# PLT-07 — Approvals & guardrails

The owner decides which AI actions run on their own, which wait for a person, and which are never allowed. Amount limits can auto-approve small spends. Every step is in an append-only audit log.

## For the owner: Sidebar → System → Approvals

| Tab | What it does |
|---|---|
| **Waiting** | Requests that need a decision: Approve / Reject, pick one of the options, add a note. Works on a phone (mobile view). |
| **History** | Who decided what, how (dashboard, email, WhatsApp) and when; whether the action then ran. |
| **Rules** | Every AI action with its risk level. For each one: **Runs on its own**, **Needs approval** or **Not allowed**. **More** opens a dialog where you can: <ul><li>apply the rule to one agent only;</li><li>set an auto-approve limit (amount actions);</li><li>set "if nobody answers in X, ask next" (a team member).</li></ul> You can also set the WhatsApp number for approvals. |
| **Activity log** | Every approval step and every AI action that changed something, newest first. |

Requests reach the approver by:
- **Dashboard:** bell notification and the Waiting tab.
- **Email:** one-tap link. It opens a page with Approve / Reject; opening the link alone changes nothing, so link scanners are harmless.
- **WhatsApp:** reply buttons to the owner's approval number, if WhatsApp is set up under Settings → Messaging. Meta only delivers these within 24 hours of the owner's last message to the business number; email and the dashboard always work.

## How it works (`server/approvals/`)

| | |
|---|---|
| `catalog.ts` | Action catalogue. It lists every MCP tool as `mcp.<tool>`: read tools are low risk, tools marked destructive are high, and the rest are medium. It also has the platform actions `expense.approve` (with amount) and `decision.request`. Existing tools default to **Runs on its own**, so nothing changes until the owner sets a rule. |
| `policy.ts` | Pure rules, unit-tested in `server/tests/approvals-policy.test.ts`: <ul><li>an agent's own rule beats the account rule; with no rule, the default applies;</li><li>forbidden never runs;</li><li>needs approval runs alone only when there is an amount and it is below the limit;</li><li>a missing or invalid amount never counts as below.</li></ul> |
| `mcp.ts` | Wraps every MCP tool, tested in `server/tests/approvals-guard.test.ts`. A forbidden tool returns an error. A tool that needs approval doesn't run: the call is stored in an approval request and the AI is told to wait. If the rules can't be read, nothing runs (fail closed). After approval, the stored call is replayed once, and only if the AI's API key is still active. |
| `service.ts` | Requests, decisions, execution and the scheduler (every 15 s): <ul><li>Execution claims the request with a conditional update, so an approved action runs exactly once.</li><li>A run that is interrupted is marked failed, not repeated.</li><li>After the time limit, a request goes to the next approver with a new link (the old one stops working). After the last approver it **expires**: nothing runs and the owner is told.</li></ul> |
| `notify.ts` | Dashboard, email and WhatsApp. Each channel is best effort. |
| AI tools | `request_approval` (expense or decision, optional options) and `get_approval` (status and chosen option), in `server/mcp/tools/approvals.ts`. |

**Tables (migrations `0008` and `0009`):**
- `approval_policies`: one per action, per account or agent.
- `approval_requests`
- `audit_log`: append-only. A trigger refuses UPDATE, DELETE and TRUNCATE; rows go only with their account.
- `workspaces.approval_whatsapp`

Team members:
- **Approvals** permission: view and decide.
- **Settings** permission: change rules and settings.

## API (`/api/approvals`)

| | |
|---|---|
| `GET /?status=pending\|history\|all` · `GET /:id` · `GET /count` | Requests |
| `POST /:id/decide` | `{ decision: "approve" \| "reject", optionId?, note? }` |
| `POST /requests` | `{ kind: "expense" \| "decision", title, reason?, amount?, currency?, options?, agentId?, entity? }`. Returns `approved` (automatic), `denied`, or `pending` (202) with the request. |
| `GET /catalog` · `GET/PUT /policies` · `DELETE /policies/:id` | Rules |
| `GET/PUT /settings` | `{ approvalWhatsapp }` |
| `GET /audit?limit=&before=&action=&entityId=` | Activity log |
| `GET/POST /act/:token` | Public one-tap page (email link) |

## Scope notes

- The in-call tools (an agent sending email or WhatsApp during a call) run in the three voice engines. Putting them under these rules is **AGT-03** (agent permissions matrix), which uses this engine.
- Expenses have no ledger yet: an approved expense records the decision, and FIN-01 will attach an executor.
