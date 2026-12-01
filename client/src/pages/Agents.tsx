import { useState, useMemo } from "react";
import { useTranslation } from "react-i18next";
import { useQuery, useMutation } from "@tanstack/react-query";
import { queryClient, apiRequest } from "@/lib/queryClient";
import { invalidateAgentsAndNumbers } from "@/lib/agent-number-lists";
import { Button } from "@/components/ui/button";
import { Badge } from "@/components/ui/badge";
import { Card } from "@/components/ui/card";
import { PageHeader } from "@/components/layout/PageHeader";
import { StatCard } from "@/components/layout/StatCard";
import { Input } from "@/components/ui/input";
import { Checkbox } from "@/components/ui/checkbox";
import { Slider } from "@/components/ui/slider";
import { Progress } from "@/components/ui/progress";
import { Tabs, TabsList, TabsTrigger, TabsContent } from "@/components/ui/tabs";
import { DataPagination, usePagination } from "@/components/ui/data-pagination";
import { Plus, Search, Trash2, Edit, Bot, Upload, Sparkles, GitBranch, CheckCircle2, XCircle, Mic, Brain, Check, FileText, History, Info, Copy, ChevronLeft, ChevronRight, ClipboardList, Phone, MessageSquare, Database, Loader2, Wrench, PlayCircle, FlaskConical } from "lucide-react";
import { useLocation } from "wouter";
import { AuthStorage } from "@/lib/auth-storage";
import PromptTemplatesLibrary from "@/components/PromptTemplatesLibrary";
import Voices from "@/pages/Voices";
import PromptTemplates from "@/pages/PromptTemplates";
import AgentVersionHistory from "@/components/AgentVersionHistory";
import { useToast } from "@/hooks/use-toast";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { Label } from "@/components/ui/label";
import { Textarea } from "@/components/ui/textarea";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import {
  AlertDialog,
  AlertDialogAction,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle,
} from "@/components/ui/alert-dialog";
import { InfoTooltip } from "@/components/ui/info-tooltip";
import VoiceSearchPicker from "@/components/VoiceSearchPicker";
import VoicePreviewButton from "@/components/VoicePreviewButton";
import OpenAIVoicePreviewButton from "@/components/OpenAIVoicePreviewButton";
import AgentCreationWizard from "@/components/AgentCreationWizard";
import { Wand2 } from "lucide-react";
import { SUPPORTED_LANGUAGES, getLanguageLabel, isProviderSupported } from "@/lib/languages";
import { LanguageOptionLabel } from "@/components/LanguageProviderBadges";
import { usePluginStatus } from "@/hooks/use-plugin-status";
import { LanguageVoicesCard } from "@/components/agents/LanguageVoicesCard";
import {
  CallActionsSection, EngineSection, FirstMessageField, LanguageModelSection, MODEL_COSTS, OPENAI_VOICE_OPTIONS, VOICE_COST, VoiceSection,
  useCallSettingsOptions,
} from "@/components/agents/CallSettingsSections";

interface SipPhoneNumber {
  id: string;
  phoneNumber: string;
  label?: string;
  trunkId: string;
  engine: string;
}

interface Agent {
  id: string;
  type: "incoming" | "flow";
  name: string;
  voiceTone: string;
  personality: string;
  systemPrompt: string;
  elevenLabsAgentId: string | null;
  elevenLabsVoiceId: string | null;
  agentLink: string | null;
  language: string | null;
  llmModel: string | null;
  firstMessage: string | null;
  temperature: number | null;
  knowledgeBaseIds: string[] | null;
  config: any;
  flowId: string | null;
  maxDurationSeconds: number | null;
  voiceStability: number | null;
  voiceSimilarityBoost: number | null;
  voiceSpeed: number | null;
  turnTimeout: number | null;
  transferEnabled: boolean | null;
  transferPhoneNumber: string | null;
  detectLanguageEnabled: boolean | null;
  languageVoices?: Array<{ language: string; voiceId: string }>;
  endConversationEnabled: boolean | null;
  appointmentBookingEnabled: boolean | null;
  expressiveMode: boolean | null;
  telephonyProvider: "twilio" | "plivo" | "twilio_openai" | "elevenlabs-sip" | "openai-sip" | null;
  openaiVoice: string | null;
  createdAt: string;
}

// OpenAI Realtime API voice options (for Plivo+OpenAI and Twilio+OpenAI engines)
const openaiVoices = OPENAI_VOICE_OPTIONS;

interface Voice {
  voice_id: string;
  name: string;
  category?: string;
  labels?: Record<string, string>;
  preview_url?: string;
}

interface KnowledgeBaseItem {
  id: string;
  type: string;
  title: string;
  content?: string;
  url?: string;
  fileUrl?: string;
  elevenLabsDocId: string | null;
  storageSize: number;
  createdAt: string;
}

// Full-page create/edit agent wizard steps
const WIZARD_STEPS = [
  { id: "basics", title: "Basics", icon: Bot },
  { id: "telephony", title: "Telephony", icon: Phone },
  { id: "voice", title: "Voice", icon: Mic },
  { id: "language", title: "Language & AI", icon: Brain },
  { id: "prompt", title: "Prompt", icon: MessageSquare },
  { id: "knowledge", title: "Knowledge", icon: Database },
  { id: "actions", title: "Actions", icon: Wrench },
  { id: "review", title: "Review", icon: ClipboardList },
] as const;

