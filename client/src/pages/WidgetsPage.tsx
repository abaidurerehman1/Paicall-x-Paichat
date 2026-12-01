import { useState, useRef, useEffect } from "react";
import { useQuery, useMutation } from "@tanstack/react-query";
import { useTranslation } from "react-i18next";
import { queryClient, apiRequest } from "@/lib/queryClient";
import { AuthStorage } from "@/lib/auth-storage";
import { useToast } from "@/hooks/use-toast";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Switch } from "@/components/ui/switch";
import { Badge } from "@/components/ui/badge";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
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
import { Separator } from "@/components/ui/separator";
import { ScrollArea } from "@/components/ui/scroll-area";
import { Progress } from "@/components/ui/progress";
import { Collapsible, CollapsibleContent, CollapsibleTrigger } from "@/components/ui/collapsible";
import { PageHeader } from "@/components/layout/PageHeader";
import { StatCard } from "@/components/layout/StatCard";
import { EmptyState } from "@/components/layout/EmptyState";
import { LoadingState } from "@/components/layout/LoadingState";
import {
  Plus,
  Globe,
  Copy, 
  Trash2, 
  Edit, 
  Phone, 
  Clock, 
  Code,
  RefreshCw,
  MoreVertical,
  X,
  Loader2,
  BarChart3,
  PhoneCall,
  Timer,
  MessageCircle,
  AlertCircle,
  Upload,
  ChevronDown,
  Mic,
  MicOff,
  PhoneOff,
  Play,
  Check,
  Info
} from "lucide-react";
import { Tooltip, TooltipContent, TooltipTrigger } from "@/components/ui/tooltip";
import { 
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";
import type { WebsiteWidget, Agent } from "@shared/schema";

const TIMEZONE_OPTIONS = [
  { value: "America/New_York", label: "Eastern Time (ET)" },
  { value: "America/Chicago", label: "Central Time (CT)" },
  { value: "America/Denver", label: "Mountain Time (MT)" },
  { value: "America/Los_Angeles", label: "Pacific Time (PT)" },
  { value: "Europe/London", label: "London (GMT)" },
  { value: "Europe/Paris", label: "Paris (CET)" },
  { value: "Asia/Tokyo", label: "Tokyo (JST)" },
  { value: "Asia/Shanghai", label: "Shanghai (CST)" },
  { value: "Asia/Kolkata", label: "India (IST)" },
  { value: "Australia/Sydney", label: "Sydney (AEDT)" },
];

const DAY_OPTIONS = [
  { value: "monday", label: "Mon" },
  { value: "tuesday", label: "Tue" },
  { value: "wednesday", label: "Wed" },
  { value: "thursday", label: "Thu" },
  { value: "friday", label: "Fri" },
  { value: "saturday", label: "Sat" },
  { value: "sunday", label: "Sun" },
];

const COLOR_PRESETS = [
  { key: "blue", name: "Blue", primary: "#3B82F6" },
  { key: "purple", name: "Purple", primary: "#8B5CF6" },
  { key: "green", name: "Green", primary: "#10B981" },
  { key: "red", name: "Red", primary: "#EF4444" },
  { key: "orange", name: "Orange", primary: "#F97316" },
  { key: "pink", name: "Pink", primary: "#EC4899" },
  { key: "teal", name: "Teal", primary: "#14B8A6" },
  { key: "indigo", name: "Indigo", primary: "#6366F1" },
];

interface WidgetFormData {
  name: string;
  status: string;
  agentId: string | null;
  agentType: string;
  brandName: string;
  buttonLabel: string;
  primaryColor: string;
  backgroundColor: string;
  textColor: string;
  iconFile: File | null;
  iconPreview: string | null;
  requireTermsAcceptance: boolean;
  appointmentBookingEnabled: boolean;
  allowedDomains: string[];
  businessHoursEnabled: boolean;
  businessHoursStart: string;
  businessHoursEnd: string;
  businessDays: string[];
  businessTimezone: string;
  maxConcurrentCalls: number;
  maxCallDuration: number;
  cooldownMinutes: number;
}

const defaultFormData: WidgetFormData = {
  name: "",
  status: "active",
  agentId: null,
  agentType: "natural",
  brandName: "",
  buttonLabel: "VOICE CHAT",
  primaryColor: "#3B82F6",
  backgroundColor: "#FFFFFF",
  textColor: "#1F2937",
  iconFile: null,
  iconPreview: null,
  requireTermsAcceptance: false,
  appointmentBookingEnabled: false,
  allowedDomains: [],
  businessHoursEnabled: false,
  businessHoursStart: "09:00",
  businessHoursEnd: "17:00",
  businessDays: ["monday", "tuesday", "wednesday", "thursday", "friday"],
  businessTimezone: "America/New_York",
  maxConcurrentCalls: 5,
  maxCallDuration: 300,
  cooldownMinutes: 0,
};

interface WidgetStats {
  totalWidgets: number;
  totalCalls: number;
  totalMinutes: number;
  widgetStats: Array<{ id: string; name: string; calls: number; minutes: number; status: string }>;
}

interface WidgetLimits {
  currentCount: number;
  maxWidgets: number;
  remaining: number;
}

type CallState = "idle" | "terms" | "connecting" | "active" | "ended";

// Picks black or white text so it stays readable against an arbitrary user-chosen
// primaryColor (the color picker allows any hex, including near-white) — mirrors
// client/public/widget/embed.js's getReadableTextColor so the dashboard preview matches
// what the real embedded widget on a customer's site actually renders.
function getReadableTextColor(hex: string): string {
  const h = (hex || "").replace("#", "");
  const normalized = h.length === 3 ? h.split("").map((c) => c + c).join("") : h;
  if (normalized.length !== 6) return "#ffffff";
  const r = parseInt(normalized.substring(0, 2), 16) / 255;
  const g = parseInt(normalized.substring(2, 4), 16) / 255;
  const b = parseInt(normalized.substring(4, 6), 16) / 255;
  const lin = [r, g, b].map((c) => (c <= 0.03928 ? c / 12.92 : Math.pow((c + 0.055) / 1.055, 2.4)));
  const luminance = 0.2126 * lin[0] + 0.7152 * lin[1] + 0.0722 * lin[2];
  return luminance > 0.55 ? "#18181b" : "#ffffff";
}

function InteractiveWidgetPreview({ formData, appName }: { formData: WidgetFormData; appName: string }) {
  const { t } = useTranslation();
  const [callState, setCallState] = useState<CallState>("idle");
  const [timer, setTimer] = useState(0);
  const [isMuted, setIsMuted] = useState(false);
  const [termsAccepted, setTermsAccepted] = useState(false);
  const timerRef = useRef<NodeJS.Timeout | null>(null);
  const connectingTimeoutRef = useRef<NodeJS.Timeout | null>(null);
  const endCallTimeoutRef = useRef<NodeJS.Timeout | null>(null);

  useEffect(() => {
    if (callState === "active") {
      timerRef.current = setInterval(() => {
        setTimer(t => t + 1);
      }, 1000);
    } else {
      if (timerRef.current) {
        clearInterval(timerRef.current);
        timerRef.current = null;
      }
    }
    return () => {
      if (timerRef.current) clearInterval(timerRef.current);
    };
  }, [callState]);

  useEffect(() => {
    return () => {
      if (connectingTimeoutRef.current) clearTimeout(connectingTimeoutRef.current);
      if (endCallTimeoutRef.current) clearTimeout(endCallTimeoutRef.current);
    };
  }, []);

  const formatTime = (seconds: number) => {
    const m = Math.floor(seconds / 60);
    const s = seconds % 60;
    return `${m.toString().padStart(2, "0")}:${s.toString().padStart(2, "0")}`;
  };

  const handleCallClick = () => {
    if (callState === "idle") {
      if (formData.requireTermsAcceptance) {
        setCallState("terms");
        setTermsAccepted(false);
      } else {
        startConnecting();
      }
    }
  };

  const startConnecting = () => {
    setCallState("connecting");
    connectingTimeoutRef.current = setTimeout(() => {
      setCallState("active");
      setTimer(0);
    }, 2000);
  };

  const handleAcceptTerms = () => {
    if (termsAccepted) {
      startConnecting();
    }
  };

  const handleEndCall = () => {
    setCallState("ended");
    endCallTimeoutRef.current = setTimeout(() => {
      setCallState("idle");
      setTimer(0);
      setIsMuted(false);
    }, 1500);
  };

  const resetPreview = () => {
    setCallState("idle");
    setTimer(0);
    setIsMuted(false);
    setTermsAccepted(false);
  };

  return (
    <div className="relative h-full min-h-[480px] rounded-xl overflow-hidden border border-border/50 bg-muted/30">
      <div className="h-8 bg-muted flex items-center px-3 gap-2 border-b border-border/50">
        <div className="flex gap-1.5">
          <div className="w-3 h-3 rounded-full bg-red-400" />
          <div className="w-3 h-3 rounded-full bg-yellow-400" />
          <div className="w-3 h-3 rounded-full bg-green-400" />
        </div>
        <div className="flex-1 flex justify-center">
          <div className="bg-background/80 rounded-md px-4 py-1 text-[10px] text-muted-foreground flex items-center gap-2 max-w-[200px]">
            <Globe className="h-3 w-3" />
            <span className="truncate">example.com</span>
          </div>
        </div>
        <div className="w-16" />
      </div>

      <div className="relative h-[calc(100%-32px)]">
        <div className="absolute inset-0 bg-gradient-to-br from-slate-100 via-slate-50 to-blue-50 dark:from-slate-900 dark:via-slate-800 dark:to-slate-900">
          <div className="absolute inset-0 opacity-[0.03]" style={{ 
            backgroundImage: 'url("data:image/svg+xml,%3Csvg width=\'60\' height=\'60\' viewBox=\'0 0 60 60\' xmlns=\'http://www.w3.org/2000/svg\'%3E%3Cg fill=\'none\' fill-rule=\'evenodd\'%3E%3Cg fill=\'%23000000\' fill-opacity=\'1\'%3E%3Cpath d=\'M36 34v-4h-2v4h-4v2h4v4h2v-4h4v-2h-4zm0-30V0h-2v4h-4v2h4v4h2V6h4V4h-4zM6 34v-4H4v4H0v2h4v4h2v-4h4v-2H6zM6 4V0H4v4H0v2h4v4h2V6h4V4H6z\'/%3E%3C/g%3E%3C/g%3E%3C/svg%3E")'
          }} />
          
          <div className="p-6 space-y-4">
            <div className="h-4 bg-foreground/10 rounded w-3/4" />
            <div className="h-3 bg-foreground/5 rounded w-full" />
            <div className="h-3 bg-foreground/5 rounded w-5/6" />
            <div className="h-3 bg-foreground/5 rounded w-2/3" />
            <div className="grid grid-cols-3 gap-3 mt-6">
              <div className="h-16 bg-foreground/5 rounded-lg" />
              <div className="h-16 bg-foreground/5 rounded-lg" />
              <div className="h-16 bg-foreground/5 rounded-lg" />
            </div>
          </div>
        </div>

        <div className="absolute bottom-4 right-4 left-4 flex justify-end">
          <div className="relative font-sans" style={{ fontFamily: '-apple-system, BlinkMacSystemFont, "Segoe UI", Roboto, sans-serif' }}>
            <div 
              className="rounded-2xl p-4 min-w-[300px] max-w-[340px] transition-all duration-300"
              style={{ 
                backgroundColor: formData.backgroundColor || "#FFFFFF",
                boxShadow: "0 10px 40px -10px rgba(0,0,0,0.2), 0 0 0 1px rgba(0,0,0,0.05)"
              }}
            >
              {callState === "terms" ? (
                <div className="space-y-4">
                  <div className="text-center">
                    <div className="w-10 h-10 rounded-full mx-auto mb-2 flex items-center justify-center" style={{ backgroundColor: `${formData.primaryColor  }15` }}>
                      <AlertCircle className="h-5 w-5" style={{ color: formData.primaryColor }} />
                    </div>
                    <h4 className="font-semibold text-sm" style={{ color: formData.textColor }}>{t("widgets.preview.termsTitle")}</h4>
                    <p className="text-xs mt-1 opacity-60" style={{ color: formData.textColor }}>
                      {t("widgets.preview.termsSubtitle")}
                    </p>
                  </div>
                  <label className="flex items-start gap-3 cursor-pointer p-3 rounded-lg transition-colors hover:bg-black/5">
                    <input
                      type="checkbox"
                      checked={termsAccepted}
                      onChange={(e) => setTermsAccepted(e.target.checked)}
                      data-testid="checkbox-preview-terms"
                      className="mt-0.5 h-4 w-4 rounded"
                      style={{ accentColor: formData.primaryColor }}
                    />
                    <span className="text-xs leading-relaxed" style={{ color: formData.textColor }}>
                      {t("widgets.preview.termsAgreementPrefix")} <span className="underline" style={{ color: formData.primaryColor }}>{t("widgets.preview.termsAndConditions")}</span> {t("widgets.preview.termsAgreementMiddle")} <span className="underline" style={{ color: formData.primaryColor }}>{t("widgets.preview.privacyPolicy")}</span>
                    </span>
                  </label>
                  <div className="flex gap-2">
                    <button
                      onClick={() => setCallState("idle")}
                      data-testid="button-preview-terms-cancel"
                      className="flex-1 px-4 py-2.5 rounded-xl text-sm font-medium border transition-colors hover:bg-black/5"
                      style={{ borderColor: `${formData.textColor  }20`, color: formData.textColor }}
                    >
                      {t("common.cancel")}
                    </button>
                    <button
                      onClick={handleAcceptTerms}
                      disabled={!termsAccepted}
                      data-testid="button-preview-terms-accept"
                      className="flex-1 px-4 py-2.5 rounded-xl text-sm font-medium transition-all disabled:opacity-40"
                      style={{ backgroundColor: formData.primaryColor, color: getReadableTextColor(formData.primaryColor) }}
                    >
                      {t("widgets.preview.continue", "Continue")}
                    </button>
                  </div>
                </div>
              ) : callState === "active" || callState === "connecting" || callState === "ended" ? (
                <div className="space-y-4">
                  <div className="flex items-center gap-3">
                    <div className="relative flex-shrink-0">
                      <div 
                        className={`w-12 h-12 rounded-full flex items-center justify-center overflow-hidden ${callState === "active" ? "ring-2 ring-offset-2" : ""}`}
                        style={{ 
                          backgroundColor: `${formData.primaryColor  }15`,
                          ["--tw-ring-color" as string]: formData.primaryColor,
                          ["--tw-ring-offset-color" as string]: formData.backgroundColor
                        }}
                      >
                        {formData.iconPreview ? (
                          <img src={formData.iconPreview} alt="" className="w-full h-full object-cover" />
                        ) : (
                          <Phone className="h-5 w-5" style={{ color: formData.primaryColor }} />
                        )}
                      </div>
                    </div>
                    <div className="flex-1 min-w-0">
                      <div className="font-medium text-sm truncate" style={{ color: formData.textColor }}>
                        {formData.brandName || formData.name || t("widgets.preview.defaultAgentName")}
                      </div>
                      <div className="text-xl font-bold tabular-nums" style={{ color: formData.textColor }}>
                        {callState === "connecting" ? (
                          <span className="flex items-center gap-2">
                            <span className="inline-flex gap-0.5">
                              <span className="w-1.5 h-1.5 rounded-full animate-bounce" style={{ backgroundColor: formData.primaryColor, animationDelay: "0ms" }} />
                              <span className="w-1.5 h-1.5 rounded-full animate-bounce" style={{ backgroundColor: formData.primaryColor, animationDelay: "150ms" }} />
                              <span className="w-1.5 h-1.5 rounded-full animate-bounce" style={{ backgroundColor: formData.primaryColor, animationDelay: "300ms" }} />
                            </span>
                            <span className="text-sm font-normal opacity-70">{t("widgets.preview.connecting")}</span>
                          </span>
                        ) : callState === "ended" ? (
                          <span className="flex items-center gap-2 text-green-600">
                            <Check className="h-5 w-5" />
                            <span className="text-sm font-normal">{t("widgets.preview.callEnded")}</span>
                          </span>
                        ) : formatTime(timer)}
                      </div>
                    </div>
                  </div>

                  {callState === "active" && (
                    <div className="flex items-center justify-center gap-1 h-8 px-4">
                      {[1,2,3,4,5,6,7].map((i) => (
                        <div 
                          key={i} 
                          className="w-1 rounded-full transition-all"
                          style={{ 
                            backgroundColor: formData.primaryColor,
                            opacity: 0.6,
                            height: `${8 + Math.sin(Date.now() / 200 + i) * 12}px`,
                            animation: `pulse 0.8s ease-in-out infinite`,
                            animationDelay: `${i * 0.1}s`
                          }}
                        />
                      ))}
                    </div>
                  )}

                  {callState === "connecting" && (
                    <div className="flex justify-center py-2">
                      <div className="w-12 h-12 rounded-full border-2 border-t-transparent animate-spin" style={{ borderColor: formData.primaryColor, borderTopColor: "transparent" }} />
                    </div>
                  )}

                  {callState === "active" && (
                    <div className="flex justify-center gap-4 pt-2">
                      <button
                        onClick={() => setIsMuted(!isMuted)}
                        data-testid="button-preview-mute"
                        className={`w-12 h-12 rounded-full flex items-center justify-center transition-all shadow-sm ${
                          isMuted ? "bg-red-500 text-white scale-105" : "bg-muted text-muted-foreground hover:bg-muted/70"
                        }`}
                      >
                        {isMuted ? <MicOff className="h-5 w-5" /> : <Mic className="h-5 w-5" />}
                      </button>
                      <button
                        onClick={handleEndCall}
                        data-testid="button-preview-end"
                        className="w-12 h-12 rounded-full bg-red-500 text-white flex items-center justify-center hover:bg-red-600 transition-all shadow-sm hover:scale-105 active:scale-95"
                      >
                        <PhoneOff className="h-5 w-5" />
                      </button>
                    </div>
                  )}
                </div>
              ) : (
                <div className="flex items-center gap-3">
                  <div className="relative flex-shrink-0">
                    <div 
                      className="w-14 h-14 rounded-full flex items-center justify-center overflow-hidden transition-transform hover:scale-105"
                      style={{ 
                        backgroundColor: `${formData.primaryColor  }12`,
                        border: `2px solid ${formData.primaryColor}25`
                      }}
                    >
                      {formData.iconPreview ? (
                        <img src={formData.iconPreview} alt="" className="w-full h-full object-cover" />
                      ) : (
                        <Phone className="h-6 w-6" style={{ color: formData.primaryColor }} />
                      )}
                    </div>
                    <div
                      className="text-[10px] text-center mt-1.5 font-medium truncate max-w-[56px] leading-tight"
                      style={{ color: formData.textColor }}
                    >
                      {formData.brandName || formData.name || t("widgets.preview.defaultAgentNameShort")}
                    </div>
                  </div>

                  <button
                    onClick={handleCallClick}
                    data-testid="button-preview-call"
                    className="flex items-center gap-2.5 px-5 py-3 rounded-full text-foreground font-semibold transition-all hover:scale-[1.02] active:scale-[0.98] shadow-lg hover:shadow-xl"
                    style={{
                      background: "linear-gradient(135deg, #1a1a1a 0%, #2d2d2d 100%)",
                    }}
                  >
                    <Phone className="h-4 w-4" />
                    <span className="text-sm tracking-wide">{formData.buttonLabel || t("widgets.dialog.branding.buttonLabelPlaceholder")}</span>
                  </button>
                  
                  <div 
                    data-testid="button-preview-language"
                    className="flex items-center gap-1.5 px-3 py-2 rounded-full border cursor-pointer transition-colors hover:bg-black/5"
                    style={{ borderColor: `${formData.textColor  }15` }}
                  >
                    <span className="text-base">&#127482;&#127480;</span>
                    <ChevronDown className="h-3.5 w-3.5 opacity-50" style={{ color: formData.textColor }} />
                  </div>
                </div>
              )}
            </div>
            
            <div className="text-center mt-2.5 text-[11px] text-foreground/40">
              {t("widgets.preview.poweredBy")} <span className="font-medium" style={{ color: formData.primaryColor }}>{appName}</span>
            </div>
          </div>
        </div>
      </div>

      <div className="absolute top-11 left-3 z-10">
        <div className="flex items-center gap-2 bg-background/90 backdrop-blur-sm rounded-lg px-3 py-1.5 shadow-sm border border-border/50">
          <div className="flex items-center gap-1.5">
            <div className="w-2 h-2 rounded-full bg-success animate-pulse" />
            <span className="text-[10px] font-medium text-foreground/70">{t("widgets.preview.interactiveDemo")}</span>
          </div>
          {callState !== "idle" && (
            <>
              <div className="w-px h-3 bg-border" />
              <button
                onClick={resetPreview}
                data-testid="button-preview-reset"
                className="text-[10px] font-medium text-primary hover:underline"
              >
                {t("widgets.preview.reset")}
              </button>
            </>
          )}
        </div>
      </div>

      <div className="absolute bottom-0 left-0 right-0 bg-gradient-to-t from-background/80 to-transparent p-3 pt-6">
        <p className="text-center text-[10px] text-muted-foreground">
          {t("widgets.preview.clickToPreview")}
        </p>
      </div>
    </div>
  );
}

export default function WidgetsPage() {
  const { t } = useTranslation();
  const { toast } = useToast();
  const [mainTab, setMainTab] = useState("widgets");
  const [isCreateOpen, setIsCreateOpen] = useState(false);
  const [editingWidget, setEditingWidget] = useState<WebsiteWidget | null>(null);
  const [deletingWidget, setDeletingWidget] = useState<WebsiteWidget | null>(null);
  const [regeneratingWidget, setRegeneratingWidget] = useState<WebsiteWidget | null>(null);
  const [formData, setFormData] = useState<WidgetFormData>(defaultFormData);
  const [domainInput, setDomainInput] = useState("");
  const [activeTab, setActiveTab] = useState("general");
  const [embedCodeWidget, setEmbedCodeWidget] = useState<WebsiteWidget | null>(null);
  const [embedCode, setEmbedCode] = useState("");
  const [advancedOpen, setAdvancedOpen] = useState(false);
  const fileInputRef = useRef<HTMLInputElement>(null);

  const { data: widgets = [], isLoading } = useQuery<WebsiteWidget[]>({
    queryKey: ["/api/widgets"],
  });

  const { data: agents = [] } = useQuery<Agent[]>({
    queryKey: ["/api/agents"],
    refetchOnMount: "always",
  });

  const { data: stats } = useQuery<WidgetStats>({
    queryKey: ["/api/widgets-stats"],
  });

  const { data: limits } = useQuery<WidgetLimits>({
    queryKey: ["/api/widgets-limits"],
  });

  const { data: branding } = useQuery<{ app_name: string }>({
    queryKey: ["/api/branding"],
  });
  const appName = branding?.app_name || "";

  const createMutation = useMutation({
    mutationFn: async (data: WidgetFormData) => {
      const formDataToSend = new FormData();
      formDataToSend.append("name", data.name);
      formDataToSend.append("status", data.status);
      formDataToSend.append("agentId", data.agentId || "");
      formDataToSend.append("agentType", data.agentType);
      formDataToSend.append("brandName", data.brandName);
      formDataToSend.append("buttonLabel", data.buttonLabel);
      formDataToSend.append("primaryColor", data.primaryColor);
      formDataToSend.append("backgroundColor", data.backgroundColor);
      formDataToSend.append("textColor", data.textColor);
      formDataToSend.append("requireTermsAcceptance", String(data.requireTermsAcceptance));
      formDataToSend.append("appointmentBookingEnabled", String(data.appointmentBookingEnabled));
      formDataToSend.append("allowedDomains", JSON.stringify(data.allowedDomains));
      formDataToSend.append("businessHoursEnabled", String(data.businessHoursEnabled));
      formDataToSend.append("businessHoursStart", data.businessHoursStart);
      formDataToSend.append("businessHoursEnd", data.businessHoursEnd);
      formDataToSend.append("businessDays", JSON.stringify(data.businessDays));
      formDataToSend.append("businessTimezone", data.businessTimezone);
      formDataToSend.append("maxConcurrentCalls", String(data.maxConcurrentCalls));
      formDataToSend.append("maxCallDuration", String(data.maxCallDuration));
      formDataToSend.append("cooldownMinutes", String(data.cooldownMinutes));
      
      if (data.iconFile) {
        formDataToSend.append("icon", data.iconFile);
      }

      const response = await fetch("/api/widgets", {
        method: "POST",
        headers: {
          "Authorization": AuthStorage.getAuthHeader() || "",
        },
        body: formDataToSend,
        credentials: "include",
      });
      if (!response.ok) {
        let message = t("widgets.toast.createFailed");
        try {
          const err = await response.json();
          message = err.message || message;
        } catch {
          // response wasn't JSON (e.g. proxy error page) - use the generic message
        }
        throw new Error(message);
      }
      return response.json();
    },
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ["/api/widgets"] });
      queryClient.invalidateQueries({ queryKey: ["/api/widgets-stats"] });
      queryClient.invalidateQueries({ queryKey: ["/api/widgets-limits"] });
      setIsCreateOpen(false);
      resetForm();
      toast({ title: t("widgets.toast.createdTitle"), description: t("widgets.toast.createdDescription") });
    },
    onError: (error: any) => {
      const message = error?.message || t("widgets.toast.createFailed");
      toast({ title: t("widgets.toast.errorTitle"), description: message, variant: "destructive" });
    },
  });

  const updateMutation = useMutation({
    mutationFn: async ({ id, data }: { id: string; data: WidgetFormData }) => {
      const formDataToSend = new FormData();
      formDataToSend.append("name", data.name);
      formDataToSend.append("status", data.status);
      formDataToSend.append("agentId", data.agentId || "");
      formDataToSend.append("agentType", data.agentType);
      formDataToSend.append("brandName", data.brandName);
      formDataToSend.append("buttonLabel", data.buttonLabel);
      formDataToSend.append("primaryColor", data.primaryColor);
      formDataToSend.append("backgroundColor", data.backgroundColor);
      formDataToSend.append("textColor", data.textColor);
      formDataToSend.append("requireTermsAcceptance", String(data.requireTermsAcceptance));
      formDataToSend.append("appointmentBookingEnabled", String(data.appointmentBookingEnabled));
      formDataToSend.append("allowedDomains", JSON.stringify(data.allowedDomains));
      formDataToSend.append("businessHoursEnabled", String(data.businessHoursEnabled));
      formDataToSend.append("businessHoursStart", data.businessHoursStart);
      formDataToSend.append("businessHoursEnd", data.businessHoursEnd);
      formDataToSend.append("businessDays", JSON.stringify(data.businessDays));
      formDataToSend.append("businessTimezone", data.businessTimezone);
      formDataToSend.append("maxConcurrentCalls", String(data.maxConcurrentCalls));
      formDataToSend.append("maxCallDuration", String(data.maxCallDuration));
      formDataToSend.append("cooldownMinutes", String(data.cooldownMinutes));
      
      if (data.iconFile) {
        formDataToSend.append("icon", data.iconFile);
      }

      const response = await fetch(`/api/widgets/${id}`, {
        method: "PATCH",
        headers: {
          "Authorization": AuthStorage.getAuthHeader() || "",
        },
        body: formDataToSend,
        credentials: "include",
      });
      if (!response.ok) {
        let message = t("widgets.toast.updateFailed");
        try {
          const err = await response.json();
          message = err.message || message;
        } catch {
          // response wasn't JSON (e.g. proxy error page) - use the generic message
        }
        throw new Error(message);
      }
      return response.json();
    },
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ["/api/widgets"] });
      queryClient.invalidateQueries({ queryKey: ["/api/widgets-stats"] });
      setEditingWidget(null);
      resetForm();
      toast({ title: t("widgets.toast.updatedTitle"), description: t("widgets.toast.updatedDescription") });
    },
    onError: (error: any) => {
      toast({ title: t("widgets.toast.errorTitle"), description: error.message || t("widgets.toast.updateFailed"), variant: "destructive" });
    },
  });

  const deleteMutation = useMutation({
    mutationFn: (id: string) => apiRequest("DELETE", `/api/widgets/${id}`),
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ["/api/widgets"] });
      queryClient.invalidateQueries({ queryKey: ["/api/widgets-stats"] });
      queryClient.invalidateQueries({ queryKey: ["/api/widgets-limits"] });
      toast({ title: t("widgets.toast.deletedTitle"), description: t("widgets.toast.deletedDescription") });
      setDeletingWidget(null);
    },
    onError: (error: any) => {
      toast({ title: t("widgets.toast.errorTitle"), description: error.message || t("widgets.toast.deleteFailed"), variant: "destructive" });
    },
  });

  const regenerateTokenMutation = useMutation({
    mutationFn: (id: string) => apiRequest("POST", `/api/widgets/${id}/regenerate-token`),
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ["/api/widgets"] });
      toast({ title: t("widgets.toast.tokenRegeneratedTitle"), description: t("widgets.toast.tokenRegeneratedDescription") });
      setRegeneratingWidget(null);
    },
    onError: (error: any) => {
      toast({ title: t("widgets.toast.errorTitle"), description: error.message || t("widgets.toast.regenerateFailed"), variant: "destructive" });
    },
  });

  const resetForm = () => {
    setFormData(defaultFormData);
    setDomainInput("");
    setActiveTab("general");
    setAdvancedOpen(false);
  };

  const openEditModal = (widget: WebsiteWidget) => {
    setEditingWidget(widget);
    setFormData({
      name: widget.name,
      status: widget.status,
      agentId: widget.agentId,
      agentType: widget.agentType,
      brandName: widget.brandName || "",
      buttonLabel: (widget as any).buttonLabel || "VOICE CHAT",
      primaryColor: widget.primaryColor,
      backgroundColor: widget.backgroundColor,
      textColor: widget.textColor,
      iconFile: null,
      iconPreview: widget.iconUrl || (widget as any).iconPath || null,
      requireTermsAcceptance: (widget as any).requireTermsAcceptance || false,
      appointmentBookingEnabled: (widget as any).appointmentBookingEnabled || false,
      allowedDomains: widget.allowedDomains || [],
      businessHoursEnabled: widget.businessHoursEnabled,
      businessHoursStart: widget.businessHoursStart || "09:00",
      businessHoursEnd: widget.businessHoursEnd || "17:00",
      businessDays: widget.businessDays || ["monday", "tuesday", "wednesday", "thursday", "friday"],
      businessTimezone: widget.businessTimezone || "America/New_York",
      maxConcurrentCalls: widget.maxConcurrentCalls,
      maxCallDuration: widget.maxCallDuration,
      cooldownMinutes: (widget as any).cooldownMinutes || 0,
    });
    setActiveTab("general");
  };

  const handleSubmit = () => {
    if (!formData.name.trim()) {
      toast({ title: t("widgets.toast.errorTitle"), description: t("widgets.toast.nameRequired"), variant: "destructive" });
      return;
    }
    if (editingWidget) {
      updateMutation.mutate({ id: editingWidget.id, data: formData });
    } else {
      createMutation.mutate(formData);
    }
  };

  const addDomain = () => {
    const domain = domainInput.trim().toLowerCase();
    if (domain && !formData.allowedDomains.includes(domain)) {
      setFormData({ ...formData, allowedDomains: [...formData.allowedDomains, domain] });
      setDomainInput("");
    }
  };

  const removeDomain = (domain: string) => {
    setFormData({ ...formData, allowedDomains: formData.allowedDomains.filter(d => d !== domain) });
  };

  const toggleDay = (day: string) => {
    if (formData.businessDays.includes(day)) {
      setFormData({ ...formData, businessDays: formData.businessDays.filter(d => d !== day) });
    } else {
      setFormData({ ...formData, businessDays: [...formData.businessDays, day] });
    }
  };

  const handleIconUpload = (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (file) {
      if (!file.type.startsWith("image/")) {
        toast({ title: t("widgets.toast.errorTitle"), description: t("widgets.toast.invalidImageFile"), variant: "destructive" });
        return;
      }
      if (file.size > 2 * 1024 * 1024) {
        toast({ title: t("widgets.toast.errorTitle"), description: t("widgets.toast.imageTooLarge"), variant: "destructive" });
        return;
      }
      const reader = new FileReader();
      reader.onload = (event) => {
        setFormData({ 
          ...formData, 
          iconFile: file,
          iconPreview: event.target?.result as string 
        });
      };
      reader.readAsDataURL(file);
    }
  };

  const removeIcon = () => {
    setFormData({ ...formData, iconFile: null, iconPreview: null });
    if (fileInputRef.current) {
      fileInputRef.current.value = "";
    }
  };

  const fetchEmbedCode = async (widget: WebsiteWidget) => {
    try {
      const response = await apiRequest("GET", `/api/widgets/${widget.id}/embed-code`);
      const data = await response.json();
      if (data.embedCode) {
        setEmbedCode(data.embedCode);
        setEmbedCodeWidget(widget);
      } else {
        toast({ title: t("widgets.toast.errorTitle"), description: t("widgets.toast.embedCodeGenerateFailed"), variant: "destructive" });
      }
    } catch (error) {
      toast({ title: t("widgets.toast.errorTitle"), description: t("widgets.toast.embedCodeFetchFailed"), variant: "destructive" });
    }
  };

  const copyToClipboard = (text: string) => {
    navigator.clipboard.writeText(text);
    toast({ title: t("widgets.toast.copiedTitle"), description: t("widgets.toast.copiedDescription") });
  };

  const isModalOpen = isCreateOpen || editingWidget !== null;
  const isSubmitting = createMutation.isPending || updateMutation.isPending;
  const isUnlimitedWidgets = limits?.maxWidgets === -1 || (limits?.maxWidgets ?? 0) >= 999;
  const canCreateWidget = limits ? (isUnlimitedWidgets || limits.remaining > 0) : true;

  return (
    <div className="flex flex-col h-full">
      <div className="p-4 md:p-6 border-b">
        <PageHeader
          className="mb-0"
          icon={Globe}
          title={
            <span className="flex items-center gap-2">
              <span data-testid="text-page-title">{t("widgets.pageTitle")}</span>
              <Tooltip>
                <TooltipTrigger asChild>
                  <Info className="h-4 w-4 text-muted-foreground cursor-help" data-testid="icon-widget-info" />
                </TooltipTrigger>
                <TooltipContent side="right" className="max-w-xs">
                  <p className="text-sm">
                    {t("widgets.pageInfoTooltip")}
                  </p>
                </TooltipContent>
              </Tooltip>
            </span>
          }
          description={t("widgets.description")}
          actions={
            <>
              {limits && (
                <div className="text-sm text-muted-foreground">
                  {t("widgets.widgetCount", { current: limits.currentCount, max: limits.maxWidgets === -1 || limits.maxWidgets >= 999 ? t("widgets.unlimited") : limits.maxWidgets })}
                </div>
              )}
              <Button
                onClick={() => { resetForm(); setIsCreateOpen(true); }}
                disabled={!canCreateWidget}
                data-testid="button-create-widget"
              >
                <Plus className="h-4 w-4 mr-2" />
                {t("widgets.createWidget")}
              </Button>
            </>
          }
        />
      </div>

      <Tabs value={mainTab} onValueChange={setMainTab} className="flex-1 flex flex-col">
        <div className="border-b px-4 md:px-6">
          <TabsList className="h-auto p-0 bg-transparent">
            <TabsTrigger 
              value="widgets" 
              className="rounded-none border-b-2 border-transparent data-[state=active]:border-primary data-[state=active]:bg-transparent"
            >
              <Globe className="h-4 w-4 mr-2" />
              {t("widgets.tabs.widgets")}
            </TabsTrigger>
            <TabsTrigger
              value="dashboard"
              className="rounded-none border-b-2 border-transparent data-[state=active]:border-primary data-[state=active]:bg-transparent"
            >
              <BarChart3 className="h-4 w-4 mr-2" />
              {t("widgets.tabs.analytics")}
            </TabsTrigger>
          </TabsList>
        </div>

        <TabsContent value="widgets" className="flex-1 overflow-auto p-4 md:p-6 mt-0">
          {!canCreateWidget && (
            <div className="mb-4 p-4 rounded-lg bg-warning/10 border border-warning/20 flex items-start gap-3">
              <AlertCircle className="h-5 w-5 text-warning shrink-0 mt-0.5" />
              <div>
                <p className="font-medium text-warning">{t("widgets.limitReached.title")}</p>
                <p className="text-sm text-warning/90">
                  {t("widgets.limitReached.description", { max: limits?.maxWidgets === -1 || (limits?.maxWidgets ?? 0) >= 999 ? t("widgets.unlimited") : limits?.maxWidgets })}
                </p>
              </div>
            </div>
          )}

          {isLoading ? (
            <LoadingState />
          ) : widgets.length === 0 ? (
            <EmptyState
              icon={Globe}
              title={t("widgets.empty.title")}
              description={t("widgets.empty.description")}
              action={
                <Button onClick={() => { resetForm(); setIsCreateOpen(true); }} disabled={!canCreateWidget} data-testid="button-create-first-widget">
                  <Plus className="h-4 w-4 mr-2" />
                  {t("widgets.createWidget")}
                </Button>
              }
            />
          ) : (
            <div className="grid gap-4 md:grid-cols-2 lg:grid-cols-3">
              {widgets.map((widget) => (
                <Card key={widget.id} className="relative" data-testid={`card-widget-${widget.id}`}>
                  <CardHeader className="pb-3">
                    <div className="flex items-start justify-between gap-2">
                      <div className="flex items-center gap-3 min-w-0">
                        <div 
                          className="h-10 w-10 rounded-lg flex items-center justify-center shrink-0 overflow-hidden"
                          style={{ backgroundColor: widget.primaryColor }}
                        >
                          {widget.iconUrl || (widget as any).iconPath ? (
                            <img src={widget.iconUrl || (widget as any).iconPath} alt="" className="h-full w-full object-cover" />
                          ) : (
                            <Phone className="h-5 w-5 text-foreground" />
                          )}
                        </div>
                        <div className="min-w-0">
                          <CardTitle className="text-base truncate">{widget.name}</CardTitle>
                          <CardDescription className="truncate">
                            {widget.brandName || t("widgets.card.noBrandName")}
                          </CardDescription>
                        </div>
                      </div>
                      <DropdownMenu>
                        <DropdownMenuTrigger asChild>
                          <Button variant="ghost" size="icon" className="shrink-0" data-testid={`button-widget-menu-${widget.id}`}>
                            <MoreVertical className="h-4 w-4" />
                          </Button>
                        </DropdownMenuTrigger>
                        <DropdownMenuContent align="end">
                          <DropdownMenuItem onClick={() => openEditModal(widget)} data-testid={`button-edit-widget-${widget.id}`}>
                            <Edit className="h-4 w-4 mr-2" />
                            {t("widgets.menu.edit")}
                          </DropdownMenuItem>
                          <DropdownMenuItem onClick={() => fetchEmbedCode(widget)} data-testid={`button-embed-code-${widget.id}`}>
                            <Code className="h-4 w-4 mr-2" />
                            {t("widgets.menu.getEmbedCode")}
                          </DropdownMenuItem>
                          <DropdownMenuItem
                            onClick={() => setRegeneratingWidget(widget)}
                            data-testid={`button-regenerate-token-${widget.id}`}
                          >
                            <RefreshCw className="h-4 w-4 mr-2" />
                            {t("widgets.menu.regenerateToken")}
                          </DropdownMenuItem>
                          <DropdownMenuSeparator />
                          <DropdownMenuItem
                            onClick={() => setDeletingWidget(widget)}
                            className="text-destructive"
                            data-testid={`button-delete-widget-${widget.id}`}
                          >
                            <Trash2 className="h-4 w-4 mr-2" />
                            {t("widgets.menu.delete")}
                          </DropdownMenuItem>
                        </DropdownMenuContent>
                      </DropdownMenu>
                    </div>
                  </CardHeader>
                  <CardContent>
                    <div className="flex items-center gap-2 mb-3">
                      <Badge variant={widget.status === "active" ? "default" : "secondary"}>
                        {widget.status}
                      </Badge>
                      {widget.businessHoursEnabled && (
                        <Badge variant="outline">
                          <Clock className="h-3 w-3 mr-1" />
                          {t("widgets.card.hoursBadge")}
                        </Badge>
                      )}
                      {(widget as any).requireTermsAcceptance && (
                        <Badge variant="outline">{t("widgets.card.termsBadge")}</Badge>
                      )}
                    </div>
                    <div className="grid grid-cols-2 gap-2 text-sm text-muted-foreground">
                      <div>
                        <span className="font-medium">{widget.totalCalls}</span> {t("widgets.card.calls")}
                      </div>
                      <div>
                        <span className="font-medium">{widget.totalMinutes}</span> {t("widgets.card.minutes")}
                      </div>
                    </div>
                  </CardContent>
                </Card>
              ))}
            </div>
          )}
        </TabsContent>

        <TabsContent value="dashboard" className="flex-1 overflow-auto p-4 md:p-6 mt-0">
          <div className="grid gap-4 md:grid-cols-2 lg:grid-cols-4 mb-6">
            <StatCard
              label={t("widgets.stats.totalWidgets")}
              value={stats?.totalWidgets || 0}
              icon={Globe}
              accent="indigo"
              hint={
                limits ? (
                  <span className="block">
                    <Progress
                      value={
                        limits.maxWidgets === -1 || limits.maxWidgets >= 999 || limits.maxWidgets <= 0
                          ? 0
                          : Math.min(100, (limits.currentCount / limits.maxWidgets) * 100)
                      }
                      className="h-1"
                    />
                    <span className="mt-1 block">
                      {t("widgets.stats.remaining", { remaining: limits.remaining, max: limits.maxWidgets === -1 || limits.maxWidgets >= 999 ? t("widgets.unlimited") : limits.maxWidgets })}
                    </span>
                  </span>
                ) : undefined
              }
            />

            <StatCard
              label={t("widgets.stats.totalCalls")}
              value={stats?.totalCalls || 0}
              icon={PhoneCall}
              accent="emerald"
              hint={t("widgets.stats.allTimeCalls")}
            />

            <StatCard
              label={t("widgets.stats.totalMinutes")}
              value={stats?.totalMinutes || 0}
              icon={Timer}
              accent="blue"
              hint={t("widgets.stats.voiceConversationTime")}
            />

            <StatCard
              label={t("widgets.stats.activeWidgets")}
              value={stats?.widgetStats?.filter(w => w.status === "active").length || 0}
              icon={MessageCircle}
              accent="violet"
              hint={t("widgets.stats.readyToReceive")}
            />
          </div>

          {stats?.widgetStats && stats.widgetStats.length > 0 ? (
            <Card>
              <CardHeader>
                <CardTitle>{t("widgets.performance.title")}</CardTitle>
                <CardDescription>{t("widgets.performance.description")}</CardDescription>
              </CardHeader>
              <CardContent>
                <div className="space-y-4">
                  {stats.widgetStats.map((widget) => (
                    <div key={widget.id} className="flex items-center justify-between p-3 rounded-lg bg-muted/50">
                      <div className="flex items-center gap-3">
                        <div className="h-10 w-10 rounded-lg bg-primary/10 flex items-center justify-center">
                          <Globe className="h-5 w-5 text-primary" />
                        </div>
                        <div>
                          <p className="font-medium">{widget.name}</p>
                          <Badge variant={widget.status === "active" ? "default" : "secondary"} className="text-xs">
                            {widget.status}
                          </Badge>
                        </div>
                      </div>
                      <div className="flex items-center gap-6 text-sm">
                        <div className="text-center">
                          <p className="font-semibold">{widget.calls}</p>
                          <p className="text-muted-foreground text-xs">{t("widgets.card.calls")}</p>
                        </div>
                        <div className="text-center">
                          <p className="font-semibold">{widget.minutes}</p>
                          <p className="text-muted-foreground text-xs">{t("widgets.card.minutes")}</p>
                        </div>
                      </div>
                    </div>
                  ))}
                </div>
              </CardContent>
            </Card>
          ) : (
            <EmptyState
              icon={BarChart3}
              title={t("widgets.analyticsEmpty.title")}
              description={t("widgets.analyticsEmpty.description")}
            />
          )}
        </TabsContent>
      </Tabs>

      <Dialog open={isModalOpen} onOpenChange={(open) => {
        if (!open) {
          setIsCreateOpen(false);
          setEditingWidget(null);
          resetForm();
        }
      }}>
        <DialogContent className="max-w-6xl max-h-[90vh] overflow-hidden flex flex-col p-0 gap-0">
          <DialogHeader className="p-6 pb-4 border-b">
            <DialogTitle>{editingWidget ? t("widgets.dialog.editTitle") : t("widgets.dialog.createTitle")}</DialogTitle>
            <DialogDescription>
              {editingWidget ? t("widgets.dialog.editDescription") : t("widgets.dialog.createDescription")}
            </DialogDescription>
          </DialogHeader>

          <div className="flex-1 overflow-y-auto lg:overflow-hidden flex flex-col lg:flex-row">
            <div className="flex-1 min-w-0 lg:overflow-hidden flex flex-col p-6">
              <Tabs value={activeTab} onValueChange={setActiveTab} className="flex-1 overflow-hidden flex flex-col">
                <TabsList className="grid w-full grid-cols-3">
                  <TabsTrigger value="general">{t("widgets.dialog.tabs.general")}</TabsTrigger>
                  <TabsTrigger value="branding">{t("widgets.dialog.tabs.branding")}</TabsTrigger>
                  <TabsTrigger value="settings">{t("widgets.dialog.tabs.settings")}</TabsTrigger>
                </TabsList>

                <ScrollArea className="flex-1 pr-4 mt-4">
                  <TabsContent value="general" className="mt-0 space-y-4">
                    <div className="space-y-2">
                      <Label htmlFor="name">{t("widgets.dialog.general.nameLabel")}</Label>
                      <Input
                        id="name"
                        value={formData.name}
                        onChange={(e) => setFormData({ ...formData, name: e.target.value })}
                        placeholder={t("widgets.dialog.general.namePlaceholder")}
                        data-testid="input-widget-name"
                      />
                    </div>

                    <div className="space-y-2">
                      <Label htmlFor="agent">{t("widgets.dialog.general.agentLabel")}</Label>
                      <Select
                        value={formData.agentId || "none"}
                        onValueChange={(value) => setFormData({ ...formData, agentId: value === "none" ? null : value })}
                      >
                        <SelectTrigger data-testid="select-agent">
                          <SelectValue placeholder={t("widgets.dialog.general.agentPlaceholder")} />
                        </SelectTrigger>
                        <SelectContent>
                          <SelectItem value="none">{t("widgets.dialog.general.noAgent")}</SelectItem>
                          {agents
                            .filter((agent) => {
                              // Only show incoming agents (not flow agents) for widgets
                              // Flow agents don't work reliably with WebSocket-based widget audio
                              if (agent.type !== "incoming") return false;
                              const sipProviders = ["elevenlabs-sip", "openai-sip"];
                              return !sipProviders.includes(agent.telephonyProvider || "");
                            })
                            .map((agent) => (
                            <SelectItem key={agent.id} value={agent.id}>
                              {agent.name}
                            </SelectItem>
                          ))}
                        </SelectContent>
                      </Select>
                      <p className="text-xs text-muted-foreground">
                        {t("widgets.dialog.general.agentHint")}
                      </p>
                    </div>

                    <div className="flex items-center justify-between p-3 rounded-lg border">
                      <div>
                        <Label>{t("widgets.dialog.general.statusLabel")}</Label>
                        <p className="text-sm text-muted-foreground">{t("widgets.dialog.general.statusHint")}</p>
                      </div>
                      <Select
                        value={formData.status}
                        onValueChange={(value) => setFormData({ ...formData, status: value })}
                      >
                        <SelectTrigger className="w-28">
                          <SelectValue />
                        </SelectTrigger>
                        <SelectContent>
                          <SelectItem value="active">{t("widgets.dialog.general.statusActive")}</SelectItem>
                          <SelectItem value="paused">{t("widgets.dialog.general.statusPaused")}</SelectItem>
                        </SelectContent>
                      </Select>
                    </div>
                  </TabsContent>

                  <TabsContent value="branding" className="mt-0 space-y-4">
                    <div className="space-y-2">
                      <Label>{t("widgets.dialog.branding.iconLabel")}</Label>
                      <div className="flex items-center gap-4">
                        <div 
                          className="h-16 w-16 rounded-lg border-2 border-dashed flex items-center justify-center overflow-hidden cursor-pointer hover:border-primary transition-colors"
                          onClick={() => fileInputRef.current?.click()}
                        >
                          {formData.iconPreview ? (
                            <img src={formData.iconPreview} alt="" className="h-full w-full object-cover" />
                          ) : (
                            <Upload className="h-6 w-6 text-muted-foreground" />
                          )}
                        </div>
                        <div className="flex-1">
                          <input
                            ref={fileInputRef}
                            type="file"
                            accept="image/*"
                            onChange={handleIconUpload}
                            className="hidden"
                          />
                          <Button
                            type="button"
                            variant="outline"
                            size="sm"
                            onClick={() => fileInputRef.current?.click()}
                          >
                            {t("widgets.dialog.branding.uploadIcon")}
                          </Button>
                          {formData.iconPreview && (
                            <Button
                              type="button"
                              variant="ghost"
                              size="sm"
                              onClick={removeIcon}
                              className="ml-2 text-destructive"
                            >
                              {t("widgets.dialog.branding.removeIcon")}
                            </Button>
                          )}
                          <p className="text-xs text-muted-foreground mt-1">
                            {t("widgets.dialog.branding.iconHint")}
                          </p>
                        </div>
                      </div>
                    </div>

                    <div className="space-y-2">
                      <Label htmlFor="brandName">{t("widgets.dialog.branding.brandNameLabel")}</Label>
                      <Input
                        id="brandName"
                        value={formData.brandName}
                        onChange={(e) => setFormData({ ...formData, brandName: e.target.value })}
                        placeholder={t("widgets.dialog.branding.brandNamePlaceholder")}
                      />
                    </div>

                    <div className="space-y-2">
                      <Label htmlFor="buttonLabel">{t("widgets.dialog.branding.buttonLabelLabel")}</Label>
                      <Input
                        id="buttonLabel"
                        value={formData.buttonLabel}
                        onChange={(e) => setFormData({ ...formData, buttonLabel: e.target.value })}
                        placeholder={t("widgets.dialog.branding.buttonLabelPlaceholder")}
                        maxLength={20}
                      />
                      <p className="text-xs text-muted-foreground">
                        {t("widgets.dialog.branding.buttonLabelHint")}
                      </p>
                    </div>

                    <div className="space-y-2">
                      <Label>{t("widgets.dialog.branding.primaryColorLabel")}</Label>
                      <div className="flex flex-wrap gap-2 mb-2">
                        {COLOR_PRESETS.map((preset) => (
                          <button
                            key={preset.name}
                            type="button"
                            onClick={() => setFormData({ ...formData, primaryColor: preset.primary })}
                            className={`w-8 h-8 rounded-full border-2 transition-transform hover:scale-110 ${
                              formData.primaryColor === preset.primary ? "ring-2 ring-offset-2 ring-primary" : ""
                            }`}
                            style={{ backgroundColor: preset.primary }}
                            title={t(`widgets.colorPresets.${preset.key}`, preset.name)}
                          />
                        ))}
                      </div>
                      <div className="flex gap-2">
                        <Input
                          type="color"
                          value={formData.primaryColor}
                          onChange={(e) => setFormData({ ...formData, primaryColor: e.target.value })}
                          className="w-12 h-9 p-1"
                        />
                        <Input
                          value={formData.primaryColor}
                          onChange={(e) => setFormData({ ...formData, primaryColor: e.target.value })}
                          placeholder="#3B82F6"
                          className="flex-1"
                        />
                      </div>
                    </div>

                    <div className="grid grid-cols-2 gap-4">
                      <div className="space-y-2">
                        <Label>{t("widgets.dialog.branding.backgroundColorLabel")}</Label>
                        <div className="flex gap-2">
                          <Input
                            type="color"
                            value={formData.backgroundColor}
                            onChange={(e) => setFormData({ ...formData, backgroundColor: e.target.value })}
                            className="w-12 h-9 p-1"
                            data-testid="input-background-color"
                          />
                          <Input
                            value={formData.backgroundColor}
                            onChange={(e) => setFormData({ ...formData, backgroundColor: e.target.value })}
                            placeholder="#FFFFFF"
                            className="flex-1"
                          />
                        </div>
                      </div>
                      <div className="space-y-2">
                        <Label>{t("widgets.dialog.branding.textColorLabel")}</Label>
                        <div className="flex gap-2">
                          <Input
                            type="color"
                            value={formData.textColor}
                            onChange={(e) => setFormData({ ...formData, textColor: e.target.value })}
                            className="w-12 h-9 p-1"
                            data-testid="input-text-color"
                          />
                          <Input
                            value={formData.textColor}
                            onChange={(e) => setFormData({ ...formData, textColor: e.target.value })}
                            placeholder="#1F2937"
                            className="flex-1"
                          />
                        </div>
                      </div>
                    </div>

                    <Separator />

                    <div className="flex items-center justify-between p-3 rounded-lg border">
                      <div>
                        <Label>{t("widgets.dialog.branding.requireTermsLabel")}</Label>
                        <p className="text-sm text-muted-foreground">
                          {t("widgets.dialog.branding.requireTermsHint")}
                        </p>
                      </div>
                      <Switch
                        checked={formData.requireTermsAcceptance}
                        onCheckedChange={(checked) => setFormData({ ...formData, requireTermsAcceptance: checked })}
                      />
                    </div>

                    <div className="flex items-center justify-between p-3 rounded-lg border">
                      <div>
                        <Label>{t("widgets.dialog.branding.appointmentBookingLabel")}</Label>
                        <p className="text-sm text-muted-foreground">
                          {t("widgets.dialog.branding.appointmentBookingHint")}
                        </p>
                      </div>
                      <Switch
                        checked={formData.appointmentBookingEnabled}
                        onCheckedChange={(checked) => setFormData({ ...formData, appointmentBookingEnabled: checked })}
                        data-testid="switch-appointment-booking"
                      />
                    </div>
                  </TabsContent>

                  <TabsContent value="settings" className="mt-0 space-y-4">
                    <div className="space-y-2">
                      <Label>{t("widgets.dialog.settings.allowedDomainsLabel")}</Label>
                      <p className="text-sm text-muted-foreground">
                        {t("widgets.dialog.settings.allowedDomainsHint")}
                      </p>
                      <div className="flex gap-2">
                        <Input
                          value={domainInput}
                          onChange={(e) => setDomainInput(e.target.value)}
                          placeholder={t("widgets.dialog.settings.domainPlaceholder")}
                          onKeyDown={(e) => e.key === "Enter" && (e.preventDefault(), addDomain())}
                        />
                        <Button type="button" onClick={addDomain} variant="secondary">
                          {t("widgets.dialog.settings.add")}
                        </Button>
                      </div>
                      {formData.allowedDomains.length > 0 && (
                        <div className="flex flex-wrap gap-2 mt-2">
                          {formData.allowedDomains.map((domain) => (
                            <Badge key={domain} variant="secondary" className="pr-1">
                              {domain}
                              <button
                                type="button"
                                onClick={() => removeDomain(domain)}
                                className="ml-2 hover:text-destructive"
                              >
                                <X className="h-3 w-3" />
                              </button>
                            </Badge>
                          ))}
                        </div>
                      )}
                    </div>

                    <Separator />

                    <div className="flex items-center justify-between p-3 rounded-lg border">
                      <div>
                        <Label>{t("widgets.dialog.settings.businessHoursLabel")}</Label>
                        <p className="text-sm text-muted-foreground">
                          {t("widgets.dialog.settings.businessHoursHint")}
                        </p>
                      </div>
                      <Switch
                        checked={formData.businessHoursEnabled}
                        onCheckedChange={(checked) => setFormData({ ...formData, businessHoursEnabled: checked })}
                      />
                    </div>

                    {formData.businessHoursEnabled && (
                      <div className="space-y-4 pl-4 border-l-2 border-muted">
                        <div className="space-y-2">
                          <Label>{t("widgets.dialog.settings.timezoneLabel")}</Label>
                          <Select
                            value={formData.businessTimezone}
                            onValueChange={(value) => setFormData({ ...formData, businessTimezone: value })}
                          >
                            <SelectTrigger>
                              <SelectValue />
                            </SelectTrigger>
                            <SelectContent>
                              {TIMEZONE_OPTIONS.map((tz) => (
                                <SelectItem key={tz.value} value={tz.value}>
                                  {t(`widgets.timezones.${tz.value}`, tz.label)}
                                </SelectItem>
                              ))}
                            </SelectContent>
                          </Select>
                        </div>

                        <div className="grid grid-cols-2 gap-4">
                          <div className="space-y-2">
                            <Label>{t("widgets.dialog.settings.startTimeLabel")}</Label>
                            <Input
                              type="time"
                              value={formData.businessHoursStart}
                              onChange={(e) => setFormData({ ...formData, businessHoursStart: e.target.value })}
                            />
                          </div>
                          <div className="space-y-2">
                            <Label>{t("widgets.dialog.settings.endTimeLabel")}</Label>
                            <Input
                              type="time"
                              value={formData.businessHoursEnd}
                              onChange={(e) => setFormData({ ...formData, businessHoursEnd: e.target.value })}
                            />
                          </div>
                        </div>

                        <div className="space-y-2">
                          <Label>{t("widgets.dialog.settings.daysLabel")}</Label>
                          <div className="flex flex-wrap gap-2">
                            {DAY_OPTIONS.map((day) => (
                              <button
                                key={day.value}
                                type="button"
                                onClick={() => toggleDay(day.value)}
                                className={`px-3 py-1.5 rounded-md border text-sm transition-colors ${
                                  formData.businessDays.includes(day.value)
                                    ? "bg-primary text-primary-foreground border-primary"
                                    : "bg-background hover-elevate"
                                }`}
                              >
                                {t(`widgets.days.${day.value}`, day.label)}
                              </button>
                            ))}
                          </div>
                        </div>
                      </div>
                    )}

                    <Collapsible open={advancedOpen} onOpenChange={setAdvancedOpen}>
                      <CollapsibleTrigger asChild>
                        <Button variant="ghost" className="w-full justify-between">
                          {t("widgets.dialog.settings.advancedSettings")}
                          <ChevronDown className={`h-4 w-4 transition-transform ${advancedOpen ? "rotate-180" : ""}`} />
                        </Button>
                      </CollapsibleTrigger>
                      <CollapsibleContent className="space-y-4 pt-4">
                        <div className="grid grid-cols-3 gap-4">
                          <div className="space-y-2">
                            <Label htmlFor="maxDuration">{t("widgets.dialog.settings.maxDurationLabel")}</Label>
                            <Input
                              id="maxDuration"
                              type="number"
                              min={10}
                              max={3600}
                              value={formData.maxCallDuration}
                              onChange={(e) => setFormData({ ...formData, maxCallDuration: parseInt(e.target.value) || 300 })}
                              data-testid="input-max-duration"
                            />
                            <p className="text-xs text-muted-foreground">{t("widgets.dialog.settings.maxDurationHint")}</p>
                          </div>
                          <div className="space-y-2">
                            <Label htmlFor="cooldown">{t("widgets.dialog.settings.cooldownLabel")}</Label>
                            <Input
                              id="cooldown"
                              type="number"
                              min={0}
                              max={60}
                              value={formData.cooldownMinutes}
                              onChange={(e) => setFormData({ ...formData, cooldownMinutes: parseInt(e.target.value) || 0 })}
                              data-testid="input-cooldown"
                            />
                            <p className="text-xs text-muted-foreground">{t("widgets.dialog.settings.cooldownHint")}</p>
                          </div>
                          <div className="space-y-2">
                            <Label htmlFor="maxConcurrent">{t("widgets.dialog.settings.maxSessionsLabel")}</Label>
                            <Input
                              id="maxConcurrent"
                              type="number"
                              min={1}
                              max={100}
                              value={formData.maxConcurrentCalls}
                              onChange={(e) => setFormData({ ...formData, maxConcurrentCalls: parseInt(e.target.value) || 5 })}
                              data-testid="input-max-concurrent"
                            />
                            <p className="text-xs text-muted-foreground">{t("widgets.dialog.settings.maxSessionsHint")}</p>
                          </div>
                        </div>
                      </CollapsibleContent>
                    </Collapsible>
                  </TabsContent>
                </ScrollArea>
              </Tabs>
            </div>

            <div className="w-full lg:w-[420px] shrink-0 border-t lg:border-t-0 lg:border-l bg-muted/30 p-6 flex flex-col">
              <div className="flex items-center gap-2 mb-3">
                <Play className="h-4 w-4 text-primary" />
                <h3 className="font-semibold">{t("widgets.dialog.livePreview")}</h3>
              </div>
              <div className="flex-1 min-h-[420px] lg:min-h-0">
                <InteractiveWidgetPreview formData={formData} appName={appName} />
              </div>
            </div>
          </div>

          <DialogFooter className="p-6 pt-4 border-t mt-0">
            <Button
              variant="outline"
              onClick={() => {
                setIsCreateOpen(false);
                setEditingWidget(null);
                resetForm();
              }}
            >
              {t("common.cancel")}
            </Button>
            <Button onClick={handleSubmit} disabled={isSubmitting} data-testid="button-save-widget">
              {isSubmitting && <Loader2 className="h-4 w-4 mr-2 animate-spin" />}
              {editingWidget ? t("widgets.dialog.saveChanges") : t("widgets.createWidget")}
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>

      <Dialog open={embedCodeWidget !== null} onOpenChange={(open) => !open && setEmbedCodeWidget(null)}>
        <DialogContent className="max-w-lg">
          <DialogHeader>
            <DialogTitle>{t("widgets.embedDialog.title")}</DialogTitle>
            <DialogDescription>
              {t("widgets.embedDialog.description")}
            </DialogDescription>
          </DialogHeader>

          <div className="relative mt-4">
            <ScrollArea className="h-48">
              <pre className="bg-muted p-4 rounded-lg text-xs font-mono whitespace-pre-wrap break-all">
                {embedCode}
              </pre>
            </ScrollArea>
            <Button
              size="sm"
              className="absolute top-2 right-4"
              onClick={() => copyToClipboard(embedCode)}
            >
              <Copy className="h-4 w-4 mr-1" />
              {t("widgets.embedDialog.copy")}
            </Button>
          </div>

          <DialogFooter className="mt-4">
            <Button variant="outline" onClick={() => setEmbedCodeWidget(null)}>
              {t("widgets.embedDialog.close")}
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>

      <AlertDialog open={!!deletingWidget} onOpenChange={(open) => !open && setDeletingWidget(null)}>
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle>{t("widgets.deleteDialog.title", { name: deletingWidget?.name })}</AlertDialogTitle>
            <AlertDialogDescription>
              {t("widgets.deleteDialog.description")}
            </AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel data-testid="button-cancel-delete-widget">{t("common.cancel")}</AlertDialogCancel>
            <AlertDialogAction
              onClick={() => deletingWidget && deleteMutation.mutate(deletingWidget.id)}
              disabled={deleteMutation.isPending}
              className="bg-destructive text-destructive-foreground hover:bg-destructive/90"
              data-testid="button-confirm-delete-widget"
            >
              {deleteMutation.isPending ? t("widgets.deleteDialog.deleting") : t("widgets.deleteDialog.confirm")}
            </AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>

      <AlertDialog open={!!regeneratingWidget} onOpenChange={(open) => !open && setRegeneratingWidget(null)}>
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle>{t("widgets.regenerateDialog.title", { name: regeneratingWidget?.name })}</AlertDialogTitle>
            <AlertDialogDescription>
              {t("widgets.regenerateDialog.description")}
            </AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel data-testid="button-cancel-regenerate-token">{t("common.cancel")}</AlertDialogCancel>
            <AlertDialogAction
              onClick={() => regeneratingWidget && regenerateTokenMutation.mutate(regeneratingWidget.id)}
              disabled={regenerateTokenMutation.isPending}
              data-testid="button-confirm-regenerate-token"
            >
              {regenerateTokenMutation.isPending ? t("widgets.regenerateDialog.regenerating") : t("widgets.regenerateDialog.confirm")}
            </AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
    </div>
  );
}
