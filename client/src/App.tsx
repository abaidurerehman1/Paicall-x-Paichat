import { Switch, Route, useLocation, Redirect } from "wouter";
import { queryClient } from "./lib/queryClient";
import { QueryClientProvider } from "@tanstack/react-query";
import { Toaster } from "@/components/ui/toaster";
import { TooltipProvider } from "@/components/ui/tooltip";
import { ConfirmProvider } from "@/components/ui/confirm";
import { SidebarProvider } from "@/components/ui/sidebar";
import { Loader2 } from "lucide-react";
import { AppSidebar } from "@/components/app-sidebar";
import { AppHeader } from "@/components/AppHeader";
import { TeamMemberSidebar } from "@/components/TeamMemberSidebar";
import { AdminTeamMemberSidebar } from "@/components/AdminTeamMemberSidebar";
import { ThemeProvider } from "@/components/ThemeProvider";
import { BrandingProvider } from "@/components/BrandingProvider";
import { DirectionProvider } from "@/components/DirectionProvider";
import { useEffect, useState, lazy, Suspense } from "react";
import { lazyPage, preloadPage } from "@/lib/page-preload";
import { AuthStorage } from "./lib/auth-storage";
import { TeamAuth } from "./lib/team-auth";
import { useQuery } from "@tanstack/react-query";
// Route-level code splitting: these were previously static imports, which meant Vite/Rollup
// bundled every page (including the CRM, Flow Builder, and full admin panel) into one chunk
// loaded before first paint - even for an unauthenticated visitor landing on the public
// marketing page. Each page now loads only when its route is actually visited.
const SignInPage = lazy(() => import("@/pages/SignInPage"));
const SignUpPage = lazy(() => import("@/pages/SignUpPage"));
const Dashboard = lazy(() => import("@/pages/Dashboard"));
const CommandDashboard = lazyPage(() => import("@/pages/CommandDashboard"), "/app");
const Campaigns = lazyPage(() => import("@/pages/Campaigns"), "/app/campaigns");
const CampaignDetail = lazy(() => import("@/pages/CampaignDetail"));
const Calls = lazyPage(() => import("@/pages/Calls"), "/app/calls");
const CallDetail = lazy(() => import("@/pages/CallDetail"));
const Analytics = lazyPage(() => import("@/pages/Analytics"), "/app/analytics");
const Billing = lazyPage(() => import("@/pages/Billing"), "/app/billing");
const PaymentResult = lazy(() => import("@/pages/PaymentResult"));
const KnowledgeBase = lazy(() => import("@/pages/KnowledgeBase"));
const Agents = lazyPage(() => import("@/pages/Agents"), "/app/agents");
const AiEmployeesPage = lazyPage(() => import("@/pages/AiEmployeesPage"), "/app/ai-employees");
const KnowledgeLibraryPage = lazyPage(() => import("@/pages/KnowledgeLibraryPage"), "/app/knowledge");
const CallbacksPage = lazyPage(() => import("@/pages/CallbacksPage"), "/app/callbacks");
const LiveCallsPage = lazyPage(() => import("@/pages/LiveCallsPage"), "/app/live-calls");
const AgentPerformancePage = lazyPage(() => import("@/pages/AgentPerformancePage"), "/app/agent-performance");
const AgentSandboxPage = lazy(() => import("@/pages/AgentSandboxPage"));
const MessagingCampaignsPage = lazyPage(() => import("@/pages/MessagingCampaignsPage"), "/app/messaging-campaigns");
const MessagingCampaignPage = lazy(() => import("@/pages/MessagingCampaignPage"));
const VoicePlayground = lazy(() => import("@/pages/VoicePlayground"));
const Voices = lazyPage(() => import("@/pages/Voices"), "/app/voices");
const PhoneNumbers = lazyPage(() => import("@/pages/PhoneNumbers"), "/app/phone-numbers");
const AllContacts = lazyPage(() => import("@/pages/AllContacts"), "/app/contacts");
const ContactDetail = lazy(() => import("@/pages/ContactDetail"));
const AppIntegrationsPage = lazyPage(() => import("@/pages/IntegrationsPage"), "/app/integrations");
const ApprovalsPage = lazyPage(() => import("@/pages/ApprovalsPage"), "/app/approvals");
const CallingCompliancePage = lazyPage(() => import("@/pages/CallingCompliancePage"), "/app/calling-compliance");
const ProspectingPage = lazyPage(() => import("@/pages/ProspectingPage"), "/app/prospecting");
const ProspectSearchPage = lazy(() => import("@/pages/ProspectSearchPage"));
const EmailDesignsPage = lazyPage(() => import("@/pages/EmailDesignsPage"), "/app/email-designs");
const EmailDesignerPage = lazy(() => import("@/pages/EmailDesignerPage"));
const PipelinesPage = lazyPage(() => import("@/pages/PipelinesPage"), "/app/crm/pipelines");
const OnboardingPage = lazy(() => import("@/pages/OnboardingPage"));
const PropertiesPage = lazyPage(() => import("@/pages/PropertiesPage"), "/app/properties");
const PropertyDetailPage = lazy(() => import("@/pages/PropertyDetailPage"));
const ReservationsPage = lazyPage(() => import("@/pages/ReservationsPage"), "/app/reservations");
const MaintenancePage = lazyPage(() => import("@/pages/MaintenancePage"), "/app/maintenance");
const TicketDetailPage = lazy(() => import("@/pages/TicketDetailPage"));
const SupplierDetailPage = lazy(() => import("@/pages/SupplierDetailPage"));
const FinancePage = lazyPage(() => import("@/pages/FinancePage"), "/app/finance");
const ExpenseApprovalsPage = lazyPage(() => import("@/pages/ExpenseApprovalsPage"), "/app/finance/approvals");
const FinanceReportsPage = lazyPage(() => import("@/pages/FinanceReportsPage"), "/app/finance/reports");
const FinanceChecksPage = lazyPage(() => import("@/pages/FinanceChecksPage"), "/app/finance/checks");
const AttentionPage = lazyPage(() => import("@/pages/AttentionPage"), "/app/attention");
const BriefingPage = lazyPage(() => import("@/pages/BriefingPage"), "/app/briefing");
const LeadIntakePage = lazyPage(() => import("@/pages/LeadIntakePage"), "/app/crm/inbound");
const FinanceInvoicesPage = lazyPage(() => import("@/pages/FinanceInvoicesPage"), "/app/finance/invoices");
const OwnerPortalPage = lazy(() => import("@/pages/OwnerPortalPage"));
const AppointmentManagePage = lazy(() => import("@/pages/AppointmentManagePage"));
const TasksPage = lazyPage(() => import("@/pages/TasksPage"), "/app/tasks");
const TaskDetailPage = lazy(() => import("@/pages/TaskDetailPage"));
const StaffPage = lazyPage(() => import("@/pages/StaffPage"), "/app/staff");
const TaskLinkPage = lazy(() => import("@/pages/TaskLinkPage"));
const SupplierJobPage = lazy(() => import("@/pages/SupplierJobPage"));
const StaffAppPage = lazy(() => import("@/pages/StaffAppPage"));
const TaskTemplatesPage = lazy(() => import("@/pages/TaskTemplatesPage"));
const TeamPerformancePage = lazy(() => import("@/pages/TeamPerformancePage"));
const OperationsPage = lazyPage(() => import("@/pages/OperationsPage"), "/app/operations");
const FinanceRecordPage = lazy(() => import("@/pages/FinanceRecordPage"));
const ProspectingOptOutPage = lazy(() => import("@/pages/ProspectingOptOutPage"));
const EmailSendingPage = lazyPage(() => import("@/pages/EmailSendingPage"), "/app/email-sending");
const MessagingConsentPage = lazyPage(() => import("@/pages/MessagingConsentPage"), "/app/messaging-consent");
const PreferenceCentrePage = lazy(() => import("@/pages/EmailPreferencesPage").then((m) => ({ default: m.PreferenceCentrePage })));
const ConfirmSubscriptionPage = lazy(() => import("@/pages/EmailPreferencesPage").then((m) => ({ default: m.ConfirmSubscriptionPage })));
const AutomationsPage = lazyPage(() => import("@/pages/AutomationsPage"), "/app/automations");
const AutomationEditorPage = lazy(() => import("@/pages/AutomationEditorPage"));
const InboxPage = lazyPage(() => import("@/pages/InboxPage"), "/app/inbox");
const Settings = lazyPage(() => import("@/pages/Settings"), "/app/settings");
const LandingPage = lazy(() => import("@/pages/LandingPage"));
const ProductPage = lazy(() => import("@/pages/marketing/ProductPage"));
const PricingMarketingPage = lazy(() => import("@/pages/marketing/PricingMarketingPage"));
const ForBusinessPage = lazy(() => import("@/pages/marketing/ForBusinessPage"));
const ResourcesPage = lazy(() => import("@/pages/marketing/ResourcesPage"));
const CompanyPage = lazy(() => import("@/pages/marketing/CompanyPage"));
const ContactSalesPage = lazy(() => import("@/pages/marketing/ContactSalesPage"));
// Product detail pages
const VoiceAgentPage = lazy(() => import("@/pages/marketing/VoiceAgentPage"));
const ChatAgentPage = lazy(() => import("@/pages/marketing/ChatAgentPage"));
const SmsAgentPage = lazy(() => import("@/pages/marketing/SmsAgentPage"));
const ApiPage = lazy(() => import("@/pages/marketing/ApiPage"));
const IntegrationsPage = lazy(() => import("@/pages/marketing/IntegrationsPage"));
// Industry pages
const IndustryHealthcarePage = lazy(() => import("@/pages/marketing/IndustryHealthcarePage"));
const IndustryInsurancePage = lazy(() => import("@/pages/marketing/IndustryInsurancePage"));
const IndustryRealEstatePage = lazy(() => import("@/pages/marketing/IndustryRealEstatePage"));
const IndustryFinancialServicesPage = lazy(() => import("@/pages/marketing/IndustryFinancialServicesPage"));
const IndustryEcommercePage = lazy(() => import("@/pages/marketing/IndustryEcommercePage"));
const IndustryAutomotivePage = lazy(() => import("@/pages/marketing/IndustryAutomotivePage"));
// Resources pages
const DocumentationPage = lazy(() => import("@/pages/marketing/DocumentationPage"));
const ApiReferencePage = lazy(() => import("@/pages/marketing/ApiReferencePage"));
const BlogPage = lazy(() => import("@/pages/marketing/BlogPage"));
const CaseStudiesPage = lazy(() => import("@/pages/marketing/CaseStudiesPage"));
const ChangelogPage = lazy(() => import("@/pages/marketing/ChangelogPage"));
const StatusPage = lazy(() => import("@/pages/marketing/StatusPage"));
// Company pages
const AboutPage = lazy(() => import("@/pages/marketing/AboutPage"));
const CareersPage = lazy(() => import("@/pages/marketing/CareersPage"));
const ContactPage = lazy(() => import("@/pages/marketing/ContactPage"));
const PartnersPage = lazy(() => import("@/pages/marketing/PartnersPage"));
const SecurityPage = lazy(() => import("@/pages/marketing/SecurityPage"));
const AdminDashboard = lazy(() => import("@/pages/AdminDashboard"));
const AdminCampaignDetail = lazy(() => import("@/pages/AdminCampaignDetail"));
const PrivacyPolicy = lazy(() => import("@/pages/policies/PrivacyPolicy"));
const TermsOfService = lazy(() => import("@/pages/policies/TermsOfService"));
const DataDeletion = lazy(() => import("@/pages/policies/DataDeletion"));
const CookiePolicy = lazy(() => import("@/pages/policies/CookiePolicy"));
const InstallWizard = lazy(() => import("@/pages/InstallWizard"));
const NotFound = lazy(() => import("@/pages/not-found"));
const FlowsPage = lazyPage(() => import("@/pages/FlowsPage"), "/app/flows");
const CRMPage = lazyPage(() => import("@/pages/CRMPage"), "/app/crm");
const WidgetsPage = lazyPage(() => import("@/pages/WidgetsPage"), "/app/tools/widgets");
const FlowBuilderPage = lazy(() => import("@/pages/FlowBuilderPage"));
const FlowExecutionLogsPage = lazy(() => import("@/pages/FlowExecutionLogsPage"));
const WebhookConfigPage = lazyPage(() => import("@/pages/WebhookConfigPage"), "/app/flows/webhooks");
const FormsPage = lazyPage(() => import("@/pages/FormsPage"), "/app/flows/forms");
const AppointmentsPage = lazyPage(() => import("@/pages/AppointmentsPage"), "/app/flows/appointments");
const FlowTemplatesPage = lazy(() => import("@/pages/FlowTemplatesPage"));
const IncomingConnections = lazyPage(() => import("@/pages/IncomingConnections"), "/app/incoming-connections");
const ToolsPage = lazyPage(() => import("@/pages/ToolsPage"), "/app/tools");
const PromptTemplates = lazyPage(() => import("@/pages/PromptTemplates"), "/app/prompt-templates");
const TransactionHistory = lazy(() => import("@/pages/TransactionHistory"));
const LoginPage = lazy(() => import("@/pages/LoginPage"));
const TeamMemberLogin = lazy(() => import("@/pages/TeamMemberLogin"));
const AdminTeamLogin = lazy(() => import("@/pages/AdminTeamLogin"));
// Chat platform (merged from PaiChat)
const ChatDashboard = lazy(() => import("@/chat/ChatApp").then((m) => ({ default: m.ChatDashboard })));
const ChatPublicBot = lazy(() => import("@/chat/ChatApp").then((m) => ({ default: m.ChatPublicBot })));
import { ScrollToTop } from "@/components/ScrollToTop";
import { DemoModeBanner } from "@/components/DemoModeBanner";
import { CookieConsentBanner } from "@/components/CookieConsentBanner";
import { AnalyticsScripts } from "@/components/AnalyticsScripts";
import { SessionTimeoutDialog } from "@/components/SessionTimeoutDialog";
import { useActivityTimeout } from "@/hooks/useActivityTimeout";
import { useCallback } from "react";
import { apiRequest } from "@/lib/queryClient";
import { PluginRegistryProvider, usePluginRegistry } from "@/contexts/plugin-registry";
import { PluginBootstrapper } from "@/components/plugin-bootstrapper";
import { usePluginStatus } from "@/hooks/use-plugin-status";
import { useModules } from "@/hooks/use-modules";
import { ModuleGuard } from "@/components/modules/ModuleGuard";
import { DynamicLanguagesProvider } from "@/contexts/dynamic-languages";
import { MobileBottomNav } from "@/components/layout/MobileBottomNav";
import { getAllNavItems } from "@/config/navigation";
import { useTranslation } from "react-i18next";
import { toPlatformPath } from "@/chat/lib/router";

