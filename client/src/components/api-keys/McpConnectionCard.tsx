import { useState } from "react";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { useToast } from "@/hooks/use-toast";
import { useBranding } from "@/components/BrandingProvider";
import { Link, Copy, ChevronDown, ChevronUp, ShieldCheck } from "lucide-react";

const FULL_ACCESS_SCOPES = [
  "agents:read", "agents:write", "campaigns:read", "campaigns:write", "calls:read",
  "contacts:read", "contacts:write", "phone-numbers:read", "phone-numbers:write",
  "knowledge:read", "knowledge:write", "credits:read", "flows:read", "flows:write",
  "appointments:read", "webhooks:read", "webhooks:write", "forms:read", "forms:write", "tasks:read", "tasks:write", "maintenance:read", "maintenance:write", "properties:read", "properties:write", "finance:read", "finance:write", "conversations:read", "conversations:write", "dashboard:read",
];

const TOOL_CATEGORIES = [
  { name: "Agents", count: 5, detail: "list, get, create, update, delete" },
  { name: "Campaigns", count: 8, detail: "list, get, create, update, delete, execute, pause, resume, test call" },
  { name: "Flows", count: 5, detail: "list, get, generate with AI, create, update, delete" },
  { name: "Phone numbers", count: 3, detail: "list, search available, buy" },
  { name: "Knowledge base", count: 2, detail: "list, create" },
  { name: "Calls", count: 2, detail: "list, get (with transcript)" },
  { name: "CRM leads", count: 3, detail: "list, get, add note" },
  { name: "Appointments", count: 1, detail: "list" },
  { name: "Webhooks", count: 3, detail: "list, create, delete" },
  { name: "Forms", count: 4, detail: "list, get, create, delete" },
  { name: "Tasks", count: 8, detail: "list, get (with history), assignees, suggest assignees, create, update, change status, comment" },
  { name: "Account", count: 1, detail: "get credit balance" },
];

const EXAMPLE_PROMPTS = [
  "Generate a flow that books dentist appointments and transfers to the front desk for emergencies, then create an agent that uses it.",
  "List my campaigns and tell me which ones are still pending.",
  "Create a campaign called 'Q1 Follow-ups' using my Sales Outreach agent.",
];

