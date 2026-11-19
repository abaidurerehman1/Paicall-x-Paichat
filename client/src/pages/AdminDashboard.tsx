import { PlanUsageLimits } from "@/components/billing/UsagePanels";
import { useQuery, useMutation } from "@tanstack/react-query";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs";
import { Activity, Users, CreditCard, Settings, BarChart, Phone, Package, Bell, ListOrdered, Loader2, ContactRound, DollarSign, RefreshCw, Server, Receipt, Mail, MessageSquare, Headphones, ShieldAlert, Brain, Power, Mic, Sparkles, Building2, ChevronLeft, ChevronRight, PhoneOff, Binoculars } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Switch } from "@/components/ui/switch";
import { Label } from "@/components/ui/label";
import { useState, useEffect, useRef } from "react";
import { useLocation, useSearch } from "wouter";
import { TeamConsole } from "@/components/team/TeamConsole";
import { AdminUserTeams } from "@/components/team/AdminUserTeams";
import { AdminIntegrations } from "@/components/admin/AdminIntegrations";
import { AdminCallingRules } from "@/components/admin/AdminCallingRules";
import { AdminProspecting } from "@/components/admin/AdminProspecting";
import { AdminMonitoring } from "@/components/admin/AdminMonitoring";
import { TeamAuth } from "@/lib/team-auth";
import UserManagement from "@/components/admin/UserManagement";
import PlanManagement from "@/components/admin/PlanManagement";
import LLMModelsManagement from "@/components/admin/LLMModelsManagement";
import CreditPackages from "@/components/admin/CreditPackages";
import SettingsPage from "@/components/admin/SettingsPage";
import Analytics from "@/components/admin/Analytics";
import PhoneNumbers from "@/components/admin/PhoneNumbers";
import Notifications from "@/components/admin/Notifications";
import MessagingReviews from "@/components/admin/MessagingReviews";
import BatchJobsMonitor from "@/components/admin/BatchJobsMonitor";
import AllContactsAdmin from "@/components/admin/AllContactsAdmin";
import PaymentsSettings from "@/components/admin/PaymentsSettings";
import TransactionsManagement from "@/components/admin/TransactionsManagement";
import EmailSettingsManagement from "@/components/admin/EmailSettingsManagement";
import CallMonitoring from "@/components/admin/CallMonitoring";
import BannedWordsManagement from "@/components/admin/BannedWordsManagement";
import OpenAIPoolManagement from "@/components/admin/OpenAIPoolManagement";
import PlivoSettings from "@/components/admin/PlivoSettings";
import { PageHeader } from "@/components/layout/PageHeader";
import { SectionHeader } from "@/components/layout/SectionHeader";
import { StatusIndicator } from "@/components/ui/status-indicator";
import { Suspense } from "react";
import { usePluginRegistry } from "@/contexts/plugin-registry";
import { queryClient, apiRequest } from "@/lib/queryClient";
import { AuthStorage } from "@/lib/auth-storage";
import { useToast } from "@/hooks/use-toast";
import { usePluginStatus } from "@/hooks/use-plugin-status";

interface ConnectionStatus {
  connected: boolean;
  error?: string;
  warning?: string;
  accountName?: string;
  accountStatus?: string;
  voiceCount?: number;
  details?: string;
}

