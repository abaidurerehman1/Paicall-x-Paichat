import { Card, CardContent, CardHeader, CardTitle } from "@/chat/components/ui/card";
import { getApiBase } from "@/chat/lib/api";
import { IntegrationsTabs } from "@/components/IntegrationsTabs";

const endpoints = [
  { method: "POST", path: "/api/v1/chat", desc: "External API chat. Auth: X-Api-Key or Bearer cbai_…" },
  { method: "POST", path: "/api/chat", desc: "Public chat used by the website widget and public link (dashboard sign-in optional)." },
  { method: "GET", path: "/api/chatbots/:id", desc: "Public chatbot details for the widget." },
  { method: "POST", path: "/api/leads", desc: "Capture lead from public widget." },
  { method: "POST", path: "/api/feedback", desc: "Message thumbs or general feedback." },
  { method: "GET", path: "/api/chat-platform/chatbots", desc: "List chatbots (signed in)." },
  { method: "POST", path: "/api/chat-platform/chatbots", desc: "Create chatbot (signed in)." },
  { method: "POST", path: "/api/chat-platform/knowledge/upload", desc: "Upload document (multipart, signed in)." },
  { method: "GET", path: "/api/chat-platform/analytics", desc: "Usage analytics (signed in)." },
];

const ApiDocsPage = () => (
  <div className="space-y-6">
    <IntegrationsTabs active="api-docs" />
    <div>
      <h1 className="text-2xl font-display font-bold">Chatbot API docs</h1>
      <p className="text-muted-foreground mt-1">Base URL: {getApiBase()}</p>
    </div>
    <Card>
      <CardHeader>
        <CardTitle className="text-base">External chat example</CardTitle>
      </CardHeader>
      <CardContent>
        <pre className="text-xs bg-muted p-4 rounded-lg overflow-x-auto">{`curl -X POST ${getApiBase()}/api/v1/chat \\
  -H "Content-Type: application/json" \\
  -H "X-Api-Key: cbai_your_key" \\
  -d '{"chatbot_id":"<id>","message":"Hello","stream":false}'`}</pre>
      </CardContent>
    </Card>
    <div className="space-y-3">
      {endpoints.map((e) => (
        <Card key={e.path + e.method}>
          <CardContent className="pt-4 flex gap-3 items-start">
            <span className="text-xs font-mono font-bold px-2 py-1 rounded bg-primary/10 text-primary">
              {e.method}
            </span>
            <div>
              <p className="font-mono text-sm">{e.path}</p>
              <p className="text-sm text-muted-foreground">{e.desc}</p>
            </div>
          </CardContent>
        </Card>
      ))}
    </div>
  </div>
);

export default ApiDocsPage;
