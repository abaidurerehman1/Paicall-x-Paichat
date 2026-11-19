/**
 * Sign-up page built on the FullScreenSignup layout.
 *
 * Registration on this backend is three calls, not one — the upstream snippet's single
 * email+password POST would not create an account:
 *   1. POST /api/auth/send-otp   { email, name }
 *   2. POST /api/auth/verify-otp { email, otpCode }
 *   3. POST /api/auth/register   { email, password, name }
 * So the form collects details first, then swaps to a code step. `name` is required by
 * /api/auth/register, which is why the layout renders its name field here.
 */
import { useState } from "react";
import { Link, useLocation } from "wouter";
import { FullScreenSignup } from "@/components/ui/full-screen-signup";
import { AuthStorage } from "@/lib/auth-storage";
import { useToast } from "@/hooks/use-toast";

type Draft = { email: string; password: string; name: string };

export default function SignUpPage() {
  const [, setLocation] = useLocation();
  const { toast } = useToast();
  const [step, setStep] = useState<"details" | "otp">("details");
  const [draft, setDraft] = useState<Draft | null>(null);
  const [otp, setOtp] = useState("");
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const handleDetails = async (values: Draft) => {
    setLoading(true);
    setError(null);
    try {
      const response = await fetch("/api/auth/send-otp", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ email: values.email, name: values.name }),
      });
      const result = await response.json();

      if (!response.ok) {
        const msg = result.error || "Failed to send verification code";
        throw new Error(result.code ? `${msg} (${result.code})` : msg);
      }

      setDraft(values);
      setStep("otp");
      setOtp("");
      toast({
        title: "Code sent!",
        description: result.devOtpHint
          ? `Dev mode: the OTP is printed in the server terminal (DEV_OTP_LOG_ONLY). (${values.email})`
          : `Check your email at ${values.email}`,
      });
    } catch (err: any) {
      const message = err?.message || "Failed to send verification code";
      setError(message);
      toast({ title: "Failed to send code", description: message, variant: "destructive" });
    } finally {
      setLoading(false);
    }
  };

  // Verification and registration are separate calls sharing one catch, so track which one
  // actually failed — otherwise a "Email already registered" reads as a bad OTP.
  const handleVerify = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!draft || otp.length !== 6) {
      setError("Please enter the 6-digit code.");
      return;
    }
    setLoading(true);
    setError(null);
    let otpVerified = false;
    try {
      const verifyResponse = await fetch("/api/auth/verify-otp", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ email: draft.email, otpCode: otp }),
      });
      const verifyResult = await verifyResponse.json();
      if (!verifyResponse.ok) {
        throw new Error(verifyResult.error || "Invalid verification code");
      }
      otpVerified = true;

      const registerResponse = await fetch("/api/auth/register", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ email: draft.email, password: draft.password, name: draft.name }),
      });
      const result = await registerResponse.json();
      if (!registerResponse.ok) {
        throw new Error(result.error || "Registration failed");
      }

      AuthStorage.setAuthData(result.token, result.user, result.refreshToken, result.expiresIn);
      toast({ title: "Account created!", description: `Welcome, ${result.user.name}` });

      const isAdmin = result.user.role === "admin" || result.user.role === "super_admin";
      setLocation(isAdmin ? "/admin" : "/app");
    } catch (err: any) {
      const message = err?.message || "Something went wrong";
      setError(message);
      toast({
        title: otpVerified ? "Registration failed" : "Verification failed",
        description: message,
        variant: "destructive",
      });
    } finally {
      setLoading(false);
    }
  };

  if (step === "details") {
    return (
      <FullScreenSignup
        headline="AI voice agents that answer, qualify and route real phone calls."
        title="Get Started"
        subtitle="Create your Atlas AI workspace"
        submitLabel="Create a new account"
        withName
        loading={loading}
        error={error}
        footerPrompt="Already have an account?"
        footerLinkLabel="Sign in"
        footerLinkHref="/signin"
        onSubmit={handleDetails}
      />
    );
  }

  return (
    <div className="min-h-screen flex items-center justify-center overflow-hidden p-4">
      <div className="w-full relative max-w-md overflow-hidden flex flex-col shadow-xl rounded-3xl bg-secondary text-secondary-foreground p-8 md:p-12">
        <h2 className="text-3xl font-medium mb-2 tracking-tight">Check your email</h2>
        <p className="opacity-80 mb-8 text-sm">
          We sent a 6-digit code to <span className="font-medium">{draft?.email}</span>
        </p>

        <form className="flex flex-col gap-4" onSubmit={handleVerify} noValidate>
          <div>
            <label htmlFor="otp" className="block text-sm mb-2">
              Verification code
            </label>
            <input
              id="otp"
              inputMode="numeric"
              autoComplete="one-time-code"
              maxLength={6}
              placeholder="123456"
              className="text-sm w-full py-2 px-3 border border-input rounded-lg bg-background text-foreground placeholder:text-muted-foreground tracking-[0.4em] text-center focus:outline-none focus:ring-1 focus:ring-orange-500 disabled:opacity-60"
              value={otp}
              onChange={(e) => setOtp(e.target.value.replace(/\D/g, "").slice(0, 6))}
              disabled={loading}
              data-testid="input-signup-otp"
            />
          </div>

          {error && (
            <p role="alert" className="text-red-500 text-sm">
              {error}
            </p>
          )}

          <button
            type="submit"
            disabled={loading || otp.length !== 6}
            className="w-full bg-orange-500 hover:bg-orange-600 disabled:opacity-60 disabled:cursor-not-allowed text-white font-medium py-2 px-4 rounded-lg transition-colors"
            data-testid="button-signup-verify"
          >
            {loading ? "Please wait…" : "Verify and create account"}
          </button>

          <button
            type="button"
            onClick={() => { setStep("details"); setError(null); }}
            className="text-sm underline opacity-80 hover:opacity-100"
            disabled={loading}
          >
            Use a different email
          </button>

          <div className="text-center text-sm opacity-80">
            Already have an account?{" "}
            <Link href="/signin" className="text-secondary-foreground font-medium underline">
              Sign in
            </Link>
          </div>
        </form>
      </div>
    </div>
  );
}