export default function Agents() {
  const { t } = useTranslation();
  const { toast } = useToast();
  const [, setLocation] = useLocation();
  const [activeTab, setActiveTab] = useState<"agents" | "templates" | "voices">("agents");
  const [searchQuery, setSearchQuery] = useState("");
  const [typeFilter, setTypeFilter] = useState<"all" | "incoming" | "flow">("all");
  const [engineFilter, setEngineFilter] = useState<"all" | "twilio" | "plivo" | "twilio_openai" | "elevenlabs-sip" | "openai-sip">("all");
  const [createDialogOpen, setCreateDialogOpen] = useState(false);
  const [wizardOpen, setWizardOpen] = useState(false);
  const [knowledgeUploadOpen, setKnowledgeUploadOpen] = useState(false);
  const [editingAgent, setEditingAgent] = useState<Agent | null>(null);
  const [deletingAgent, setDeletingAgent] = useState<Agent | null>(null);
  const [wizardStepIndex, setWizardStepIndex] = useState(0);
  const [formData, setFormData] = useState({
    type: "incoming" as "incoming" | "flow",
    name: "",
    voiceTone: "professional",
    personality: "helpful",
    systemPrompt: "",
    elevenLabsVoiceId: "",
    language: "en",
    llmModel: "gpt-4o-mini",
    firstMessage: "Hello! How can I help you today?",
    temperature: 0.5,
    knowledgeBaseIds: [] as string[],
    // System Tools configuration
    transferEnabled: false,
    transferPhoneNumber: "",
    detectLanguageEnabled: false,
    endConversationEnabled: false,
    appointmentBookingEnabled: false,
    messagingEmailEnabled: false,
    messagingWhatsappEnabled: false,
    messagingEmailTemplate: "",
    messagingWhatsappTemplate: "",
    messagingWhatsappVariables: "",
    expressiveMode: false,
    // Flow Agent specific fields
    flowId: "",
    maxDurationSeconds: 600,
    voiceStability: 0.5,
    voiceSimilarityBoost: 0.85,
    voiceSpeed: 1.0,
    turnTimeout: 1.5,
    // Telephony Provider selection (Twilio/ElevenLabs, Plivo/OpenAI, Twilio/OpenAI, or SIP engines)
    telephonyProvider: "twilio" as "twilio" | "plivo" | "twilio_openai" | "elevenlabs-sip" | "openai-sip",
    openaiVoice: "alloy",
    // SIP phone number selection (for SIP engines)
    sipPhoneNumberId: "",
  });
  const [knowledgeData, setKnowledgeData] = useState({
    title: "",
    type: "document",
    content: "",
  });
  
  // Animation state for success/failure feedback
  const [animationState, setAnimationState] = useState<"idle" | "success" | "error">("idle");

  const { data: agents = [], isLoading: agentsLoading } = useQuery<Agent[]>({
    queryKey: ["/api/agents"],
  });

  const { data: voices = [] } = useQuery<Voice[]>({
    queryKey: ["/api/elevenlabs/voices"],
  });

  // Voice lookup helper - only uses account voices
  const getVoiceName = useMemo(() => {
    const voiceMap = new Map(voices.map(v => [v.voice_id, v.name]));
    return (voiceId: string | null): string | null => {
      if (!voiceId) return null;
      return voiceMap.get(voiceId) || null;
    };
  }, [voices]);

  const { data: knowledgeBase = [] } = useQuery<KnowledgeBaseItem[]>({
    queryKey: ["/api/knowledge-base"],
  });

  const { data: flows = [] } = useQuery<Array<{ id: string; name: string; description: string }>>({
    queryKey: ["/api/flow-automation/flows"],
  });

  // Engines, models and message templates: shared with the call settings sections (same query keys).
  const callOptions = useCallSettingsOptions(formData.telephonyProvider);
  const { availableLLMModels, isPlivoEnabled, isTwilioOpenaiEnabled, isElevenLabsSipAllowed, isOpenAISipAllowed, hasAlternateEngines, openaiRealtimeModels } = callOptions;
  const patchForm = (patch: Partial<typeof formData>) => setFormData((f) => ({ ...f, ...patch }));

  // Fetch SIP phone numbers when SIP plugin is enabled
  const { isSipPluginEnabled } = usePluginStatus();
  const { data: sipPhoneNumbersResponse } = useQuery<{ success: boolean; data: SipPhoneNumber[] }>({
    queryKey: ["/api/sip/phone-numbers"],
    enabled: isSipPluginEnabled,
    // SIP numbers are managed by the SIP plugin, outside this app's mutations: reload them whenever this picker mounts.
    refetchOnMount: "always",
  });
  const sipPhoneNumbers = sipPhoneNumbersResponse?.data || [];

  const createMutation = useMutation({
    mutationFn: async (data: typeof formData) => {
      const res = await apiRequest("POST", "/api/agents", data);
      return res.json();
    },
    onSuccess: () => {
      // Trigger success animation
      setAnimationState("success");
      setTimeout(() => {
        setAnimationState("idle");
        invalidateAgentsAndNumbers();
        setCreateDialogOpen(false);
        resetForm();
      }, 1500);
      toast({ title: t("agents.toast.created") });
    },
    onError: (error: any) => {
      // Trigger error animation
      setAnimationState("error");
      setTimeout(() => setAnimationState("idle"), 600);
      toast({
        title: t("agents.toast.createFailed"),
        description: error.message || t("agents.toast.tryAgain"),
        variant: "destructive",
      });
    },
  });

  const updateMutation = useMutation({
    mutationFn: async ({ id, data }: { id: string; data: Partial<typeof formData> }) => {
      const res = await apiRequest("PATCH", `/api/agents/${id}`, data);
      return res.json();
    },
    onSuccess: (data) => {
      // Trigger success animation
      setAnimationState("success");
      setTimeout(() => {
        setAnimationState("idle");
        invalidateAgentsAndNumbers();
        setEditingAgent(null);
        resetForm();
      }, 1500);
      
      if (data.warning) {
        toast({ 
          title: t("agents.toast.updated"),
          description: data.warning,
        });
      } else {
        toast({ title: t("agents.toast.updated") });
      }
    },
    onError: (error: any) => {
      // Trigger error animation
      setAnimationState("error");
      setTimeout(() => setAnimationState("idle"), 600);
      toast({
        title: t("agents.toast.updateFailed"),
        description: error.message || t("agents.toast.tryAgain"),
        variant: "destructive",
      });
    },
  });

  const deleteMutation = useMutation({
    mutationFn: async (id: string) => {
      const res = await apiRequest("DELETE", `/api/agents/${id}`);
      return res.json();
    },
    onSuccess: () => {
      invalidateAgentsAndNumbers();
      setDeletingAgent(null);
      toast({ title: t("agents.toast.deleted") });
    },
    onError: (error: any) => {
      toast({
        title: t("agents.toast.deleteFailed"),
        description: error.message || t("agents.toast.tryAgain"),
        variant: "destructive",
      });
    },
  });

  const uploadKnowledgeMutation = useMutation({
    mutationFn: async () => {
      const res = await apiRequest("POST", "/api/knowledge-base", knowledgeData);
      return res.json();
    },
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ["/api/knowledge-base"] });
      setKnowledgeUploadOpen(false);
      setKnowledgeData({ title: "", type: "document", content: "" });
      toast({ title: t("agents.toast.knowledgeUploaded") });
    },
    onError: (error: any) => {
      toast({
        title: t("agents.toast.knowledgeUploadFailed"),
        description: error.message || t("agents.toast.tryAgain"),
        variant: "destructive",
      });
    },
  });

  const resetForm = () => {
    setFormData({
      type: "incoming" as "incoming" | "flow",
      name: "",
      voiceTone: "professional",
      personality: "helpful",
      systemPrompt: "",
      elevenLabsVoiceId: "",
      language: "en",
      llmModel: "gpt-4o-mini",
      firstMessage: "Hello! How can I help you today?",
      temperature: 0.5,
      knowledgeBaseIds: [],
      // System Tools configuration
      transferEnabled: false,
      transferPhoneNumber: "",
      detectLanguageEnabled: false,
      endConversationEnabled: false,
      appointmentBookingEnabled: false,
      messagingEmailEnabled: false,
      messagingWhatsappEnabled: false,
      messagingEmailTemplate: "",
      messagingWhatsappTemplate: "",
      messagingWhatsappVariables: "",
      expressiveMode: false,
      flowId: "",
      maxDurationSeconds: 600,
      voiceStability: 0.5,
      voiceSimilarityBoost: 0.85,
      voiceSpeed: 1.0,
      turnTimeout: 1.5,
      // Telephony Provider selection
      telephonyProvider: "twilio" as "twilio" | "plivo" | "twilio_openai" | "elevenlabs-sip" | "openai-sip",
      openaiVoice: "alloy",
      sipPhoneNumberId: "",
    });
  };

  const handleCreate = () => {
    if (!formData.name) {
      toast({
        title: t("agents.toast.missingFields"),
        description: t("agents.toast.pleaseEnterName"),
        variant: "destructive",
      });
      return;
    }

    // Incoming Agent validation
    if (formData.type === "incoming") {
      // Voice validation depends on telephony provider
      const isOpenAIVoice = formData.telephonyProvider === "plivo" || formData.telephonyProvider === "twilio_openai" || formData.telephonyProvider === "openai-sip";
      const hasValidVoice = isOpenAIVoice
        ? !!formData.openaiVoice 
        : !!formData.elevenLabsVoiceId;
      // Note: SIP phone number selection moved to campaign level
      if (!hasValidVoice) {
        toast({
          title: t("agents.toast.missingFields"),
          description: t("agents.toast.pleaseSelectVoice"),
          variant: "destructive",
        });
        return;
      }
      if (!formData.systemPrompt) {
        toast({
          title: t("agents.toast.missingFields"),
          description: t("agents.toast.systemPromptRequired"),
          variant: "destructive",
        });
        return;
      }
      // Validate call transfer configuration
      if (formData.transferEnabled && !formData.transferPhoneNumber.trim()) {
        toast({
          title: t("agents.toast.missingTransferPhone"),
          description: t("agents.toast.transferPhoneRequired"),
          variant: "destructive",
        });
        return;
      }
      if (formData.messagingEmailEnabled && !formData.messagingEmailTemplate) {
        toast({
          title: t("agents.toast.missingFields"),
          description: "Please select an email template when email sending is enabled.",
          variant: "destructive",
        });
        return;
      }
      if (formData.messagingWhatsappEnabled && !formData.messagingWhatsappTemplate) {
        toast({
          title: t("agents.toast.missingFields"),
          description: "Please select a WhatsApp template when WhatsApp sending is enabled.",
          variant: "destructive",
        });
        return;
      }
    }

    // Flow Agent validation
    if (formData.type === "flow") {
      if (!formData.flowId) {
        toast({
          title: t("agents.toast.missingFields"),
          description: t("agents.toast.flowRequired"),
          variant: "destructive",
        });
        return;
      }
      // Voice validation depends on telephony provider for flow agents
      const isOpenAIVoiceFlow = formData.telephonyProvider === "plivo" || formData.telephonyProvider === "twilio_openai" || formData.telephonyProvider === "openai-sip";
      const hasValidVoice = isOpenAIVoiceFlow
        ? !!formData.openaiVoice 
        : !!formData.elevenLabsVoiceId;
      // Note: SIP phone number selection moved to campaign level
      if (!hasValidVoice) {
        toast({
          title: t("agents.toast.missingFields"),
          description: t("agents.toast.pleaseSelectVoice"),
          variant: "destructive",
        });
        return;
      }
    }

    const maxTemperature = formData.telephonyProvider === "plivo" || formData.telephonyProvider === "twilio_openai" || formData.telephonyProvider === "openai-sip" ? 2 : 1;
    createMutation.mutate({ ...formData, temperature: Math.min(formData.temperature, maxTemperature) });
  };

  const handleEdit = (agent: Agent) => {
    setEditingAgent(agent);
    setWizardStepIndex(0);
    setFormData({
      type: agent.type || "incoming",
      name: agent.name,
      voiceTone: agent.voiceTone || "professional",
      personality: agent.personality || "helpful",
      systemPrompt: agent.systemPrompt || "",
      elevenLabsVoiceId: agent.elevenLabsVoiceId || "",
      language: agent.language || "en",
      llmModel: agent.llmModel || "gpt-4o-mini",
      firstMessage: agent.firstMessage || "Hello! How can I help you today?",
      temperature: agent.temperature ?? 0.5,
      knowledgeBaseIds: agent.knowledgeBaseIds || [],
      // System Tools configuration
      transferEnabled: agent.transferEnabled ?? false,
      transferPhoneNumber: agent.transferPhoneNumber || "",
      detectLanguageEnabled: agent.detectLanguageEnabled ?? false,
      endConversationEnabled: agent.endConversationEnabled ?? false,
      appointmentBookingEnabled: agent.appointmentBookingEnabled ?? false,
      messagingEmailEnabled: (agent as any).messagingEmailEnabled ?? false,
      messagingWhatsappEnabled: (agent as any).messagingWhatsappEnabled ?? false,
      messagingEmailTemplate: (agent as any).messagingEmailTemplate || "",
      messagingWhatsappTemplate: (agent as any).messagingWhatsappTemplate || "",
      messagingWhatsappVariables: (agent as any).messagingWhatsappVariables || "",
      expressiveMode: agent.expressiveMode ?? false,
      flowId: agent.flowId || "",
      maxDurationSeconds: agent.maxDurationSeconds ?? 600,
      voiceStability: agent.voiceStability ?? 0.5,
      voiceSimilarityBoost: agent.voiceSimilarityBoost ?? 0.85,
      voiceSpeed: agent.voiceSpeed ?? 1.0,
      turnTimeout: agent.turnTimeout ?? 1.5,
      // Telephony Provider selection
      telephonyProvider: (agent.telephonyProvider || "twilio") as "twilio" | "plivo" | "twilio_openai" | "elevenlabs-sip" | "openai-sip",
      openaiVoice: agent.openaiVoice || "alloy",
      sipPhoneNumberId: (agent as any).sipPhoneNumberId || "",
    });
  };

  const handleDuplicate = (agent: Agent) => {
    setCreateDialogOpen(true);
    setWizardStepIndex(0);
    setFormData({
      type: agent.type || "incoming",
      name: `${agent.name} (Copy)`,
      voiceTone: agent.voiceTone || "professional",
      personality: agent.personality || "helpful",
      systemPrompt: agent.systemPrompt || "",
      elevenLabsVoiceId: agent.elevenLabsVoiceId || "",
      language: agent.language || "en",
      llmModel: agent.llmModel || "gpt-4o-mini",
      firstMessage: agent.firstMessage || "Hello! How can I help you today?",
      temperature: agent.temperature ?? 0.5,
      knowledgeBaseIds: agent.knowledgeBaseIds || [],
      transferEnabled: agent.transferEnabled ?? false,
      transferPhoneNumber: agent.transferPhoneNumber || "",
      detectLanguageEnabled: agent.detectLanguageEnabled ?? false,
      endConversationEnabled: agent.endConversationEnabled ?? false,
      appointmentBookingEnabled: agent.appointmentBookingEnabled ?? false,
      messagingEmailEnabled: (agent as any).messagingEmailEnabled ?? false,
      messagingWhatsappEnabled: (agent as any).messagingWhatsappEnabled ?? false,
      messagingEmailTemplate: (agent as any).messagingEmailTemplate || "",
      messagingWhatsappTemplate: (agent as any).messagingWhatsappTemplate || "",
      messagingWhatsappVariables: (agent as any).messagingWhatsappVariables || "",
      expressiveMode: agent.expressiveMode ?? false,
      flowId: agent.flowId || "",
      maxDurationSeconds: agent.maxDurationSeconds ?? 600,
      voiceStability: agent.voiceStability ?? 0.5,
      voiceSimilarityBoost: agent.voiceSimilarityBoost ?? 0.85,
      voiceSpeed: agent.voiceSpeed ?? 1.0,
      turnTimeout: agent.turnTimeout ?? 1.5,
      telephonyProvider: (agent.telephonyProvider || "twilio") as "twilio" | "plivo" | "twilio_openai" | "elevenlabs-sip" | "openai-sip",
      openaiVoice: agent.openaiVoice || "alloy",
      sipPhoneNumberId: (agent as any).sipPhoneNumberId || "",
    });
  };

  const handleUpdate = () => {
    if (!editingAgent) return;
    
    // Validate call transfer configuration for incoming agents
    if (formData.type === "incoming" && formData.transferEnabled && !formData.transferPhoneNumber.trim()) {
      toast({
        title: t("agents.toast.missingTransferPhone"),
        description: t("agents.toast.transferPhoneRequired"),
        variant: "destructive",
      });
      return;
    }
    if (formData.type === "incoming" && formData.messagingEmailEnabled && !formData.messagingEmailTemplate) {
      toast({
        title: t("agents.toast.missingFields"),
        description: "Please select an email template when email sending is enabled.",
        variant: "destructive",
      });
      return;
    }
    if (formData.type === "incoming" && formData.messagingWhatsappEnabled && !formData.messagingWhatsappTemplate) {
      toast({
        title: t("agents.toast.missingFields"),
        description: "Please select a WhatsApp template when WhatsApp sending is enabled.",
        variant: "destructive",
      });
      return;
    }

    const maxTemperature = formData.telephonyProvider === "plivo" || formData.telephonyProvider === "twilio_openai" || formData.telephonyProvider === "openai-sip" ? 2 : 1;
    updateMutation.mutate({ id: editingAgent.id, data: { ...formData, temperature: Math.min(formData.temperature, maxTemperature) } });
  };

  const filteredAgents = agents
    .filter((agent) => {
      // Filter by type
      if (typeFilter !== "all" && agent.type !== typeFilter) {
        return false;
      }
      // Filter by engine/telephony provider
      if (engineFilter !== "all") {
        const agentProvider = agent.telephonyProvider || "twilio";
        if (agentProvider !== engineFilter) {
          return false;
        }
      }
      // Filter by search query
      return agent.name.toLowerCase().includes(searchQuery.toLowerCase());
    });

  // Pagination for agents grid
  const {
    currentPage,
    totalPages,
    totalItems,
    itemsPerPage,
    paginatedItems,
    handlePageChange,
    handleItemsPerPageChange,
  } = usePagination(filteredAgents, 9);

  const incomingCount = agents.filter(a => a.type === "incoming").length;
  const flowCount = agents.filter(a => a.type === "flow").length;

  const isWizardOpen = createDialogOpen || !!editingAgent;
  const isOpenAIEngine = formData.telephonyProvider === "plivo" || formData.telephonyProvider === "twilio_openai" || formData.telephonyProvider === "openai-sip";
  const showFineTuning = formData.telephonyProvider !== "plivo" && formData.telephonyProvider !== "twilio_openai" && formData.telephonyProvider !== "openai-sip";

  const closeWizard = () => {
    setCreateDialogOpen(false);
    setEditingAgent(null);
    resetForm();
    setWizardStepIndex(0);
  };

  const stepIsValid = (stepId: string): boolean => {
    switch (stepId) {
      case "basics":
        if (!formData.name.trim()) return false;
        if (formData.type === "flow" && !formData.flowId) return false;
        return true;
      case "voice": {
        const hasValidVoice = isOpenAIEngine ? !!formData.openaiVoice : !!formData.elevenLabsVoiceId;
        return hasValidVoice;
      }
      case "prompt":
        return formData.type === "flow" ? true : !!formData.systemPrompt;
      case "actions": {
        if (formData.type !== "incoming") return true;
        if (formData.transferEnabled && !formData.transferPhoneNumber.trim()) return false;
        if (formData.messagingEmailEnabled && !formData.messagingEmailTemplate) return false;
        if (formData.messagingWhatsappEnabled && !formData.messagingWhatsappTemplate) return false;
        return true;
      }
      default:
        return true;
    }
  };

  // Mirrors stepIsValid's conditions so the toast always names the field that actually failed,
  // instead of always claiming the agent name is missing.
  const getStepValidationMessage = (stepId: string): string => {
    switch (stepId) {
      case "basics":
        if (formData.type === "flow" && !formData.flowId) {
          return t("agents.toast.flowRequired");
        }
        return t("agents.toast.pleaseEnterName");
      case "voice":
        return t("agents.toast.pleaseSelectVoice");
      case "prompt":
        return t("agents.toast.systemPromptRequired");
      case "actions":
        if (formData.transferEnabled && !formData.transferPhoneNumber.trim()) {
          return t("agents.toast.transferPhoneRequired");
        }
        if (formData.messagingEmailEnabled && !formData.messagingEmailTemplate) {
          return t("agents.toast.emailTemplateRequired", "Please select an email template");
        }
        if (formData.messagingWhatsappEnabled && !formData.messagingWhatsappTemplate) {
          return t("agents.toast.whatsappTemplateRequired", "Please select a WhatsApp template");
        }
        return t("agents.toast.pleaseEnterName");
      default:
        return t("agents.toast.pleaseEnterName");
    }
  };

  const goWizardNext = () => {
    const step = WIZARD_STEPS[wizardStepIndex];
    if (!stepIsValid(step.id)) {
      toast({
        title: t("agents.toast.missingFields"),
        description: getStepValidationMessage(step.id),
        variant: "destructive",
      });
      return;
    }
    setWizardStepIndex((i) => Math.min(i + 1, WIZARD_STEPS.length - 1));
  };

  const goWizardBack = () => {
    setWizardStepIndex((i) => Math.max(i - 1, 0));
  };

  return (
    <div className="space-y-6">
      {/* Tab Navigation */}
      <Tabs value={activeTab} onValueChange={(value) => setActiveTab(value as "agents" | "templates" | "voices")} className="w-full">
        <TabsList className="grid w-full max-w-md grid-cols-3 mb-6">
          <TabsTrigger value="agents" className="flex items-center gap-2" data-testid="tab-agents">
            <Bot className="h-4 w-4" />
            {t("nav.agents")}
          </TabsTrigger>
          <TabsTrigger value="templates" className="flex items-center gap-2" data-testid="tab-templates">
            <FileText className="h-4 w-4" />
            {t("nav.promptTemplates")}
          </TabsTrigger>
          <TabsTrigger value="voices" className="flex items-center gap-2" data-testid="tab-voices">
            <Mic className="h-4 w-4" />
            {t("nav.voices")}
          </TabsTrigger>
        </TabsList>

        {/* Prompt Templates Tab */}
        <TabsContent value="templates" className="mt-0">
          <PromptTemplates />
        </TabsContent>

        {/* Voices Tab */}
        <TabsContent value="voices" className="mt-0">
          <Voices />
        </TabsContent>

        {/* Agents Tab */}
        <TabsContent value="agents" className="mt-0 space-y-6">
      {!isWizardOpen && (
      <>
      <PageHeader
        title={t("agents.title")}
        description={t("agents.description")}
        icon={Bot}
        actions={
          <>
            <Button
              onClick={() => setWizardOpen(true)}
              variant="outline"
              data-testid="button-wizard-agent"
            >
              <Wand2 className="h-4 w-4 mr-2" />
              {t("agents.guidedWizard", "Guided Wizard")}
            </Button>
            <Button
              onClick={() => { setWizardStepIndex(0); setCreateDialogOpen(true); }}
              disabled={createDialogOpen}
              data-testid="button-create-agent"
            >
              <Plus className="h-4 w-4 mr-2" />
              {t("agents.createNew")}
            </Button>
          </>
        }
      />

      <div className="grid grid-cols-1 sm:grid-cols-3 gap-4">
        <StatCard label={t("agents.stats.totalAgents")} value={agents.length} icon={Bot} accent="indigo" />
        <StatCard label={t("agents.type.incoming")} value={incomingCount} icon={Sparkles} accent="emerald" />
        <StatCard label={t("agents.type.flow")} value={flowCount} icon={GitBranch} accent="violet" />
      </div>

      {/* Filters and Search Row */}
      <div className="flex flex-wrap items-center justify-between gap-4">
        {/* Type Filter Tabs */}
        <div className="flex items-center gap-2 p-1 bg-muted/50 rounded-lg">
          <Button
            variant={typeFilter === "all" ? "default" : "ghost"}
            size="sm"
            onClick={() => setTypeFilter("all")}
            className={typeFilter === "all" ? "" : "text-muted-foreground"}
            data-testid="button-filter-all"
          >
            {t("common.all")} ({agents.length})
          </Button>
          <Button
            variant={typeFilter === "incoming" ? "default" : "ghost"}
            size="sm"
            onClick={() => setTypeFilter("incoming")}
            className={typeFilter === "incoming" ? "bg-emerald-600 hover:bg-emerald-700 text-white" : "text-muted-foreground hover:text-emerald-600"}
            data-testid="button-filter-incoming"
          >
            <Sparkles className="h-4 w-4 mr-1.5" />
            {t("agents.type.incoming")} ({incomingCount})
          </Button>
          <Button
            variant={typeFilter === "flow" ? "default" : "ghost"}
            size="sm"
            onClick={() => setTypeFilter("flow")}
            className={typeFilter === "flow" ? "bg-violet-600 hover:bg-violet-700 text-foreground" : "text-muted-foreground hover:text-violet-600"}
            data-testid="button-filter-flow"
          >
            <GitBranch className="h-4 w-4 mr-1.5" />
            {t("agents.type.flow")} ({flowCount})
          </Button>
        </div>

        {/* Engine Filter Dropdown - Show if multiple engines exist */}
        {hasAlternateEngines && (
          <Select
            value={engineFilter}
            onValueChange={(value) => setEngineFilter(value as typeof engineFilter)}
          >
            <SelectTrigger className="w-48" data-testid="select-engine-filter">
              <SelectValue placeholder="Filter by engine" />
            </SelectTrigger>
            <SelectContent>
              <SelectItem value="all">All Engines</SelectItem>
              <SelectItem value="twilio">
                <div className="flex items-center gap-2">
                  <div className="h-2 w-2 rounded-full bg-violet-500" />
                  ElevenLabs + Twilio
                </div>
              </SelectItem>
              {isTwilioOpenaiEnabled && (
                <SelectItem value="twilio_openai">
                  <div className="flex items-center gap-2">
                    <div className="h-2 w-2 rounded-full bg-teal-500" />
                    OpenAI + Twilio
                  </div>
                </SelectItem>
              )}
              {isPlivoEnabled && (
                <SelectItem value="plivo">
                  <div className="flex items-center gap-2">
                    <div className="h-2 w-2 rounded-full bg-emerald-500" />
                    OpenAI + Plivo
                  </div>
                </SelectItem>
              )}
              {isElevenLabsSipAllowed && (
                <SelectItem value="elevenlabs-sip">
                  <div className="flex items-center gap-2">
                    <div className="h-2 w-2 rounded-full bg-primary" />
                    ElevenLabs SIP
                  </div>
                </SelectItem>
              )}
              {isOpenAISipAllowed && (
                <SelectItem value="openai-sip">
                  <div className="flex items-center gap-2">
                    <div className="h-2 w-2 rounded-full bg-info" />
                    OpenAI SIP
                  </div>
                </SelectItem>
              )}
            </SelectContent>
          </Select>
        )}

        {/* Search */}
        <div className="relative w-full sm:w-72">
          <Search className="absolute left-3 top-1/2 -translate-y-1/2 h-4 w-4 text-muted-foreground" />
          <Input
            placeholder={t("agents.searchPlaceholder")}
            value={searchQuery}
            onChange={(e) => setSearchQuery(e.target.value)}
            className="pl-10"
            data-testid="input-search-agents"
          />
        </div>
      </div>

      {agentsLoading ? (
        <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-6">
          {[1, 2, 3].map((i) => (
            <Card key={i} className="p-6 animate-pulse">
              <div className="h-6 bg-muted rounded w-3/4 mb-4" />
              <div className="h-4 bg-muted rounded w-full mb-2" />
              <div className="h-4 bg-muted rounded w-2/3" />
            </Card>
          ))}
        </div>
      ) : filteredAgents.length === 0 ? (
        <div className="relative overflow-hidden rounded-2xl border border-dashed border-muted-foreground/25 p-12 text-center">
          <div className="absolute inset-0 bg-gradient-to-br from-blue-500/5 via-transparent to-violet-500/5" />
          <div className="relative">
            <div className="h-16 w-16 mx-auto mb-4 rounded-2xl bg-gradient-to-br from-blue-500/20 to-violet-500/20 flex items-center justify-center">
              <Bot className="h-8 w-8 text-blue-600 dark:text-blue-400" />
            </div>
            <h3 className="text-xl font-semibold mb-2">
              {searchQuery ? t("agents.noAgentsFound") : t("agents.noAgents")}
            </h3>
            <p className="text-muted-foreground mb-6 max-w-md mx-auto">
              {searchQuery 
                ? t("agents.noMatchingSearch") 
                : t("agents.getStarted")}
            </p>
            {!searchQuery && (
              <Button
                onClick={() => { setWizardStepIndex(0); setCreateDialogOpen(true); }}
                disabled={createDialogOpen}
                className="bg-gradient-to-r from-blue-600 to-violet-600 text-white"
              >
                <Plus className="h-4 w-4 mr-2" />
                {t("agents.createFirstAgent")}
              </Button>
            )}
          </div>
        </div>
      ) : (
        <div className="space-y-6">
        <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-6">
          {paginatedItems.map((agent) => {
            const isOpenAIProvider = agent.telephonyProvider === "plivo" || agent.telephonyProvider === "twilio_openai" || agent.telephonyProvider === "openai-sip";
            const voiceName = isOpenAIProvider 
              ? openaiVoices.find(v => v.value === agent.openaiVoice)?.label || null
              : getVoiceName(agent.elevenLabsVoiceId);
            const languageName = agent.language ? t(`agents.languages.${agent.language}`, { defaultValue: getLanguageLabel(agent.language) }) : t("agents.languages.en");

            const isIncoming = agent.type === "incoming";
            const cardGradient = isIncoming 
              ? "from-emerald-500/5 via-transparent to-teal-500/5 dark:from-emerald-500/10 dark:to-teal-500/10"
              : "from-violet-500/5 via-transparent to-indigo-500/5 dark:from-violet-500/10 dark:to-indigo-500/10";
            const iconBg = isIncoming 
              ? "bg-emerald-500/10 text-emerald-600 dark:text-emerald-400" 
              : "bg-violet-500/10 text-violet-600 dark:text-violet-400";
            const borderColor = isIncoming 
              ? "border-emerald-500/20 hover:border-emerald-500/40" 
              : "border-violet-500/20 hover:border-violet-500/40";

            return (
              <Card 
                key={agent.id} 
                className={`relative overflow-hidden border ${borderColor} transition-all duration-200 hover-elevate group`} 
                data-testid={`card-agent-${agent.id}`}
              >
                <div className={`absolute inset-0 bg-gradient-to-br ${cardGradient}`} />
                <div className="relative p-5">
                  <div className="flex items-start justify-between gap-3 mb-3">
                    <div className="flex items-start gap-3 flex-1 min-w-0">
                      <div className={`h-10 w-10 rounded-xl flex items-center justify-center flex-shrink-0 ${iconBg}`}>
                        {isIncoming ? <Sparkles className="h-5 w-5" /> : <GitBranch className="h-5 w-5" />}
                      </div>
                      <div className="flex-1 min-w-0">
                        <h3 className="font-semibold truncate" data-testid="text-agent-name">
                          {agent.name}
                        </h3>
                        <Badge 
                          variant="outline"
                          className={`mt-1 text-xs ${isIncoming 
                            ? "border-emerald-500/50 text-emerald-700 dark:text-emerald-300 bg-emerald-500/10" 
                            : "border-violet-500/50 text-violet-700 dark:text-violet-300 bg-violet-500/10"}`}
                          data-testid={`badge-agent-type-${agent.type}`}
                        >
                          {isIncoming ? t("agents.type.incoming") : t("agents.type.flow")}
                        </Badge>
                      </div>
                    </div>
                    <div className="flex items-center gap-0.5 opacity-0 group-hover:opacity-100 transition-opacity">
                      {isIncoming && (
                        <Button
                          variant="ghost"
                          size="icon"
                          className="h-8 w-8"
                          onClick={() => setLocation(`/app/agents/${agent.id}/voice-playground`)}
                          aria-label={t("agents.testAgent", "Test Agent")}
                          title={t("agents.testAgent", "Test Agent")}
                          data-testid="button-test-agent"
                        >
                          <PlayCircle className="h-4 w-4" />
                        </Button>
                      )}
                      {/* AGT-06: chat with the agent and run test scenarios, without a call */}
                      <Button
                        variant="ghost"
                        size="icon"
                        className="h-8 w-8"
                        onClick={() => setLocation(`/app/agents/${agent.id}/sandbox`)}
                        aria-label="Test sandbox"
                        title="Test sandbox: chat and scenarios"
                        data-testid={`button-sandbox-${agent.id}`}
                      >
                        <FlaskConical className="h-4 w-4" />
                      </Button>
                      <AgentVersionHistory
                        agentId={agent.id}
                        agentName={agent.name}
                      />
                      <Button
                        variant="ghost"
                        size="icon"
                        className="h-8 w-8"
                        onClick={() => handleEdit(agent)}
                        aria-label={t("common.edit")}
                        data-testid="button-edit-agent"
                      >
                        <Edit className="h-4 w-4" />
                      </Button>
                      <Button
                        variant="ghost"
                        size="icon"
                        className="h-8 w-8"
                        onClick={() => handleDuplicate(agent)}
                        aria-label={t("common.duplicate", "Duplicate")}
                        data-testid="button-duplicate-agent"
                      >
                        <Copy className="h-4 w-4" />
                      </Button>
                      <Button
                        variant="ghost"
                        size="icon"
                        className="h-8 w-8"
                        onClick={() => setDeletingAgent(agent)}
                        aria-label={t("common.delete")}
                        data-testid="button-delete-agent"
                      >
                        <Trash2 className="h-4 w-4 text-destructive" />
                      </Button>
                    </div>
                  </div>
                  
                  <div className="space-y-2 text-sm">
                    <div className="flex items-center gap-2 text-muted-foreground">
                      <Mic className="h-3.5 w-3.5" />
                      <span data-testid="text-agent-voice">{voiceName || t("agents.voiceNotSet")}</span>
                      <span className="text-muted-foreground/50">•</span>
                      <span data-testid="text-agent-language">{languageName}</span>
                    </div>
                    <div className="flex items-center gap-2 text-muted-foreground">
                      <span className="capitalize">{agent.voiceTone}</span>
                      <span className="text-muted-foreground/50">•</span>
                      <span className="capitalize">{agent.personality}</span>
                    </div>
                    {agent.config?.model && MODEL_COSTS[agent.config.model] && (
                      <div className={`flex items-center gap-2 text-xs font-medium ${isIncoming ? "text-emerald-600 dark:text-emerald-400" : "text-violet-600 dark:text-violet-400"}`}>
                        <span>≈ ${(VOICE_COST + MODEL_COSTS[agent.config.model].llm).toFixed(3)}/min</span>
                        <span className="opacity-50">•</span>
                        <span>{MODEL_COSTS[agent.config.model].speed}</span>
                      </div>
                    )}
                  </div>
                  
                  {agent.systemPrompt && (
                    <p className="mt-3 text-xs text-muted-foreground line-clamp-2 border-t border-border/50 pt-3">
                      {agent.systemPrompt}
                    </p>
                  )}
                </div>
              </Card>
            );
          })}
        </div>
        
        {/* Pagination */}
        <DataPagination
          currentPage={currentPage}
          totalPages={totalPages}
          totalItems={totalItems}
          itemsPerPage={itemsPerPage}
          onPageChange={handlePageChange}
          onItemsPerPageChange={handleItemsPerPageChange}
          itemsPerPageOptions={[9, 18, 27, 45]}
          data-testid="agents-pagination"
        />
        </div>
      )}
      </>
      )}

      {isWizardOpen && (
      <div className="space-y-6">
        {/* Success Animation Overlay */}
        {animationState === "success" && (
          <div className="fixed inset-0 z-[60] flex items-center justify-center bg-background/90 backdrop-blur-sm">
            <div className="flex flex-col items-center gap-4 animate-in zoom-in-50 fade-in duration-300">
              <div className="h-20 w-20 rounded-full bg-gradient-to-br from-emerald-400 to-green-500 flex items-center justify-center shadow-lg shadow-emerald-500/30">
                <CheckCircle2 className="h-10 w-10 text-foreground animate-in zoom-in-75 duration-300 delay-150" />
              </div>
              <div className="text-center">
                <p className="text-lg font-semibold text-foreground">
                  {editingAgent ? t("agents.create.agentUpdated") : t("agents.create.agentCreated")}
                </p>
                <p className="text-sm text-muted-foreground">{t("agents.create.readyToUse")}</p>
              </div>
            </div>
          </div>
        )}

        {/* Wizard Header + Stepper */}
        <Card className={`p-6 ${animationState === "error" ? "animate-shake" : ""}`}>
          <div className="flex items-start justify-between gap-4">
            <div className="flex items-center gap-3">
              <div className="h-10 w-10 rounded-xl bg-primary/10 flex items-center justify-center flex-shrink-0">
                <Bot className="h-5 w-5 text-primary" />
              </div>
              <div>
                <h2 className="text-lg font-semibold" data-testid="text-wizard-title">
                  {editingAgent ? t("agents.create.editTitle") : t("agents.create.title")}
                </h2>
                <p className="text-sm text-muted-foreground">{t("agents.create.dialogDescription")}</p>
              </div>
            </div>
            <Button
              variant="ghost"
              size="sm"
              onClick={closeWizard}
              disabled={createMutation.isPending || updateMutation.isPending}
              data-testid="button-wizard-close"
            >
              {t("common.cancel")}
            </Button>
          </div>

          <div className="mt-6 flex items-center gap-1 overflow-x-auto pb-1">
            {WIZARD_STEPS.map((step, index) => {
              const StepIcon = step.icon;
              const isActive = index === wizardStepIndex;
              const isDone = index < wizardStepIndex;
              return (
                <div key={step.id} className="flex items-center flex-1 min-w-[46px]">
                  <button
                    type="button"
                    onClick={() => index < wizardStepIndex && setWizardStepIndex(index)}
                    disabled={index >= wizardStepIndex}
                    className={`flex items-center gap-2 px-2.5 py-2 rounded-lg text-xs font-medium transition-colors w-full ${
                      isActive
                        ? "bg-primary/10 text-primary"
                        : isDone
                        ? "text-emerald-600 dark:text-emerald-400 hover:bg-muted/50 cursor-pointer"
                        : "text-muted-foreground cursor-not-allowed"
                    }`}
                    data-testid={`button-wizard-step-${step.id}`}
                  >
                    <div className={`h-6 w-6 rounded-full flex items-center justify-center flex-shrink-0 ${
                      isActive ? "bg-primary text-primary-foreground" : isDone ? "bg-emerald-500 text-white" : "bg-muted"
                    }`}>
                      {isDone ? <Check className="h-3.5 w-3.5" /> : <StepIcon className="h-3.5 w-3.5" />}
                    </div>
                    <span className="hidden lg:inline truncate">{step.title}</span>
                  </button>
                  {index < WIZARD_STEPS.length - 1 && (
                    <div className={`h-px flex-1 mx-1 ${isDone ? "bg-emerald-500/50" : "bg-border"}`} />
                  )}
                </div>
              );
            })}
          </div>
          <Progress value={((wizardStepIndex + 1) / WIZARD_STEPS.length) * 100} className="h-1 mt-3" />
        </Card>

        {/* Step Content */}
        <Card className="p-6">
          <div className="max-w-3xl mx-auto space-y-6">

          {/* Step 0: Basics */}
          {wizardStepIndex === 0 && (
            <div className="space-y-6">
              <div>
                <h3 className="text-base font-semibold">{t("agents.create.typeRequired")}</h3>
                <p className="text-sm text-muted-foreground">Choose the agent type and give it a name.</p>
              </div>

              {/* Agent Type Selector */}
              <div className="space-y-3">
                <Label className="text-base font-semibold">{t("agents.create.typeRequired")} <span className="text-destructive">*</span></Label>
                <div className="grid grid-cols-2 gap-4">
                  <div
                    className={`relative p-4 rounded-xl cursor-pointer transition-all duration-200 ${
                      formData.type === "incoming"
                        ? "bg-gradient-to-br from-emerald-500/20 via-emerald-400/10 to-teal-500/20 dark:from-emerald-500/30 dark:via-emerald-400/15 dark:to-teal-500/25 border-2 border-emerald-500/50 shadow-lg shadow-emerald-500/10"
                        : "bg-muted/30 hover:bg-muted/50 border-2 border-transparent hover:border-border"
                    }`}
                    onClick={() => setFormData({ ...formData, type: "incoming" })}
                    data-testid="card-type-incoming"
                  >
                    <div className="flex items-start gap-3">
                      <div className={`h-10 w-10 rounded-xl flex items-center justify-center flex-shrink-0 transition-colors ${
                        formData.type === "incoming"
                          ? "bg-emerald-500/20 text-emerald-600 dark:text-emerald-400"
                          : "bg-muted text-muted-foreground"
                      }`}>
                        <Sparkles className="h-5 w-5" />
                      </div>
                      <div className="flex-1 min-w-0">
                        <div className="flex items-center gap-2 mb-1">
                          <h4 className={`font-semibold ${formData.type === "incoming" ? "text-emerald-700 dark:text-emerald-300" : ""}`}>{t("agents.create.incomingAgent")}</h4>
                          {formData.type === "incoming" && (
                            <div className="h-2 w-2 rounded-full bg-emerald-500 animate-pulse" />
                          )}
                        </div>
                        <p className="text-xs text-muted-foreground leading-relaxed">
                          {t("agents.create.incomingDescription")}
                        </p>
                      </div>
                    </div>
                  </div>

                  <div
                    className={`relative p-4 rounded-xl cursor-pointer transition-all duration-200 ${
                      formData.type === "flow"
                        ? "bg-gradient-to-br from-violet-500/20 via-purple-400/10 to-indigo-500/20 dark:from-violet-500/30 dark:via-purple-400/15 dark:to-indigo-500/25 border-2 border-violet-500/50 shadow-lg shadow-violet-500/10"
                        : "bg-muted/30 hover:bg-muted/50 border-2 border-transparent hover:border-border"
                    }`}
                    onClick={() => setFormData({ ...formData, type: "flow" })}
                    data-testid="card-type-flow"
                  >
                    <div className="flex items-start gap-3">
                      <div className={`h-10 w-10 rounded-xl flex items-center justify-center flex-shrink-0 transition-colors ${
                        formData.type === "flow"
                          ? "bg-violet-500/20 text-violet-600 dark:text-violet-400"
                          : "bg-muted text-muted-foreground"
                      }`}>
                        <GitBranch className="h-5 w-5" />
                      </div>
                      <div className="flex-1 min-w-0">
                        <div className="flex items-center gap-2 mb-1">
                          <h4 className={`font-semibold ${formData.type === "flow" ? "text-violet-700 dark:text-violet-300" : ""}`}>{t("agents.create.flowAgent")}</h4>
                          {formData.type === "flow" && (
                            <div className="h-2 w-2 rounded-full bg-violet-500 animate-pulse" />
                          )}
                        </div>
                        <p className="text-xs text-muted-foreground leading-relaxed">
                          {t("agents.create.flowDescription")}
                        </p>
                      </div>
                    </div>
                  </div>
                </div>
              </div>

              {/* Agent Name - Common for both types */}
              <div className="space-y-2">
                <Label htmlFor="agent-name">
                  {t("agents.create.nameRequired")} <span className="text-destructive">*</span>
                </Label>
                <Input
                  id="agent-name"
                  placeholder={formData.type === "incoming" ? t("agents.create.incomingPlaceholder") : t("agents.create.flowPlaceholder")}
                  value={formData.name}
                  onChange={(e) => setFormData({ ...formData, name: e.target.value })}
                  data-testid="input-agent-name"
                />
              </div>

              {/* Flow Agent Specific Fields - conversation flow + max duration */}
              {formData.type === "flow" && (
                <div className="space-y-4 border-t pt-4">
                  <div className="space-y-2">
                    <div className="flex items-center">
                      <Label htmlFor="flow-select">
                        {t("agents.create.conversationFlowRequired")} <span className="text-destructive">*</span>
                      </Label>
                      <InfoTooltip content={t("agents.create.conversationFlowTooltip")} />
                    </div>
                    <Select
                      value={formData.flowId}
                      onValueChange={(value) => setFormData({ ...formData, flowId: value })}
                    >
                      <SelectTrigger id="flow-select" data-testid="select-flow">
                        <SelectValue placeholder={t("agents.create.selectFlow")} />
                      </SelectTrigger>
                      <SelectContent>
                        {flows.length === 0 ? (
                          <SelectItem value="no-flows-available" disabled>{t("agents.create.noFlowsAvailable")}</SelectItem>
                        ) : (
                          flows.map((flow) => (
                            <SelectItem key={flow.id} value={flow.id}>
                              {flow.name}
                            </SelectItem>
                          ))
                        )}
                      </SelectContent>
                    </Select>
                    {flows.length === 0 && (
                      <p className="text-xs text-muted-foreground">
                        {t("agents.create.createFlowFirst")}
                      </p>
                    )}
                  </div>

                  <div className="space-y-2">
                    <div className="flex items-center justify-between">
                      <div className="flex items-center">
                        <Label>{t("agents.create.maxConversationDuration")}</Label>
                        <InfoTooltip content={t("agents.create.maxDurationTooltip")} />
                      </div>
                      <span className="text-sm text-muted-foreground">{Math.round(formData.maxDurationSeconds / 60)} min</span>
                    </div>
                    <Slider
                      min={60}
                      max={1800}
                      step={60}
                      value={[formData.maxDurationSeconds]}
                      onValueChange={(value) => setFormData({ ...formData, maxDurationSeconds: value[0] })}
                      data-testid="slider-max-duration"
                    />
                    <div className="flex items-center justify-between text-xs text-muted-foreground">
                      <span>1 min</span>
                      <span>30 min</span>
                    </div>
                  </div>
                </div>
              )}
            </div>
          )}

          {/* Step 1: Telephony */}
          {wizardStepIndex === 1 && (
            <div className="space-y-6">
              <div>
                <h3 className="text-base font-semibold">Telephony</h3>
                <p className="text-sm text-muted-foreground">Choose which telephony + AI engine powers this agent's calls.</p>
              </div>
              <EngineSection value={formData} onChange={patchForm} opts={callOptions} />
            </div>
          )}

          {/* Step 2: Voice */}
          {wizardStepIndex === 2 && (
            <div className="space-y-6">
              <div>
                <h3 className="text-base font-semibold">Voice</h3>
                <p className="text-sm text-muted-foreground">Pick and preview the voice your agent will speak with.</p>
              </div>

              <VoiceSection
                value={formData}
                onChange={patchForm}
                opts={callOptions}
                agentType={formData.type}
                languageVoices={editingAgent ? { agentId: editingAgent.id, initial: editingAgent.languageVoices ?? [] } : undefined}
              />
            </div>
          )}

          {/* Step 3: Language & AI */}
          {wizardStepIndex === 3 && (
            <div className="space-y-6">
              <div>
                <h3 className="text-base font-semibold">{t("agents.create.aiModelBehavior")}</h3>
                <p className="text-sm text-muted-foreground">Set the spoken language, LLM model, and response creativity.</p>
              </div>

              <LanguageModelSection value={formData} onChange={patchForm} opts={callOptions} />
            </div>
          )}

          {/* Step 4: Prompt */}
          {wizardStepIndex === 4 && (
            <div className="space-y-6">
              <div>
                <h3 className="text-base font-semibold">{t("agents.create.systemPrompt")}</h3>
                <p className="text-sm text-muted-foreground">Write the instructions and opening line your agent will use.</p>
              </div>

              <PromptTemplatesLibrary
                mode="select"
                onSelectTemplate={(template) => {
                  setFormData({
                    ...formData,
                    systemPrompt: template.systemPrompt,
                    firstMessage: template.firstMessage || formData.firstMessage,
                    voiceTone: template.suggestedVoiceTone || formData.voiceTone,
                    personality: template.suggestedPersonality || formData.personality,
                  });
                }}
              />

              <div className="space-y-2">
                <div className="flex items-center">
                  <Label htmlFor="system-prompt">
                    {t("agents.create.systemPromptRequired")} <span className="text-destructive">*</span>
                  </Label>
                  <InfoTooltip content={t("agents.create.systemPromptTooltipFull")} />
                </div>
                <Textarea
                  id="system-prompt"
                  placeholder={t("agents.create.systemPromptPlaceholder")}
                  value={formData.systemPrompt}
                  onChange={(e) => setFormData({ ...formData, systemPrompt: e.target.value })}
                  rows={10}
                  className="font-mono text-sm"
                  data-testid="input-system-prompt"
                />
                <p className="text-xs text-muted-foreground">
                  {t("agents.create.systemPromptTip")}
                </p>
              </div>

              <FirstMessageField value={formData} onChange={patchForm} />
            </div>
          )}

          {/* Step 5: Knowledge */}
          {wizardStepIndex === 5 && (
            <div className="space-y-6">
              <div>
                <h3 className="text-base font-semibold">{t("agents.create.knowledgeBase")}</h3>
                <p className="text-sm text-muted-foreground">Attach knowledge base documents this agent can reference.</p>
              </div>
              <div className="space-y-2">
                <div className="flex items-center">
                  <Label>{t("agents.create.knowledgeBase")}</Label>
                  <InfoTooltip content={t("agents.create.knowledgeBaseTooltipFull")} />
                </div>
                <div className="border rounded-md p-4 max-h-72 overflow-y-auto space-y-2">
                  {knowledgeBase.length === 0 ? (
                    <p className="text-sm text-muted-foreground" data-testid="text-no-knowledge-base">{t("agents.create.noKnowledgeItems")}</p>
                  ) : (
                    knowledgeBase.map((kb) => (
                      <label
                        key={kb.id}
                        className="flex items-center gap-2 cursor-pointer hover-elevate rounded-md p-2"
                        data-testid={`label-kb-${kb.id}`}
                      >
                        <Checkbox
                          checked={formData.knowledgeBaseIds.includes(kb.id)}
                          onCheckedChange={(checked) => {
                            if (checked) {
                              setFormData({
                                ...formData,
                                knowledgeBaseIds: [...formData.knowledgeBaseIds, kb.id],
                              });
                            } else {
                              setFormData({
                                ...formData,
                                knowledgeBaseIds: formData.knowledgeBaseIds.filter(id => id !== kb.id),
                              });
                            }
                          }}
                          data-testid={`checkbox-kb-${kb.id}`}
                        />
                        <span className="text-sm">{kb.title}</span>
                      </label>
                    ))
                  )}
                </div>
                <p className="text-xs text-muted-foreground">
                  {t("agents.create.selectKnowledgeHint")}
                </p>
              </div>
            </div>
          )}

          {/* Step 6: Actions */}
          {wizardStepIndex === 6 && (
            <div className="space-y-6">
              <div>
                <h3 className="text-base font-semibold">{t("agents.create.systemTools")}</h3>
                <p className="text-sm text-muted-foreground">Configure what this agent can do during a call.</p>
              </div>

              {formData.type === "flow" && showFineTuning && (
                <label className="flex items-center gap-3 cursor-pointer" data-testid="label-flow-enable-language-detection">
                  <Checkbox
                    checked={formData.detectLanguageEnabled}
                    onCheckedChange={(checked) => setFormData({ ...formData, detectLanguageEnabled: checked as boolean })}
                    data-testid="checkbox-flow-enable-language-detection"
                  />
                  <div className="flex-1">
                    <div className="flex items-center gap-1">
                      <span className="text-sm font-medium">{t("agents.create.enableLanguageDetection")}</span>
                    </div>
                    <p className="text-xs text-muted-foreground">
                      {t("agents.create.languageDetectionDescription")}
                    </p>
                  </div>
                </label>
              )}

              {formData.type === "incoming" && <CallActionsSection value={formData} onChange={patchForm} opts={callOptions} />}

              {formData.type === "flow" && !showFineTuning && (
                <p className="text-sm text-muted-foreground">No additional actions are available for this voice engine.</p>
              )}
            </div>
          )}

          {/* Step 7: Review */}
          {wizardStepIndex === 7 && (
            <div className="space-y-6">
              <div className="text-center">
                <div className="inline-flex items-center justify-center w-12 h-12 rounded-full bg-emerald-500/20 mb-3">
                  <CheckCircle2 className="h-6 w-6 text-emerald-500" />
                </div>
                <h3 className="text-lg font-semibold">Review Your Agent</h3>
                <p className="text-sm text-muted-foreground">Confirm the configuration before saving.</p>
              </div>

              <div className="rounded-lg border divide-y">
                <div className="grid grid-cols-2 gap-4 p-4">
                  <div>
                    <Label className="text-xs text-muted-foreground">{t("agents.create.typeRequired")}</Label>
                    <p className="font-medium">{formData.type === "incoming" ? t("agents.type.incoming") : t("agents.type.flow")}</p>
                  </div>
                  <div>
                    <Label className="text-xs text-muted-foreground">{t("agents.create.nameRequired")}</Label>
                    <p className="font-medium" data-testid="text-review-name">{formData.name || "—"}</p>
                  </div>
                  {formData.type === "flow" && (
                    <div>
                      <Label className="text-xs text-muted-foreground">{t("agents.create.conversationFlowRequired")}</Label>
                      <p className="font-medium">{flows.find(f => f.id === formData.flowId)?.name || "—"}</p>
                    </div>
                  )}
                  <div>
                    <Label className="text-xs text-muted-foreground">Telephony</Label>
                    <p className="font-medium">
                      {formData.telephonyProvider === "plivo" ? "OpenAI + Plivo"
                        : formData.telephonyProvider === "twilio_openai" ? "OpenAI + Twilio"
                        : formData.telephonyProvider === "elevenlabs-sip" ? "ElevenLabs SIP"
                        : formData.telephonyProvider === "openai-sip" ? "OpenAI SIP"
                        : "ElevenLabs + Twilio"}
                    </p>
                  </div>
                </div>
                <div className="grid grid-cols-2 gap-4 p-4">
                  <div>
                    <Label className="text-xs text-muted-foreground">{t("agents.create.voiceRequired")}</Label>
                    <p className="font-medium" data-testid="text-review-voice">
                      {isOpenAIEngine
                        ? openaiVoices.find(v => v.value === formData.openaiVoice)?.label || formData.openaiVoice
                        : getVoiceName(formData.elevenLabsVoiceId) || formData.elevenLabsVoiceId || t("agents.voiceNotSet")}
                    </p>
                  </div>
                  <div>
                    <Label className="text-xs text-muted-foreground">{t("agents.create.languageRequired")}</Label>
                    <p className="font-medium">{t(`agents.languages.${formData.language}`, { defaultValue: getLanguageLabel(formData.language) })}</p>
                  </div>
                  <div>
                    <Label className="text-xs text-muted-foreground">{isOpenAIEngine ? "OpenAI Model" : t("agents.create.llmModelRequired")}</Label>
                    <p className="font-medium">{availableLLMModels.find(m => m.modelId === formData.llmModel)?.name || openaiRealtimeModels.find(m => m.modelId === formData.llmModel)?.name || formData.llmModel}</p>
                  </div>
                  <div>
                    <Label className="text-xs text-muted-foreground">{t("agents.create.temperature")}</Label>
                    <p className="font-medium">{formData.temperature.toFixed(1)}</p>
                  </div>
                </div>
                <div className="p-4 space-y-3">
                  <div>
                    <Label className="text-xs text-muted-foreground">{t("agents.create.systemPromptRequired")}</Label>
                    <p className="text-sm mt-1 line-clamp-3" data-testid="text-review-prompt">{formData.systemPrompt || "—"}</p>
                  </div>
                  {formData.firstMessage && (
                    <div>
                      <Label className="text-xs text-muted-foreground">{t("agents.create.firstMessage")}</Label>
                      <p className="text-sm mt-1">{formData.firstMessage}</p>
                    </div>
                  )}
                  {formData.knowledgeBaseIds.length > 0 && (
                    <div>
                      <Label className="text-xs text-muted-foreground">{t("agents.create.knowledgeBase")}</Label>
                      <p className="text-sm mt-1">{formData.knowledgeBaseIds.length} document(s) attached</p>
                    </div>
                  )}
                  {formData.type === "incoming" && (
                    <div className="flex flex-wrap gap-1.5 pt-1">
                      {formData.transferEnabled && <Badge variant="secondary">Call Transfer</Badge>}
                      {formData.detectLanguageEnabled && <Badge variant="secondary">Language Detection</Badge>}
                      {formData.endConversationEnabled && <Badge variant="secondary">End Conversation</Badge>}
                      {formData.appointmentBookingEnabled && <Badge variant="secondary">Appointment Booking</Badge>}
                      {formData.messagingEmailEnabled && <Badge variant="secondary">Email Sending</Badge>}
                      {formData.messagingWhatsappEnabled && <Badge variant="secondary">WhatsApp Sending</Badge>}
                    </div>
                  )}
                </div>
              </div>
            </div>
          )}

          </div>
        </Card>

        {/* Wizard Footer Navigation */}
        <div className="flex items-center justify-between">
          <Button
            variant="outline"
            onClick={goWizardBack}
            disabled={wizardStepIndex === 0}
            data-testid="button-wizard-back"
          >
            <ChevronLeft className="h-4 w-4 mr-2" />
            {t("common.back", "Back")}
          </Button>

          {wizardStepIndex === WIZARD_STEPS.length - 1 ? (
            <Button
              onClick={editingAgent ? handleUpdate : handleCreate}
              disabled={createMutation.isPending || updateMutation.isPending}
              className="min-w-[160px]"
              data-testid="button-save-agent"
            >
              {(createMutation.isPending || updateMutation.isPending) && (
                <Loader2 className="h-4 w-4 mr-2 animate-spin" />
              )}
              {createMutation.isPending || updateMutation.isPending
                ? t("common.saving")
                : editingAgent
                ? t("agents.create.updateAgent")
                : t("agents.create.createAgent")}
            </Button>
          ) : (
            <Button
              onClick={goWizardNext}
              data-testid="button-wizard-next"
            >
              {t("common.next", "Continue")}
              <ChevronRight className="h-4 w-4 ml-2" />
            </Button>
          )}
        </div>
      </div>
      )}

      <AlertDialog open={!!deletingAgent} onOpenChange={() => setDeletingAgent(null)}>
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle>{t("agents.delete.title")}</AlertDialogTitle>
            <AlertDialogDescription>
              {t("agents.delete.description", { name: deletingAgent?.name })}
            </AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel>{t("common.cancel")}</AlertDialogCancel>
            <AlertDialogAction
              onClick={() => deletingAgent && deleteMutation.mutate(deletingAgent.id)}
              disabled={deleteMutation.isPending}
              className="bg-destructive text-destructive-foreground hover:bg-destructive/90"
            >
              {t("common.delete")}
            </AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>

      <Dialog open={knowledgeUploadOpen} onOpenChange={setKnowledgeUploadOpen}>
        <DialogContent>
          <DialogHeader>
            <DialogTitle>{t("agents.knowledge.uploadTitle")}</DialogTitle>
            <DialogDescription>
              {t("agents.knowledge.uploadDescription")}
            </DialogDescription>
          </DialogHeader>
          <div className="space-y-4 py-4">
            <div className="space-y-2">
              <Label htmlFor="knowledge-title">{t("agents.knowledge.titleLabel")} *</Label>
              <Input
                id="knowledge-title"
                placeholder={t("agents.knowledge.titlePlaceholder")}
                value={knowledgeData.title}
                onChange={(e) => setKnowledgeData({ ...knowledgeData, title: e.target.value })}
                data-testid="input-knowledge-title"
              />
            </div>
            <div className="space-y-2">
              <Label htmlFor="knowledge-content">{t("agents.knowledge.contentLabel")} *</Label>
              <Textarea
                id="knowledge-content"
                placeholder={t("agents.knowledge.contentPlaceholder")}
                rows={10}
                value={knowledgeData.content}
                onChange={(e) => setKnowledgeData({ ...knowledgeData, content: e.target.value })}
                data-testid="input-knowledge-content"
              />
            </div>
          </div>
          <div className="flex justify-end gap-2">
            <Button variant="outline" onClick={() => setKnowledgeUploadOpen(false)}>
              {t("common.cancel")}
            </Button>
            <Button
              onClick={() => uploadKnowledgeMutation.mutate()}
              disabled={!knowledgeData.title || !knowledgeData.content || uploadKnowledgeMutation.isPending}
              data-testid="button-upload-knowledge-submit"
            >
              {uploadKnowledgeMutation.isPending ? t("agents.knowledge.uploading") : t("agents.knowledge.uploadButton")}
            </Button>
          </div>
        </DialogContent>
      </Dialog>

      {/* Guided Agent Creation Wizard */}
      <AgentCreationWizard
        open={wizardOpen}
        onOpenChange={setWizardOpen}
        onSuccess={() => {
          invalidateAgentsAndNumbers();
        }}
      />
      </TabsContent>
      </Tabs>
    </div>
  );
}
