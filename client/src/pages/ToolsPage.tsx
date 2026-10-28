import { useLocation } from "wouter";
import { Card, CardContent } from "@/components/ui/card";
import { ClipboardList, Calendar, Webhook, Globe, Key, Users, Mail, ContactRound, Link as LinkIcon, Wrench, ArrowRight } from "lucide-react";
import { usePluginStatus } from "@/hooks/use-plugin-status";
import { PageHeader } from "@/components/layout/PageHeader";

interface ToolCard {
  id: string;
  title: string;
  description: string;
  icon: typeof ClipboardList;
  iconColor: string;
  iconBg: string;
  url: string;
  pluginRequired?: string;
}

const allTools: ToolCard[] = [
  {
    id: "forms",
    title: "Forms",
    description: "Create and manage forms to collect data from your contacts and leads.",
    icon: ClipboardList,
    iconColor: "text-cyan-600 dark:text-cyan-400",
    iconBg: "bg-cyan-500/10 dark:bg-cyan-500/20",
    url: "/app/flows/forms",
  },
  {
    id: "appointments",
    title: "Appointments",
    description: "Manage appointment bookings from your AI agents and forms.",
    icon: Calendar,
    iconColor: "text-rose-600 dark:text-rose-400",
    iconBg: "bg-rose-500/10 dark:bg-rose-500/20",
    url: "/app/flows/appointments",
  },
  {
    id: "webhooks",
    title: "Webhooks",
    description: "Configure webhook endpoints to receive real-time event notifications.",
    icon: Webhook,
    iconColor: "text-violet-600 dark:text-violet-400",
    iconBg: "bg-violet-500/10 dark:bg-violet-500/20",
    url: "/app/flows/webhooks",
  },
  {
    id: "widget",
    title: "Website Widget",
    description: "Embed an AI chat widget on your website for visitor engagement.",
    icon: Globe,
    iconColor: "text-sky-600 dark:text-sky-400",
    iconBg: "bg-sky-500/10 dark:bg-sky-500/20",
    url: "/app/tools/widgets",
  },
  {
    id: "crm",
    title: "Quick CRM",
    description: "Organize and manage your leads with a kanban board and contact filters.",
    icon: ContactRound,
    iconColor: "text-cyan-600 dark:text-cyan-400",
    iconBg: "bg-cyan-500/10 dark:bg-cyan-500/20",
    url: "/app/crm",
  },
  {
    id: "incoming-connections",
    title: "Incoming Connections",
    description: "Manage incoming call routing and connect callers to your AI agents.",
    icon: LinkIcon,
    iconColor: "text-amber-600 dark:text-amber-400",
    iconBg: "bg-amber-500/10 dark:bg-amber-500/20",
    url: "/app/incoming-connections",
  },
  {
    id: "developer",
    title: "Developer / API Keys",
    description: "Manage API keys and access REST API documentation.",
    icon: Key,
    iconColor: "text-amber-600 dark:text-amber-400",
    iconBg: "bg-amber-500/10 dark:bg-amber-500/20",
    url: "/app/settings?tab=developer",
    pluginRequired: "rest-api",
  },
  {
    id: "team",
    title: "Team Management",
    description: "Invite team members, assign roles, and manage permissions.",
    icon: Users,
    iconColor: "text-blue-600 dark:text-blue-400",
    iconBg: "bg-blue-500/10 dark:bg-blue-500/20",
    url: "/app/settings?tab=team",
    pluginRequired: "team-management",
  },
  {
    id: "messaging",
    title: "WhatsApp & Email",
    description: "Configure WhatsApp Business and email messaging for your agents.",
    icon: Mail,
    iconColor: "text-emerald-600 dark:text-emerald-400",
    iconBg: "bg-emerald-500/10 dark:bg-emerald-500/20",
    url: "/app/settings?tab=messaging",
    pluginRequired: "messaging",
  },
];

export default function ToolsPage() {
  const [, setLocation] = useLocation();
  const { isPluginEnabled, isLoading } = usePluginStatus();

  const visibleTools = allTools.filter((tool) => {
    if (!tool.pluginRequired) return true;
    return isPluginEnabled ? isPluginEnabled(tool.pluginRequired) : false;
  });

  return (
    <div className="p-6 max-w-5xl mx-auto space-y-6">
      <PageHeader
        icon={Wrench}
        title={<span data-testid="text-tools-title">Tools</span>}
        description={
          <span data-testid="text-tools-description">
            Access and configure your platform tools and integrations.
          </span>
        }
      />


      {isLoading ? (
        <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-4">
          {[1, 2, 3, 4, 5, 6].map((i) => (
            <Card key={i} className="animate-pulse">
              <CardContent className="p-5">
                <div className="flex items-start gap-4">
                  <div className="w-11 h-11 rounded-md bg-muted" />
                  <div className="flex-1 space-y-2">
                    <div className="h-4 bg-muted rounded w-24" />
                    <div className="h-3 bg-muted rounded w-full" />
                    <div className="h-3 bg-muted rounded w-3/4" />
                  </div>
                </div>
              </CardContent>
            </Card>
          ))}
        </div>
      ) : (
        <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-4">
          {visibleTools.map((tool) => (
            <Card
              key={tool.id}
              className="group cursor-pointer hover-elevate active-elevate-2 transition-colors"
              onClick={() => setLocation(tool.url)}
              data-testid={`card-tool-${tool.id}`}
            >
              <CardContent className="p-5">
                <div className="flex items-start gap-4">
                  <div className={`w-11 h-11 rounded-md ${tool.iconBg} flex items-center justify-center shrink-0`}>
                    <tool.icon className={`w-5 h-5 ${tool.iconColor}`} />
                  </div>
                  <div className="min-w-0 flex-1">
                    <h3 className="font-semibold text-sm text-foreground">{tool.title}</h3>
                    <p className="text-xs text-muted-foreground mt-1 leading-relaxed">{tool.description}</p>
                  </div>
                  <ArrowRight className="w-4 h-4 text-muted-foreground shrink-0 mt-1 transition-transform group-hover:translate-x-0.5" />
                </div>
              </CardContent>
            </Card>
          ))}
        </div>
      )}
    </div>
  );
}
