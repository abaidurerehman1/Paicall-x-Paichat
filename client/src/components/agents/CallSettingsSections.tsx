/**
 * The phone agent's call settings, shared by the Agents page wizard and the AI employee form (Phone card): the engine,
 * the voice (with preview and fine-tuning), the language and AI model, the first message, and what the agent may do
 * during a call. One copy of the form, so a fix or a new option shows in both places.
 *
 * Each section takes the agent-form fields it shows (`value`) and reports changes as a patch (`onChange`). The data the
 * sections need (enabled engines, models, templates) comes from useCallSettingsOptions(); its queries use the same keys
 * as the rest of the app, so they share the cache.
 */
import { useMemo } from "react";
import { useTranslation } from "react-i18next";
import { useQuery } from "@tanstack/react-query";
import { Check, Info, Phone, Sparkles } from "lucide-react";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Checkbox } from "@/components/ui/checkbox";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Slider } from "@/components/ui/slider";
import { Textarea } from "@/components/ui/textarea";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { InfoTooltip } from "@/components/ui/info-tooltip";
import VoiceSearchPicker from "@/components/VoiceSearchPicker";
import VoicePreviewButton from "@/components/VoicePreviewButton";
import OpenAIVoicePreviewButton from "@/components/OpenAIVoicePreviewButton";
import { LanguageOptionLabel } from "@/components/LanguageProviderBadges";
import { LanguageVoicesCard } from "@/components/agents/LanguageVoicesCard";
import { SUPPORTED_LANGUAGES, isProviderSupported } from "@/lib/languages";
import { usePluginStatus } from "@/hooks/use-plugin-status";

export type CallEngine = "twilio" | "plivo" | "twilio_openai" | "elevenlabs-sip" | "openai-sip";

/** The agent-form fields these sections read and write (names as the agents API takes them). */
export interface CallFields {
  telephonyProvider: CallEngine;
  elevenLabsVoiceId: string;
  openaiVoice: string;
  voiceTone: string;
  personality: string;
  voiceStability: number;
  voiceSimilarityBoost: number;
  voiceSpeed: number;
  turnTimeout: number;
  expressiveMode: boolean;
  language: string;
  llmModel: string;
  temperature: number;
  firstMessage: string;
  transferEnabled: boolean;
  transferPhoneNumber: string;
  detectLanguageEnabled: boolean;
  endConversationEnabled: boolean;
  appointmentBookingEnabled: boolean;
  messagingEmailEnabled: boolean;
  messagingEmailTemplate: string;
  messagingWhatsappEnabled: boolean;
  messagingWhatsappTemplate: string;
  messagingWhatsappVariables: string;
}
type OnChange = (patch: Partial<CallFields>) => void;

// OpenAI Realtime API voice options (for Plivo+OpenAI and Twilio+OpenAI engines)
export const OPENAI_VOICE_OPTIONS = [
  { value: "alloy", label: "Alloy", description: "Versatile and balanced" },
  { value: "echo", label: "Echo", description: "Warm and confident" },
  { value: "shimmer", label: "Shimmer", description: "Clear and expressive" },
  { value: "ash", label: "Ash", description: "Soft and gentle" },
  { value: "ballad", label: "Ballad", description: "Melodic and soothing" },
  { value: "coral", label: "Coral", description: "Bright and friendly" },
  { value: "sage", label: "Sage", description: "Calm and wise" },
  { value: "verse", label: "Verse", description: "Poetic and articulate" },
  { value: "cedar", label: "Cedar", description: "Deep and grounded" },
  { value: "marin", label: "Marin", description: "Fresh and lively" },
];

export const isOpenAIEngine = (p: string) => p === "plivo" || p === "twilio_openai" || p === "openai-sip";

// Switching provider can drop the currently selected language out of the Language step's
// filtered list (it's ElevenLabs-only vs OpenAI-only per provider) — without this, the form
// silently keeps holding a language the new provider doesn't support until the user happens
// to revisit that step, and it would be submitted as-is if they don't.
export function languageForProvider(provider: CallEngine, currentLanguage: string): string {
  const providerType = (provider === "twilio" || provider === "elevenlabs-sip") ? "elevenlabs" : "openai";
  if (isProviderSupported(currentLanguage, providerType)) return currentLanguage;
  const fallback = SUPPORTED_LANGUAGES.find((lang) => isProviderSupported(lang.value, providerType));
  return fallback?.value || currentLanguage;
}

type WhatsAppTemplate = { name: string; id?: string; components?: any[] };
type LlmModel = { id: string; modelId: string; name: string; provider: string; tier: "free" | "pro"; isActive: boolean };

