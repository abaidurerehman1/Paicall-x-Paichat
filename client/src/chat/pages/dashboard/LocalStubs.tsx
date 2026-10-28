import { Card, CardContent, CardHeader, CardTitle } from "@/chat/components/ui/card";

const StubPage = ({ title, note }: { title: string; note: string }) => (
  <Card>
    <CardHeader><CardTitle>{title}</CardTitle></CardHeader>
    <CardContent className="text-muted-foreground text-sm">{note}</CardContent>
  </Card>
);

export const BillingPage = () => (
  <StubPage title="Billing" note="Stripe billing is not wired on the local/VPS stack yet. Chatbot limits are controlled by FREE_CHATBOT_LIMIT on the API." />
);

export const AnalyticsPage = () => (
  <StubPage title="Analytics" note="Use chat history on each bot for now. Full analytics can be added against the local Postgres messages/usage tables." />
);

export const LeadsPage = () => (
  <StubPage title="Leads" note="Lead capture will be reconnected to local Postgres in a follow-up." />
);

export const ApiKeysPage = () => (
  <StubPage title="API Keys" note="External API keys can be added against the local API later. Use the dashboard chat for now." />
);

export const ApiDocsPage = () => (
  <StubPage title="API Docs" note={`Chat endpoint: POST ${import.meta.env.VITE_API_URL || "http://localhost:3001"}/api/chat`} />
);

export const SettingsPage = () => (
  <StubPage title="Settings" note="Profile settings use your local auth account. Password change can be added next." />
);

export const AdminPage = () => (
  <StubPage title="Admin" note="Admin tools were Supabase-specific and are disabled on the local stack." />
);

export default BillingPage;
