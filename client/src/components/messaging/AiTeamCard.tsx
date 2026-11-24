/**
 * Settings → Messaging: more than one AI employee on a channel. Each channel keeps its main employee (chosen in its
 * own card, or by switching the channel on for an employee); the employees ticked here answer too. Each new
 * conversation goes to the one whose role and documents fit what the customer wrote; the main one answers greetings
 * and anything unclear. Server: server/conversations-ai/routing.ts.
 */
import { useMutation, useQuery } from "@tanstack/react-query";
import { Loader2, Users } from "lucide-react";
import { Checkbox } from "@/components/ui/checkbox";
import { DataCard } from "@/components/layout/DataCard";
import { apiRequest, queryClient } from "@/lib/queryClient";
import { useToast } from "@/hooks/use-toast";

const KEY = "/api/ai-routing";
const CHANNELS = [
  { key: "whatsapp", label: "WhatsApp" },
  { key: "sms", label: "SMS" },
  { key: "email", label: "Email" },
  { key: "messenger", label: "Messenger & Instagram" },
] as const;
type Channel = (typeof CHANNELS)[number]["key"];
type Employee = { chatbotId: string; name: string; role: string | null; active: boolean };
type Routing = { channels: Record<Channel, { main: string[]; team: string[] }>; employees: Employee[] };

/** The channel cards change a channel's main employee: this card shows it, so it reloads with them. */
export const refreshAiTeams = () => queryClient.invalidateQueries({ queryKey: [KEY] });

export function AiTeamCard() {
  const { toast } = useToast();
  const { data, isLoading } = useQuery<{ data: Routing }>({ queryKey: [KEY] });
  const save = useMutation({
    mutationFn: async (v: { channel: Channel; chatbotIds: string[] }) => (await apiRequest("PUT", KEY, v)).json(),
    onSuccess: () => { refreshAiTeams(); toast({ title: "Saved" }); },
    onError: (e) => toast({ title: "Not saved", description: e instanceof Error ? e.message : "Something went wrong", variant: "destructive" }),
  });
  const r = data?.data;
  const nameOf = (id: string) => r?.employees.find((e) => e.chatbotId === id)?.name ?? "An employee";

  return (
    <DataCard icon={Users} title="AI employees on each channel"
      description="Tick more employees to answer a channel together (the same as switching the channel on in the employee). Each new conversation goes to the employee whose role and documents fit the customer's question, and that employee keeps it. The main employee answers greetings and anything unclear.">
      {isLoading || !r ? <Loader2 className="h-5 w-5 animate-spin text-muted-foreground" /> : (
        <div className="grid gap-3 md:grid-cols-2" data-testid="ai-teams">
          {CHANNELS.map(({ key, label }) => {
            const { main, team } = r.channels[key];
            const others = r.employees.filter((e) => !main.includes(e.chatbotId));
            const toggle = (id: string, on: boolean) =>
              save.mutate({ channel: key, chatbotIds: on ? [...team, id] : team.filter((x) => x !== id) });
            return (
              <div key={key} className="space-y-2 rounded-md border p-3" data-testid={`ai-team-${key}`}>
                <div className="text-sm font-medium">{label}</div>
                {main.length ? (
                  <>
                    <div className="text-xs text-muted-foreground" data-testid={`ai-team-main-${key}`}>Main: {main.map(nameOf).join(", ")}</div>
                    {others.length ? others.map((e) => (
                      <label key={e.chatbotId} className="flex items-center gap-2 text-sm">
                        <Checkbox checked={team.includes(e.chatbotId)} disabled={save.isPending} onCheckedChange={(v) => toggle(e.chatbotId, v === true)}
                          data-testid={`checkbox-ai-team-${key}-${e.chatbotId}`} />
                        <span>{e.name}{e.role ? <span className="text-muted-foreground"> · {e.role}</span> : null}{!e.active && <span className="text-muted-foreground"> (paused)</span>}</span>
                      </label>
                    )) : <div className="text-xs text-muted-foreground">Create another AI employee to answer with it.</div>}
                  </>
                ) : (
                  <div className="text-xs text-muted-foreground" data-testid={`ai-team-off-${key}`}>
                    The AI doesn't answer {label} yet: switch it on for an employee (AI Employees) or in its card below.
                  </div>
                )}
              </div>
            );
          })}
        </div>
      )}
    </DataCard>
  );
}