/** Everything the sections need to know about the account: engines, models, templates. */
export function useCallSettingsOptions(provider: CallEngine) {
  // Fetch available LLM models for current user (filtered by plan tier)
  const { data: availableLLMModels = [] } = useQuery<LlmModel[]>({ queryKey: ["/api/llm-models/available"] });

  // Fetch voice engine settings to check if Plivo+OpenAI or Twilio+OpenAI is enabled
  const { data: voiceEngineSettings } = useQuery<{ plivo_openai_engine_enabled: boolean; twilio_openai_engine_enabled: boolean; default_tts_model?: string }>({
    queryKey: ["/api/settings/voice-engine"],
    staleTime: 60000,
  });
  const isPlivoEnabled = voiceEngineSettings?.plivo_openai_engine_enabled ?? false;
  const isTwilioOpenaiEnabled = voiceEngineSettings?.twilio_openai_engine_enabled ?? false;
  const isV3TtsModel = (voiceEngineSettings?.default_tts_model || "").includes("v3");

  // Check if SIP plugin is enabled and which engines are allowed
  const { isSipPluginEnabled, sipEnginesAllowed } = usePluginStatus();
  const isElevenLabsSipAllowed = isSipPluginEnabled && sipEnginesAllowed.includes("elevenlabs-sip");
  const isOpenAISipAllowed = isSipPluginEnabled && sipEnginesAllowed.includes("openai-sip");
  const hasAlternateEngines = isPlivoEnabled || isTwilioOpenaiEnabled || isElevenLabsSipAllowed || isOpenAISipAllowed;

  const { data: emailTemplatesResponse } = useQuery<{ success: boolean; data: Array<{ id: string; name: string }> }>({
    queryKey: ["/api/messaging/email-templates"],
    staleTime: 60000,
  });
  const emailTemplates = emailTemplatesResponse?.data || [];

  const { data: whatswaySettingsResponse } = useQuery<{ success: boolean; data: any }>({ queryKey: ["/api/messaging/whatsway/settings"], staleTime: 60000 });
  const { data: metaWhatsAppSettingsResponse } = useQuery<{ success: boolean; data: any }>({ queryKey: ["/api/messaging/meta-whatsapp/settings"], staleTime: 60000 });
  const isWhatsAppActive = !!(whatswaySettingsResponse?.data?.isActive || metaWhatsAppSettingsResponse?.data?.isActive);
  const { data: whatswayTemplatesResponse } = useQuery<{ success: boolean; data: WhatsAppTemplate[] }>({
    queryKey: ["/api/messaging/whatsway/templates"],
    enabled: !!(whatswaySettingsResponse?.data?.isActive),
    staleTime: 60000,
  });
  const { data: metaTemplatesResponse } = useQuery<{ success: boolean; data: WhatsAppTemplate[] }>({
    queryKey: ["/api/messaging/meta-whatsapp/templates"],
    enabled: !!(metaWhatsAppSettingsResponse?.data?.isActive),
    staleTime: 60000,
  });
  const whatsappTemplates = whatswayTemplatesResponse?.data || metaTemplatesResponse?.data || [];

  // Fetch OpenAI Realtime models (for Plivo+OpenAI or Twilio+OpenAI engine)
  const { data: openaiModelsData } = useQuery<{
    tier: "free" | "pro"; models: string[]; description: string; allTiers: Record<string, { models: string[]; description: string }>;
  }>({
    queryKey: ["/api/plivo/openai/models"],
    enabled: isPlivoEnabled || isTwilioOpenaiEnabled || provider === "plivo" || provider === "twilio_openai",
    staleTime: 60000,
  });

  // OpenAI Realtime models with display info
  const openaiRealtimeModels = useMemo(() => {
    if (!openaiModelsData?.models) return [];
    const modelInfo: Record<string, { name: string; tier: "free" | "pro"; description: string }> = {
      "gpt-realtime-1.5": { name: "GPT Realtime 1.5", tier: "pro", description: "The best voice model for audio in, audio out" },
      "gpt-realtime": { name: "GPT Realtime", tier: "pro", description: "Realtime text and audio inputs and outputs" },
      "gpt-realtime-mini": { name: "GPT Realtime Mini", tier: "free", description: "A cost-efficient version of GPT Realtime" },
      "gpt-4o-realtime-preview": { name: "GPT-4o Realtime Preview", tier: "pro", description: "Preview model for projects without GA access" },
      "gpt-4o-mini-realtime-preview": { name: "GPT-4o Mini Realtime Preview", tier: "free", description: "Preview mini model for projects without GA access" },
    };
    return openaiModelsData.models.map((modelId) => {
      const info = modelInfo[modelId] || { name: modelId, tier: "free" as const, description: "OpenAI Realtime model" };
      return { id: modelId, modelId, name: info.name, tier: info.tier, description: info.description };
    });
  }, [openaiModelsData]);

  return {
    availableLLMModels, isPlivoEnabled, isTwilioOpenaiEnabled, isV3TtsModel, isElevenLabsSipAllowed, isOpenAISipAllowed, hasAlternateEngines,
    emailTemplates, hasEmailTemplates: emailTemplates.length > 0, isWhatsAppActive, whatsappTemplates, openaiRealtimeModels,
  };
}
export type CallSettingsOptions = ReturnType<typeof useCallSettingsOptions>;

export function getWhatsAppTemplateVariables(templates: WhatsAppTemplate[], templateName: string): number[] {
  const template = templates.find((t) => t.name === templateName);
  if (!template?.components) return [];
  const bodyComponent = template.components.find((c: any) => c.type === "BODY");
  if (!bodyComponent?.text) return [];
  const matches = bodyComponent.text.match(/\{\{(\d+)\}\}/g) || [];
  return matches.map((m: string) => parseInt(m.replace(/[{}]/g, "")));
}

export function getWhatsAppTemplateButtonVariables(templates: WhatsAppTemplate[], templateName: string): Array<{ index: number; label: string; url: string }> {
  const template = templates.find((t) => t.name === templateName);
  if (!template?.components) return [];
  const buttonsComponent = template.components.find((c: any) => c.type === "BUTTONS" || c.type === "buttons");
  if (!buttonsComponent?.buttons || !Array.isArray(buttonsComponent.buttons)) return [];
  const result: Array<{ index: number; label: string; url: string }> = [];
  buttonsComponent.buttons.forEach((btn: any, index: number) => {
    if (btn.type === "URL" && btn.url && btn.url.includes("{{")) {
      result.push({ index, label: btn.text || `Button ${index + 1}`, url: btn.url });
    }
  });
  return result;
}

type VarConfig = { mode: "fixed" | "collect"; value: string; componentType?: string };
export function parseWhatsAppVariables(varsJson: string): Record<string, VarConfig> {
  try {
    if (!varsJson) return {};
    const parsed = JSON.parse(varsJson);
    const result: Record<string, VarConfig> = {};
    for (const [key, val] of Object.entries(parsed)) {
      if (typeof val === "string") {
        result[key] = { mode: "collect", value: val };
      } else if (val && typeof val === "object" && "mode" in (val as any)) {
        result[key] = val as VarConfig;
      }
    }
    return result;
  } catch {
    return {};
  }
}

// ── Engine ───────────────────────────────────────────────────────────────────────────

