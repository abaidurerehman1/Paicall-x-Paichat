"use strict";
import type { Express, Request, Response } from "express";
import { storage } from "../storage";
import { getDomain } from "../utils/domain";

interface ToolRow {
  name: string;
  scope: string;
  description: string;
}

const TOOL_GROUPS: { category: string; tools: ToolRow[] }[] = [
  {
    category: "Agents",
    tools: [
      { name: "list_agents", scope: "agents:read", description: "List your voice agents, optionally filtered by type." },
      { name: "get_agent", scope: "agents:read", description: "Get full config for one agent by id." },
      { name: "create_agent", scope: "agents:write", description: "Create a new 'incoming' or 'flow' agent." },
      { name: "update_agent", scope: "agents:write", description: "Update an existing agent. Only the fields you pass are changed." },
      { name: "delete_agent", scope: "agents:write", description: "Permanently delete an agent. Destructive." },
    ],
  },
  {
    category: "Campaigns",
    tools: [
      { name: "list_campaigns", scope: "campaigns:read", description: "List your outbound calling campaigns." },
      { name: "get_campaign", scope: "campaigns:read", description: "Get full details/status/progress for one campaign." },
      { name: "create_campaign", scope: "campaigns:write", description: "Create a new (empty) campaign for an existing agent." },
      { name: "update_campaign", scope: "campaigns:write", description: "Update an existing campaign." },
      { name: "delete_campaign", scope: "campaigns:write", description: "Permanently delete a campaign. Destructive." },
      { name: "execute_campaign", scope: "campaigns:write", description: "Start/resume calling contacts in a campaign." },
      { name: "pause_campaign", scope: "campaigns:write", description: "Pause a running campaign." },
      { name: "resume_campaign", scope: "campaigns:write", description: "Resume a paused campaign." },
      { name: "test_call_campaign", scope: "campaigns:write", description: "Places a real, immediate phone call. Destructive." },
    ],
  },
  {
    category: "Flows",
    tools: [
      { name: "list_flows", scope: "flows:read", description: "List your Flow Builder flows." },
      { name: "get_flow", scope: "flows:read", description: "Get one flow's full nodes/edges graph." },
      { name: "generate_flow", scope: "flows:write", description: "Describe a call flow in plain English; generates a starter flow." },
      { name: "create_flow", scope: "flows:write", description: "Create a flow from an explicit nodes/edges graph." },
      { name: "update_flow", scope: "flows:write", description: "Update an existing flow." },
      { name: "delete_flow", scope: "flows:write", description: "Permanently delete a flow. Destructive." },
    ],
  },
  {
    category: "Phone numbers & knowledge base",
    tools: [
      { name: "list_phone_numbers", scope: "phone-numbers:read", description: "List phone numbers on your account." },
      { name: "search_available_phone_numbers", scope: "phone-numbers:read", description: "Search Twilio's live inventory for purchase." },
      { name: "buy_phone_number", scope: "phone-numbers:write", description: "Spends real money. Destructive." },
      { name: "list_knowledge_base", scope: "knowledge:read", description: "List knowledge base items." },
      { name: "create_knowledge_base_item", scope: "knowledge:write", description: "Add a text or URL knowledge base item." },
    ],
  },
  {
    category: "Calls, CRM & appointments",
    tools: [
      { name: "list_calls", scope: "calls:read", description: "List recent calls, paginated, with filters." },
      { name: "get_call", scope: "calls:read", description: "Full details for one call, incl. transcript and summary." },
      { name: "list_leads", scope: "contacts:read", description: "List CRM leads, paginated, with filters." },
      { name: "get_lead", scope: "contacts:read", description: "Full details for one CRM lead." },
      { name: "add_lead_note", scope: "contacts:write", description: "Add a note to a lead's timeline." },
      { name: "list_appointments", scope: "appointments:read", description: "List appointments booked by your agents." },
      { name: "get_credit_balance", scope: "credits:read", description: "Your account's current credit balance and plan type." },
    ],
  },
  {
    category: "Tasks",
    tools: [
      { name: "list_tasks", scope: "tasks:read", description: "List staff tasks (turnovers, visits, follow-ups), soonest due first." },
      { name: "get_task", scope: "tasks:read", description: "One task with its full history: status changes, comments, assignments." },
      { name: "list_task_assignees", scope: "tasks:read", description: "The account owner, team members and field staff who can be given tasks." },
      { name: "suggest_task_assignees", scope: "tasks:read", description: "Field staff ranked by skill, area, availability and load, with reasons." },
      { name: "create_task", scope: "tasks:write", description: "Add a task linked to a contact, property, ticket or campaign." },
      { name: "update_task", scope: "tasks:write", description: "Change title, description, priority, due time or assignee." },
      { name: "update_task_status", scope: "tasks:write", description: "Accept, start, complete, delay, block or cancel (with a reason)." },
      { name: "add_task_comment", scope: "tasks:write", description: "Add a comment to a task's history." },
    ],
  },
  {
    category: "Maintenance",
    tools: [
      { name: "suggest_suppliers", scope: "maintenance:read", description: "Suppliers for a repair that do its category and serve the property's area, best first, with reasons." },
      { name: "get_ticket_quotes", scope: "maintenance:read", description: "The quotes suppliers gave for a ticket, best first, with the recommendation and its reason." },
      { name: "request_supplier_quotes", scope: "maintenance:write", description: "Ask the best-matching suppliers for a price and a time; replies are read and compared automatically." },
    ],
  },
  {
    category: "Webhooks & forms",
    tools: [
      { name: "list_webhooks", scope: "webhooks:read", description: "List your outbound webhook subscriptions." },
      { name: "create_webhook", scope: "webhooks:write", description: "Create a webhook subscription (29 event types)." },
      { name: "delete_webhook", scope: "webhooks:write", description: "Permanently delete a webhook. Destructive." },
      { name: "list_forms", scope: "forms:read", description: "List forms used by 'form' flow nodes." },
      { name: "get_form", scope: "forms:read", description: "Full field definitions for one form." },
      { name: "create_form", scope: "forms:write", description: "Create a form with typed fields." },
      { name: "delete_form", scope: "forms:write", description: "Permanently delete a form. Destructive." },
    ],
  },
];