export default function AdminDashboard() {
  const [location] = useLocation();
  const search = useSearch();
  const [activeTab, setActiveTab] = useState(() => new URLSearchParams(search).get("tab") || "analytics");
  // Sidebar links (e.g. /admin?tab=users) switch tabs while staying on /admin.
  useEffect(() => {
    const tab = new URLSearchParams(search).get("tab");
    if (tab) setActiveTab(tab);
  }, [search]);
  const [twilioStatus, setTwilioStatus] = useState<ConnectionStatus | null>(null);
  const [elevenLabsStatus, setElevenLabsStatus] = useState<ConnectionStatus | null>(null);
  const [openaiStatus, setOpenaiStatus] = useState<ConnectionStatus | null>(null);
  const [openaiRealtimeStatus, setOpenaiRealtimeStatus] = useState<ConnectionStatus | null>(null);
  const [checkingStatus, setCheckingStatus] = useState(false);
  const { isTeamManagementPluginEnabled } = usePluginStatus();
  // Admin team members see team management only with the Super Admin role.
  const isAdminTeamMember = TeamAuth.isAdminTeamMember();
  const { data: adminTeamMe } = useQuery<{ permissions: Record<string, Record<string, { canRead: boolean }>> }>({
    queryKey: ["/api/admin/team/auth/me"],
    enabled: isTeamManagementPluginEnabled && isAdminTeamMember,
  });
  const canManageAdminTeam =
    isTeamManagementPluginEnabled && (!isAdminTeamMember || Boolean(adminTeamMe?.permissions?.admin_team?.members?.canRead));
  const pluginRegistry = usePluginRegistry();
  const adminMenuItems = pluginRegistry.getAdminMenuItems();
  const adminSettingsTabs = pluginRegistry.getAdminSettingsTabs();

  // Fetch application version
  const { data: versionData } = useQuery<{ version: string }>({
    queryKey: ["/api/system/version"],
    staleTime: Infinity,
  });

  // Get analytics summary
  const { data: analytics, isLoading: analyticsLoading } = useQuery({
    queryKey: ["/api/admin/analytics"],
  });

  // Get global settings to check configuration
  // Auto-refresh every 60 minutes and on window focus to keep connection status current
  const { data: settings, isLoading: settingsLoading, refetch: refetchSettings, isFetching } = useQuery({
    queryKey: ["/api/admin/settings"],
    queryFn: async () => {
      const response = await apiRequest("GET", `/api/admin/settings?t=${Date.now()}`);
      if (!response.ok) {
        throw new Error("Failed to fetch settings");
      }
      return response.json();
    },
    refetchOnMount: "always",
    refetchOnWindowFocus: true,
    refetchInterval: 60 * 60 * 1000, // 60 minutes
    staleTime: 0,
  });

  // Promise chain for serialized connection checks - ensures every trigger runs in order
  const checkChainRef = useRef<Promise<void>>(Promise.resolve());
  const wasFetchingRef = useRef(false);
  const hasCheckedRef = useRef(false);

  // Scroll state for admin tabs
  const tabsScrollRef = useRef<HTMLDivElement>(null);
  const [canScrollLeft, setCanScrollLeft] = useState(false);
  const [canScrollRight, setCanScrollRight] = useState(false);

  // Check scroll state
  const checkScrollState = () => {
    const container = tabsScrollRef.current;
    if (container) {
      setCanScrollLeft(container.scrollLeft > 0);
      setCanScrollRight(container.scrollLeft < container.scrollWidth - container.clientWidth - 1);
    }
  };

  // Scroll handlers
  const scrollLeft = () => {
    const container = tabsScrollRef.current;
    if (container) {
      container.scrollBy({ left: -200, behavior: "smooth" });
    }
  };

  const scrollRight = () => {
    const container = tabsScrollRef.current;
    if (container) {
      container.scrollBy({ left: 200, behavior: "smooth" });
    }
  };

  // Check scroll state on mount, resize, and when admin menu items change
  useEffect(() => {
    checkScrollState();
    window.addEventListener("resize", checkScrollState);
    return () => window.removeEventListener("resize", checkScrollState);
  }, [(Array.isArray(adminMenuItems) ? adminMenuItems : []).length]);

  // Perform the actual connection test - internal function
  const performConnectionCheck = async (settingsToUse: any): Promise<void> => {
    setCheckingStatus(true);
    
    try {
      // Fire all four independent connection tests together instead of awaiting them
      // one after another - each is a real outbound API call (hundreds of ms to ~2s),
      // and this runs on every settings fetch (mount, window focus, 60-min interval).
      // allSettled (rather than all) preserves the original behavior of each test's
      // failure being isolated and not aborting the others.
      const [twilioSettled, elevenLabsSettled, openaiSettled, realtimeSettled] = await Promise.allSettled([
        settingsToUse?.twilio_configured
          ? apiRequest("POST", "/api/admin/test-connection/twilio").then(r => r.json())
          : Promise.resolve(null),
        settingsToUse?.elevenlabs_configured
          ? apiRequest("POST", "/api/admin/test-connection/elevenlabs").then(r => r.json())
          : Promise.resolve(null),
        settingsToUse?.openai_configured
          ? apiRequest("POST", "/api/admin/test-connection/openai").then(r => r.json())
          : Promise.resolve(null),
        settingsToUse?.openai_realtime_configured
          ? apiRequest("POST", "/api/admin/test-connection/openai-realtime").then(r => r.json())
          : Promise.resolve(null),
      ]);

      // Test Twilio connection
      if (settingsToUse?.twilio_configured) {
        if (twilioSettled.status === "fulfilled") {
          setTwilioStatus(twilioSettled.value as ConnectionStatus);
        } else {
          setTwilioStatus({ connected: false, error: `Test failed: ${twilioSettled.reason instanceof Error ? twilioSettled.reason.message : "Unknown error"}` });
        }
      } else {
        setTwilioStatus({ connected: false, error: "Not configured" });
      }

      // Test ElevenLabs connection
      if (settingsToUse?.elevenlabs_configured) {
        if (elevenLabsSettled.status === "fulfilled") {
          setElevenLabsStatus(elevenLabsSettled.value as ConnectionStatus);
        } else {
          setElevenLabsStatus({ connected: false, error: `Test failed: ${elevenLabsSettled.reason instanceof Error ? elevenLabsSettled.reason.message : "Unknown error"}` });
        }
      } else {
        setElevenLabsStatus({ connected: false, error: "Not configured" });
      }

      // Test OpenAI connection (embeddings/GPT models)
      if (settingsToUse?.openai_configured) {
        if (openaiSettled.status === "fulfilled") {
          setOpenaiStatus(openaiSettled.value as ConnectionStatus);
        } else {
          setOpenaiStatus({ connected: false, error: `Test failed: ${openaiSettled.reason instanceof Error ? openaiSettled.reason.message : "Unknown error"}` });
        }
      } else {
        setOpenaiStatus({ connected: false, error: "Not configured" });
      }

      // Test OpenAI Realtime Voice API connection
      if (settingsToUse?.openai_realtime_configured) {
        if (realtimeSettled.status === "fulfilled") {
          setOpenaiRealtimeStatus(realtimeSettled.value as ConnectionStatus);
        } else {
          setOpenaiRealtimeStatus({ connected: false, error: `Test failed: ${realtimeSettled.reason instanceof Error ? realtimeSettled.reason.message : "Unknown error"}` });
        }
      } else {
        setOpenaiRealtimeStatus({ connected: false, error: "Not configured" });
      }
    } catch (error) {
      console.error("Error checking API connections:", error);
      setTwilioStatus({ connected: false, error: "Check failed" });
      setElevenLabsStatus({ connected: false, error: "Check failed" });
      setOpenaiStatus({ connected: false, error: "Check failed" });
      setOpenaiRealtimeStatus({ connected: false, error: "Check failed" });
    } finally {
      setCheckingStatus(false);
    }
  };

  // Queue a connection check - chains onto existing promise to ensure serial execution
  const checkAPIConnections = (currentSettings?: any) => {
    const settingsToUse = currentSettings || settings;
    if (!settingsToUse) return;
    
    // Chain this check onto the existing promise chain
    checkChainRef.current = checkChainRef.current
      .then(() => performConnectionCheck(settingsToUse))
      .catch((err) => {
        console.error("Connection check chain error:", err);
        // Reset error states on chain failure
        setTwilioStatus({ connected: false, error: "Check failed" });
        setElevenLabsStatus({ connected: false, error: "Check failed" });
        setOpenaiStatus({ connected: false, error: "Check failed" });
        setOpenaiRealtimeStatus({ connected: false, error: "Check failed" });
        setCheckingStatus(false);
      });
  };

  // Manual refresh handler for recovery
  const handleManualRefresh = async () => {
    await refetchSettings();
  };

  // Force refresh connection status when navigating to /admin.
  // The settings query already has refetchOnMount: 'always', so it fetches once
  // on mount by itself; skip that first run here to avoid a duplicate fetch
  // (and the redundant round of connection checks it would trigger).
  const isInitialLocationEffectRef = useRef(true);
  useEffect(() => {
    if (isInitialLocationEffectRef.current) {
      isInitialLocationEffectRef.current = false;
      return;
    }
    if (location?.startsWith("/admin")) {
      refetchSettings();
    }
  }, [location]);

  // Check connections when settings fetch completes (for route navigation, 60-min interval, and window focus)
  useEffect(() => {
    if (wasFetchingRef.current && !isFetching && settings) {
      // Fetch just completed, check connections with fresh data
      checkAPIConnections(settings);
    }
    wasFetchingRef.current = isFetching;
  }, [isFetching, settings]);

  // Initial check when settings first loads
  useEffect(() => {
    if (settings && !hasCheckedRef.current) {
      hasCheckedRef.current = true;
      checkAPIConnections(settings);
    }
    // Reset flag if settings becomes unavailable (e.g., after error)
    if (!settings) {
      hasCheckedRef.current = false;
    }
  }, [settings]);

  return (
    <div className="p-4 md:p-8 space-y-6 md:space-y-8">
      <PageHeader
        title="Platform Analytics"
        description="Monitor platform performance and system health"
        icon={BarChart}
        actions={
          <div className="flex items-center gap-2">
            <div className="flex items-center gap-1 rounded-xl border border-border bg-card/50 px-2 py-1.5 flex-wrap">
              <div
                className="flex items-center gap-1.5 rounded-lg px-2 py-1"
                data-testid={twilioStatus?.connected ? "status-twilio-connected" : "status-twilio-disconnected"}
                title={twilioStatus?.error || undefined}
              >
                <Phone className="h-3.5 w-3.5 text-muted-foreground" />
                <StatusIndicator
                  tone={twilioStatus?.connected ? "success" : "neutral"}
                  size="sm"
                  label={
                    <span className="text-xs font-medium text-foreground">
                      Twilio
                    </span>
                  }
                />
              </div>

              <div
                className="flex items-center gap-1.5 rounded-lg px-2 py-1"
                data-testid={elevenLabsStatus?.connected ? "status-elevenlabs-connected" : "status-elevenlabs-disconnected"}
                title={elevenLabsStatus?.error || elevenLabsStatus?.warning || undefined}
              >
                <Server className="h-3.5 w-3.5 text-muted-foreground" />
                <StatusIndicator
                  tone={elevenLabsStatus?.connected ? "success" : "neutral"}
                  size="sm"
                  label={
                    <span className="text-xs font-medium text-foreground">
                      ElevenLabs
                      {elevenLabsStatus?.connected && elevenLabsStatus.voiceCount !== undefined && (
                        <span className="ml-1 text-muted-foreground font-normal">
                          · {elevenLabsStatus.voiceCount}
                        </span>
                      )}
                    </span>
                  }
                />
              </div>

              {/* OpenAI Status Indicator */}
              <div
                className="flex items-center gap-1.5 rounded-lg px-2 py-1"
                data-testid={openaiStatus?.connected ? "status-openai-connected" : "status-openai-disconnected"}
                title={openaiStatus?.error || undefined}
              >
                <Sparkles className="h-3.5 w-3.5 text-muted-foreground" />
                <StatusIndicator
                  tone={openaiStatus?.connected ? "success" : "neutral"}
                  size="sm"
                  label={
                    <span className="text-xs font-medium text-foreground">
                      OpenAI
                      {openaiStatus?.connected && (openaiStatus as any).modelCount !== undefined && (
                        <span className="ml-1 text-muted-foreground font-normal">
                          · {(openaiStatus as any).modelCount}
                        </span>
                      )}
                    </span>
                  }
                />
              </div>

              {/* OpenAI Realtime Voice API Status Indicator */}
              <div
                className="flex items-center gap-1.5 rounded-lg px-2 py-1"
                data-testid={openaiRealtimeStatus?.connected ? "status-openai-voice-connected" : "status-openai-voice-disconnected"}
                title={openaiRealtimeStatus?.error || undefined}
              >
                <Mic className="h-3.5 w-3.5 text-muted-foreground" />
                <StatusIndicator
                  tone={openaiRealtimeStatus?.connected ? "success" : "neutral"}
                  size="sm"
                  label={
                    <span className="text-xs font-medium text-foreground">
                      Voice
                      {openaiRealtimeStatus?.connected && (openaiRealtimeStatus as any).keyCount !== undefined && (
                        <span className="ml-1 text-muted-foreground font-normal">
                          · {(openaiRealtimeStatus as any).keyCount}
                        </span>
                      )}
                    </span>
                  }
                />
              </div>

              {/* Version Badge */}
              <div
                className="flex items-center gap-1.5 rounded-lg px-2 py-1 border-l border-border ml-1 pl-2.5"
                data-testid="status-version"
                title="Application Version"
              >
                <Power className="h-3.5 w-3.5 text-muted-foreground" />
                <span className="text-xs font-medium text-foreground tabular-nums">
                  v{versionData?.version || "1.0.0"}
                </span>
              </div>
            </div>

            <Button
              variant="outline"
              size="icon"
              onClick={handleManualRefresh}
              disabled={checkingStatus || isFetching}
              title={checkingStatus ? "Refreshing..." : "Refresh connection status"}
              aria-label={checkingStatus ? "Refreshing..." : "Refresh connection status"}
              data-testid="button-refresh-status"
            >
              <RefreshCw className={`h-4 w-4 ${checkingStatus || isFetching ? "animate-spin" : ""}`} />
            </Button>
          </div>
        }
      />

      {/* Main Admin Tabs - Menu first */}
      <Tabs value={activeTab} onValueChange={setActiveTab} className="space-y-4">
        <div className="relative flex items-center -mx-4 md:-mx-8">
          {/* Left scroll arrow */}
          {canScrollLeft && (
            <Button
              variant="ghost"
              size="icon"
              className="absolute left-2 z-10 rounded-full bg-background/80 backdrop-blur-sm shadow-md border"
              onClick={scrollLeft}
              aria-label="Scroll tabs left"
              data-testid="button-scroll-tabs-left"
            >
              <ChevronLeft className="h-4 w-4" />
            </Button>
          )}
          
          <div 
            ref={tabsScrollRef}
            className="overflow-x-auto flex-1 px-4 md:px-8 pb-2 scrollbar-thin"
            onScroll={checkScrollState}
          >
            <TabsList className="flex gap-1 h-auto w-max min-w-full">
            <TabsTrigger value="analytics" className="text-xs md:text-sm whitespace-nowrap" data-testid="tab-analytics">
              <BarChart className="h-4 w-4 mr-1 md:mr-2" />
              <span className="hidden sm:inline">Analytics</span>
              <span className="sm:hidden">Stats</span>
            </TabsTrigger>
            <TabsTrigger value="users" className="text-xs md:text-sm whitespace-nowrap" data-testid="tab-users">
              <Users className="h-4 w-4 mr-1 md:mr-2" />
              Users
            </TabsTrigger>
            <TabsTrigger value="contacts" className="text-xs md:text-sm whitespace-nowrap" data-testid="tab-contacts">
              <ContactRound className="h-4 w-4 mr-1 md:mr-2" />
              Contacts
            </TabsTrigger>
            <TabsTrigger value="billing" className="text-xs md:text-sm whitespace-nowrap" data-testid="tab-billing">
              <CreditCard className="h-4 w-4 mr-1 md:mr-2" />
              Billing
            </TabsTrigger>
            <TabsTrigger value="phones" className="text-xs md:text-sm whitespace-nowrap" data-testid="tab-phones">
              <Phone className="h-4 w-4 mr-1 md:mr-2" />
              Phones
            </TabsTrigger>
            <TabsTrigger value="queue" className="text-xs md:text-sm whitespace-nowrap" data-testid="tab-batch-jobs">
              <ListOrdered className="h-4 w-4 mr-1 md:mr-2" />
              <span className="hidden sm:inline">Batch Jobs</span>
              <span className="sm:hidden">Jobs</span>
            </TabsTrigger>
            <TabsTrigger value="calls" className="text-xs md:text-sm whitespace-nowrap" data-testid="tab-calls">
              <Headphones className="h-4 w-4 mr-1 md:mr-2" />
              <span className="hidden sm:inline">Call Monitoring</span>
              <span className="sm:hidden">Calls</span>
            </TabsTrigger>
            <TabsTrigger value="communications" className="text-xs md:text-sm whitespace-nowrap" data-testid="tab-communications">
              <MessageSquare className="h-4 w-4 mr-1 md:mr-2" />
              <span className="hidden sm:inline">Communications</span>
              <span className="sm:hidden">Comms</span>
            </TabsTrigger>
            <TabsTrigger value="voice-ai" className="text-xs md:text-sm whitespace-nowrap" data-testid="tab-voice-ai">
              <Brain className="h-4 w-4 mr-1 md:mr-2" />
              <span className="hidden sm:inline">Voice AI</span>
              <span className="sm:hidden">Voice</span>
            </TabsTrigger>
            {(Array.isArray(adminMenuItems) ? adminMenuItems : []).map((item) => (
              <TabsTrigger key={item.id} value={item.id} className="text-xs md:text-sm whitespace-nowrap" data-testid={`tab-${item.id}`}>
                {item.icon === "Users" && <Building2 className="h-4 w-4 mr-1 md:mr-2" />}
                {item.icon === "Server" && <Server className="h-4 w-4 mr-1 md:mr-2" />}
                {item.label}
              </TabsTrigger>
            ))}
            {canManageAdminTeam && (
              <>
                <TabsTrigger value="admin-team" className="text-xs md:text-sm whitespace-nowrap" data-testid="tab-admin-team">
                  <ShieldAlert className="h-4 w-4 mr-1 md:mr-2" />
                  Admin Team
                </TabsTrigger>
                <TabsTrigger value="teams" className="text-xs md:text-sm whitespace-nowrap" data-testid="tab-user-teams">
                  <Building2 className="h-4 w-4 mr-1 md:mr-2" />
                  User Teams
                </TabsTrigger>
              </>
            )}
            <TabsTrigger value="integrations" className="text-xs md:text-sm whitespace-nowrap" data-testid="tab-integrations">
              <Server className="h-4 w-4 mr-1 md:mr-2" />
              Integrations
            </TabsTrigger>
            <TabsTrigger value="calling" className="text-xs md:text-sm whitespace-nowrap" data-testid="tab-calling">
              <PhoneOff className="h-4 w-4 mr-1 md:mr-2" />
              Calling rules
            </TabsTrigger>
            <TabsTrigger value="prospecting" className="text-xs md:text-sm whitespace-nowrap" data-testid="tab-prospecting">
              <Binoculars className="h-4 w-4 mr-1 md:mr-2" />
              Prospecting
            </TabsTrigger>
            <TabsTrigger value="monitoring" className="text-xs md:text-sm whitespace-nowrap" data-testid="tab-monitoring">
              <Activity className="h-4 w-4 mr-1 md:mr-2" />
              Monitoring
            </TabsTrigger>
            <TabsTrigger value="settings" className="text-xs md:text-sm whitespace-nowrap" data-testid="tab-settings">
              <Settings className="h-4 w-4 mr-1 md:mr-2" />
              Settings
            </TabsTrigger>
          </TabsList>
          </div>
          
          {/* Right scroll arrow */}
          {canScrollRight && (
            <Button
              variant="ghost"
              size="icon"
              className="absolute right-2 z-10 rounded-full bg-background/80 backdrop-blur-sm shadow-md border"
              onClick={scrollRight}
              aria-label="Scroll tabs right"
              data-testid="button-scroll-tabs-right"
            >
              <ChevronRight className="h-4 w-4" />
            </Button>
          )}
        </div>

        <TabsContent value="analytics" className="space-y-4">
          <Analytics />
        </TabsContent>

        <TabsContent value="users" className="space-y-4">
          <SectionHeader
            title="Users"
            description="Manage platform accounts, roles, and access"
          />
          <UserManagement />
        </TabsContent>

        <TabsContent value="contacts" className="space-y-4">
          <SectionHeader
            title="Contacts"
            description="Browse contacts across every user's workspace"
          />
          <AllContactsAdmin />
        </TabsContent>

        <TabsContent value="billing" className="space-y-4">
          <BillingPanel />
        </TabsContent>

        <TabsContent value="phones" className="space-y-4">
          <SectionHeader
            title="Phones"
            description="Manage provisioned phone numbers and carrier assignment"
          />
          <PhoneNumbers />
        </TabsContent>

        <TabsContent value="queue" className="space-y-4">
          <SectionHeader
            title="Batch Jobs"
            description="Track queued and running batch call jobs"
          />
          <BatchJobsMonitor />
        </TabsContent>

        <TabsContent value="calls" className="space-y-4">
          <CallsPanel />
        </TabsContent>

        <TabsContent value="communications" className="space-y-4">
          <CommunicationsPanel />
        </TabsContent>

        <TabsContent value="voice-ai" className="space-y-4">
          <VoiceAIPanel />
        </TabsContent>

        {(Array.isArray(adminMenuItems) ? adminMenuItems : []).map((item) => (
          <TabsContent key={item.id} value={item.id} className="space-y-4">
            <Suspense fallback={<div className="flex items-center justify-center p-8"><Loader2 className="h-8 w-8 animate-spin" /></div>}>
              <item.component />
            </Suspense>
          </TabsContent>
        ))}

        {canManageAdminTeam && (
          <>
            <TabsContent value="admin-team" className="space-y-4">
              <TeamConsole
                apiBase="/api/admin/team"
                loginPath="/admin/team/login"
                ownerLabel="Platform admin"
                intro="Give staff their own admin login. What they can see and change in the admin panel depends on their role."
              />
            </TabsContent>
            <TabsContent value="teams" className="space-y-4">
              <AdminUserTeams />
            </TabsContent>
          </>
        )}

        <TabsContent value="integrations" className="space-y-4">
          <AdminIntegrations />
        </TabsContent>

        <TabsContent value="calling" className="space-y-4">
          <AdminCallingRules />
        </TabsContent>

        <TabsContent value="prospecting" className="space-y-4">
          <AdminProspecting />
        </TabsContent>

        <TabsContent value="monitoring" className="space-y-4">
          <AdminMonitoring />
        </TabsContent>

        <TabsContent value="settings" className="space-y-4">
          <SettingsPage onSwitchTab={setActiveTab} />
        </TabsContent>
      </Tabs>
    </div>
  );
}

