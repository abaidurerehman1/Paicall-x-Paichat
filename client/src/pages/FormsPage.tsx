import { useState, useRef } from "react";
import { useQuery, useMutation } from "@tanstack/react-query";
import { useTranslation } from "react-i18next";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Button } from "@/components/ui/button";
import { Badge } from "@/components/ui/badge";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Textarea } from "@/components/ui/textarea";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle, DialogFooter } from "@/components/ui/dialog";
import { ScrollArea } from "@/components/ui/scroll-area";
import { Separator } from "@/components/ui/separator";
import { useToast } from "@/hooks/use-toast";
import { queryClient, apiRequest } from "@/lib/queryClient";
import {
  Plus,
  FileText,
  Trash2,
  Eye,
  GripVertical,
  X,
  ClipboardList,
  CheckSquare,
  Download,
  ExternalLink,
  Type,
  ToggleLeft,
  ListChecks,
  Hash,
  Phone,
  User,
} from "lucide-react";
import { PageHeader } from "@/components/layout/PageHeader";
import { StatCard } from "@/components/layout/StatCard";
import { DataTable, DataTableColumn } from "@/components/ui/data-table";
import { LoadingState } from "@/components/layout/LoadingState";
import { format } from "date-fns";
import { Link } from "wouter";

interface Form {
  id: string;
  userId: string;
  name: string;
  description: string | null;
  isActive: boolean;
  createdAt: string;
  updatedAt: string;
  submissionCount?: number;
}

interface FormField {
  id: string;
  formId: string;
  label: string;
  type: string;
  required: boolean;
  options: string[] | null;
  order: number;
}

interface FormSubmissionResponse {
  fieldId: string;
  question: string;
  answer: string;
}

interface FormSubmission {
  id: string;
  formId: string;
  callId: string | null;
  contactName: string | null;
  contactPhone: string | null;
  responses: FormSubmissionResponse[] | null;
  submittedAt: string;
}

const fieldTypeIcons: Record<string, typeof Type> = {
  text: Type,
  yes_no: ToggleLeft,
  multiple_choice: ListChecks,
  number: Hash,
};

const fieldTypeAccent: Record<string, string> = {
  text: "text-cyan-600 dark:text-cyan-400 bg-cyan-500/10",
  yes_no: "text-violet-600 dark:text-violet-400 bg-violet-500/10",
  multiple_choice: "text-amber-600 dark:text-amber-400 bg-amber-500/10",
  number: "text-emerald-600 dark:text-emerald-400 bg-emerald-500/10",
};