// The page being opened starts downloading now, alongside the sign-in check, not after it.
preloadPage(window.location.pathname);

const MOBILE_BOTTOM_NAV_KEYS = ["dashboard", "campaigns", "calls", "contacts", "agents"];
const MOBILE_BOTTOM_NAV_ITEMS = MOBILE_BOTTOM_NAV_KEYS.map((key) => getAllNavItems().find((item) => item.key === key)!);

/**
 * The app's scroll area. "relative" keeps absolutely positioned hidden controls inside it (in a form, each Radix
 * Select renders a hidden native <select>): without it they are placed against the page, and a long form made the
 * whole window scroll past the app.
 */
const MAIN_SCROLL = "relative flex-1 overflow-auto";

function PageLoader() {
  return (
    <div className="flex items-center justify-center py-24">
      <Loader2 className="w-8 h-8 text-muted-foreground animate-spin" />
    </div>
  );
}

function MobileAppBottomNav() {
  const { t } = useTranslation();
  const { isNavVisible } = useModules();
  return (
    <MobileBottomNav
      items={MOBILE_BOTTOM_NAV_ITEMS.filter((item) => isNavVisible(item.key))}
      labelFor={(item) => t(item.titleKey, item.fallbackTitle)}
    />
  );
}

/**
 * The old WhatsApp-only Conversations page (Messaging plugin). Its conversations are copied into the unified inbox
 * (migration 0007), so old links and bookmarks open the Inbox filtered to WhatsApp: one place for every conversation.
 */