function BillingPanel() {
  const [activeSubTab, setActiveSubTab] = useState("plans");
  
  return (
    <div className="space-y-6">
      <SectionHeader
        title="Billing"
        description="Manage subscription plans, credits, transactions, and payment gateways"
      />

      <Tabs value={activeSubTab} onValueChange={setActiveSubTab}>
        <TabsList>
          <TabsTrigger value="plans" data-testid="subtab-plans">
            <Package className="h-4 w-4 mr-2" />
            Plans
          </TabsTrigger>
          <TabsTrigger value="credits" data-testid="subtab-credits">
            <CreditCard className="h-4 w-4 mr-2" />
            Credits
          </TabsTrigger>
          <TabsTrigger value="transactions" data-testid="subtab-transactions">
            <Receipt className="h-4 w-4 mr-2" />
            Transactions
          </TabsTrigger>
          <TabsTrigger value="payments" data-testid="subtab-payments">
            <DollarSign className="h-4 w-4 mr-2" />
            Payments
          </TabsTrigger>
        </TabsList>
        
        <TabsContent value="plans" className="mt-6 space-y-4">
          <PlanManagement />
          <PlanUsageLimits />
          <LLMModelsManagement />
        </TabsContent>
        
        <TabsContent value="credits" className="mt-6">
          <CreditPackages />
        </TabsContent>
        
        <TabsContent value="transactions" className="mt-6">
          <TransactionsManagement />
        </TabsContent>
        
        <TabsContent value="payments" className="mt-6">
          <PaymentsSettings />
        </TabsContent>
      </Tabs>
    </div>
  );
}

