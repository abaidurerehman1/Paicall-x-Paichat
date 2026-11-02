/**
 * PRO-01: public page where anyone can ask never to be contacted through the platform's
 * prospecting tools. The opt-out applies in every workspace and is permanent.
 */
import { useState } from "react";
import { CheckCircle2, Loader2 } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Card } from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";

export default function ProspectingOptOutPage() {
  const [form, setForm] = useState({ email: "", phone: "", website: "", linkedin: "" });
  const [state, setState] = useState<{ status: "idle" | "sending" | "done" | "error"; message?: string }>({ status: "idle" });
  const filled = Object.values(form).some((v) => v.trim());

  const submit = async (e: React.FormEvent) => {
    e.preventDefault();
    setState({ status: "sending" });
    try {
      const res = await fetch("/api/public/prospecting/opt-out", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(form) });
      const data = await res.json().catch(() => ({}));
      setState(res.ok ? { status: "done", message: data.message } : { status: "error", message: data.error || "Something went wrong. Please try again." });
    } catch {
      setState({ status: "error", message: "Something went wrong. Please try again." });
    }
  };

  return (
    <div className="min-h-screen bg-background flex items-center justify-center p-4">
      <Card className="w-full max-w-md p-6 space-y-5">
        <div className="space-y-1">
          <h1 className="text-xl font-semibold">Don't contact me</h1>
          <p className="text-sm text-muted-foreground">
            Ask never to be contacted through this platform's prospecting tools. It applies to every business using the platform, and we delete prospecting data we hold about you. Fill in any of the details below.
          </p>
        </div>
        {state.status === "done" ? (
          <div className="flex gap-3 items-start text-sm" data-testid="text-optout-done">
            <CheckCircle2 className="h-5 w-5 text-emerald-600 shrink-0" />
            <p>{state.message}</p>
          </div>
        ) : (
          <form className="space-y-3" onSubmit={submit}>
            {([["email", "Email", "you@company.com"], ["phone", "Phone", "+44 20 7946 0000"], ["website", "Company website", "company.com"], ["linkedin", "LinkedIn profile", "linkedin.com/in/…"]] as const).map(([k, label, ph]) => (
              <div key={k} className="space-y-1">
                <Label htmlFor={`p-${k}`}>{label}</Label>
                <Input id={`p-${k}`} placeholder={ph} value={form[k]} onChange={(e) => setForm({ ...form, [k]: e.target.value })} data-testid={`input-public-${k}`} />
              </div>
            ))}
            {state.status === "error" && <p className="text-sm text-destructive" data-testid="text-optout-error">{state.message}</p>}
            <Button type="submit" className="w-full" disabled={!filled || state.status === "sending"} data-testid="button-public-optout">
              {state.status === "sending" && <Loader2 className="h-4 w-4 mr-2 animate-spin" />}Opt out
            </Button>
          </form>
        )}
        <p className="text-xs text-muted-foreground">We keep only a fingerprint of these details, so we can keep honouring your request.</p>
      </Card>
    </div>
  );
}