function PluginConversationsPage() {
  return <Redirect to="/app/inbox?channel=whatsapp" replace />;
}

function SessionTimeoutWrapper({ children }: { children: React.ReactNode }) {
  const [, setLocation] = useLocation();
  
  const handleTimeout = useCallback(() => {
    // Logout request sends HttpOnly cookie automatically via credentials: 'include'
    fetch("/api/auth/logout", {
      method: "POST",
      credentials: "include",
    }).catch(() => {});
    AuthStorage.clearAuth();
    queryClient.clear();
    setLocation("/login");
  }, [setLocation]);

  const { isWarningVisible, remainingTime, dismissWarning } = useActivityTimeout({
    enabled: AuthStorage.isAuthenticated(),
    onTimeout: handleTimeout,
    warningThresholdMs: 5 * 60 * 1000,
  });

  return (
    <>
      {children}
      <SessionTimeoutDialog
        open={isWarningVisible}
        remainingTime={remainingTime}
        onContinue={dismissWarning}
        onLogout={handleTimeout}
      />
    </>
  );
}


/**
 * Retired URLs (PaiChat's dashboard paths, the old /chat marketing copy) go to the page that
 * remains, keeping query and hash. The server answers them with 301 first; this covers
 * client-side navigation.
 */
function LegacyChatRedirect() {
  const { pathname, search, hash } = window.location;
  return <Redirect to={toPlatformPath(pathname + search + hash)} replace />;
}

/** Team member logins act within PaiCall permissions; chat has none yet, so it is owner-only. */
function ChatOwnersOnly() {
  return (
    <div className="text-center py-16 text-muted-foreground">
      Chatbots are managed by the account owner. Ask them to sign in with their own account.
    </div>
  );
}