const SCOPES: { scope: string; meaning: string }[] = [
  { scope: "agents:read / agents:write", meaning: "View / manage agents (also covers flow tools, legacy)." },
  { scope: "campaigns:read / campaigns:write", meaning: "View / manage campaigns, including test calls." },
  { scope: "flows:read / flows:write", meaning: "Dedicated flow scopes." },
  { scope: "calls:read", meaning: "View calls (also legacy-accepted for appointments)." },
  { scope: "appointments:read", meaning: "Dedicated appointment scope." },
  { scope: "contacts:read / contacts:write", meaning: "View / manage CRM leads." },
  { scope: "knowledge:read / knowledge:write", meaning: "View / manage knowledge base items." },
  { scope: "phone-numbers:read / phone-numbers:write", meaning: "View numbers / search + purchase numbers." },
  { scope: "webhooks:read / webhooks:write", meaning: "View / manage webhook subscriptions." },
  { scope: "forms:read / forms:write", meaning: "View / manage forms." },
  { scope: "credits:read", meaning: "View credit balance." },
  { scope: "admin", meaning: "Implies every scope above. Grant with caution." },
];

// Quotes are escaped too: every call site below is a text node except the <meta
// name="description" content="..."> tag, which is a double-quoted attribute, and the
// admin-set app_name lands in it. In a text node &quot;/&#39; render as " and ' and are
// decoded by textContent, so the copy buttons still copy the original characters.
function esc(s: string): string {
  return s
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&#39;");
}

function renderToolRows(): string {
  return TOOL_GROUPS.map(
    (group) => `
      <tr class="group-row"><td colspan="3">${esc(group.category)}</td></tr>
      ${group.tools
        .map(
          (t) => `
        <tr>
          <td><code>${esc(t.name)}</code></td>
          <td><code class="scope">${esc(t.scope)}</code></td>
          <td>${esc(t.description)}</td>
        </tr>`
        )
        .join("")}`
  ).join("");
}

