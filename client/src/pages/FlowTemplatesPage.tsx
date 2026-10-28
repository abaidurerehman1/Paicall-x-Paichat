import { useState } from "react";
import { useLocation } from "wouter";
import { useQuery, useMutation } from "@tanstack/react-query";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Button } from "@/components/ui/button";
import { Badge } from "@/components/ui/badge";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle, DialogFooter } from "@/components/ui/dialog";
import { useToast } from "@/hooks/use-toast";
import { queryClient, apiRequest } from "@/lib/queryClient";
import { GitBranch, Layers, Copy, Sparkles, LayoutTemplate } from "lucide-react";
import { PageHeader } from "@/components/layout/PageHeader";
import { StatCard } from "@/components/layout/StatCard";
import { EmptyState } from "@/components/layout/EmptyState";
import { LoadingState } from "@/components/layout/LoadingState";
import { useTranslation } from "react-i18next";

interface FlowTemplate {
  id: string;
  name: string;
  description: string;
  isTemplate: boolean;
  nodeCount: number;
  preview: string[];
}

export default function FlowTemplatesPage() {
  const { t } = useTranslation();
  const { toast } = useToast();
  const [, setLocation] = useLocation();
  const [cloneDialogOpen, setCloneDialogOpen] = useState(false);
  const [selectedTemplate, setSelectedTemplate] = useState<FlowTemplate | null>(null);
  const [flowName, setFlowName] = useState("");

  const { data: templates = [], isLoading } = useQuery<FlowTemplate[]>({
    queryKey: ["/api/flow-automation/flow-templates"],
  });

  const cloneMutation = useMutation({
    mutationFn: async () => {
      const res = await apiRequest(
        "POST",
        `/api/flow-automation/flow-templates/${selectedTemplate?.id}/clone`,
        { name: flowName }
      );
      return res.json();
    },
    onSuccess: (newFlow: { id: string }) => {
      queryClient.invalidateQueries({ queryKey: ["/api/flow-automation/flows"] });
      toast({
        title: t("flowTemplates.toast.flowCreated"),
        description: t("flowTemplates.toast.flowCreatedDesc"),
      });
      handleCloseClone();
      // Match the "create from template" action on the Flows tab, which jumps straight into
      // the new flow's builder instead of leaving the user to find it themselves.
      setLocation(`/app/flows/${newFlow.id}`);
    },
    onError: (error: any) => {
      toast({
        title: t("flowTemplates.toast.createFailed"),
        description: error.message,
        variant: "destructive",
      });
    },
  });

  const handleCloneTemplate = (template: FlowTemplate) => {
    setSelectedTemplate(template);
    setFlowName(template.name);
    setCloneDialogOpen(true);
  };

  const handleCloseClone = () => {
    setCloneDialogOpen(false);
    setSelectedTemplate(null);
    setFlowName("");
  };

  if (isLoading) {
    return (
      <LoadingState label={t("flowTemplates.loadingTemplates")} />
    );
  }

  const totalTemplates = templates.length;

  return (
    <div className="space-y-6">
      <PageHeader
        title={t("flowTemplates.title")}
        description={t("flowTemplates.subtitle")}
        icon={LayoutTemplate}
        testId="text-page-title"
      />

      <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
        <StatCard label={t("flowTemplates.availableTemplates")} value={totalTemplates} icon={LayoutTemplate} accent="violet" />
        <StatCard label={t("flowTemplates.preconfiguredWorkflows")} value={t("flowTemplates.readyToUse")} icon={Sparkles} accent="indigo" />
      </div>

      {templates.length === 0 ? (
        <EmptyState
          icon={GitBranch}
          title={t("flowTemplates.noTemplates")}
          description={t("flowTemplates.noTemplatesDesc")}
        />
      ) : (
        <div className="grid gap-6 md:grid-cols-2 lg:grid-cols-3">
          {templates.map((template) => (
            <Card key={template.id} className="hover-elevate">
              <CardHeader>
                <div className="flex items-start justify-between mb-3">
                  <div className="flex items-center gap-2">
                    <GitBranch className="h-5 w-5 text-primary" />
                    <Badge variant="outline" className="text-xs">
                      {t("flowTemplates.template")}
                    </Badge>
                  </div>
                  <Layers className="h-5 w-5 text-muted-foreground" />
                </div>
                <CardTitle className="text-xl" data-testid={`text-template-name-${template.id}`}>
                  {template.name}
                </CardTitle>
                <CardDescription className="text-sm mt-2">{template.description}</CardDescription>
              </CardHeader>
              <CardContent className="space-y-4">
                <div className="flex flex-wrap items-center gap-2">
                  <Badge variant="secondary" className="text-xs shrink-0">
                    {t("flowTemplates.nodesCount", { count: template.nodeCount })}
                  </Badge>
                  {template.preview.slice(0, 3).map((nodeType, idx) => (
                    <Badge key={idx} variant="outline" className="text-xs capitalize shrink-0">
                      {nodeType}
                    </Badge>
                  ))}
                </div>
                <Button
                  className="w-full"
                  onClick={() => handleCloneTemplate(template)}
                  data-testid={`button-use-template-${template.id}`}
                >
                  <Copy className="h-4 w-4 mr-2" />
                  {t("flowTemplates.useThisTemplate")}
                </Button>
              </CardContent>
            </Card>
          ))}
        </div>
      )}

      <Dialog open={cloneDialogOpen} onOpenChange={setCloneDialogOpen}>
        <DialogContent>
          <DialogHeader>
            <DialogTitle data-testid="text-clone-dialog-title">{t("flowTemplates.createFromTemplate")}</DialogTitle>
            <DialogDescription>
              {selectedTemplate?.name} - {selectedTemplate?.description}
            </DialogDescription>
          </DialogHeader>

          <div className="space-y-4 py-4">
            <div className="space-y-2">
              <Label htmlFor="flow-name">{t("flowTemplates.flowNameRequired")}</Label>
              <Input
                id="flow-name"
                placeholder={t("flowTemplates.flowNamePlaceholder")}
                value={flowName}
                onChange={(e) => setFlowName(e.target.value)}
                data-testid="input-flow-name"
              />
              <p className="text-xs text-muted-foreground">
                {t("flowTemplates.customizeAfterCreation")}
              </p>
            </div>
          </div>

          <DialogFooter>
            <Button variant="outline" onClick={handleCloseClone} data-testid="button-cancel-clone">
              {t("common.cancel")}
            </Button>
            <Button
              onClick={() => cloneMutation.mutate()}
              disabled={!flowName || cloneMutation.isPending}
              data-testid="button-submit-clone"
            >
              {t("flowTemplates.createFlow")}
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </div>
  );
}