const ENGINE_CARDS: Array<{ id: CallEngine; title: string; note: string; on: string; text: string; check: string; plugin?: string; testId: string }> = [
  { id: "twilio", title: "ElevenLabs + Twilio", note: "Premium voice quality, 30+ languages", on: "border-violet-500 bg-violet-500/10 dark:bg-violet-500/20", text: "text-violet-700 dark:text-violet-300", check: "text-violet-600", testId: "provider-twilio" },
  { id: "twilio_openai", title: "OpenAI + Twilio", note: "Real-time AI, international", on: "border-teal-500 bg-teal-500/10 dark:bg-teal-500/20", text: "text-teal-700 dark:text-teal-300", check: "text-teal-600", testId: "provider-twilio-openai" },
  { id: "plivo", title: "OpenAI + Plivo", note: "Real-time AI, India numbers", on: "border-emerald-500 bg-emerald-500/10 dark:bg-emerald-500/20", text: "text-emerald-700 dark:text-emerald-300", check: "text-emerald-600", testId: "provider-plivo" },
  { id: "elevenlabs-sip", title: "ElevenLabs SIP", note: "Your own SIP trunk", on: "border-primary bg-primary/10 dark:bg-primary/20", text: "text-primary", check: "text-primary", plugin: "border-primary/30 text-primary", testId: "provider-elevenlabs-sip" },
  { id: "openai-sip", title: "OpenAI SIP", note: "Your own SIP trunk", on: "border-info bg-info/10 dark:bg-info/20", text: "text-info", check: "text-info", plugin: "border-info/30 text-info", testId: "provider-openai-sip" },
];
const ENGINE_HOVER: Record<CallEngine, string> = {
  twilio: "hover:border-violet-400/50 hover:bg-violet-500/5", twilio_openai: "hover:border-teal-400/50 hover:bg-teal-500/5",
  plivo: "hover:border-emerald-400/50 hover:bg-emerald-500/5", "elevenlabs-sip": "hover:border-primary/50 hover:bg-primary/5", "openai-sip": "hover:border-info/50 hover:bg-info/5",
};