function CallsPanel() {
  const [activeSubTab, setActiveSubTab] = useState("monitoring");
  
  return (
    <div className="space-y-6">
      <SectionHeader
        title="Call Monitoring"
        description="Monitor all calls, detect content violations, and manage banned words"
      />

      <Tabs value={activeSubTab} onValueChange={setActiveSubTab}>
        <TabsList>
          <TabsTrigger value="monitoring" data-testid="subtab-call-monitoring">
            <Headphones className="h-4 w-4 mr-2" />
            All Calls
          </TabsTrigger>
          <TabsTrigger value="banned-words" data-testid="subtab-banned-words">
            <ShieldAlert className="h-4 w-4 mr-2" />
            Banned Words
          </TabsTrigger>
        </TabsList>
        
        <TabsContent value="monitoring" className="mt-6">
          <CallMonitoring />
        </TabsContent>
        
        <TabsContent value="banned-words" className="mt-6">
          <BannedWordsManagement />
        </TabsContent>
      </Tabs>
    </div>
  );
}

function CommunicationsPanel() {
  const [activeSubTab, setActiveSubTab] = useState("email-settings");
  
  return (
    <div className="space-y-6">
      <SectionHeader
        title="Communications"
        description="Manage email templates, notifications, and communication settings"
      />

      <Tabs value={activeSubTab} onValueChange={setActiveSubTab}>
        <TabsList>
          <TabsTrigger value="email-settings" data-testid="subtab-email-settings">
            <Mail className="h-4 w-4 mr-2" />
            Email Settings
          </TabsTrigger>
          <TabsTrigger value="notifications" data-testid="subtab-notifications">
            <Bell className="h-4 w-4 mr-2" />
            In-App Notifications
          </TabsTrigger>
          <TabsTrigger value="sending-reviews" data-testid="subtab-sending-reviews">
            Sending reviews
          </TabsTrigger>
        </TabsList>
        
        <TabsContent value="email-settings" className="mt-6">
          <EmailSettingsManagement />
        </TabsContent>
        
        <TabsContent value="notifications" className="mt-6">
          <Notifications />
        </TabsContent>

        <TabsContent value="sending-reviews" className="mt-6">
          <MessagingReviews />
        </TabsContent>
      </Tabs>
    </div>
  );
}

