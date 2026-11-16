/**
 * The chatbot's look and behaviour, shared by the chatbot builder (Config / Appearance tabs) and the AI employee form
 * (Website chat card): the welcome message, colour, who can use it, the name & email form, voice, and how creative
 * the answers are. One copy of the fields, so both places offer the same options.
 */
import { Checkbox } from "@/chat/components/ui/checkbox";
import { Input } from "@/chat/components/ui/input";
import { Label } from "@/chat/components/ui/label";
import { Slider } from "@/chat/components/ui/slider";

export interface ChatLook {
  welcomeMessage: string;
  primaryColor: string;
  isPublic: boolean;
  leadCapture: boolean;
  voiceEnabled: boolean;
}

/**
 * The Appearance fields. `showPublic`: the builder has its own "Public chatbot" tick; an AI employee's Website chat
 * switch is that setting, so its card leaves it out.
 */
export function ChatAppearanceFields({ value, onChange, showPublic = true }: {
  value: ChatLook; onChange: (patch: Partial<ChatLook>) => void; showPublic?: boolean;
}) {
  return (
    <div className="space-y-3">
      <div className="space-y-2">
        <Label>Welcome message</Label>
        <Input value={value.welcomeMessage} onChange={(e) => onChange({ welcomeMessage: e.target.value })} data-testid="input-chat-welcome" />
      </div>
      <div className="space-y-2">
        <Label>Primary color</Label>
        <Input type="color" value={value.primaryColor} onChange={(e) => onChange({ primaryColor: e.target.value })} data-testid="input-chat-color" />
      </div>
      {showPublic && (
        <label className="flex items-center gap-2 text-sm">
          <Checkbox checked={value.isPublic} onCheckedChange={(v) => onChange({ isPublic: Boolean(v) })} />
          Public chatbot
        </label>
      )}
      <label className="flex items-center gap-2 text-sm">
        <Checkbox checked={value.leadCapture} onCheckedChange={(v) => onChange({ leadCapture: Boolean(v) })} data-testid="check-chat-lead-capture" />
        Collect name & email before chat
      </label>
      <label className="flex items-center gap-2 text-sm">
        <Checkbox checked={value.voiceEnabled} onCheckedChange={(v) => onChange({ voiceEnabled: Boolean(v) })} data-testid="check-chat-voice" />
        Enable voice (mic + spoken replies by default)
      </label>
    </div>
  );
}

/** How creative the chatbot's answers are (0 = strictly the documents, 1 = freer). */
export function ChatTemperatureField({ value, onChange }: { value: number; onChange: (v: number) => void }) {
  return (
    <div className="space-y-2">
      <Label>Temperature ({value})</Label>
      <Slider value={[value]} min={0} max={1} step={0.05} onValueChange={(v) => onChange(v[0])} data-testid="slider-chat-temperature" />
    </div>
  );
}