function renderScopeRows(): string {
  return SCOPES.map(
    (s) => `
      <tr>
        <td><code class="scope">${esc(s.scope)}</code></td>
        <td>${esc(s.meaning)}</td>
      </tr>`
  ).join("");
}

function renderPage(appName: string, origin: string): string {
  const endpoint = `${origin}/mcp`;
  // The snippet is interpolated into the page raw (it carries intentional &lt;/&gt; entities),
  // so the two values that come from outside this file — the request-derived origin and the
  // admin-set app name — are escaped here instead. Otherwise a crafted Host header would put
  // attacker markup into a page served from our own origin.
  const configSnippet = `{
  "mcpServers": {
    "${esc(appName.toLowerCase().replace(/\s+/g, "-"))}": {
      "command": "npx",
      "args": [
        "-y",
        "mcp-remote",
        "${esc(endpoint)}",
        "--header",
        "Authorization: Bearer &lt;YOUR_API_KEY&gt;"
      ]
    }
  }
}`;

  return `<!doctype html>
<html lang="en">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1.0">
<title>${esc(appName)} API &amp; MCP Documentation</title>
<meta name="description" content="REST API keys and Model Context Protocol (MCP) server documentation for ${esc(appName)}.">
<link rel="icon" type="image/png" href="/favicon.png">
<link rel="preconnect" href="https://fonts.googleapis.com">
<link rel="preconnect" href="https://fonts.gstatic.com" crossorigin>
<link href="https://fonts.googleapis.com/css2?family=Inter:wght@400;500;600;700;800&family=JetBrains+Mono:wght@400;500;600&display=swap" rel="stylesheet">
<style>
  :root {
    --bg: #060b16;
    --surface: #0d1a2d;
    --surface-2: #111f35;
    --border: rgba(255,255,255,0.08);
    --text: #e2e8f0;
    --text-dim: #94a3b8;
    --text-dimmer: #64748b;
    --blue: #3b82f6;
    --teal: #14b8a6;
    --accent-grad: linear-gradient(135deg, #3b82f6 0%, #14b8a6 100%);
  }
  * { box-sizing: border-box; }
  html { scroll-behavior: smooth; }
  body {
    margin: 0;
    background: var(--bg);
    background-image: radial-gradient(ellipse 800px 500px at 15% -10%, rgba(59,130,246,0.12), transparent),
                       radial-gradient(ellipse 700px 500px at 90% 15%, rgba(20,184,166,0.10), transparent);
    color: var(--text);
    font-family: 'Inter', -apple-system, BlinkMacSystemFont, 'Segoe UI', sans-serif;
    line-height: 1.6;
    -webkit-font-smoothing: antialiased;
  }
  code, pre { font-family: 'JetBrains Mono', 'SF Mono', Menlo, monospace; }
  a { color: var(--blue); text-decoration: none; }
  a:hover { text-decoration: underline; }

  .topbar {
    position: sticky; top: 0; z-index: 10;
    display: flex; align-items: center; justify-content: space-between;
    padding: 14px 24px;
    background: rgba(6,11,22,0.85);
    backdrop-filter: blur(12px);
    border-bottom: 1px solid var(--border);
  }
  .brand { display: flex; align-items: center; gap: 10px; font-weight: 700; font-size: 15px; color: #fff; }
  .brand img { height: 28px; width: 28px; border-radius: 8px; }
  .topbar nav a { color: var(--text-dim); font-size: 13px; margin-left: 20px; font-weight: 500; }
  .topbar nav a:hover { color: #fff; text-decoration: none; }

  .layout { display: flex; max-width: 1180px; margin: 0 auto; }
  .sidebar {
    position: sticky; top: 61px; align-self: flex-start;
    width: 220px; padding: 32px 16px 32px 24px; flex-shrink: 0;
    max-height: calc(100vh - 61px); overflow-y: auto;
  }
  .sidebar a {
    display: block; padding: 6px 10px; border-radius: 6px;
    font-size: 13px; color: var(--text-dim); margin-bottom: 2px;
  }
  .sidebar a:hover { background: var(--surface); color: #fff; text-decoration: none; }

  main { flex: 1; min-width: 0; padding: 48px 24px 96px; }
  .hero { margin-bottom: 48px; }
  .badge {
    display: inline-flex; align-items: center; gap: 6px;
    padding: 4px 10px; border-radius: 999px;
    background: rgba(20,184,166,0.12); border: 1px solid rgba(20,184,166,0.3);
    color: #5eead4; font-size: 12px; font-weight: 600; letter-spacing: 0.02em;
    margin-bottom: 16px;
  }
  h1 { font-size: 34px; font-weight: 800; margin: 0 0 12px; color: #fff; letter-spacing: -0.02em; }
  .lede { font-size: 16px; color: var(--text-dim); max-width: 640px; margin: 0; }

  section { margin-bottom: 56px; scroll-margin-top: 80px; }
  h2 { font-size: 22px; font-weight: 700; color: #fff; margin: 0 0 16px; letter-spacing: -0.01em; }
  h3 { font-size: 16px; font-weight: 600; color: #fff; margin: 24px 0 8px; }
  p { color: var(--text-dim); margin: 0 0 12px; font-size: 14.5px; }

  .card {
    background: var(--surface); border: 1px solid var(--border); border-radius: 14px;
    padding: 24px; margin-bottom: 16px;
  }

  .steps { counter-reset: step; list-style: none; padding: 0; margin: 0; }
  .steps li {
    counter-increment: step; position: relative;
    padding: 0 0 20px 40px; margin-bottom: 4px;
    border-left: 2px solid var(--border);
    margin-left: 15px;
  }
  .steps li:last-child { border-left-color: transparent; padding-bottom: 0; }
  .steps li::before {
    content: counter(step);
    position: absolute; left: -16px; top: 0;
    width: 30px; height: 30px; border-radius: 50%;
    background: var(--accent-grad);
    color: #fff; font-size: 13px; font-weight: 700;
    display: flex; align-items: center; justify-content: center;
  }
  .steps strong { color: #fff; display: block; margin-bottom: 4px; font-size: 14.5px; }
  .steps p { margin: 0; }

  .code-block {
    position: relative; background: #060d18; border: 1px solid var(--border);
    border-radius: 10px; padding: 16px 44px 16px 16px; margin: 12px 0;
    overflow-x: auto; font-size: 13px; color: #e2e8f0; white-space: pre;
  }
  .copy-btn {
    position: absolute; top: 10px; right: 10px;
    background: var(--surface-2); border: 1px solid var(--border); border-radius: 6px;
    color: var(--text-dim); font-size: 11px; font-weight: 600;
    padding: 5px 9px; cursor: pointer; font-family: inherit;
  }
  .copy-btn:hover { color: #fff; border-color: rgba(255,255,255,0.2); }

  table { width: 100%; border-collapse: collapse; font-size: 13.5px; margin: 12px 0; }
  th { text-align: left; color: var(--text-dimmer); font-weight: 600; font-size: 12px;
       text-transform: uppercase; letter-spacing: 0.04em; padding: 8px 12px; border-bottom: 1px solid var(--border); }
  td { padding: 9px 12px; border-bottom: 1px solid rgba(255,255,255,0.04); color: var(--text-dim); vertical-align: top; }
  td code { color: #93c5fd; background: rgba(59,130,246,0.08); padding: 1px 6px; border-radius: 4px; font-size: 12.5px; }
  td code.scope { color: #5eead4; background: rgba(20,184,166,0.08); }
  tr.group-row td { color: #fff; font-weight: 700; font-size: 12px; text-transform: uppercase;
       letter-spacing: 0.04em; padding-top: 20px; border-bottom: 1px solid var(--border); }

  .pill-grid { display: flex; flex-wrap: wrap; gap: 8px; margin: 12px 0; }
  .pill { padding: 4px 10px; border-radius: 999px; background: var(--surface-2); border: 1px solid var(--border);
          font-size: 12px; color: var(--text-dim); font-family: 'JetBrains Mono', monospace; }

  .security-list { list-style: none; padding: 0; margin: 0; }
  .security-list li { padding: 8px 0 8px 24px; position: relative; color: var(--text-dim); font-size: 14px; }
  .security-list li::before { content: "✓"; position: absolute; left: 0; color: #5eead4; font-weight: 700; }

  footer { text-align: center; padding: 32px 24px; color: var(--text-dimmer); font-size: 12.5px; border-top: 1px solid var(--border); }

  @media (max-width: 860px) {
    .sidebar { display: none; }
    main { padding: 32px 20px 64px; }
    h1 { font-size: 27px; }
  }
</style>
</head>
<body>

<div class="topbar">
  <div class="brand"><img src="/uploads/paicall-icon.png" alt=""> ${esc(appName)} API</div>
  <nav>
    <a href="/">Home</a>
    <a href="/app/settings">Dashboard</a>
  </nav>
</div>

<div class="layout">
  <aside class="sidebar">
    <a href="#quickstart">Quickstart</a>
    <a href="#endpoint">Endpoint &amp; config</a>
    <a href="#tools">Tools</a>
    <a href="#resources">Resources &amp; prompts</a>
    <a href="#scopes">Scopes</a>
    <a href="#security">Security</a>
  </aside>

  <main>
    <div class="hero">
      <span class="badge">● Model Context Protocol</span>
      <h1>${esc(appName)} API &amp; MCP docs</h1>
      <p class="lede">
        Connect Claude, ChatGPT, or any MCP-compatible AI agent directly to your ${esc(appName)} account.
        Create and manage voice agents, campaigns, flows, phone numbers, knowledge base items, CRM leads,
        appointments, webhooks, and forms — in plain English, using scoped API keys you control.
      </p>
    </div>

    <section id="quickstart">
      <h2>Quickstart</h2>
      <div class="card">
        <ol class="steps">
          <li>
            <strong>Create an API key</strong>
            <p>In the dashboard, go to <strong>Settings → Developer</strong> and click <strong>Create API Key</strong>.
            Name it (e.g. "Claude Desktop") and choose the scopes it needs — see <a href="#scopes">Scopes</a> below.
            The key is shown once; copy it immediately.</p>
          </li>
          <li>
            <strong>Point your MCP client at the endpoint</strong>
            <p>Use the endpoint and config snippet in <a href="#endpoint">Endpoint &amp; config</a> below.</p>
          </li>
          <li>
            <strong>Ask it to do something</strong>
            <p>e.g. <em>"List my campaigns and tell me which ones are still pending"</em> or
            <em>"Create a campaign called Q1 Follow-ups using my Sales Outreach agent."</em>
            Actions that spend money or place a real call (buying a number, a test call, deleting something)
            are flagged so a compliant client asks you to confirm first.</p>
          </li>
        </ol>
      </div>
    </section>

    <section id="endpoint">
      <h2>Endpoint &amp; config</h2>
      <div class="card">
        <h3>Endpoint</h3>
        <div class="code-block" id="endpoint-block">${esc(endpoint)}<button class="copy-btn" data-copy="endpoint-block">Copy</button></div>

        <h3>Claude Desktop / Claude Code (via mcp-remote)</h3>
        <p>Add this to your MCP config (e.g. <code>claude_desktop_config.json</code>), replacing
        <code>&lt;YOUR_API_KEY&gt;</code> with the key you created:</p>
        <div class="code-block" id="config-block">${configSnippet}<button class="copy-btn" data-copy="config-block">Copy</button></div>

        <p>Any MCP client that speaks the Streamable HTTP transport natively can instead connect directly
        to the endpoint above with an <code>Authorization: Bearer &lt;key&gt;</code> header — no bridge needed.</p>
      </div>
    </section>

    <section id="tools">
      <h2>Tools (39)</h2>
      <p>Actions an MCP client can call. Each requires the scope listed — a key missing a scope still sees the
      tool in its tool list, but calling it returns a clear error explaining what's missing.</p>
      <table>
        <thead><tr><th>Tool</th><th>Scope</th><th>What it does</th></tr></thead>
        <tbody>${renderToolRows()}</tbody>
      </table>
    </section>

    <section id="resources">
      <h2>Resources &amp; prompts</h2>
      <div class="card">
        <h3>Resources (8, + 2 templates)</h3>
        <p>Read-only data a client can inspect directly instead of calling a tool — the MCP equivalent of
        "attach this file." URI scheme: <code>agentlabs://&lt;collection&gt;[/&lt;id&gt;]</code>.</p>
        <div class="pill-grid">
          <span class="pill">agentlabs://agents</span>
          <span class="pill">agentlabs://agents/{id}</span>
          <span class="pill">agentlabs://campaigns</span>
          <span class="pill">agentlabs://campaigns/{id}</span>
          <span class="pill">agentlabs://flows</span>
          <span class="pill">agentlabs://calls/{id}</span>
          <span class="pill">agentlabs://credits</span>
        </div>

        <h3>Prompts (3)</h3>
        <p>Ready-to-send messages that embed your real account data.</p>
        <table>
          <thead><tr><th>Prompt</th><th>Produces</th></tr></thead>
          <tbody>
            <tr><td><code>analyze_campaign_performance</code></td><td>Conversion analysis, common objections, and recommendations for one campaign.</td></tr>
            <tr><td><code>summarize_lead</code></td><td>A 2-3 sentence summary and recommended next action for one lead.</td></tr>
            <tr><td><code>design_voice_agent_workflow</code></td><td>A step-by-step plan using this server's tools to build what you describe.</td></tr>
          </tbody>
        </table>
      </div>
    </section>

    <section id="scopes">
      <h2>Scopes</h2>
      <div class="card">
        <table>
          <thead><tr><th>Scope</th><th>Meaning</th></tr></thead>
          <tbody>${renderScopeRows()}</tbody>
        </table>
      </div>
    </section>

    <section id="security">
      <h2>Security</h2>
      <div class="card">
        <ul class="security-list">
          <li><strong>Keys, not passwords.</strong> Only the prefix is stored in plaintext; the secret is bcrypt-hashed and shown once at creation.</li>
          <li><strong>Scoped.</strong> Every tool call checks the calling key's scopes before doing anything.</li>
          <li><strong>Rate-limited per key</strong> (default 100 requests/minute), not just per-IP.</li>
          <li><strong>IP allow-listing</strong> — optionally restrict a key to specific source IPs.</li>
          <li><strong>Revocable and expirable</strong> — delete a key from Settings → Developer any time.</li>
          <li><strong>Audited</strong> — every authenticated request is logged (method, path, status, IP, user agent).</li>
          <li><strong>Session isolation</strong> — each MCP connection is bound to the specific key that created it.</li>
          <li><strong>Destructive-action annotations</strong> — money-spending or permanent-delete tools prompt for confirmation in compliant clients.</li>
        </ul>
      </div>
    </section>
  </main>
</div>

<footer>${esc(appName)} · <a href="/">${esc(origin.replace(/^https?:\/\//, ""))}</a></footer>

<script>
document.querySelectorAll('.copy-btn').forEach(function(btn) {
  btn.addEventListener('click', function() {
    var block = document.getElementById(btn.getAttribute('data-copy'));
    var text = block.textContent.replace(/Copy$/, '').trim();
    navigator.clipboard.writeText(text).then(function() {
      var original = btn.textContent;
      btn.textContent = 'Copied';
      setTimeout(function() { btn.textContent = original; }, 1500);
    });
  });
});
</script>
</body>
</html>`;
}

export function registerApiDocsPage(app: Express): void {
  app.get("/api/docs", async (_req: Request, res: Response) => {
    let appName = "Atlas AI";
    try {
      const setting = await storage.getGlobalSetting("app_name");
      const val = setting?.value as string | undefined;
      if (val && val.trim()) appName = val.trim();
    } catch {
      // fall back to default appName above
    }

    // Host and X-Forwarded-Proto are client-controlled, and this page is public and
    // unauthenticated, so anything that isn't a plain hostname[:port] is discarded in favour
    // of the configured domain rather than being echoed back into the served HTML.
    const host = _req.get("host") ?? "";
    const proto = _req.protocol === "https" ? "https" : "http";
    const origin = /^(\[[0-9a-fA-F:.]+\]|[a-zA-Z0-9.-]+)(:\d{1,5})?$/.test(host)
      ? `${proto}://${host}`
      : getDomain();
    res.setHeader("Content-Type", "text/html; charset=utf-8");
    res.send(renderPage(appName, origin));
  });
}