function PublicRouter() {
  return (
    <>
      <ScrollToTop />
      <Suspense fallback={<PageLoader />}>
        <Switch>
          <Route path="/" component={LandingPage} />

          {/* Product — specific routes before the /product index so neither shadows the other */}
          <Route path="/product/voice-agent" component={VoiceAgentPage} />
          <Route path="/product/chat-agent" component={ChatAgentPage} />
          <Route path="/product/sms-agent" component={SmsAgentPage} />
          <Route path="/product/api" component={ApiPage} />
          <Route path="/product" component={ProductPage} />
          <Route path="/integrations" component={IntegrationsPage} />

          <Route path="/pricing" component={PricingMarketingPage} />

          {/* For Business — industry pages */}
          <Route path="/for-business/healthcare" component={IndustryHealthcarePage} />
          <Route path="/for-business/insurance" component={IndustryInsurancePage} />
          <Route path="/for-business/real-estate" component={IndustryRealEstatePage} />
          <Route path="/for-business/financial-services" component={IndustryFinancialServicesPage} />
          <Route path="/for-business/ecommerce" component={IndustryEcommercePage} />
          <Route path="/for-business/automotive" component={IndustryAutomotivePage} />
          <Route path="/for-business" component={ForBusinessPage} />

          {/* Resources */}
          <Route path="/docs" component={DocumentationPage} />
          <Route path="/api-reference" component={ApiReferencePage} />
          <Route path="/blog" component={BlogPage} />
          <Route path="/case-studies" component={CaseStudiesPage} />
          <Route path="/changelog" component={ChangelogPage} />
          <Route path="/status" component={StatusPage} />
          <Route path="/resources" component={ResourcesPage} />

          {/* Company */}
          <Route path="/about" component={AboutPage} />
          <Route path="/careers" component={CareersPage} />
          <Route path="/contact" component={ContactPage} />
          <Route path="/partners" component={PartnersPage} />
          <Route path="/security" component={SecurityPage} />
          <Route path="/company" component={CompanyPage} />

          <Route path="/contact-sales" component={ContactSalesPage} />
          <Route path="/login" component={LoginPage} />
          <Route path="/register" component={LoginPage} />
          <Route path="/signin" component={SignInPage} />
          <Route path="/signup" component={SignUpPage} />
          <Route path="/team/login" component={TeamMemberLogin} />
          <Route path="/admin/team/login" component={AdminTeamLogin} />
          <Route path="/privacy" component={PrivacyPolicy} />
          <Route path="/data-deletion" component={DataDeletion} />
          <Route path="/terms" component={TermsOfService} />
          <Route path="/cookies" component={CookiePolicy} />
          <Route path="/prospecting/opt-out" component={ProspectingOptOutPage} />
          <Route path="/u/:token" component={PreferenceCentrePage} />
          <Route path="/t/:token" component={TaskLinkPage} />
          <Route path="/q/:token" component={SupplierJobPage} />
          <Route path="/o/:token" component={OwnerPortalPage} />
          <Route path="/a/:token" component={AppointmentManagePage} />
          <Route path="/s/:token" component={StaffAppPage} />
          <Route path="/confirm/:token" component={ConfirmSubscriptionPage} />

          {/* Chat platform (merged from PaiChat) */}
          <Route path="/chatbot/:chatbotId" component={ChatPublicBot} />
          {/* Old PaiChat URLs (bookmarks, emails, Stripe return links) and its marketing copy */}
          <Route path="/chat" component={LegacyChatRedirect} />
          <Route path="/chat/*" component={LegacyChatRedirect} />
          <Route path="/dashboard" component={LegacyChatRedirect} />
          <Route path="/dashboard/*" component={LegacyChatRedirect} />
          <Route path="/onboarding" component={LegacyChatRedirect} />
          <Route path="/features" component={LegacyChatRedirect} />
          <Route path="/community" component={LegacyChatRedirect} />
          <Route path="/forgot-password" component={LegacyChatRedirect} />
          <Route path="/reset-password" component={LegacyChatRedirect} />
          <Route component={NotFound} />
        </Switch>
      </Suspense>
    </>
  );
}

function AdminRouter() {
  const style = {
    "--sidebar-width": "16rem",
    "--sidebar-width-icon": "3rem",
  };

  return (
    <SidebarProvider
      style={style as React.CSSProperties}
      className="hero-app-bg hero-dashboard-shell min-h-svh w-full text-foreground"
    >
      <div className="flex h-screen w-full flex-col">
        <DemoModeBanner />
        <div className="flex min-h-0 flex-1 overflow-hidden">
          <AppSidebar />
          <div className="flex min-h-0 flex-1 flex-col overflow-hidden">
            <AppHeader variant="user" />
          <main className={MAIN_SCROLL}>
            <div className="max-w-7xl mx-auto px-4 md:px-8 py-6">
              <Suspense fallback={<PageLoader />}>
                <Switch>
                  <Route path="/">
                    <Redirect to="/admin" />
                  </Route>
                  <Route path="/admin" component={AdminDashboard} />
                  <Route path="/admin/dashboard" component={AdminDashboard} />
                  <Route path="/admin/campaigns/:id" component={AdminCampaignDetail} />
                  {/* Chat Admin (users, activity, payments) duplicated the Admin Dashboard: old links open it. */}
                  <Route path="/admin/chat">{() => <Redirect to="/admin" replace />}</Route>
                  <Route component={NotFound} />
                </Switch>
              </Suspense>
            </div>
          </main>
          </div>
        </div>
      </div>
    </SidebarProvider>
  );
}

