/**
 * Chat platform (merged from PaiChat) — entry points mounted by client/src/App.tsx.
 *
 *   ChatDashboard   /app/chat/*        inside PaiCall's user layout
 *   ChatAdmin       /admin/chat        inside PaiCall's admin layout
 *   ChatPublicBot   /chatbot/:id       shareable public chatbot page
 *
 * Each gets PaiChat's own providers: a separate react-query client (PaiCall's
 * caches forever; PaiChat's pages expect normal refetching), its toasts,
 * tooltips and auth context.
 *
 * PLT-03: PaiChat's own marketing site and billing page are gone. The public site and the
 * Billing page are the platform's (old URLs redirect, shared/legacy-routes.ts).
 */
import { lazy, Suspense, useState, type ReactNode } from "react";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { Redirect, Route, Switch } from "wouter";
import { Loader2 } from "lucide-react";
import { Toaster as Sonner } from "@/chat/components/ui/sonner";
import { Toaster } from "@/chat/components/ui/toaster";
import { TooltipProvider } from "@/chat/components/ui/tooltip";
import { AuthProvider } from "@/chat/contexts/AuthContext";
import { ThemeProvider } from "@/chat/hooks/use-theme";
import { DashboardSearch } from "@/chat/components/dashboard/DashboardSearch";
import { Navigate } from "@/chat/lib/router";
import "./chat.css";

const ChatbotsPage = lazy(() => import("./pages/dashboard/ChatbotsPage"));
const SimpleChatbotPage = lazy(() => import("./pages/dashboard/SimpleChatbotPage"));
const KnowledgeBasePage = lazy(() => import("./pages/dashboard/KnowledgeBasePage"));
const ChatPage = lazy(() => import("./pages/dashboard/ChatPage"));
const AnalyticsPage = lazy(() => import("./pages/dashboard/AnalyticsPage"));
const ApiKeysPage = lazy(() => import("./pages/dashboard/ApiKeysPage"));
const ApiDocsPage = lazy(() => import("./pages/dashboard/ApiDocsPage"));
const AdminPage = lazy(() => import("./pages/dashboard/AdminPage"));
const ChatbotBuilderPage = lazy(() => import("./pages/dashboard/ChatbotBuilderPage"));
const OnboardingWizard = lazy(() => import("./pages/OnboardingWizard"));

const PublicChatbot = lazy(() => import("./pages/PublicChatbot"));

const PageLoader = ({ fullScreen = false }: { fullScreen?: boolean }) => (
  <div className={`flex items-center justify-center ${fullScreen ? "h-screen bg-background" : "py-24"}`}>
    <Loader2 className="h-8 w-8 animate-spin text-muted-foreground" />
  </div>
);

function ChatProviders({ children, fullScreenLoader = false }: { children: ReactNode; fullScreenLoader?: boolean }) {
  const [queryClient] = useState(() => new QueryClient());
  return (
    <QueryClientProvider client={queryClient}>
      <TooltipProvider>
        <AuthProvider>
          <Suspense fallback={<PageLoader fullScreen={fullScreenLoader} />}>{children}</Suspense>
        </AuthProvider>
        <Toaster />
        <Sonner />
      </TooltipProvider>
    </QueryClientProvider>
  );
}

export function ChatDashboard() {
  return (
    <ChatProviders>
      <div className="paichat-ui space-y-4">
        <div className="max-w-md">
          <DashboardSearch />
        </div>
        <Switch>
          {/* The chat home is the chatbots list (create, manage, plan limits); the old overview page added nothing to it. */}
          <Route path="/app/chat">{() => <Redirect to="/app/chat/chatbots" replace />}</Route>
          <Route path="/app/chat/chatbots" component={ChatbotsPage} />
          <Route path="/app/chat/chatbots/simple" component={SimpleChatbotPage} />
          <Route path="/app/chat/chatbots/simple/:id" component={SimpleChatbotPage} />
          <Route path="/app/chat/chatbots/builder/:id" component={ChatbotBuilderPage} />
          <Route path="/app/chat/chatbots/chat/:chatbotId" component={ChatPage} />
          <Route path="/app/chat/knowledge" component={KnowledgeBasePage} />
          <Route path="/app/chat/analytics" component={AnalyticsPage} />
          {/* Chat sign-ups are CRM leads like every other channel: one list, filtered to Website chat. */}
          <Route path="/app/chat/leads">{() => <Redirect to="/app/crm?source=chat" replace />}</Route>
          <Route path="/app/chat/api-keys" component={ApiKeysPage} />
          <Route path="/app/chat/api-docs" component={ApiDocsPage} />
          <Route path="/app/chat/billing">
            <Navigate to="/app/billing?tab=plans" replace />
          </Route>
          {/* Account settings (profile, password) live in the main Settings; the old chat account page is gone. */}
          <Route path="/app/chat/settings">{() => <Redirect to="/app/settings" replace />}</Route>
          <Route path="/app/chat/onboarding" component={OnboardingWizard} />
          <Route path="/app/chat/admin">
            <Navigate to="/dashboard/admin" replace />
          </Route>
          <Route>
            <Navigate to="/dashboard" replace />
          </Route>
        </Switch>
      </div>
    </ChatProviders>
  );
}

export function ChatAdmin() {
  return (
    <ChatProviders>
      <div className="paichat-ui">
        <AdminPage />
      </div>
    </ChatProviders>
  );
}

export function ChatPublicBot() {
  return (
    <ThemeProvider>
      <ChatProviders fullScreenLoader>
        <div className="paichat-ui paichat-theme">
          <PublicChatbot />
        </div>
      </ChatProviders>
    </ThemeProvider>
  );
}
