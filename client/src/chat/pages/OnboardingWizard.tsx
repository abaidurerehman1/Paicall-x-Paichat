import { useState } from "react";
import { Navigate, useNavigate } from "@/chat/lib/router";
import { useAuth } from "@/chat/contexts/AuthContext";
import { api, authApi } from "@/chat/lib/api";
import { Button } from "@/chat/components/ui/button";
import { Input } from "@/chat/components/ui/input";
import { Label } from "@/chat/components/ui/label";
import { Textarea } from "@/chat/components/ui/textarea";
import { Card, CardContent, CardHeader, CardTitle } from "@/chat/components/ui/card";
import { Building2, Palette, FileText, Check } from "lucide-react";
import { useToast } from "@/chat/hooks/use-toast";
import { DOCS_ONLY_HINT } from "@/chat/lib/docsPrompt";

const steps = [
  { title: "Business", icon: Building2 },
  { title: "Branding", icon: Palette },
  { title: "Knowledge", icon: FileText },
  { title: "Done", icon: Check },
];

const OnboardingWizard = () => {
  const { user, loading: authLoading, refreshUser } = useAuth();
  const navigate = useNavigate();
  const { toast } = useToast();
  const [step, setStep] = useState(0);
  const [loading, setLoading] = useState(false);
  const [businessName, setBusinessName] = useState("");
  const [chatbotName, setChatbotName] = useState("");
  const [primaryColor, setPrimaryColor] = useState("#0f766e");
  const [welcome, setWelcome] = useState("Hi! How can I help?");
  const [knowledgeText, setKnowledgeText] = useState("");

  if (authLoading) {
    return (
      <div className="min-h-[60vh] flex items-center justify-center">
        <div className="h-8 w-8 animate-spin rounded-full border-4 border-primary border-t-transparent" />
      </div>
    );
  }
  if (!user) return <Navigate to="/login" replace />;
  if (user.onboarding_completed) return <Navigate to="/dashboard" replace />;

  const finish = async () => {
    setLoading(true);
    let botId: string | null = null;
    let rollbackOnFailure = false;
    try {
      await authApi.updateProfile({
        business_name: businessName || null,
      } as any);

      const bot = await api<{ data: { id: string } }>("/api/chatbots", {
        method: "POST",
        body: JSON.stringify({
          name: chatbotName || `${businessName || "My"} Assistant`,
          system_prompt: DOCS_ONLY_HINT,
          welcome_message: welcome,
          primary_color: primaryColor,
          chatbot_type: "knowledge",
        }),
      });
      botId = bot.data.id;

      if (knowledgeText.trim()) {
        rollbackOnFailure = true;
        await api("/api/knowledge/text", {
          method: "POST",
          body: JSON.stringify({
            file_name: "Onboarding details",
            content: knowledgeText,
            chatbot_id: botId,
          }),
        });
        rollbackOnFailure = false;
      }

      await authApi.updateProfile({ onboarding_completed: true } as any);
      await refreshUser();
      toast({ title: "You're all set!" });
      navigate(`/dashboard/chatbots/chat/${botId}`);
    } catch (e: any) {
      if (rollbackOnFailure && botId) {
        try {
          await api(`/api/chatbots/${botId}?purge_knowledge=1`, { method: "DELETE" });
        } catch {
          /* best-effort rollback */
        }
      }
      toast({
        title: "Setup failed",
        description: e.message || "Chatbot was not created. Please try again.",
        variant: "destructive",
      });
    } finally {
      setLoading(false);
    }
  };

  return (
    <div className="min-h-[60vh] flex items-center justify-center p-6 bg-muted/30">
      <Card className="w-full max-w-lg">
        <CardHeader>
          <CardTitle>Welcome — set up your first bot</CardTitle>
          <div className="flex gap-2 mt-4">
            {steps.map((s, i) => (
              <div
                key={s.title}
                className={`flex-1 h-1.5 rounded-full ${i <= step ? "bg-primary" : "bg-muted"}`}
              />
            ))}
          </div>
        </CardHeader>
        <CardContent className="space-y-4">
          {step === 0 && (
            <>
              <div className="space-y-2">
                <Label>Business name</Label>
                <Input value={businessName} onChange={(e) => setBusinessName(e.target.value)} />
              </div>
              <div className="space-y-2">
                <Label>Chatbot name</Label>
                <Input
                  value={chatbotName}
                  onChange={(e) => setChatbotName(e.target.value)}
                  placeholder="Support Bot"
                />
              </div>
            </>
          )}
          {step === 1 && (
            <>
              <div className="space-y-2">
                <Label>Primary color</Label>
                <Input type="color" value={primaryColor} onChange={(e) => setPrimaryColor(e.target.value)} />
              </div>
              <div className="space-y-2">
                <Label>Welcome message</Label>
                <Input value={welcome} onChange={(e) => setWelcome(e.target.value)} />
              </div>
            </>
          )}
          {step === 2 && (
            <div className="space-y-2">
              <Label>Paste business details / FAQ (optional)</Label>
              <Textarea
                rows={8}
                value={knowledgeText}
                onChange={(e) => setKnowledgeText(e.target.value)}
                placeholder="Products, policies, hours…"
              />
            </div>
          )}
          {step === 3 && (
            <p className="text-sm text-muted-foreground">
              Ready to create <strong>{chatbotName || "your assistant"}</strong> for{" "}
              <strong>{businessName || "your business"}</strong>.
            </p>
          )}

          <div className="flex justify-between pt-2">
            <Button variant="ghost" disabled={step === 0 || loading} onClick={() => setStep((s) => s - 1)}>
              Back
            </Button>
            {step < 3 ? (
              <Button onClick={() => setStep((s) => s + 1)}>Continue</Button>
            ) : (
              <Button onClick={finish} disabled={loading}>
                {loading ? "Creating..." : "Finish"}
              </Button>
            )}
          </div>
        </CardContent>
      </Card>
    </div>
  );
};

export default OnboardingWizard;
