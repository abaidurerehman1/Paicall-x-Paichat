/**
 * CMP-02: public pages behind links in messages.
 *   /u/:token        preference centre: unsubscribed / resubscribe (the link in every marketing email)
 *   /confirm/:token  double opt-in confirmation
 * No sign-in; the signed token says who and which channel.
 */
import { useEffect, useState } from "react";
import { useRoute } from "wouter";
import { CheckCircle2, Loader2 } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Card } from "@/components/ui/card";

type State = { business: string | null; channel: string; address: string; subscribed: boolean; canResubscribe: boolean };
const CHANNEL: Record<string, string> = { email: "emails", sms: "text messages", whatsapp: "WhatsApp messages" };

async function api(path: string, body?: unknown) {
  const res = await fetch(path, { method: body === undefined ? "GET" : "POST", headers: { "Content-Type": "application/json" }, body: body === undefined ? undefined : JSON.stringify(body) });
  const data = await res.json().catch(() => ({}));
  if (!res.ok) throw new Error(data.error || "Something went wrong");
  return data.data;
}

function Shell({ children }: { children: React.ReactNode }) {
  return <div className="min-h-screen bg-background flex items-center justify-center p-4"><Card className="w-full max-w-md p-6 space-y-4">{children}</Card></div>;
}

export function PreferenceCentrePage() {
  const [, params] = useRoute("/u/:token");
  const token = params?.token ?? "";
  const [state, setState] = useState<State | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    // Opening the link from the email is the unsubscribe request: apply it, then show the result.
    api(`/api/public/messaging/preferences/${token}`)
      .then((s: State) => (s.subscribed ? api(`/api/public/messaging/preferences/${token}`, { subscribed: false }) : s))
      .then(setState)
      .catch((e) => setError(e.message));
  }, [token]);

  const change = async (subscribed: boolean) => {
    setBusy(true);
    try { setState(await api(`/api/public/messaging/preferences/${token}`, { subscribed })); } catch (e: any) { setError(e.message); } finally { setBusy(false); }
  };

  if (error) return <Shell><h1 className="text-lg font-semibold">This link doesn't work</h1><p className="text-sm text-muted-foreground" data-testid="text-pref-error">{error}</p></Shell>;
  if (!state) return <Shell><div className="flex justify-center py-6"><Loader2 className="h-5 w-5 animate-spin text-muted-foreground" /></div></Shell>;
  const what = CHANNEL[state.channel] ?? "messages";
  return (
    <Shell>
      <h1 className="text-xl font-semibold">{state.subscribed ? "You're subscribed" : "You're unsubscribed"}</h1>
      <p className="text-sm text-muted-foreground" data-testid="text-pref-state">
        {state.subscribed
          ? `${state.address} gets marketing ${what} from ${state.business ?? "this sender"}.`
          : `${state.address} won't get marketing ${what} from ${state.business ?? "this sender"} any more.`}
      </p>
      {state.subscribed ? (
        <Button variant="outline" onClick={() => change(false)} disabled={busy} data-testid="button-pref-unsubscribe">Unsubscribe</Button>
      ) : state.canResubscribe ? (
        <Button variant="outline" onClick={() => change(true)} disabled={busy} data-testid="button-pref-resubscribe">Unsubscribed by mistake? Resubscribe</Button>
      ) : null}
    </Shell>
  );
}

export function ConfirmSubscriptionPage() {
  const [, params] = useRoute("/confirm/:token");
  const [result, setResult] = useState<{ business: string | null; address: string } | null>(null);
  const [error, setError] = useState<string | null>(null);
  useEffect(() => {
    api(`/api/public/messaging/confirm/${params?.token ?? ""}`, {}).then(setResult).catch((e) => setError(e.message));
  }, [params?.token]);
  if (error) return <Shell><h1 className="text-lg font-semibold">This link doesn't work</h1><p className="text-sm text-muted-foreground">{error}</p></Shell>;
  if (!result) return <Shell><div className="flex justify-center py-6"><Loader2 className="h-5 w-5 animate-spin text-muted-foreground" /></div></Shell>;
  return (
    <Shell>
      <div className="flex gap-3 items-start" data-testid="text-confirmed">
        <CheckCircle2 className="h-6 w-6 text-emerald-600 shrink-0" />
        <div>
          <h1 className="text-lg font-semibold">Subscription confirmed</h1>
          <p className="text-sm text-muted-foreground">{result.address} will get emails from {result.business ?? "this sender"}. Every email has a link to unsubscribe.</p>
        </div>
      </div>
    </Shell>
  );
}