interface VoiceEngineSettings {
  plivo_openai_engine_enabled: boolean;
  twilio_openai_engine_enabled: boolean;
  twilio_kyc_required: boolean;
  plivo_kyc_required: boolean;
}

function VoiceAIPanel() {
  const { toast } = useToast();
  
  const { data: voiceEngineSettings, isLoading: settingsLoading } = useQuery<VoiceEngineSettings>({
    queryKey: ["/api/settings/voice-engine"],
  });

  const updatePlivoEngineSetting = useMutation({
    mutationFn: async (enabled: boolean) => {
      const res = await apiRequest("PATCH", "/api/admin/settings/plivo_openai_engine_enabled", { value: enabled });
      if (!res.ok) {
        const errorData = await res.json().catch(() => ({}));
        throw new Error(errorData.error || "Failed to update setting");
      }
      return { enabled, engine: "plivo" };
    },
    onSuccess: (data) => {
      queryClient.invalidateQueries({ queryKey: ["/api/settings/voice-engine"] });
      toast({ 
        title: "Voice engine setting updated",
        description: data.enabled 
          ? "Plivo + OpenAI engine has been enabled" 
          : "Plivo + OpenAI engine has been disabled"
      });
    },
    onError: (error: any) => {
      toast({
        title: "Failed to update setting",
        description: error.message,
        variant: "destructive"
      });
    }
  });

  const updateTwilioOpenaiEngineSetting = useMutation({
    mutationFn: async (enabled: boolean) => {
      const res = await apiRequest("PATCH", "/api/admin/settings/twilio_openai_engine_enabled", { value: enabled });
      if (!res.ok) {
        const errorData = await res.json().catch(() => ({}));
        throw new Error(errorData.error || "Failed to update setting");
      }
      return { enabled, engine: "twilio_openai" };
    },
    onSuccess: (data) => {
      queryClient.invalidateQueries({ queryKey: ["/api/settings/voice-engine"] });
      toast({ 
        title: "Voice engine setting updated",
        description: data.enabled 
          ? "Twilio + OpenAI engine has been enabled" 
          : "Twilio + OpenAI engine has been disabled"
      });
    },
    onError: (error: any) => {
      toast({
        title: "Failed to update setting",
        description: error.message,
        variant: "destructive"
      });
    }
  });

  const isPlivoEngineEnabled = voiceEngineSettings?.plivo_openai_engine_enabled ?? false;
  const isTwilioOpenaiEngineEnabled = voiceEngineSettings?.twilio_openai_engine_enabled ?? false;

  return (
    <div className="space-y-6">
      <SectionHeader
        title="Voice AI Engine"
        description="Manage OpenAI and Plivo configurations for the Voice AI engine"
      />

      <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
        <Card>
          <CardHeader className="pb-4">
            <div className="flex items-center justify-between gap-4">
              <div className="flex items-center gap-3">
                <Power className="h-5 w-5" />
                <div>
                  <CardTitle className="text-lg">Twilio + OpenAI Realtime</CardTitle>
                  <CardDescription>
                    Use OpenAI Realtime API with Twilio telephony
                  </CardDescription>
                </div>
              </div>
              <div className="flex items-center gap-3">
                {settingsLoading ? (
                  <Loader2 className="h-4 w-4 animate-spin text-muted-foreground" />
                ) : (
                  <>
                    <Label htmlFor="twilio-openai-toggle" className="text-sm text-muted-foreground">
                      {isTwilioOpenaiEngineEnabled ? "Enabled" : "Disabled"}
                    </Label>
                    <Switch
                      id="twilio-openai-toggle"
                      checked={isTwilioOpenaiEngineEnabled}
                      onCheckedChange={(checked) => updateTwilioOpenaiEngineSetting.mutate(checked)}
                      disabled={updateTwilioOpenaiEngineSetting.isPending}
                      data-testid="switch-twilio-openai-engine"
                    />
                  </>
                )}
              </div>
            </div>
          </CardHeader>
          <CardContent className="pt-0">
            <p className="text-sm text-muted-foreground">
              OpenAI Realtime voices with Twilio for international calling.
            </p>
            {isTwilioOpenaiEngineEnabled && (
              <div className="mt-3">
                <StatusIndicator tone="success" size="sm" label="Active" />
              </div>
            )}
          </CardContent>
        </Card>

        <Card>
          <CardHeader className="pb-4">
            <div className="flex items-center justify-between gap-4">
              <div className="flex items-center gap-3">
                <Power className="h-5 w-5" />
                <div>
                  <CardTitle className="text-lg">Plivo + OpenAI Realtime</CardTitle>
                  <CardDescription>
                    Use OpenAI Realtime API with Plivo telephony
                  </CardDescription>
                </div>
              </div>
              <div className="flex items-center gap-3">
                {settingsLoading ? (
                  <Loader2 className="h-4 w-4 animate-spin text-muted-foreground" />
                ) : (
                  <>
                    <Label htmlFor="plivo-openai-toggle" className="text-sm text-muted-foreground">
                      {isPlivoEngineEnabled ? "Enabled" : "Disabled"}
                    </Label>
                    <Switch
                      id="plivo-openai-toggle"
                      checked={isPlivoEngineEnabled}
                      onCheckedChange={(checked) => updatePlivoEngineSetting.mutate(checked)}
                      disabled={updatePlivoEngineSetting.isPending}
                      data-testid="switch-plivo-openai-engine"
                    />
                  </>
                )}
              </div>
            </div>
          </CardHeader>
          <CardContent className="pt-0">
            <p className="text-sm text-muted-foreground">
              OpenAI Realtime voices with Plivo for Indian numbers.
            </p>
            {isPlivoEngineEnabled && (
              <div className="mt-3">
                <StatusIndicator tone="success" size="sm" label="Active" />
              </div>
            )}
          </CardContent>
        </Card>
      </div>
      
      <div className="space-y-6">
        <OpenAIPoolManagement />
        <PlivoSettings />
      </div>
    </div>
  );
}