function UserRouter() {
  const style = {
    "--sidebar-width": "16rem",
    "--sidebar-width-icon": "3rem",
  };

  return (
    <SidebarProvider
      style={style as React.CSSProperties}
      className="hero-app-bg hero-dashboard-shell min-h-svh w-full text-foreground"
    >
      <div className="flex h-screen w-full">
        <AppSidebar />
        <div className="flex flex-col flex-1 overflow-hidden">
          <AppHeader variant="user" />
          <main className={MAIN_SCROLL}>
            <div className="w-full px-4 md:px-10 lg:px-16 xl:px-20 py-4 md:py-6 pb-20 md:pb-6">
              <Suspense fallback={<PageLoader />}>
                <ModuleGuard>
                <Switch>
                  <Route path="/">
                    <Redirect to="/app" />
                  </Route>
                  <Route path="/app" component={CommandDashboard} />
                  <Route path="/app/dashboard" component={CommandDashboard} />
                  <Route path="/app/call-dashboard" component={Dashboard} />
                  <Route path="/app/attention" component={AttentionPage} />
                  <Route path="/app/briefing" component={BriefingPage} />
                  <Route path="/app/campaigns/:id" component={CampaignDetail} />
                  <Route path="/app/campaigns" component={Campaigns} />
                  <Route path="/app/calls/:id" component={CallDetail} />
                  <Route path="/app/calls" component={Calls} />
                  <Route path="/app/integrations" component={AppIntegrationsPage} />
                  <Route path="/app/approvals" component={ApprovalsPage} />
                  <Route path="/app/calling-compliance" component={CallingCompliancePage} />
                  <Route path="/app/prospecting/searches/:id" component={ProspectSearchPage} />
                  <Route path="/app/prospecting" component={ProspectingPage} />
                  <Route path="/app/properties/:id" component={PropertyDetailPage} />
                  <Route path="/app/properties" component={PropertiesPage} />
                  <Route path="/app/reservations" component={ReservationsPage} />
                  <Route path="/app/operations" component={OperationsPage} />
                  <Route path="/app/maintenance/suppliers/:id" component={SupplierDetailPage} />
                  <Route path="/app/maintenance/:id" component={TicketDetailPage} />
                  <Route path="/app/maintenance" component={MaintenancePage} />
                  <Route path="/app/finance/approvals" component={ExpenseApprovalsPage} />
                  <Route path="/app/finance/reports" component={FinanceReportsPage} />
                  <Route path="/app/finance/checks" component={FinanceChecksPage} />
                  <Route path="/app/finance/invoices" component={FinanceInvoicesPage} />
                  <Route path="/app/finance/:id" component={FinanceRecordPage} />
                  <Route path="/app/finance" component={FinancePage} />
                  <Route path="/app/tasks/templates" component={TaskTemplatesPage} />
                  <Route path="/app/tasks/performance" component={TeamPerformancePage} />
                  <Route path="/app/tasks/:id" component={TaskDetailPage} />
                  <Route path="/app/tasks" component={TasksPage} />
                  <Route path="/app/staff" component={StaffPage} />
                  <Route path="/app/email-sending" component={EmailSendingPage} />
                  <Route path="/app/messaging-consent" component={MessagingConsentPage} />
                  <Route path="/app/inbox" component={InboxPage} />
                  <Route path="/app/automations" component={AutomationsPage} />
                  <Route path="/app/automations/:id" component={AutomationEditorPage} />
                  <Route path="/app/contacts/:id" component={ContactDetail} />
                  <Route path="/app/contacts" component={AllContacts} />
                  <Route path="/app/analytics" component={Analytics} />
                  <Route path="/app/crm/inbound" component={LeadIntakePage} />
                  <Route path="/app/crm/pipelines" component={PipelinesPage} />
                  <Route path="/app/onboarding" component={OnboardingPage} />
                  <Route path="/app/crm" component={CRMPage} />
                  <Route path="/app/tools/widgets" component={WidgetsPage} />
                  <Route path="/app/billing" component={Billing} />
                  <Route path="/app/payment-result" component={PaymentResult} />
                  <Route path="/app/transaction-history">
                    <Redirect to="/app/billing?tab=history" />
                  </Route>
                  <Route path="/app/upgrade">
                    <Redirect to="/app/billing?tab=plans" />
                  </Route>
                  <Route path="/app/knowledge-base" component={KnowledgeBase} />
                  <Route path="/app/ai-employees" component={AiEmployeesPage} />
                  <Route path="/app/knowledge" component={KnowledgeLibraryPage} />
                  <Route path="/app/callbacks" component={CallbacksPage} />
                  <Route path="/app/live-calls" component={LiveCallsPage} />
                  <Route path="/app/agent-performance" component={AgentPerformancePage} />
                  <Route path="/app/agents" component={Agents} />
                  <Route path="/app/agents/:id/voice-playground" component={VoicePlayground} />
                  <Route path="/app/agents/:id/sandbox" component={AgentSandboxPage} />
                  <Route path="/app/messaging-campaigns" component={MessagingCampaignsPage} />
                  <Route path="/app/messaging-campaigns/:id" component={MessagingCampaignPage} />
                  <Route path="/app/email-designs" component={EmailDesignsPage} />
                  <Route path="/app/email-designs/:id" component={EmailDesignerPage} />
                  <Route path="/app/conversations" component={PluginConversationsPage} />
                  <Route path="/app/prompt-templates" component={PromptTemplates} />
                  <Route path="/app/incoming-connections" component={IncomingConnections} />
                  <Route path="/app/voices" component={Voices} />
                  <Route path="/app/phone-numbers" component={PhoneNumbers} />
                  <Route path="/app/tools" component={ToolsPage} />
                  <Route path="/app/flows/new" component={FlowBuilderPage} />
                  <Route path="/app/flows/execution">
                    <Redirect to="/app/flows?tab=execution" />
                  </Route>
                  <Route path="/app/flows/webhooks" component={WebhookConfigPage} />
                  <Route path="/app/flows/forms" component={FormsPage} />
                  <Route path="/app/flows/appointments" component={AppointmentsPage} />
                  <Route path="/app/flows/templates">
                    <Redirect to="/app/flows?tab=templates" />
                  </Route>
                  <Route path="/app/flows/:id" component={FlowBuilderPage} />
                  <Route path="/app/flows" component={FlowsPage} />
                  <Route path="/app/outbound" component={() => <div className="text-center py-16 text-muted-foreground">Outbound page coming soon</div>} />
                  <Route path="/app/settings" component={Settings} />
                  <Route path="/app/developers" component={() => <div className="text-center py-16 text-muted-foreground">Developers page coming soon</div>} />
                  <Route path="/app/chat" component={ChatDashboard} />
                  <Route path="/app/chat/*" component={ChatDashboard} />
                  <Route component={NotFound} />
                </Switch>
                </ModuleGuard>
              </Suspense>
            </div>
          </main>
          <MobileAppBottomNav />
        </div>
      </div>
    </SidebarProvider>
  );
}

