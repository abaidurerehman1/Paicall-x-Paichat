/**
 * Chat platform (merged from PaiChat) — entry points mounted by client/src/App.tsx.
 *
 *   ChatDashboard   /app/chat/*        inside PaiCall's user layout
 *   ChatAdmin       /admin/chat        inside PaiCall's admin layout
 *   ChatMarketing   /chat, /chat/*     PaiChat's public site, PaiChat look
 *   ChatPublicBot   /chatbot/:id       shareable public chatbot page
 *
 * Each gets PaiChat's own providers: a separate react-query client (PaiCall's
 * caches forever; PaiChat's pages expect normal refetching), its toasts,
 * tooltips and auth context.
 */
import { lazy, Suspense, useState, type ReactNode } from "react";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { Route, Switch } from "wouter";
import { Loader2 } from "lucide-react";
import { Toaster as Sonner } from "@/chat/components/ui/sonner";
import { Toaster } from "@/chat/components/ui/toaster";
import { TooltipProvider } from "@/chat/components/ui/tooltip";
import { AuthProvider } from "@/chat/contexts/AuthContext";
import { ThemeProvider } from "@/chat/hooks/use-theme";
import ScrollToTop from "@/chat/components/ScrollToTop";
import { DashboardSearch } from "@/chat/components/dashboard/DashboardSearch";
import { Navigate } from "@/chat/lib/router";
import "./chat.css";

const DashboardOverview = lazy(() => import("./pages/dashboard/DashboardOverview"));
const ChatbotsPage = lazy(() => import("./pages/dashboard/ChatbotsPage"));
const SimpleChatbotPage = lazy(() => import("./pages/dashboard/SimpleChatbotPage"));
const KnowledgeBasePage = lazy(() => import("./pages/dashboard/KnowledgeBasePage"));
const ChatPage = lazy(() => import("./pages/dashboard/ChatPage"));
const BillingPage = lazy(() => import("./pages/dashboard/BillingPage"));
const AnalyticsPage = lazy(() => import("./pages/dashboard/AnalyticsPage"));
const ApiKeysPage = lazy(() => import("./pages/dashboard/ApiKeysPage"));
const ApiDocsPage = lazy(() => import("./pages/dashboard/ApiDocsPage"));
const SettingsPage = lazy(() => import("./pages/dashboard/SettingsPage"));
const AdminPage = lazy(() => import("./pages/dashboard/AdminPage"));
const LeadsPage = lazy(() => import("./pages/dashboard/LeadsPage"));
const ChatbotBuilderPage = lazy(() => import("./pages/dashboard/ChatbotBuilderPage"));
const OnboardingWizard = lazy(() => import("./pages/OnboardingWizard"));

const Index = lazy(() => import("./pages/Index"));
const PublicChatbot = lazy(() => import("./pages/PublicChatbot"));
const FeaturesPage = lazy(() => import("./pages/FeaturesPage"));
const PricingPage = lazy(() => import("./pages/PricingPage"));
const IntegrationsPage = lazy(() => import("./pages/IntegrationsPage"));
const ChangelogPage = lazy(() => import("./pages/ChangelogPage"));
const DocumentationPage = lazy(() => import("./pages/DocumentationPage"));
const ApiReferencePage = lazy(() => import("./pages/ApiReferencePage"));
const BlogPage = lazy(() => import("./pages/BlogPage"));
const CommunityPage = lazy(() => import("./pages/CommunityPage"));
const AboutPage = lazy(() => import("./pages/AboutPage"));
const CareersPage = lazy(() => import("./pages/CareersPage"));
const ContactPage = lazy(() => import("./pages/ContactPage"));
const PrivacyPolicyPage = lazy(() => import("./pages/PrivacyPolicyPage"));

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
          <Route path="/app/chat" component={DashboardOverview} />
          <Route path="/app/chat/chatbots" component={ChatbotsPage} />
          <Route path="/app/chat/chatbots/simple" component={SimpleChatbotPage} />
          <Route path="/app/chat/chatbots/simple/:id" component={SimpleChatbotPage} />
          <Route path="/app/chat/chatbots/builder/:id" component={ChatbotBuilderPage} />
          <Route path="/app/chat/chatbots/chat/:chatbotId" component={ChatPage} />
          <Route path="/app/chat/knowledge" component={KnowledgeBasePage} />
          <Route path="/app/chat/analytics" component={AnalyticsPage} />
          <Route path="/app/chat/leads" component={LeadsPage} />
          <Route path="/app/chat/api-keys" component={ApiKeysPage} />
          <Route path="/app/chat/api-docs" component={ApiDocsPage} />
          <Route path="/app/chat/billing" component={BillingPage} />
          <Route path="/app/chat/settings" component={SettingsPage} />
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

export function ChatMarketing() {
  return (
    <ThemeProvider>
      <ChatProviders fullScreenLoader>
        <ScrollToTop />
        <div className="paichat-ui paichat-theme">
          <Switch>
            <Route path="/chat" component={Index} />
            <Route path="/chat/features" component={FeaturesPage} />
            <Route path="/chat/pricing" component={PricingPage} />
            <Route path="/chat/integrations" component={IntegrationsPage} />
            <Route path="/chat/changelog" component={ChangelogPage} />
            <Route path="/chat/docs" component={DocumentationPage} />
            <Route path="/chat/api-reference" component={ApiReferencePage} />
            <Route path="/chat/blog" component={BlogPage} />
            <Route path="/chat/community" component={CommunityPage} />
            <Route path="/chat/about" component={AboutPage} />
            <Route path="/chat/careers" component={CareersPage} />
            <Route path="/chat/contact" component={ContactPage} />
            <Route path="/chat/privacy" component={PrivacyPolicyPage} />
            <Route>
              <Navigate to="/" replace />
            </Route>
          </Switch>
        </div>
      </ChatProviders>
    </ThemeProvider>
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