export function McpConnectionCard() {
  const { toast } = useToast();
  const { branding } = useBranding();
  const [showDetails, setShowDetails] = useState(false);

  const endpoint = `${window.location.origin}/mcp`;
  const appName = (branding.app_name || "your-account").toLowerCase().replace(/\s+/g, "-");

  const configSnippet = `{
  "mcpServers": {
    "${appName}": {
      "command": "npx",
      "args": [
        "-y",
        "mcp-remote",
        "${endpoint}",
        "--header",
        "Authorization: Bearer <YOUR_API_KEY>"
      ]
    }
  }
}`;

  const copy = (text: string, label: string) => {
    navigator.clipboard.writeText(text).then(
      () => toast({ title: `${label} copied to clipboard` }),
      () => toast({ title: "Copy failed", description: "Please copy the value manually.", variant: "destructive" })
    );
  };

  return (
    <Card>
      <CardHeader>
        <div className="flex items-center justify-between gap-4 flex-wrap">
          <div>
            <CardTitle className="flex items-center gap-2">
              <Link className="h-5 w-5" />
              Connect via MCP
              <Badge variant="secondary" className="bg-teal-100 text-teal-800 dark:bg-teal-900 dark:text-teal-100">
                New
              </Badge>
            </CardTitle>
            <CardDescription>
              Connect Claude, ChatGPT, and other MCP-compatible AI agents directly to your account.
            </CardDescription>
          </div>
        </div>
      </CardHeader>
      <CardContent className="space-y-6">
        <p className="text-sm text-muted-foreground">
          This account exposes a{" "}
          <a
            href="https://modelcontextprotocol.io"
            target="_blank"
            rel="noopener noreferrer"
            className="underline underline-offset-2 hover:text-foreground"
          >
            Model Context Protocol (MCP)
          </a>{" "}
          server — an AI agent connected to it can create and manage voice agents, campaigns,
          flows, phone numbers, knowledge base items, CRM leads, appointments, webhooks, and
          forms on your behalf, in plain English. It exposes <strong>39 tools</strong>,{" "}
          <strong>8 resources</strong>, and <strong>3 prompts</strong>. Actions that spend money
          or place a real call (buying a number, a test call, or any permanent delete) are
          flagged so a compliant client asks you to confirm first, rather than an AI agent doing
          it silently.
        </p>

        <div className="space-y-3">
          <div>
            <p className="text-sm font-medium mb-1.5">1. Create an API key</p>
            <p className="text-sm text-muted-foreground">
              Use the <strong>Create API Key</strong> button above. For full MCP access, grant
              all of the scopes below (or pick only what your MCP client needs):
            </p>
            <div className="flex flex-wrap gap-1.5 mt-2">
              {FULL_ACCESS_SCOPES.map((scope) => (
                <Badge key={scope} variant="outline" className="text-xs font-mono">
                  {scope}
                </Badge>
              ))}
            </div>
          </div>

          <div>
            <p className="text-sm font-medium mb-1.5">2. Point your MCP client at the server</p>
            <p className="text-sm text-muted-foreground mb-2">
              The endpoint is:
            </p>
            <div className="flex items-center justify-between gap-2 p-3 bg-muted rounded-lg mb-3">
              <code className="text-sm font-mono break-all" data-testid="text-mcp-endpoint">{endpoint}</code>
              <Button
                size="icon"
                variant="ghost"
                className="shrink-0"
                onClick={() => copy(endpoint, "Endpoint")}
                data-testid="button-copy-mcp-endpoint"
              >
                <Copy className="h-4 w-4" />
              </Button>
            </div>
            <p className="text-sm text-muted-foreground mb-2">
              For Claude Desktop or Claude Code, add this to your MCP config (replace{" "}
              <code className="text-xs">&lt;YOUR_API_KEY&gt;</code> with the key you just
              created):
            </p>
            <div className="relative">
              <pre className="text-xs font-mono bg-muted rounded-lg p-3 overflow-x-auto whitespace-pre">
                {configSnippet}
              </pre>
              <Button
                size="icon"
                variant="ghost"
                className="absolute top-2 right-2"
                onClick={() => copy(configSnippet, "Config")}
                data-testid="button-copy-mcp-config"
              >
                <Copy className="h-4 w-4" />
              </Button>
            </div>
            <p className="text-xs text-muted-foreground mt-2">
              Any MCP client that speaks the Streamable HTTP transport natively can instead
              connect directly to the endpoint above with an{" "}
              <code className="text-xs">Authorization: Bearer &lt;key&gt;</code> header — no
              bridge needed.
            </p>
          </div>

          <div>
            <p className="text-sm font-medium mb-1.5">3. Try it</p>
            <ul className="space-y-1.5">
              {EXAMPLE_PROMPTS.map((p) => (
                <li key={p} className="text-sm text-muted-foreground italic">"{p}"</li>
              ))}
            </ul>
          </div>
        </div>

        <Button
          variant="outline"
          size="sm"
          onClick={() => setShowDetails((v) => !v)}
          data-testid="button-toggle-mcp-details"
        >
          {showDetails ? <ChevronUp className="h-4 w-4 mr-2" /> : <ChevronDown className="h-4 w-4 mr-2" />}
          {showDetails ? "Hide" : "Show"} full tool list & security details
        </Button>

        {showDetails && (
          <div className="space-y-6 pt-2 border-t">
            <div className="pt-4">
              <p className="text-sm font-medium mb-2">Tools by category</p>
              <div className="grid sm:grid-cols-2 gap-2">
                {TOOL_CATEGORIES.map((cat) => (
                  <div key={cat.name} className="p-2.5 border rounded-lg">
                    <div className="flex items-center justify-between">
                      <span className="text-sm font-medium">{cat.name}</span>
                      <Badge variant="outline" className="text-xs">{cat.count}</Badge>
                    </div>
                    <p className="text-xs text-muted-foreground mt-0.5">{cat.detail}</p>
                  </div>
                ))}
              </div>
            </div>

            <div>
              <p className="text-sm font-medium mb-2">Resources & prompts</p>
              <p className="text-sm text-muted-foreground">
                8 read-only resources (agents, campaigns, flows, one call, credits — plus
                templates for fetching any single agent or campaign by id) let a client inspect
                account data directly. 3 prompts (
                <code className="text-xs">analyze_campaign_performance</code>,{" "}
                <code className="text-xs">summarize_lead</code>,{" "}
                <code className="text-xs">design_voice_agent_workflow</code>) generate
                ready-to-send analysis using your real account data.
              </p>
            </div>

            <div>
              <p className="text-sm font-medium mb-2 flex items-center gap-1.5">
                <ShieldCheck className="h-4 w-4" /> Security
              </p>
              <ul className="text-sm text-muted-foreground space-y-1 list-disc list-inside">
                <li>Every tool call is checked against your key's granted scopes before running.</li>
                <li>Each key is independently rate-limited (default 100 requests/minute).</li>
                <li>Optionally restrict a key to specific source IPs.</li>
                <li>Every request is audited (method, path, status, IP, user agent).</li>
                <li>Revoke a key any time from the list above — access stops immediately.</li>
              </ul>
            </div>
          </div>
        )}
      </CardContent>
    </Card>
  );
}

export default McpConnectionCard;
