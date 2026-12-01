/**
 * The chatbot's look and behaviour, shared by the chatbot builder (Config / Appearance tabs) and the AI employee form
 * (Website chat card): the welcome message, colour, who can use it, the name & email form, voice, and how creative
 * the answers are. One copy of the fields, so both places offer the same options.
 */
import { Checkbox } from "@/chat/components/ui/checkbox";
import { Input } from "@/chat/components/ui/input";
import { Label } from "@/chat/components/ui/label";
import { Slider } from "@/chat/components/ui/slider";
import { useEffect, useState } from "react";

/** The colour as typed text: only a full #rrggbb is passed on, so a half-typed code never reaches the save. */
function HexInput({ value, onChange }: { value: string; onChange: (v: string) => void }) {
  const [text, setText] = useState(value);
  useEffect(() => setText(value), [value]);
  return (
    <Input className="w-32 font-mono uppercase" value={text} maxLength={7} aria-label="Colour hex code" data-testid="input-chat-color-hex"
      onChange={(e) => {
        const v = e.target.value.trim();
        setText(v);
        if (/^#[0-9a-f]{6}$/i.test(v)) onChange(v.toLowerCase());
      }}
      onBlur={() => setText(value)} />
  );
}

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
        {/* A swatch plus the hex value, instead of a full-width colour bar. */}
        <div className="flex items-center gap-2">
          <Input type="color" className="h-10 w-14 shrink-0 cursor-pointer p-1" value={value.primaryColor} onChange={(e) => onChange({ primaryColor: e.target.value })} aria-label="Pick a colour" data-testid="input-chat-color" />
          <HexInput value={value.primaryColor} onChange={(primaryColor) => onChange({ primaryColor })} />
        </div>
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
