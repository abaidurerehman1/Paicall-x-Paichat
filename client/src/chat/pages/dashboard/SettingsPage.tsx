import { useEffect, useState } from "react";
import { useAuth } from "@/chat/contexts/AuthContext";
import { api, authApi } from "@/chat/lib/api";
import { Button } from "@/chat/components/ui/button";
import { Card, CardContent, CardHeader, CardTitle } from "@/chat/components/ui/card";
import { Input } from "@/chat/components/ui/input";
import { Label } from "@/chat/components/ui/label";
import { Separator } from "@/chat/components/ui/separator";
import { useToast } from "@/chat/hooks/use-toast";
import { Loader2 } from "lucide-react";
import { PASSWORD_HINT, feedbackMessageSchema, feedbackRatingSchema, fullNameSchema, strongPasswordSchema } from "@/chat/lib/validation";
import {
  AlertDialog, AlertDialogAction, AlertDialogCancel, AlertDialogContent,
  AlertDialogDescription, AlertDialogFooter, AlertDialogHeader, AlertDialogTitle, AlertDialogTrigger,
} from "@/chat/components/ui/alert-dialog";

const SettingsPage = () => {
  const { user, signOut, refreshUser } = useAuth();
  const { toast } = useToast();
  const [fullName, setFullName] = useState("");
  const [businessName, setBusinessName] = useState("");
  const [password, setPassword] = useState("");
  const [currentPassword, setCurrentPassword] = useState("");
  const [saving, setSaving] = useState(false);
  const [feedback, setFeedback] = useState("");
  const [rating, setRating] = useState("");

  useEffect(() => {
    setFullName(user?.full_name || "");
    setBusinessName(user?.business_name || "");
  }, [user]);

  const saveProfile = async () => {
    const parsed = fullNameSchema.safeParse(fullName);
    if (!parsed.success) {
      toast({ title: "Validation Error", description: parsed.error.errors[0].message, variant: "destructive" });
      return;
    }
    setSaving(true);
    try {
      await authApi.updateProfile({ full_name: parsed.data, business_name: businessName });
      await refreshUser();
      toast({ title: "Profile updated" });
    } catch (e: any) {
      toast({ title: "Error", description: e.message, variant: "destructive" });
    } finally {
      setSaving(false);
    }
  };

  const savePassword = async () => {
    const parsed = strongPasswordSchema.safeParse(password);
    if (!parsed.success) {
      toast({ title: "Validation Error", description: parsed.error.errors[0].message, variant: "destructive" });
      return;
    }
    try {
      await api("/api/auth/change-password", {
        method: "POST",
        body: JSON.stringify({ current_password: currentPassword || undefined, new_password: parsed.data }),
      });
      setPassword("");
      setCurrentPassword("");
      toast({ title: "Password updated" });
    } catch (e: any) {
      toast({ title: "Error", description: e.message, variant: "destructive" });
    }
  };

  const sendFeedback = async () => {
    const ratingParsed = feedbackRatingSchema.safeParse(rating);
    if (!ratingParsed.success) {
      toast({ title: "Validation Error", description: ratingParsed.error.errors[0].message, variant: "destructive" });
      return;
    }
    const messageParsed = feedbackMessageSchema.safeParse(feedback);
    if (!messageParsed.success) {
      toast({ title: "Validation Error", description: messageParsed.error.errors[0].message, variant: "destructive" });
      return;
    }
    try {
      await api("/api/feedback", {
        method: "POST",
        body: JSON.stringify({
          message: messageParsed.data,
          rating: Number(ratingParsed.data),
          email: user?.email,
        }),
      });
      setFeedback("");
      setRating("");
      toast({ title: "Thanks for your feedback" });
    } catch (e: any) {
      toast({ title: "Error", description: e.message, variant: "destructive" });
    }
  };

  return (
    <div className="space-y-6 max-w-2xl">
      <div>
        <h1 className="text-2xl font-display font-bold">Settings</h1>
        <p className="text-muted-foreground mt-1">Manage your account.</p>
      </div>

      <Card>
        <CardHeader><CardTitle className="font-display">Profile</CardTitle></CardHeader>
        <CardContent className="space-y-4">
          <div className="space-y-2">
            <Label>Full name</Label>
            <Input value={fullName} onChange={(e) => setFullName(e.target.value)} />
          </div>
          <div className="space-y-2">
            <Label>Business name</Label>
            <Input value={businessName} onChange={(e) => setBusinessName(e.target.value)} />
          </div>
          <div className="space-y-2">
            <Label>Email</Label>
            <Input value={user?.email || ""} disabled />
          </div>
          <Button onClick={saveProfile} disabled={saving}>
            {saving && <Loader2 className="h-4 w-4 animate-spin mr-1" />}
            Save changes
          </Button>
        </CardContent>
      </Card>

      <Card>
        <CardHeader><CardTitle className="font-display">Password</CardTitle></CardHeader>
        <CardContent className="space-y-4">
          <div className="space-y-2">
            <Label>Current password</Label>
            <Input type="password" value={currentPassword} onChange={(e) => setCurrentPassword(e.target.value)} />
          </div>
          <div className="space-y-2">
            <Label>New password</Label>
            <Input type="password" value={password} onChange={(e) => setPassword(e.target.value)} />
            <p className="text-xs text-muted-foreground">{PASSWORD_HINT}</p>
          </div>
          <Button onClick={savePassword} disabled={password.length < 8}>Update password</Button>
        </CardContent>
      </Card>

      <Card>
        <CardHeader><CardTitle className="font-display">Feedback</CardTitle></CardHeader>
        <CardContent className="space-y-4">
          <div className="space-y-2">
            <Label htmlFor="feedbackRating">Rating (1–5)</Label>
            <Input
              id="feedbackRating"
              type="text"
              inputMode="numeric"
              maxLength={1}
              value={rating}
              onChange={(e) => {
                const next = e.target.value;
                if (next === "" || /^[1-5]$/.test(next)) setRating(next);
              }}
              onKeyDown={(e) => {
                if (e.key.length === 1 && !/[1-5]/.test(e.key)) e.preventDefault();
              }}
              placeholder="1–5"
            />
            <p className="text-xs text-muted-foreground">Enter only 1, 2, 3, 4, or 5.</p>
          </div>
          <div className="space-y-2">
            <Label htmlFor="feedbackMessage">Message</Label>
            <Input
              id="feedbackMessage"
              value={feedback}
              onChange={(e) => setFeedback(e.target.value)}
              placeholder="How can we improve?"
            />
            <p className="text-xs text-muted-foreground">Write a short note — not only numbers.</p>
          </div>
          <Button onClick={sendFeedback} disabled={!feedback.trim() || !rating}>Submit feedback</Button>
        </CardContent>
      </Card>

      <Separator />

      <AlertDialog>
        <AlertDialogTrigger asChild>
          <Button variant="destructive">Sign out</Button>
        </AlertDialogTrigger>
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle>Sign out?</AlertDialogTitle>
            <AlertDialogDescription>You can sign back in anytime.</AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel>Cancel</AlertDialogCancel>
            <AlertDialogAction onClick={() => signOut()}>Sign out</AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
    </div>
  );
};

export default SettingsPage;