function TeamMemberRouter() {
  const style = {
    "--sidebar-width": "16rem",
    "--sidebar-width-icon": "3rem",
  };

  return (
    <SidebarProvider
      style={style as React.CSSProperties}
      className="hero-app-bg hero-dashboard-shell min-h-svh w-full text-foreground"
    >
      <div className="flex h-screen w-full">
        <TeamMemberSidebar />
        <div className="flex flex-col flex-1 overflow-hidden">
          <AppHeader showNotifications={false} variant="team-member" />
          <main className={MAIN_SCROLL}>
            <div className="w-full px-4 md:px-10 lg:px-16 xl:px-20 py-4 md:py-6 pb-20 md:pb-6">
              <Suspense fallback={<PageLoader />}>
                <ModuleGuard>
                <Switch>
                  <Route path="/">
                    <Redirect to="/app" />
                  </Route>
                  <Route path="/app" component={CommandDashboard} />
                  <Route path="/app/dashboard" component={CommandDashboard} />
                  <Route path="/app/call-dashboard" component={Dashboard} />
                  <Route path="/app/attention" component={AttentionPage} />
                  <Route path="/app/briefing" component={BriefingPage} />
                  <Route path="/app/campaigns/:id" component={CampaignDetail} />
                  <Route path="/app/campaigns" component={Campaigns} />
                  <Route path="/app/calls/:id" component={CallDetail} />
                  <Route path="/app/calls" component={Calls} />
                  <Route path="/app/integrations" component={AppIntegrationsPage} />
                  <Route path="/app/approvals" component={ApprovalsPage} />
                  <Route path="/app/calling-compliance" component={CallingCompliancePage} />
                  <Route path="/app/prospecting/searches/:id" component={ProspectSearchPage} />
                  <Route path="/app/prospecting" component={ProspectingPage} />
                  <Route path="/app/properties/:id" component={PropertyDetailPage} />
                  <Route path="/app/properties" component={PropertiesPage} />
                  <Route path="/app/reservations" component={ReservationsPage} />
                  <Route path="/app/operations" component={OperationsPage} />
                  <Route path="/app/maintenance/suppliers/:id" component={SupplierDetailPage} />
                  <Route path="/app/maintenance/:id" component={TicketDetailPage} />
                  <Route path="/app/maintenance" component={MaintenancePage} />
                  <Route path="/app/finance/approvals" component={ExpenseApprovalsPage} />
                  <Route path="/app/finance/reports" component={FinanceReportsPage} />
                  <Route path="/app/finance/checks" component={FinanceChecksPage} />
                  <Route path="/app/finance/invoices" component={FinanceInvoicesPage} />
                  <Route path="/app/finance/:id" component={FinanceRecordPage} />
                  <Route path="/app/finance" component={FinancePage} />
                  <Route path="/app/tasks/templates" component={TaskTemplatesPage} />
                  <Route path="/app/tasks/performance" component={TeamPerformancePage} />
                  <Route path="/app/tasks/:id" component={TaskDetailPage} />
                  <Route path="/app/tasks" component={TasksPage} />
                  <Route path="/app/staff" component={StaffPage} />
                  <Route path="/app/email-sending" component={EmailSendingPage} />
                  <Route path="/app/messaging-consent" component={MessagingConsentPage} />
                  <Route path="/app/inbox" component={InboxPage} />
                  <Route path="/app/automations" component={AutomationsPage} />
                  <Route path="/app/automations/:id" component={AutomationEditorPage} />
                  <Route path="/app/contacts/:id" component={ContactDetail} />
                  <Route path="/app/contacts" component={AllContacts} />
                  <Route path="/app/analytics" component={Analytics} />
                  <Route path="/app/crm/inbound" component={LeadIntakePage} />
                  <Route path="/app/crm/pipelines" component={PipelinesPage} />
                  <Route path="/app/onboarding" component={OnboardingPage} />
                  <Route path="/app/crm" component={CRMPage} />
                  <Route path="/app/tools/widgets" component={WidgetsPage} />
                  <Route path="/app/tools" component={ToolsPage} />
                  <Route path="/app/billing" component={Billing} />
                  <Route path="/app/payment-result" component={PaymentResult} />
                  <Route path="/app/transaction-history">
                    <Redirect to="/app/billing?tab=history" />
                  </Route>
                  <Route path="/app/upgrade">
                    <Redirect to="/app/billing?tab=plans" />
                  </Route>
                  <Route path="/app/knowledge-base" component={KnowledgeBase} />
                  <Route path="/app/ai-employees" component={AiEmployeesPage} />
                  <Route path="/app/knowledge" component={KnowledgeLibraryPage} />
                  <Route path="/app/callbacks" component={CallbacksPage} />
                  <Route path="/app/live-calls" component={LiveCallsPage} />
                  <Route path="/app/agent-performance" component={AgentPerformancePage} />
                  <Route path="/app/agents" component={Agents} />
                  <Route path="/app/agents/:id/voice-playground" component={VoicePlayground} />
                  <Route path="/app/agents/:id/sandbox" component={AgentSandboxPage} />
                  <Route path="/app/messaging-campaigns" component={MessagingCampaignsPage} />
                  <Route path="/app/messaging-campaigns/:id" component={MessagingCampaignPage} />
                  <Route path="/app/email-designs" component={EmailDesignsPage} />
                  <Route path="/app/email-designs/:id" component={EmailDesignerPage} />
                  <Route path="/app/conversations" component={PluginConversationsPage} />
                  <Route path="/app/prompt-templates" component={PromptTemplates} />
                  <Route path="/app/incoming-connections" component={IncomingConnections} />
                  <Route path="/app/voices" component={Voices} />
                  <Route path="/app/phone-numbers" component={PhoneNumbers} />
                  <Route path="/app/flows/new" component={FlowBuilderPage} />
                  <Route path="/app/flows/execution">
                    <Redirect to="/app/flows?tab=execution" />
                  </Route>
                  <Route path="/app/flows/webhooks" component={WebhookConfigPage} />
                  <Route path="/app/flows/forms" component={FormsPage} />
                  <Route path="/app/flows/appointments" component={AppointmentsPage} />
                  <Route path="/app/flows/templates">
                    <Redirect to="/app/flows?tab=templates" />
                  </Route>
                  <Route path="/app/flows/:id" component={FlowBuilderPage} />
                  <Route path="/app/flows" component={FlowsPage} />
                  <Route path="/app/outbound" component={() => <div className="text-center py-16 text-muted-foreground">Outbound page coming soon</div>} />
                  <Route path="/app/settings" component={Settings} />
                  <Route path="/app/developers" component={() => <div className="text-center py-16 text-muted-foreground">Developers page coming soon</div>} />
                  <Route path="/app/chat" component={ChatOwnersOnly} />
                  <Route path="/app/chat/*" component={ChatOwnersOnly} />
                  <Route component={NotFound} />
                </Switch>
                </ModuleGuard>
              </Suspense>
            </div>
          </main>
          <MobileAppBottomNav />
        </div>
      </div>
    </SidebarProvider>
  );
}