/** Which telephony + AI engine runs the calls. `locked`: shown but not changeable (an existing agent's engine). */
export function EngineSection({ value, onChange, opts, locked = false }: { value: CallFields; onChange: OnChange; opts: CallSettingsOptions; locked?: boolean }) {
  const { isPlivoEnabled, isTwilioOpenaiEnabled, isElevenLabsSipAllowed, isOpenAISipAllowed, hasAlternateEngines, availableLLMModels } = opts;
  const p = value.telephonyProvider;
  const shown: Record<CallEngine, boolean> = {
    twilio: true,
    twilio_openai: isTwilioOpenaiEnabled || p === "twilio_openai",
    plivo: isPlivoEnabled || p === "plivo",
    "elevenlabs-sip": isElevenLabsSipAllowed || p === "elevenlabs-sip",
    "openai-sip": isOpenAISipAllowed || p === "openai-sip",
  };
  const choose = (id: CallEngine) => {
    if (locked || id === p) return;
    const elevenLabs = id === "twilio" || id === "elevenlabs-sip";
    onChange({
      telephonyProvider: id,
      llmModel: elevenLabs ? (availableLLMModels.length > 0 ? availableLLMModels[0].modelId : "gpt-4o-mini") : "gpt-4o-realtime-preview",
      language: languageForProvider(id, value.language),
      temperature: Math.min(value.temperature, elevenLabs ? 1 : 2),
    });
  };
  if (!(hasAlternateEngines || p === "plivo" || p === "twilio_openai")) {
    return (
      <div className="flex items-center gap-3 p-4 rounded-lg border bg-muted/30">
        <div className="h-9 w-9 rounded-lg bg-violet-500/10 flex items-center justify-center flex-shrink-0">
          <Phone className="h-4 w-4 text-violet-600 dark:text-violet-400" />
        </div>
        <div>
          <p className="text-sm font-medium">ElevenLabs + Twilio</p>
          <p className="text-xs text-muted-foreground">This is the only telephony engine enabled for your account.</p>
        </div>
      </div>
    );
  }
  return (
    <div className="space-y-2">
      <Label>Telephony Provider</Label>
      <div className={`grid gap-3 ${isPlivoEnabled && isTwilioOpenaiEnabled ? "grid-cols-3" : "grid-cols-2"}`}>
        {ENGINE_CARDS.filter((c) => shown[c.id]).map((c) => (
          <div
            key={c.id}
            className={`p-3 rounded-lg border-2 transition-all ${locked ? "cursor-not-allowed" : "cursor-pointer"} ${
              p === c.id ? c.on : `border-border ${locked ? "opacity-50" : ENGINE_HOVER[c.id]}`
            }`}
            onClick={() => choose(c.id)}
            data-testid={c.testId}
          >
            <div className="flex items-center justify-between">
              <div>
                <div className="flex items-center gap-1.5">
                  <span className={`font-medium ${c.text}`}>{c.title}</span>
                  {c.plugin && <Badge variant="outline" className={`text-[10px] px-1.5 py-0 h-4 ${c.plugin}`}>Plugin</Badge>}
                </div>
                <p className="text-xs text-muted-foreground mt-0.5">{c.note}</p>
              </div>
              {p === c.id && <Check className={`h-4 w-4 ${c.check}`} />}
            </div>
          </div>
        ))}
      </div>
      {locked && <p className="text-xs text-muted-foreground">The engine can't be changed once the phone agent exists.</p>}
    </div>
  );
}

// ── Voice ────────────────────────────────────────────────────────────────────────────

/**
 * The voice (with preview), tone and personality, and the ElevenLabs fine-tuning. `agentType`: tone and personality
 * are for incoming agents. `languageVoices`: an existing agent's voice per language (AGT-07).
 */
export function VoiceSection({ value, onChange, opts, agentType = "incoming", languageVoices }: {
  value: CallFields; onChange: OnChange; opts: CallSettingsOptions; agentType?: "incoming" | "flow";
  languageVoices?: { agentId: string; initial: Array<{ language: string; voiceId: string }> };
}) {
  const { t } = useTranslation();
  const openai = isOpenAIEngine(value.telephonyProvider);
  const showFineTuning = !openai;
  return (
    <div className="space-y-6">
      <div className="space-y-2">
        <div className="flex items-center">
          <Label htmlFor="voice">
            {t("agents.create.voiceRequired")} <span className="text-destructive">*</span>
          </Label>
          <InfoTooltip content={t("agents.create.voiceTooltip")} />
        </div>
        {openai ? (
          <div className="flex gap-2">
            <div className="flex-1">
              <Select value={value.openaiVoice} onValueChange={(v) => onChange({ openaiVoice: v })}>
                <SelectTrigger data-testid="select-openai-voice">
                  <SelectValue placeholder="Select OpenAI voice" />
                </SelectTrigger>
                <SelectContent>
                  {OPENAI_VOICE_OPTIONS.map((voice) => (
                    <SelectItem key={voice.value} value={voice.value}>
                      <div className="flex flex-col">
                        <span>{voice.label}</span>
                        <span className="text-xs text-muted-foreground">{voice.description}</span>
                      </div>
                    </SelectItem>
                  ))}
                </SelectContent>
              </Select>
            </div>
            <OpenAIVoicePreviewButton
              voiceId={value.openaiVoice}
              voiceName={OPENAI_VOICE_OPTIONS.find((v) => v.value === value.openaiVoice)?.label}
              speed={value.voiceSpeed ?? 1.0}
            />
          </div>
        ) : (
          <div className="flex gap-2">
            <div className="flex-1 min-w-0 overflow-hidden">
              <VoiceSearchPicker
                value={value.elevenLabsVoiceId}
                onChange={(voiceId) => onChange({ elevenLabsVoiceId: voiceId })}
                placeholder={t("agents.create.selectVoicePlaceholder")}
              />
            </div>
            <VoicePreviewButton
              voiceId={value.elevenLabsVoiceId}
              voiceSettings={{
                stability: value.voiceStability ?? 0.5,
                similarity_boost: value.voiceSimilarityBoost ?? 0.75,
                speed: value.voiceSpeed ?? 1.0,
              }}
              onSettingsChange={(settings) => {
                onChange({ voiceStability: settings.stability, voiceSimilarityBoost: settings.similarity_boost, voiceSpeed: settings.speed });
              }}
              previewText={value.firstMessage || undefined}
              language={value.language || undefined}
              compact
            />
          </div>
        )}
      </div>

      {/* AGT-07: a multilingual agent's voice per language (saved on its own, for an existing agent) */}
      {languageVoices && (
        <LanguageVoicesCard agentId={languageVoices.agentId} initial={languageVoices.initial} openai={openai} openaiVoices={OPENAI_VOICE_OPTIONS} />
      )}

      {/* Voice Tone & Personality - Incoming agents only */}
      {agentType === "incoming" && (
        <div className="grid grid-cols-2 gap-4">
          <div className="space-y-2">
            <div className="flex items-center">
              <Label htmlFor="voice-tone">{t("agents.create.voiceTone")}</Label>
              <InfoTooltip content={t("agents.create.voiceToneTooltip")} />
            </div>
            <Select value={value.voiceTone} onValueChange={(v) => onChange({ voiceTone: v })}>
              <SelectTrigger id="voice-tone" data-testid="select-voice-tone">
                <SelectValue />
              </SelectTrigger>
              <SelectContent>
                <SelectItem value="professional">{t("agents.voiceTones.professional")}</SelectItem>
                <SelectItem value="friendly">{t("agents.voiceTones.friendly")}</SelectItem>
                <SelectItem value="casual">{t("agents.voiceTones.casual")}</SelectItem>
                <SelectItem value="formal">{t("agents.voiceTones.formal")}</SelectItem>
              </SelectContent>
            </Select>
          </div>

          <div className="space-y-2">
            <div className="flex items-center">
              <Label htmlFor="personality">{t("agents.create.personality")}</Label>
              <InfoTooltip content={t("agents.create.personalityTooltip")} />
            </div>
            <Select value={value.personality} onValueChange={(v) => onChange({ personality: v })}>
              <SelectTrigger id="personality" data-testid="select-personality">
                <SelectValue />
              </SelectTrigger>
              <SelectContent>
                <SelectItem value="helpful">{t("agents.personalities.helpful")}</SelectItem>
                <SelectItem value="enthusiastic">{t("agents.personalities.enthusiastic")}</SelectItem>
                <SelectItem value="empathetic">{t("agents.personalities.empathetic")}</SelectItem>
                <SelectItem value="direct">{t("agents.personalities.direct")}</SelectItem>
              </SelectContent>
            </Select>
          </div>
        </div>
      )}

      {/* Voice Fine-Tuning - Only for ElevenLabs-based engines */}
      {showFineTuning && (
        <div className="space-y-3 border-t pt-4">
          <Label className="text-base">{t("agents.create.voiceFineTuning")}</Label>

          {opts.isV3TtsModel ? (
            <div className="flex items-start gap-3 p-3 bg-muted/50 rounded-lg" data-testid="info-v3-voice-settings">
              <Info className="h-4 w-4 mt-0.5 text-muted-foreground shrink-0" />
              <p className="text-xs text-muted-foreground">
                {t("agents.create.v3VoiceNote", "V3 Conversational model automatically optimizes voice quality. Use Expressive Mode and audio tags to control how the agent sounds.")}
              </p>
            </div>
          ) : (
            <>
              <TuningSlider label={t("agents.create.stability")} tip={t("agents.create.stabilityTooltip")} shown={`${Math.round(value.voiceStability * 100)}%`}
                min={0} max={1} step={0.05} value={value.voiceStability} onChange={(v) => onChange({ voiceStability: v })} testId="slider-voice-stability" />
              <TuningSlider label={t("agents.create.similarityBoost")} tip={t("agents.create.similarityBoostTooltip")} shown={`${Math.round(value.voiceSimilarityBoost * 100)}%`}
                min={0} max={1} step={0.05} value={value.voiceSimilarityBoost} onChange={(v) => onChange({ voiceSimilarityBoost: v })} testId="slider-voice-similarity" />
              <TuningSlider label={t("agents.create.speechSpeed")} tip={t("agents.create.speechSpeedTooltip")} shown={`${value.voiceSpeed.toFixed(2)}x`}
                min={0.7} max={1.2} step={0.05} value={value.voiceSpeed} onChange={(v) => onChange({ voiceSpeed: v })} testId="slider-voice-speed" />
            </>
          )}

          <TuningSlider
            label={t("agents.create.responseDelay", "Response Delay")}
            tip={t("agents.create.responseDelayTooltip", "How long the agent waits after the caller stops speaking before responding. Lower values make the agent respond faster, higher values give more natural pauses.")}
            shown={`${value.turnTimeout.toFixed(1)}s`} min={0.5} max={5.0} step={0.1} value={value.turnTimeout} onChange={(v) => onChange({ turnTimeout: v })} testId="slider-turn-timeout"
          />

          <div className="border-t pt-3 mt-3">
            <label className="flex items-center gap-3 cursor-pointer" data-testid="label-expressive-mode">
              <Checkbox
                checked={value.expressiveMode}
                onCheckedChange={(checked) => onChange({ expressiveMode: checked as boolean })}
                data-testid="checkbox-expressive-mode"
              />
              <div className="flex-1">
                <div className="flex items-center gap-2 flex-wrap">
                  <span className="text-sm font-medium">{t("agents.create.expressiveMode")}</span>
                  <Badge variant="secondary" className="text-[10px] no-default-hover-elevate no-default-active-elevate">
                    <Sparkles className="h-2.5 w-2.5 mr-0.5" />
                    {t("common.new", "New")}
                  </Badge>
                </div>
                <p className="text-xs text-muted-foreground">{t("agents.create.expressiveModeDesc")}</p>
              </div>
            </label>
          </div>
        </div>
      )}
    </div>
  );
}

function TuningSlider({ label, tip, shown, min, max, step, value, onChange, testId }: {
  label: string; tip: string; shown: string; min: number; max: number; step: number; value: number; onChange: (v: number) => void; testId: string;
}) {
  return (
    <div className="space-y-2">
      <div className="flex items-center justify-between">
        <div className="flex items-center">
          <Label>{label}</Label>
          <InfoTooltip content={tip} />
        </div>
        <span className="text-sm text-muted-foreground">{shown}</span>
      </div>
      <Slider min={min} max={max} step={step} value={[value]} onValueChange={(v) => onChange(v[0])} data-testid={testId} />
    </div>
  );
}

// ── Language & AI ────────────────────────────────────────────────────────────────────

// LLM cost estimates per minute (in USD); the agent cards show them too
export const MODEL_COSTS: Record<string, { llm: number; name: string; speed: string }> = {
  // ElevenLabs Models
  "glm-45-air-fp8": { llm: 0.0106, name: "GLM-4.5-Air", speed: "Balanced" },
  "qwen3-30b-a3b": { llm: 0.0033, name: "Qwen3-30B-A3B", speed: "Ultra Fast" },
  "gpt-oss-120b": { llm: 0.02, name: "GPT-OSS-120B", speed: "High Quality" },

  // Google Models
  "gemini-2.5-flash": { llm: 0.005, name: "Gemini 2.5 Flash", speed: "Very Fast" },
  "gemini-2.5-flash-lite": { llm: 0.003, name: "Gemini 2.5 Flash Lite", speed: "Ultra Fast" },
  "gemini-2.0-flash": { llm: 0.004, name: "Gemini 2.0 Flash", speed: "Very Fast" },
  "gemini-2.0-flash-lite": { llm: 0.002, name: "Gemini 2.0 Flash Lite", speed: "Ultra Fast" },

  // OpenAI Models
  "gpt-4o": { llm: 0.02, name: "GPT-4o", speed: "Balanced" },
  "gpt-4o-mini": { llm: 0.006, name: "GPT-4o Mini", speed: "Fast" },
  "gpt-4-turbo": { llm: 0.04, name: "GPT-4 Turbo", speed: "High Quality" },
  "gpt-3.5-turbo": { llm: 0.003, name: "GPT-3.5 Turbo", speed: "Very Fast" },

  // Anthropic Models
  "claude-3-5-sonnet": { llm: 0.06, name: "Claude 3.5 Sonnet", speed: "High Quality" },
  "claude-3-haiku": { llm: 0.01, name: "Claude 3 Haiku", speed: "Fast" },
};

export const VOICE_COST = 0.10; // $0.10 per minute for voice service

function EstimatedCost({ model }: { model: string }) {
  const { t } = useTranslation();
  const modelInfo = MODEL_COSTS[model];

  // Fetch LLM margin from admin settings
  const { data: marginData } = useQuery<{ llm_margin_percentage: number }>({
    queryKey: ["/api/settings/llm-margin"],
  });

  if (!modelInfo) return null;

  const marginPercentage = marginData?.llm_margin_percentage || 30;
  const baseLlmCost = modelInfo.llm;
  const llmCostWithMargin = baseLlmCost * (1 + marginPercentage / 100);
  const totalCost = VOICE_COST + llmCostWithMargin;

  return (
    <div className="mt-2 p-3 bg-secondary/50 rounded-md text-xs">
      <div className="font-medium mb-1">{t("agents.cost.estimatedBreakdown", { margin: marginPercentage })}</div>
      <div className="space-y-1">
        <div className="flex justify-between">
          <span className="text-muted-foreground">{t("agents.cost.voiceService")}</span>
          <span>${VOICE_COST.toFixed(3)}/min</span>
        </div>
        <div className="flex justify-between">
          <span className="text-muted-foreground">{t("agents.cost.llm", { model: modelInfo.name })}</span>
          <span>${llmCostWithMargin.toFixed(3)}/min</span>
        </div>
        <div className="h-px bg-border my-2" />
        <div className="flex justify-between font-medium">
          <span>{t("agents.cost.totalCost")}</span>
          <span className="text-primary">${totalCost.toFixed(3)}/min</span>
        </div>
        <div className="mt-2 text-muted-foreground">
          {t("agents.cost.speed")} {modelInfo.speed} • {t("agents.cost.minCall")} ${(totalCost * 60).toFixed(2)}
        </div>
      </div>
    </div>
  );
}

function TierBadge({ tier }: { tier: "free" | "pro" }) {
  const { t } = useTranslation();
  return tier === "free" ? (
    <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-full text-xs font-medium bg-emerald-100 text-emerald-700 dark:bg-emerald-900/30 dark:text-emerald-400">
      <Check className="h-3 w-3" />
      {t("agents.create.free")}
    </span>
  ) : (
    <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-full text-xs font-medium bg-gradient-to-r from-violet-500/20 to-purple-500/20 text-violet-700 dark:text-violet-300 border border-violet-300/50 dark:border-violet-500/30">
      <Sparkles className="h-3 w-3" />
      {t("agents.create.pro")}
    </span>
  );
}

/** The spoken language (filtered to what the engine supports), the AI model and the temperature. */
export function LanguageModelSection({ value, onChange, opts }: { value: CallFields; onChange: OnChange; opts: CallSettingsOptions }) {
  const { t } = useTranslation();
  const openai = isOpenAIEngine(value.telephonyProvider);
  const { availableLLMModels, openaiRealtimeModels } = opts;
  return (
    <div className="space-y-6">
      <div className="space-y-2">
        <div className="flex items-center">
          <Label htmlFor="language">
            {t("agents.create.languageRequired")} <span className="text-destructive">*</span>
          </Label>
          <InfoTooltip content={t("agents.create.languageTooltip")} />
        </div>
        <Select value={value.language} onValueChange={(v) => onChange({ language: v })}>
          <SelectTrigger id="language" data-testid="select-language">
            <SelectValue />
          </SelectTrigger>
          <SelectContent>
            {SUPPORTED_LANGUAGES
              .filter((lang) => {
                const isElevenLabs = value.telephonyProvider === "twilio" || value.telephonyProvider === "elevenlabs-sip";
                return isProviderSupported(lang.value, isElevenLabs ? "elevenlabs" : "openai");
              })
              .map((lang) => (
                <SelectItem key={lang.value} value={lang.value}>
                  <LanguageOptionLabel label={t(`agents.languages.${lang.value}`, { defaultValue: lang.label })} providers={lang.providers} compact />
                </SelectItem>
              ))}
          </SelectContent>
        </Select>
      </div>

      <div className="space-y-2">
        <div className="flex items-center">
          <Label htmlFor="model">
            {openai ? "OpenAI Model" : t("agents.create.llmModelRequired")} <span className="text-destructive">*</span>
          </Label>
          <InfoTooltip content={openai ? "Select the OpenAI Realtime model for voice conversations" : t("agents.create.llmModelTooltip")} />
        </div>
        {openai ? (
          <Select value={value.llmModel} onValueChange={(v) => onChange({ llmModel: v })}>
            <SelectTrigger id="model" data-testid="select-model">
              <SelectValue placeholder={openaiRealtimeModels.length === 0 ? "Loading models..." : "Select OpenAI model"} />
            </SelectTrigger>
            <SelectContent>
              {openaiRealtimeModels.length === 0 ? (
                <SelectItem value="gpt-4o-realtime-preview">GPT-4o Realtime Preview (Default)</SelectItem>
              ) : (
                openaiRealtimeModels.map((model) => (
                  <SelectItem key={model.id} value={model.modelId}>
                    <div className="flex items-center gap-2"><span>{model.name}</span><TierBadge tier={model.tier} /></div>
                  </SelectItem>
                ))
              )}
            </SelectContent>
          </Select>
        ) : (
          <Select value={value.llmModel} onValueChange={(v) => onChange({ llmModel: v })}>
            <SelectTrigger id="model" data-testid="select-model">
              <SelectValue placeholder={availableLLMModels.length === 0 ? t("agents.create.noModelsAvailable") : t("agents.create.selectAModel")} />
            </SelectTrigger>
            <SelectContent>
              {availableLLMModels.length === 0 ? (
                <SelectItem value="no-models" disabled>{t("agents.create.noModelsAvailable")}</SelectItem>
              ) : (
                availableLLMModels.map((model) => (
                  <SelectItem key={model.id} value={model.modelId}>
                    <div className="flex items-center gap-2"><span>{model.name}</span><TierBadge tier={model.tier} /></div>
                  </SelectItem>
                ))
              )}
            </SelectContent>
          </Select>
        )}
        <p className="text-xs text-muted-foreground">
          {openai ? "OpenAI Realtime models for low-latency voice AI" : t("agents.create.chooseModel")}
        </p>
        {!openai && <EstimatedCost model={value.llmModel} />}
      </div>

      <div className="space-y-2">
        <div className="flex items-center">
          <Label>{t("agents.create.temperature")}</Label>
          <InfoTooltip content={openai ? "OpenAI temperature (0-2): Higher values make output more random" : t("agents.create.temperatureTooltipFull")} />
        </div>
        <div className="space-y-4">
          <Slider
            min={0}
            max={openai ? 2 : 1}
            step={0.1}
            value={[value.temperature]}
            onValueChange={(v) => onChange({ temperature: v[0] })}
            data-testid="slider-temperature"
          />
          <div className="flex items-center justify-between text-sm flex-wrap gap-2">
            <span className="text-muted-foreground">{t("agents.create.current")}: {value.temperature.toFixed(1)}</span>
            <div className="flex gap-2 flex-wrap">
              {[
                { v: 0.0, label: t("agents.create.deterministic"), testId: "button-temp-deterministic" },
                { v: 0.5, label: t("agents.create.creative"), testId: "button-temp-creative" },
                { v: 1.0, label: t("agents.create.moreCreative"), testId: "button-temp-more-creative" },
                ...(openai ? [{ v: 2.0, label: "Very Creative", testId: "button-temp-very-creative" }] : []),
              ].map((b) => (
                <Button key={b.testId} type="button" variant={value.temperature === b.v ? "default" : "outline"} size="sm" onClick={() => onChange({ temperature: b.v })} data-testid={b.testId}>
                  {b.label}
                </Button>
              ))}
            </div>
          </div>
        </div>
      </div>
    </div>
  );
}

// ── First message ────────────────────────────────────────────────────────────────────

/** The opening line, with the contact variables a campaign fills in. */
export function FirstMessageField({ value, onChange, id = "first-message" }: { value: Pick<CallFields, "firstMessage">; onChange: OnChange; id?: string }) {
  const { t } = useTranslation();
  return (
    <div className="space-y-2">
      <div className="flex items-center">
        <Label htmlFor={id}>{t("agents.create.firstMessage")}</Label>
        <InfoTooltip content={t("agents.create.firstMessageTooltipFull")} />
      </div>
      <Textarea
        id={id}
        placeholder={t("agents.create.firstMessagePlaceholder")}
        value={value.firstMessage}
        onChange={(e) => onChange({ firstMessage: e.target.value })}
        rows={2}
        data-testid="input-first-message"
      />
      <p className="text-xs text-muted-foreground">{t("agents.create.firstMessageTip")}</p>

      {/* Dynamic Variables Helper */}
      <div className="mt-3 p-3 bg-muted/50 rounded-md border border-muted">
        <p className="text-xs font-medium text-foreground mb-2">{t("agents.create.dynamicVariablesTitle")}</p>
        <div className="flex flex-wrap gap-1.5 mb-2">
          {["{{first_name}}", "{{last_name}}", "{{contact_name}}", "{{email}}", "{{phone}}", "{{city}}", "{{company}}"].map((variable) => (
            <Badge
              key={variable}
              variant="secondary"
              className="text-xs font-mono cursor-pointer hover-elevate"
              onClick={() => {
                const textarea = document.getElementById(id) as HTMLTextAreaElement | null;
                if (textarea) {
                  const start = textarea.selectionStart;
                  const end = textarea.selectionEnd;
                  onChange({ firstMessage: value.firstMessage.substring(0, start) + variable + value.firstMessage.substring(end) });
                }
              }}
              data-testid={`badge-variable-${variable.replace(/[{}]/g, "")}`}
            >
              {variable}
            </Badge>
          ))}
        </div>
        <p className="text-xs text-muted-foreground">{t("agents.create.dynamicVariablesFromCSV")}</p>
      </div>
    </div>
  );
}

// ── Call actions ─────────────────────────────────────────────────────────────────────

function ToolCheck({ checked, onChange, title, tip, description, testId }: {
  checked: boolean; onChange: (v: boolean) => void; title: string; tip?: string; description: string; testId: string;
}) {
  return (
    <label className="flex items-center gap-3 cursor-pointer" data-testid={`label-${testId}`}>
      <Checkbox checked={checked} onCheckedChange={(c) => onChange(c as boolean)} data-testid={`checkbox-${testId}`} />
      <div className="flex-1">
        <div className="flex items-center gap-1">
          <span className="text-sm font-medium">{title}</span>
          {tip && <InfoTooltip content={tip} />}
        </div>
        <p className="text-xs text-muted-foreground">{description}</p>
      </div>
    </label>
  );
}

/**
 * What an incoming agent may do during a call: transfer, language detection, end the call, book appointments, and
 * send an email / WhatsApp from a template. `include`: an AI employee sets booking and transfer with its own tools,
 * so its Phone card leaves those two out.
 */
export function CallActionsSection({ value, onChange, opts, include = { transfer: true, booking: true } }: {
  value: CallFields; onChange: OnChange; opts: CallSettingsOptions; include?: { transfer: boolean; booking: boolean };
}) {
  const { t } = useTranslation();
  const { emailTemplates, hasEmailTemplates, isWhatsAppActive, whatsappTemplates } = opts;
  return (
    <div className="space-y-4">
      {include.transfer && (
        <div className="space-y-3">
          <ToolCheck checked={value.transferEnabled} onChange={(v) => onChange({ transferEnabled: v })} testId="enable-transfer"
            title={t("agents.systemTools.enableCallTransfer")} tip={t("agents.systemTools.callTransferTooltip")} description={t("agents.systemTools.callTransferDescription")} />
          {value.transferEnabled && (
            <div className="ml-7 space-y-2">
              <Label htmlFor="transfer-phone" className="text-sm font-normal">
                {t("agents.systemTools.transferPhoneNumber")} <span className="text-destructive">*</span>
              </Label>
              <Input
                id="transfer-phone"
                placeholder="+1234567890"
                value={value.transferPhoneNumber}
                onChange={(e) => onChange({ transferPhoneNumber: e.target.value })}
                data-testid="input-transfer-phone"
              />
              <p className="text-xs text-muted-foreground">{t("agents.systemTools.transferPhoneHint")}</p>
            </div>
          )}
        </div>
      )}

      <ToolCheck checked={value.detectLanguageEnabled} onChange={(v) => onChange({ detectLanguageEnabled: v })} testId="enable-language-detection"
        title={t("agents.create.enableLanguageDetection")} tip={t("agents.systemTools.languageDetectionTooltip")} description={t("agents.systemTools.languageDetectionDescription")} />

      <ToolCheck checked={value.endConversationEnabled} onChange={(v) => onChange({ endConversationEnabled: v })} testId="enable-end-conversation"
        title={t("agents.systemTools.enableEndConversation")} tip={t("agents.systemTools.endConversationTooltip")} description={t("agents.systemTools.endConversationDescription")} />

      {include.booking && (
        <ToolCheck checked={value.appointmentBookingEnabled} onChange={(v) => onChange({ appointmentBookingEnabled: v })} testId="enable-appointment-booking"
          title={t("agents.systemTools.enableAppointmentBooking")} tip={t("agents.systemTools.appointmentBookingTooltip")} description={t("agents.systemTools.appointmentBookingDescription")} />
      )}

      {hasEmailTemplates && (
        <div className="space-y-2">
          <ToolCheck
            checked={value.messagingEmailEnabled}
            onChange={(v) => onChange({ messagingEmailEnabled: v, messagingEmailTemplate: v ? value.messagingEmailTemplate : "" })}
            testId="enable-messaging-email"
            title={t("agents.systemTools.enableMessagingEmail", "Enable Email Sending")}
            description={t("agents.systemTools.messagingEmailDescription", "Allow this agent to send emails to callers using your email templates.")}
          />
          {value.messagingEmailEnabled && (
            <div className="ml-8">
              <Label className="text-xs text-muted-foreground mb-1 block">{t("agents.systemTools.selectEmailTemplate", "Select Email Template")} <span className="text-destructive">*</span></Label>
              <Select value={value.messagingEmailTemplate} onValueChange={(v) => onChange({ messagingEmailTemplate: v })}>
                <SelectTrigger data-testid="select-email-template">
                  <SelectValue placeholder={t("agents.systemTools.selectTemplatePlaceholder", "Choose a template...")} />
                </SelectTrigger>
                <SelectContent>
                  {emailTemplates.map((template) => (
                    <SelectItem key={template.id || template.name} value={template.name} data-testid={`select-email-template-${template.name}`}>
                      {template.name}
                    </SelectItem>
                  ))}
                </SelectContent>
              </Select>
            </div>
          )}
        </div>
      )}

      {isWhatsAppActive && (
        <div className="space-y-2">
          <ToolCheck
            checked={value.messagingWhatsappEnabled}
            onChange={(v) => onChange({ messagingWhatsappEnabled: v, messagingWhatsappTemplate: v ? value.messagingWhatsappTemplate : "" })}
            testId="enable-messaging-whatsapp"
            title={t("agents.systemTools.enableMessagingWhatsapp", "Enable WhatsApp Sending")}
            description={t("agents.systemTools.messagingWhatsappDescription", "Allow this agent to send WhatsApp messages to callers via WhatsWay.")}
          />
          {value.messagingWhatsappEnabled && whatsappTemplates.length > 0 && (
            <WhatsAppTemplateFields value={value} onChange={onChange} templates={whatsappTemplates} />
          )}
        </div>
      )}
    </div>
  );
}

function WhatsAppTemplateFields({ value, onChange, templates }: { value: CallFields; onChange: OnChange; templates: WhatsAppTemplate[] }) {
  const { t } = useTranslation();
  const varIndices = value.messagingWhatsappTemplate ? getWhatsAppTemplateVariables(templates, value.messagingWhatsappTemplate) : [];
  const buttonVarDefs = value.messagingWhatsappTemplate ? getWhatsAppTemplateButtonVariables(templates, value.messagingWhatsappTemplate) : [];
  const currentVars = parseWhatsAppVariables(value.messagingWhatsappVariables);
  const bodyComponent = templates.find((x) => x.name === value.messagingWhatsappTemplate)?.components?.find((c: any) => c.type === "BODY");
  const setVars = (updated: Record<string, VarConfig>) => onChange({ messagingWhatsappVariables: JSON.stringify(updated) });
  return (
    <div className="ml-8 space-y-3">
      <div>
        <Label className="text-xs text-muted-foreground mb-1 block">{t("agents.systemTools.selectWhatsappTemplate", "Select WhatsApp Template")} <span className="text-destructive">*</span></Label>
        <Select
          value={value.messagingWhatsappTemplate}
          onValueChange={(name) => {
            const idx = getWhatsAppTemplateVariables(templates, name);
            const btns = getWhatsAppTemplateButtonVariables(templates, name);
            const existing = parseWhatsAppVariables(value.messagingWhatsappVariables);
            const next: Record<string, VarConfig> = {};
            idx.forEach((i) => { next[String(i)] = existing[String(i)] || { mode: "collect", value: "" }; });
            btns.forEach((btn) => {
              const key = `btn_${btn.index}`;
              next[key] = existing[key] || { mode: "fixed", value: "", componentType: "button" };
            });
            const hasVars = idx.length > 0 || btns.length > 0;
            onChange({ messagingWhatsappTemplate: name, messagingWhatsappVariables: hasVars ? JSON.stringify(next) : "" });
          }}
        >
          <SelectTrigger data-testid="select-whatsapp-template">
            <SelectValue placeholder={t("agents.systemTools.selectTemplatePlaceholder", "Choose a template...")} />
          </SelectTrigger>
          <SelectContent>
            {templates.map((template) => (
              <SelectItem key={template.name} value={template.name} data-testid={`select-whatsapp-template-${template.name}`}>
                {template.name}
              </SelectItem>
            ))}
          </SelectContent>
        </Select>
      </div>
      {(varIndices.length > 0 || buttonVarDefs.length > 0) && (
        <div className="space-y-2 p-3 rounded-md border bg-muted/30">
          {varIndices.length > 0 && (
            <>
              <Label className="text-xs font-medium block">Template Variables</Label>
              {bodyComponent?.text && <p className="text-xs text-muted-foreground italic break-words">{bodyComponent.text}</p>}
              <p className="text-xs text-muted-foreground">For each variable, choose whether to use a fixed value or let the AI collect it from the caller.</p>
              {varIndices.map((idx) => {
                const varConfig = currentVars[String(idx)] || { mode: "collect" as const, value: "" };
                return (
                  <div key={idx} className="space-y-1.5">
                    <div className="flex items-center gap-2">
                      <span className="text-xs font-mono text-muted-foreground whitespace-nowrap">{`{{${idx}}}`}</span>
                      <Select value={varConfig.mode} onValueChange={(mode) => setVars({ ...currentVars, [String(idx)]: { ...varConfig, mode: mode as "fixed" | "collect", value: "" } })}>
                        <SelectTrigger className="w-[160px] text-xs" data-testid={`select-whatsapp-var-mode-${idx}`}>
                          <SelectValue />
                        </SelectTrigger>
                        <SelectContent>
                          <SelectItem value="fixed">Fixed value</SelectItem>
                          <SelectItem value="collect">Collect from caller</SelectItem>
                        </SelectContent>
                      </Select>
                      <Input
                        value={varConfig.value}
                        onChange={(e) => setVars({ ...currentVars, [String(idx)]: { ...varConfig, value: e.target.value } })}
                        placeholder={varConfig.mode === "fixed" ? "Enter exact value (e.g. SAVE20)" : "Describe what to collect (e.g. Customer name)"}
                        className="text-sm flex-1"
                        data-testid={`input-whatsapp-var-${idx}`}
                      />
                    </div>
                  </div>
                );
              })}
            </>
          )}
          {buttonVarDefs.length > 0 && (
            <div className={varIndices.length > 0 ? "pt-2 mt-2 border-t" : ""}>
              <Label className="text-xs font-medium block">Button Variables</Label>
              <p className="text-xs text-muted-foreground mb-2">URL buttons with dynamic parameters require a value for the variable portion of the URL.</p>
              {buttonVarDefs.map((btn) => {
                const key = `btn_${btn.index}`;
                const btnConfig = currentVars[key] || { mode: "fixed" as const, value: "", componentType: "button" };
                return (
                  <div key={key} className="space-y-1.5">
                    <div className="flex items-center gap-2">
                      <span className="text-xs font-mono text-muted-foreground whitespace-nowrap truncate max-w-[140px]" title={btn.url}>{btn.label}</span>
                      <Input
                        value={btnConfig.value}
                        onChange={(e) => setVars({ ...currentVars, [key]: { mode: "fixed", value: e.target.value, componentType: "button" } })}
                        placeholder={`Dynamic URL value (e.g. order-123)`}
                        className="text-sm flex-1"
                        data-testid={`input-whatsapp-btn-var-${btn.index}`}
                      />
                    </div>
                    <p className="text-xs text-muted-foreground ml-1 break-all">{btn.url}</p>
                  </div>
                );
              })}
            </div>
          )}
        </div>
      )}
    </div>
  );
}
