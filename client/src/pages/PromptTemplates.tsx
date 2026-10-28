import { useTranslation } from "react-i18next";
import { useQuery } from "@tanstack/react-query";
import { FileText, Sparkles, Shield, Users, Plus, Megaphone, MessageSquare, Calendar } from "lucide-react";
import { Card, CardContent } from "@/components/ui/card";
import { Button } from "@/components/ui/button";
import { Skeleton } from "@/components/ui/skeleton";
import PromptTemplatesLibrary from "@/components/PromptTemplatesLibrary";
import { AuthStorage } from "@/lib/auth-storage";
import { PageHeader } from "@/components/layout/PageHeader";
import { StatCard } from "@/components/layout/StatCard";

interface PromptTemplate {
  id: string;
  userId: string | null;
  name: string;
  category: string;
  isSystemTemplate: boolean;
  isPublic: boolean;
}

export default function PromptTemplates() {
  const { t } = useTranslation();
  
  const { data: templates = [], isLoading } = useQuery<PromptTemplate[]>({
    queryKey: ["/api/prompt-templates", "all"],
    queryFn: async () => {
      const headers: Record<string, string> = {};
      const authHeader = AuthStorage.getAuthHeader();
      if (authHeader) {
        headers["Authorization"] = authHeader;
      }
      const res = await fetch("/api/prompt-templates", { headers });
      if (!res.ok) throw new Error("Failed to fetch templates");
      return res.json();
    },
  });

  const totalTemplates = templates.length;
  const systemTemplates = templates.filter(t => t.isSystemTemplate).length;
  const userTemplates = templates.filter(t => !t.isSystemTemplate).length;
  const salesTemplates = templates.filter(t => t.category === "sales").length;
  const supportTemplates = templates.filter(t => t.category === "support").length;

  return (
    <div className="space-y-6">
      <PageHeader
        icon={FileText}
        title={<span data-testid="text-page-title">Prompt Templates</span>}
        description="Create and manage reusable AI prompt templates"
      />

      {/* Stats Cards */}
      <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-5 gap-4">
        {isLoading ? (
          <>
            {[1, 2, 3, 4, 5].map((i) => (
              <Card key={i} className="border bg-card">
                <CardContent className="p-5">
                  <Skeleton className="h-8 w-12 mb-2" />
                  <Skeleton className="h-4 w-24" />
                </CardContent>
              </Card>
            ))}
          </>
        ) : (
          <>
            <StatCard
              label="Total Templates"
              value={totalTemplates}
              icon={FileText}
              accent="indigo"
              valueTestId="stat-total-templates"
            />
            <StatCard
              label="System"
              value={systemTemplates}
              icon={Shield}
              accent="blue"
              valueTestId="stat-system-templates"
            />
            <StatCard
              label="Custom"
              value={userTemplates}
              icon={Users}
              accent="emerald"
              valueTestId="stat-user-templates"
            />
            <StatCard
              label="Sales"
              value={salesTemplates}
              icon={Megaphone}
              accent="amber"
              valueTestId="stat-sales-templates"
            />
            <StatCard
              label="Support"
              value={supportTemplates}
              icon={MessageSquare}
              accent="cyan"
              valueTestId="stat-support-templates"
            />
          </>
        )}
      </div>

      {/* Info Banner */}
      <div 
        className="flex items-center gap-3 p-4 rounded-xl border border-primary/20 bg-primary/5"
        data-info-banner
      >
        <Sparkles className="h-5 w-5 text-primary shrink-0" />
        <p className="text-sm text-muted-foreground">
          Use templates to quickly set up agents with pre-configured prompts. Add variables like <code className="font-mono text-primary bg-primary/10 px-1.5 py-0.5 rounded text-xs">{`{{company}}`}</code> to personalize prompts for each use case.
        </p>
      </div>

      {/* Templates Library */}
      <PromptTemplatesLibrary mode="browse" />
    </div>
  );
}