function AdminTeamMemberRouter() {
  const style = {
    "--sidebar-width": "16rem",
    "--sidebar-width-icon": "3rem",
  };

  return (
    <SidebarProvider
      style={style as React.CSSProperties}
      className="hero-app-bg hero-dashboard-shell min-h-svh w-full text-foreground"
    >
      <div className="flex h-screen w-full flex-col">
        <DemoModeBanner />
        <div className="flex min-h-0 flex-1 overflow-hidden">
          <AdminTeamMemberSidebar />
          <div className="flex min-h-0 flex-1 flex-col overflow-hidden">
            <AppHeader showNotifications={false} variant="admin-team-member" />
            <main className={MAIN_SCROLL}>
              <div className="max-w-7xl mx-auto px-4 md:px-8 py-6">
                <Suspense fallback={<PageLoader />}>
                  <Switch>
                    <Route path="/">
                      <Redirect to="/admin" />
                    </Route>
                    <Route path="/admin" component={AdminDashboard} />
                    <Route path="/admin/dashboard" component={AdminDashboard} />
                    <Route path="/admin/campaigns/:id" component={AdminCampaignDetail} />
                    <Route path="/admin/chat" component={ChatOwnersOnly} />
                    <Route component={NotFound} />
                  </Switch>
                </Suspense>
              </div>
            </main>
          </div>
        </div>
      </div>
    </SidebarProvider>
  );
}

interface User {
  id: string;
  name: string;
  email: string;
  role?: string;
  credits?: number;
}

function AdminGuard({ children }: { children: React.ReactNode }) {
  // Fetch user from server to validate admin access
  const { data: user, isLoading: userLoading, isError } = useQuery<User>({
    queryKey: ["/api/auth/me"],
    retry: false,
  });

  // Handle auth errors
  useEffect(() => {
    if (isError) {
      AuthStorage.clearAuth();
      window.location.href = "/login";
    }
  }, [isError]);

  // Show loading while fetching user data
  if (userLoading) {
    return (
      <div className="min-h-screen flex items-center justify-center">
        <div className="animate-spin h-8 w-8 border-2 border-primary border-t-transparent rounded-full" />
      </div>
    );
  }

  // If no user data at all (shouldn't happen after loading), redirect to login
  if (!user) {
    console.log("AdminGuard - No user data, redirecting to /login");
    return <Redirect to="/login" />;
  }

  const hasAdminAccess = user.role === "admin";
  
  // If user doesn't have admin access, redirect to user panel
  if (!hasAdminAccess) {
    console.log("AdminGuard - User is not authorized for admin panel, redirecting to /app");
    return <Redirect to="/app" />;
  }

  console.log("AdminGuard - User has admin access, rendering admin panel");
  return <>{children}</>;
}

interface AdminTeamMemberInfo {
  id: string;
  email: string;
  status: string;
  role?: {
    id: string;
    name: string;
  };
}

function AdminTeamGuard({ children }: { children: React.ReactNode }) {
  // Validate admin team member JWT token via server
  const { data: authData, isLoading, isError } = useQuery<{ 
    member: AdminTeamMemberInfo; 
    team: { id: string; name: string }; 
    permissions: Record<string, Record<string, any>> 
  }>({
    queryKey: ["/api/admin/team/auth/me"],
    queryFn: async () => {
      const token = TeamAuth.getToken();
      if (!token) throw new Error("No token");
      const response = await fetch("/api/admin/team/auth/me", {
        headers: { Authorization: `Bearer ${token}` },
      });
      if (!response.ok) throw new Error("Invalid session");
      return response.json();
    },
    retry: false,
  });

  // Handle auth errors
  useEffect(() => {
    if (isError) {
      TeamAuth.clearAuth();
      window.location.href = "/admin/team/login";
    }
  }, [isError]);

  // Show loading while validating token
  if (isLoading) {
    return (
      <div className="min-h-screen flex items-center justify-center">
        <div className="animate-spin h-8 w-8 border-2 border-primary border-t-transparent rounded-full" />
      </div>
    );
  }

  // If no auth data, redirect to admin team login
  if (!authData || !authData.member) {
    console.log("AdminTeamGuard - No valid session, redirecting to /admin/team/login");
    TeamAuth.clearAuth();
    return <Redirect to="/admin/team/login" />;
  }

  // Check member status
  if (authData.member.status !== "active") {
    console.log("AdminTeamGuard - Member not active, redirecting to /admin/team/login");
    TeamAuth.clearAuth();
    return <Redirect to="/admin/team/login" />;
  }

  console.log("AdminTeamGuard - Admin team member validated, rendering admin panel");
  return <>{children}</>;
}

function UserGuard({ children }: { children: React.ReactNode }) {
  const [isTeamMember, setIsTeamMember] = useState(() => TeamAuth.isAuthenticated());
  const [teamAuthValid, setTeamAuthValid] = useState<boolean | null>(null);
  const [teamAuthLoading, setTeamAuthLoading] = useState(isTeamMember);

  // Fetch user from server (for regular users)
  const { data: user, isLoading, isError } = useQuery<User>({
    queryKey: ["/api/auth/me"],
    retry: false,
    enabled: !isTeamMember, // Only fetch for non-team-members
  });

  // Validate team member session
  useEffect(() => {
    if (isTeamMember) {
      setTeamAuthLoading(true);
      TeamAuth.validateSession().then(result => {
        setTeamAuthValid(result.valid);
        setTeamAuthLoading(false);
        if (!result.valid) {
          TeamAuth.clearAuth();
        }
      });
    }
  }, [isTeamMember]);

  // Handle auth errors for regular users
  useEffect(() => {
    if (!isTeamMember && isError) {
      AuthStorage.clearAuth();
      window.location.href = "/login";
    }
  }, [isError, isTeamMember]);

  // Show loading state
  if (isTeamMember ? teamAuthLoading : isLoading) {
    return (
      <div className="min-h-screen flex items-center justify-center">
        <div className="animate-spin h-8 w-8 border-2 border-primary border-t-transparent rounded-full" />
      </div>
    );
  }

  // Team member authentication check
  if (isTeamMember) {
    if (teamAuthValid === false) {
      return <Redirect to="/team/login" />;
    }
    // Team member is valid, render children
    return <>{children}</>;
  }

  // Regular user authentication check
  if (!user) {
    return <Redirect to="/login" />;
  }

  return <>{children}</>;
}

