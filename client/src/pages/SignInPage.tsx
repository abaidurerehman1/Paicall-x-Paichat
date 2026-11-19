/**
 * Sign-in page built on the FullScreenSignup layout.
 *
 * Mirrors the auth contract LoginPage already uses: POST /api/auth/login, persist via
 * AuthStorage.setAuthData, then route admins to /admin and everyone else to /app.
 */
import { useState } from "react";
import { useLocation } from "wouter";
import { FullScreenSignup } from "@/components/ui/full-screen-signup";
import { AuthStorage } from "@/lib/auth-storage";
import { useToast } from "@/hooks/use-toast";

export default function SignInPage() {
  const [, setLocation] = useLocation();
  const { toast } = useToast();
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const handleSubmit = async ({ email, password }: { email: string; password: string }) => {
    setLoading(true);
    setError(null);
    try {
      const response = await fetch("/api/auth/login", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ email, password }),
      });
      const result = await response.json();

      if (!response.ok) {
        throw new Error(result.error || "Login failed");
      }

      AuthStorage.setAuthData(result.token, result.user, result.refreshToken, result.expiresIn);
      toast({ title: "Welcome back!", description: "Login successful" });

      const isAdmin = result.user.role === "admin" || result.user.role === "super_admin";
      setLocation(isAdmin ? "/admin" : "/app");
    } catch (err: any) {
      const message = err?.message || "Invalid credentials";
      setError(message);
      toast({ title: "Login failed", description: message, variant: "destructive" });
    } finally {
      setLoading(false);
    }
  };

  return (
    <FullScreenSignup
      headline="AI voice agents that answer, qualify and route real phone calls."
      title="Welcome back"
      subtitle="Sign in to your Atlas AI workspace"
      submitLabel="Sign in"
      minPasswordLength={1}
      loading={loading}
      error={error}
      footerPrompt="Don't have an account?"
      footerLinkLabel="Create one"
      footerLinkHref="/signup"
      onSubmit={handleSubmit}
    />
  );
}