export default function FormsPage() {
  const { t } = useTranslation();
  const { toast } = useToast();
  const [createDialogOpen, setCreateDialogOpen] = useState(false);
  const [submissionsDialogOpen, setSubmissionsDialogOpen] = useState(false);
  const [selectedForm, setSelectedForm] = useState<Form | null>(null);
  const [formData, setFormData] = useState({
    name: "",
    description: "",
  });
  const [fields, setFields] = useState<Array<{
    tempId: string;
    label: string;
    type: string;
    required: boolean;
    options: string;
  }>>([]);
  // Monotonic counter for tempId — deriving it from the current fields array's length/content
  // (as before) can collide after a remove-then-add, since two different field sets can hash
  // to the same value.
  const tempIdCounter = useRef(0);

  const fieldTypeOptions = [
    { value: "text", label: t("forms.fieldTypes.text") },
    { value: "yes_no", label: t("forms.fieldTypes.yesNo") },
    { value: "multiple_choice", label: t("forms.fieldTypes.multipleChoice") },
    { value: "number", label: t("forms.fieldTypes.number") },
  ];

  const { data: forms = [], isLoading } = useQuery<Form[]>({
    queryKey: ["/api/flow-automation/forms"],
  });

  const { data: submissions = [] } = useQuery<FormSubmission[]>({
    queryKey: [`/api/flow-automation/forms/${selectedForm?.id}/submissions`],
    enabled: !!selectedForm?.id,
  });

  const createMutation = useMutation({
    mutationFn: async () => {
      // Map frontend field properties to backend expected names
      const mappedFields = fields.map((field, index) => {
        let options = null;
        if (field.type === "multiple_choice" && field.options.trim()) {
          options = field.options.split(",").map((o) => o.trim()).filter(Boolean);
        }
        return {
          question: field.label,
          fieldType: field.type,
          isRequired: field.required,
          options,
          order: index,
        };
      });

      const formRes = await apiRequest("POST", "/api/flow-automation/forms", {
        name: formData.name,
        description: formData.description || null,
        fields: mappedFields,
      });
      const newForm = await formRes.json();

      return newForm;
    },
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ["/api/flow-automation/forms"] });
      toast({ title: t("forms.toast.created") });
      handleCloseCreate();
    },
    onError: (error: any) => {
      toast({
        title: t("forms.toast.createFailed"),
        description: error.message,
        variant: "destructive",
      });
    },
  });

  const deleteMutation = useMutation({
    mutationFn: async (id: string) => {
      await apiRequest("DELETE", `/api/flow-automation/forms/${id}`, {});
    },
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ["/api/flow-automation/forms"] });
      toast({ title: t("forms.toast.deleted") });
    },
    onError: (error: any) => {
      toast({
        title: t("forms.toast.deleteFailed"),
        description: error.message,
        variant: "destructive",
      });
    },
  });

  const handleCloseCreate = () => {
    setCreateDialogOpen(false);
    setFormData({ name: "", description: "" });
    setFields([]);
    tempIdCounter.current = 0;
  };

  const addField = () => {
    tempIdCounter.current += 1;
    setFields([
      ...fields,
      {
        tempId: `temp-${tempIdCounter.current}`,
        label: "",
        type: "text",
        required: false,
        options: "",
      },
    ]);
  };

  const updateField = (tempId: string, updates: Partial<typeof fields[0]>) => {
    setFields(fields.map((f) => (f.tempId === tempId ? { ...f, ...updates } : f)));
  };

  const removeField = (tempId: string) => {
    setFields(fields.filter((f) => f.tempId !== tempId));
  };

  const validateFields = (): string | null => {
    if (fields.some((field) => !field.label.trim())) {
      return t("forms.toast.missingFieldLabels");
    }
    const hasEmptyMultipleChoice = fields.some((field) => {
      if (field.type !== "multiple_choice") return false;
      const options = field.options.split(",").map((o) => o.trim()).filter(Boolean);
      return options.length === 0;
    });
    if (hasEmptyMultipleChoice) {
      return t("forms.toast.missingOptions");
    }
    return null;
  };

  const handleSubmitCreate = () => {
    const validationError = validateFields();
    if (validationError) {
      toast({
        title: t("forms.toast.createFailed"),
        description: validationError,
        variant: "destructive",
      });
      return;
    }
    createMutation.mutate();
  };

  const moveField = (tempId: string, direction: "up" | "down") => {
    const index = fields.findIndex((f) => f.tempId === tempId);
    if (index === -1) return;
    if (direction === "up" && index === 0) return;
    if (direction === "down" && index === fields.length - 1) return;

    const newFields = [...fields];
    const swapIndex = direction === "up" ? index - 1 : index + 1;
    [newFields[index], newFields[swapIndex]] = [newFields[swapIndex], newFields[index]];
    setFields(newFields);
  };

  const handleViewSubmissions = (form: Form) => {
    setSelectedForm(form);
    setSubmissionsDialogOpen(true);
  };

  const handleDownloadCSV = () => {
    if (!selectedForm || submissions.length === 0) return;

    // Build CSV headers from all unique questions
    const headers = ["Submission ID", "Contact Name", "Contact Phone", "Submitted At"];
    const allQuestions = new Set<string>();
    submissions.forEach(sub => {
      (sub.responses || []).forEach(r => allQuestions.add(r.question));
    });
    const questionHeaders = Array.from(allQuestions);
    headers.push(...questionHeaders);

    // Build CSV rows
    const rows = submissions.map(sub => {
      const row: string[] = [
        sub.id,
        sub.contactName || "N/A",
        sub.contactPhone || "N/A",
        format(new Date(sub.submittedAt), "yyyy-MM-dd HH:mm:ss"),
      ];

      // Add answers in the same order as question headers
      questionHeaders.forEach(question => {
        const response = (sub.responses || []).find(r => r.question === question);
        row.push(response ? response.answer : "");
      });

      return row;
    });

    // Escape CSV values
    const escapeCSV = (val: string) => {
      if (val.includes(",") || val.includes('"') || val.includes("\n")) {
        return `"${val.replace(/"/g, '""')}"`;
      }
      return val;
    };

    const csvContent = [
      headers.map(escapeCSV).join(","),
      ...rows.map(row => row.map(escapeCSV).join(","))
    ].join("\n");

    // Download
    const blob = new Blob([csvContent], { type: "text/csv;charset=utf-8;" });
    const link = document.createElement("a");
    link.href = URL.createObjectURL(blob);
    link.download = `${selectedForm.name.replace(/[^a-z0-9]/gi, "_")}_submissions_${format(new Date(), "yyyyMMdd")}.csv`;
    link.click();
    URL.revokeObjectURL(link.href);

    toast({ title: t("forms.toast.downloadSuccess") });
  };

  if (isLoading) {
    return (
      <LoadingState label={t("forms.loading")} />
    );
  }

  const totalForms = forms.length;
  const activeForms = forms.filter((form) => form.isActive).length;
  // Calculate total submissions from all forms (using submissionCount from API)
  const totalSubmissions = forms.reduce((sum, form) => sum + (form.submissionCount || 0), 0);

  const columns: DataTableColumn<Form>[] = [
    {
      key: "name",
      header: t("forms.table.name"),
      cell: (form) => (
        <div className="flex items-center gap-3 min-w-0">
          <div className="flex h-9 w-9 shrink-0 items-center justify-center rounded-lg bg-cyan-500/10 text-cyan-600 dark:text-cyan-400">
            <FileText className="h-4 w-4" />
          </div>
          <div className="min-w-0">
            <p className="font-medium text-foreground truncate max-w-[280px]" data-testid={`text-form-name-${form.id}`}>
              {form.name}
            </p>
            {form.description && (
              <p className="text-xs text-muted-foreground truncate max-w-[280px]">{form.description}</p>
            )}
          </div>
        </div>
      ),
    },
    {
      key: "submissions",
      header: t("forms.table.submissions"),
      cell: (form) => (
        <Badge variant="secondary" data-testid={`badge-submissions-${form.id}`}>
          {form.submissionCount || 0}
        </Badge>
      ),
    },
    {
      key: "status",
      header: t("forms.table.status"),
      cell: (form) => (
        <Badge
          variant="outline"
          className={
            form.isActive
              ? "text-success border-success/30 bg-success/10"
              : "text-muted-foreground border-border"
          }
        >
          {form.isActive ? t("forms.status.active") : t("forms.status.inactive")}
        </Badge>
      ),
    },
    {
      key: "created",
      header: t("forms.table.created"),
      cell: (form) => (
        <span className="text-sm text-muted-foreground">{format(new Date(form.createdAt), "MMM d, yyyy")}</span>
      ),
    },
    {
      key: "updated",
      header: t("forms.table.updated"),
      cell: (form) => (
        <span className="text-sm text-muted-foreground">{format(new Date(form.updatedAt), "MMM d, yyyy")}</span>
      ),
    },
    {
      key: "actions",
      header: t("forms.table.actions"),
      align: "right",
      cell: (form) => (
        <div className="flex items-center justify-end gap-2">
          <Button
            variant="outline"
            size="sm"
            onClick={() => handleViewSubmissions(form)}
            data-testid={`button-view-submissions-${form.id}`}
          >
            <Eye className="h-4 w-4 mr-2" />
            {t("forms.viewSubmissions")}
          </Button>
          <Button
            variant="outline"
            size="sm"
            onClick={() => deleteMutation.mutate(form.id)}
            disabled={deleteMutation.isPending}
            data-testid={`button-delete-${form.id}`}
          >
            <Trash2 className="h-4 w-4" />
          </Button>
        </div>
      ),
    },
  ];

  return (
    <div className="space-y-6">
      <PageHeader
        title={t("forms.title")}
        description={t("forms.subtitle")}
        icon={ClipboardList}
        testId="text-page-title"
        actions={
          <Button
            onClick={() => setCreateDialogOpen(true)}
            data-testid="button-create-form"
          >
            <Plus className="h-4 w-4 mr-2" />
            {t("forms.createForm")}
          </Button>
        }
      />

      <div className="grid grid-cols-1 sm:grid-cols-3 gap-4">
        <StatCard label={t("forms.totalForms")} value={totalForms} icon={FileText} accent="cyan" />
        <StatCard label={t("forms.activeForms")} value={activeForms} icon={CheckSquare} accent="emerald" />
        <StatCard label={t("forms.submissions")} value={totalSubmissions} icon={ClipboardList} accent="violet" />
      </div>

      <DataTable
        columns={columns}
        data={forms}
        keyExtractor={(form) => form.id}
        emptyIcon={FileText}
        emptyTitle={t("forms.noForms")}
        emptyDescription={t("forms.noFormsDescription")}
        emptyAction={
          <Button onClick={() => setCreateDialogOpen(true)} data-testid="button-create-first-form">
            <Plus className="h-4 w-4 mr-2" />
            {t("forms.createFirstForm")}
          </Button>
        }
      />

      <Dialog open={createDialogOpen} onOpenChange={setCreateDialogOpen}>
        <DialogContent className="max-w-5xl max-h-[90vh] overflow-y-auto">
          <DialogHeader>
            <DialogTitle data-testid="text-create-dialog-title">{t("forms.createForm")}</DialogTitle>
            <DialogDescription>{t("forms.buildCustomForm")}</DialogDescription>
          </DialogHeader>

          <div className="grid grid-cols-1 lg:grid-cols-5 gap-6 py-4">
            <div className="lg:col-span-3 space-y-6">
              <div className="space-y-4">
                <div className="space-y-2">
                  <Label htmlFor="form-name">{t("forms.formNameRequired")}</Label>
                  <Input
                    id="form-name"
                    placeholder={t("forms.formNamePlaceholder")}
                    value={formData.name}
                    onChange={(e) => setFormData({ ...formData, name: e.target.value })}
                    data-testid="input-form-name"
                  />
                </div>

                <div className="space-y-2">
                  <Label htmlFor="form-description">{t("forms.formDescription")}</Label>
                  <Textarea
                    id="form-description"
                    placeholder={t("forms.descriptionPlaceholder")}
                    value={formData.description}
                    onChange={(e) => setFormData({ ...formData, description: e.target.value })}
                    rows={2}
                    data-testid="input-form-description"
                  />
                </div>
              </div>

              <Separator />

              <div className="space-y-4">
                <div className="flex items-center justify-between">
                  <h3 className="font-semibold">{t("forms.formFields")}</h3>
                  <Button onClick={addField} variant="outline" size="sm" data-testid="button-add-field">
                    <Plus className="h-4 w-4 mr-2" />
                    {t("forms.addField")}
                  </Button>
                </div>

                {fields.length === 0 ? (
                  <div className="text-center py-8 text-muted-foreground border border-dashed rounded-md">
                    {t("forms.addFieldHint")}
                  </div>
                ) : (
                  <ScrollArea className="h-[28rem]">
                    <div className="space-y-3 pr-4">
                      {fields.map((field, index) => {
                        const FieldIcon = fieldTypeIcons[field.type] || Type;
                        return (
                          <Card key={field.tempId} className="p-4">
                            <div className="flex items-start gap-3">
                              <div className="flex flex-col items-center gap-1 pt-1">
                                <div className={`flex h-8 w-8 shrink-0 items-center justify-center rounded-md ${fieldTypeAccent[field.type] || fieldTypeAccent.text}`}>
                                  <FieldIcon className="h-4 w-4" />
                                </div>
                                <div className="flex flex-col gap-0.5 mt-1">
                                  <Button
                                    variant="ghost"
                                    size="sm"
                                    className="h-5 w-6 p-0"
                                    onClick={() => moveField(field.tempId, "up")}
                                    disabled={index === 0}
                                    data-testid={`button-move-up-${field.tempId}`}
                                  >
                                    ▲
                                  </Button>
                                  <GripVertical className="h-3.5 w-3.5 text-muted-foreground mx-auto" />
                                  <Button
                                    variant="ghost"
                                    size="sm"
                                    className="h-5 w-6 p-0"
                                    onClick={() => moveField(field.tempId, "down")}
                                    disabled={index === fields.length - 1}
                                    data-testid={`button-move-down-${field.tempId}`}
                                  >
                                    ▼
                                  </Button>
                                </div>
                              </div>

                              <div className="flex-1 space-y-3">
                                <div className="grid grid-cols-2 gap-3">
                                  <div className="space-y-2">
                                    <Label>{t("forms.fieldLabel")}</Label>
                                    <Input
                                      placeholder={t("forms.fieldLabelPlaceholder")}
                                      value={field.label}
                                      onChange={(e) => updateField(field.tempId, { label: e.target.value })}
                                      data-testid={`input-field-label-${field.tempId}`}
                                    />
                                  </div>
                                  <div className="space-y-2">
                                    <Label>{t("forms.fieldType")}</Label>
                                    <Select
                                      value={field.type}
                                      onValueChange={(value) => updateField(field.tempId, { type: value })}
                                    >
                                      <SelectTrigger data-testid={`select-field-type-${field.tempId}`}>
                                        <SelectValue />
                                      </SelectTrigger>
                                      <SelectContent>
                                        {fieldTypeOptions.map((option) => (
                                          <SelectItem key={option.value} value={option.value}>
                                            {option.label}
                                          </SelectItem>
                                        ))}
                                      </SelectContent>
                                    </Select>
                                  </div>
                                </div>

                                {field.type === "multiple_choice" && (
                                  <div className="space-y-2">
                                    <Label>{t("forms.fieldOptions")}</Label>
                                    <Input
                                      placeholder={t("forms.optionsPlaceholder")}
                                      value={field.options}
                                      onChange={(e) => updateField(field.tempId, { options: e.target.value })}
                                      data-testid={`input-field-options-${field.tempId}`}
                                    />
                                  </div>
                                )}

                                <div className="flex items-center gap-2">
                                  <input
                                    type="checkbox"
                                    id={`required-${field.tempId}`}
                                    checked={field.required}
                                    onChange={(e) => updateField(field.tempId, { required: e.target.checked })}
                                    data-testid={`checkbox-required-${field.tempId}`}
                                    className="h-4 w-4"
                                  />
                                  <Label htmlFor={`required-${field.tempId}`} className="cursor-pointer">
                                    {t("forms.requiredField")}
                                  </Label>
                                </div>
                              </div>

                              <Button
                                variant="ghost"
                                size="sm"
                                onClick={() => removeField(field.tempId)}
                                data-testid={`button-remove-field-${field.tempId}`}
                              >
                                <X className="h-4 w-4" />
                              </Button>
                            </div>
                          </Card>
                        );
                      })}
                    </div>
                  </ScrollArea>
                )}
              </div>
            </div>

            <div className="lg:col-span-2">
              <div className="sticky top-0 space-y-2">
                <h3 className="font-semibold text-sm">{t("forms.preview.title")}</h3>
                <p className="text-xs text-muted-foreground">{t("forms.preview.hint")}</p>
                <Card className="p-5 bg-muted/30">
                  <div className="space-y-1 mb-4">
                    <p className="font-semibold text-foreground">
                      {formData.name || t("forms.preview.untitled")}
                    </p>
                    <p className="text-sm text-muted-foreground">
                      {formData.description || t("forms.preview.noDescription")}
                    </p>
                  </div>

                  {fields.length === 0 ? (
                    <div className="text-center py-8 text-sm text-muted-foreground border border-dashed rounded-md">
                      {t("forms.preview.empty")}
                    </div>
                  ) : (
                    <div className="space-y-4">
                      {fields.map((field) => {
                        const options = field.options
                          .split(",")
                          .map((o) => o.trim())
                          .filter(Boolean);
                        return (
                          <div key={field.tempId} className="space-y-1.5">
                            <Label className="text-sm">
                              {field.label || t("forms.fieldLabel")}
                              {field.required && <span className="text-destructive ml-0.5">*</span>}
                            </Label>
                            {field.type === "text" && (
                              <Input disabled placeholder={t("forms.fieldTypes.text")} className="bg-background" />
                            )}
                            {field.type === "number" && (
                              <Input disabled type="number" placeholder="0" className="bg-background" />
                            )}
                            {field.type === "yes_no" && (
                              <div className="flex gap-2">
                                <Badge variant="outline" className="cursor-default">{t("common.yes", "Yes")}</Badge>
                                <Badge variant="outline" className="cursor-default">{t("common.no", "No")}</Badge>
                              </div>
                            )}
                            {field.type === "multiple_choice" && (
                              <div className="flex flex-wrap gap-2">
                                {options.length > 0 ? (
                                  options.map((opt, i) => (
                                    <Badge key={i} variant="outline" className="cursor-default">{opt}</Badge>
                                  ))
                                ) : (
                                  <Select disabled>
                                    <SelectTrigger className="bg-background">
                                      <SelectValue placeholder={t("forms.optionsPlaceholder")} />
                                    </SelectTrigger>
                                    <SelectContent />
                                  </Select>
                                )}
                              </div>
                            )}
                          </div>
                        );
                      })}
                    </div>
                  )}
                </Card>
              </div>
            </div>
          </div>

          <DialogFooter>
            <Button variant="outline" onClick={handleCloseCreate} data-testid="button-cancel-create">
              {t("common.cancel")}
            </Button>
            <Button
              onClick={handleSubmitCreate}
              disabled={!formData.name || fields.length === 0 || createMutation.isPending}
              data-testid="button-submit-create"
            >
              {t("forms.createFormButton")}
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>

      <Dialog open={submissionsDialogOpen} onOpenChange={setSubmissionsDialogOpen}>
        <DialogContent className="max-w-4xl max-h-[90vh] overflow-y-auto">
          <DialogHeader>
            <DialogTitle data-testid="text-submissions-dialog-title">
              {t("forms.formSubmissions")}
            </DialogTitle>
            <DialogDescription>
              {selectedForm?.name}
            </DialogDescription>
          </DialogHeader>

          {submissions.length > 0 && (
            <div className="flex justify-end mb-4">
              <Button
                variant="outline"
                size="sm"
                onClick={handleDownloadCSV}
                data-testid="button-download-csv"
              >
                <Download className="h-4 w-4 mr-2" />
                {t("forms.downloadCSV")}
              </Button>
            </div>
          )}

          <ScrollArea className="h-96">
            {submissions.length === 0 ? (
              <div className="text-center py-12 text-muted-foreground">
                {t("forms.noSubmissions")}
              </div>
            ) : (
              <div className="space-y-3 pr-4">
                {submissions.map((submission) => (
                  <Card key={submission.id} className="hover-elevate">
                    <CardHeader className="pb-3">
                      <div className="flex items-center justify-between flex-wrap gap-2">
                        <div className="flex items-center gap-2 flex-wrap">
                          <Badge variant="secondary" className="font-mono text-xs">
                            {format(new Date(submission.submittedAt), "MMM d, yyyy h:mm a")}
                          </Badge>
                          <span className="text-xs text-muted-foreground">
                            {t("forms.callId")}: {submission.callId ? `${submission.callId.slice(0, 12)  }...` : "N/A"}
                          </span>
                          {submission.callId && (
                            <Button
                              asChild
                              variant="outline"
                              size="sm"
                              data-testid={`button-view-call-${submission.id}`}
                            >
                              <Link href={`/app/calls/${submission.callId}`}>
                                <ExternalLink className="h-3 w-3 mr-1" />
                                {t("forms.viewCall")}
                              </Link>
                            </Button>
                          )}
                        </div>
                      </div>
                    </CardHeader>
                    <CardContent>
                      <div className="space-y-2">
                        {submission.contactName && (
                          <div className="flex gap-3 text-sm">
                            <div className="font-medium min-w-[140px] flex items-center gap-1.5 text-muted-foreground">
                              <User className="h-3.5 w-3.5" />
                              {t("forms.contactName")}
                            </div>
                            <div className="text-foreground flex-1">{submission.contactName}</div>
                          </div>
                        )}
                        {submission.contactPhone && (
                          <div className="flex gap-3 text-sm">
                            <div className="font-medium min-w-[140px] flex items-center gap-1.5 text-muted-foreground">
                              <Phone className="h-3.5 w-3.5" />
                              {t("forms.contactPhone")}
                            </div>
                            <div className="text-foreground flex-1">{submission.contactPhone}</div>
                          </div>
                        )}
                        {(submission.responses || []).map((response, idx) => (
                          <div key={idx} className="flex gap-3 text-sm">
                            <div className="font-medium min-w-[140px] text-muted-foreground">{response.question}:</div>
                            <div className="text-foreground flex-1">{response.answer}</div>
                          </div>
                        ))}
                      </div>
                    </CardContent>
                  </Card>
                ))}
              </div>
            )}
          </ScrollArea>
        </DialogContent>
      </Dialog>
    </div>
  );
}