function Router() {
  const [location] = useLocation();
  // Auth state is read from localStorage on every render (Router re-renders on navigation).
  // The team login pages store their session and navigate without a reload, so state read
  // only at mount was stale: members got the owner layout and admin team members were
  // bounced to /login.
  const isAuthenticated = AuthStorage.isAuthenticated() || TeamAuth.isAuthenticated();
  const isTeamMember = TeamAuth.isAuthenticated();
  const isAdminTeamMember = TeamAuth.isAdminTeamMember();
  const [isChecking, setIsChecking] = useState(true);

  // Check installation status
  const { data: installStatus } = useQuery<{ installed: boolean }>({
    queryKey: ["/api/installer/status"],
    retry: false,
  });

  useEffect(() => {
    setIsChecking(false);
  }, []);

  // Debug logging
  useEffect(() => {
    console.log("Router - Current location:", location);
    console.log("Router - isAuthenticated:", isAuthenticated);
    console.log("Router - location.startsWith('/admin'):", location.startsWith("/admin"));
    console.log("Router - location.startsWith('/app'):", location.startsWith("/app"));
  }, [location, isAuthenticated]);

  if (isChecking) {
    return (
      <div className="min-h-screen flex items-center justify-center">
        <div className="animate-spin h-8 w-8 border-2 border-primary border-t-transparent rounded-full" />
      </div>
    );
  }

  // Installation check - if not installed, redirect to installer unless already on /install
  if (installStatus && !installStatus.installed && location !== "/install") {
    console.log("Router - Not installed, redirecting to /install");
    return <Redirect to="/install" />;
  }

  // Block installer if already installed — send users to marketing landing (/)
  if (location === "/install" && installStatus?.installed) {
    console.log("Router - Already installed, redirecting to /");
    return <Redirect to="/" />;
  }

  // Installer route (public, no auth required)
  if (location === "/install") {
    console.log("Router - Rendering InstallWizard");
    return (
      <Suspense fallback={<PageLoader />}>
        <InstallWizard />
      </Suspense>
    );
  }

  // Redirect authenticated users away from login/register immediately
  // This prevents the flash when page reloads after login
  if (isAuthenticated && (location === "/login" || location === "/register")) {
    // Admin team members go to /admin
    if (isAdminTeamMember) {
      console.log("Router - Authenticated admin team member on auth page, redirecting to /admin");
      return <Redirect to="/admin" />;
    }
    // User team members go to /app
    if (isTeamMember) {
      console.log("Router - Authenticated team member on auth page, redirecting to /app");
      return <Redirect to="/app" />;
    }
    const user = AuthStorage.getUser();
    const isAdmin = user?.role === "admin" || user?.role === "super_admin";
    const redirectTo = isAdmin ? "/admin" : "/app";
    console.log("Router - Authenticated user on auth page, redirecting to", redirectTo);
    return <Redirect to={redirectTo} />;
  }

  // Redirect authenticated team members away from team login page
  if (isTeamMember && location === "/team/login") {
    const redirectTo = isAdminTeamMember ? "/admin" : "/app";
    console.log("Router - Authenticated team member on team login page, redirecting to", redirectTo);
    return <Redirect to={redirectTo} />;
  }

  // Redirect authenticated admin team members away from admin team login page
  if (isAdminTeamMember && location === "/admin/team/login") {
    console.log("Router - Authenticated admin team member on admin team login page, redirecting to /admin");
    return <Redirect to="/admin" />;
  }

  // Admin routes - protected by server-side validation
  // Check this BEFORE public routes to prevent flash during login transition
  if (location.startsWith("/admin") && !location.startsWith("/admin/team/login")) {
    // Admin team members get the AdminTeamGuard + AdminTeamMemberRouter with permission-based sidebar
    if (isAdminTeamMember) {
      console.log("Router - Rendering AdminTeamGuard + AdminTeamMemberRouter (admin team member)");
      return (
        <AdminTeamGuard>
          <AdminTeamMemberRouter />
        </AdminTeamGuard>
      );
    }
    console.log("Router - Rendering AdminGuard + AdminRouter");
    return (
      <AdminGuard>
        <AdminRouter />
      </AdminGuard>
    );
  }

  // User routes (/app) - protected by server-side validation
  // Check this BEFORE public routes to prevent flash during login transition
  if (location.startsWith("/app")) {
    // Team members get the TeamMemberRouter with permission-based sidebar
    if (isTeamMember) {
      console.log("Router - Rendering UserGuard + TeamMemberRouter (team member)");
      return (
        <UserGuard key="team-member">
          <TeamMemberRouter />
        </UserGuard>
      );
    }
    console.log("Router - Rendering UserGuard + UserRouter");
    return (
      <UserGuard key="user">
        <UserRouter />
      </UserGuard>
    );
  }

  // Public routes (landing, login, register)
  console.log("Router - Rendering PublicRouter");
  return <PublicRouter />;
}

export default function App() {
  return (
    <QueryClientProvider client={queryClient}>
      <ThemeProvider>
        <DirectionProvider>
          <BrandingProvider>
            <PluginRegistryProvider>
              <PluginBootstrapper>
                <DynamicLanguagesProvider>
                  <TooltipProvider>
                    <AnalyticsScripts />
                    <ConfirmProvider>
                      <SessionTimeoutWrapper>
                        <Router />
                      </SessionTimeoutWrapper>
                    </ConfirmProvider>
                    <Toaster />
                    <CookieConsentBanner />
                  </TooltipProvider>
                </DynamicLanguagesProvider>
              </PluginBootstrapper>
            </PluginRegistryProvider>
          </BrandingProvider>
        </DirectionProvider>
      </ThemeProvider>
    </QueryClientProvider>
  );
}
