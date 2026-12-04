/**
 * Login / Register — centered glass form on hero background.
 * Includes OTP registration and forgot-password flows.
 */
import { useState, useEffect } from "react";
import { useLocation } from "wouter";
import { motion } from "framer-motion";
import { useForm } from "react-hook-form";
import { zodResolver } from "@hookform/resolvers/zod";
import { z } from "zod";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs";
import { useToast } from "@/hooks/use-toast";
import { useSessionExpiredNotice } from "@/hooks/use-session-expired-notice";
import { useBranding } from "@/components/BrandingProvider";
import { AuthStorage } from "@/lib/auth-storage";
import { AILoadingAnimation } from "@/components/landing/AILoadingAnimation";
import { ArrowLeft, Eye, EyeOff, Mail, KeyRound, Loader2, Sparkles, AudioLines, ShieldCheck, Zap } from "lucide-react";
import { Link } from "wouter";
import { cn } from "@/lib/utils";

const brandHighlights = [
  { icon: AudioLines, title: "Natural voice conversations", description: "Human-like AI agents that handle calls end to end." },
  { icon: Zap, title: "Deploy in minutes", description: "Connect a number, pick a voice, launch your agent." },
  { icon: ShieldCheck, title: "Enterprise-grade reliability", description: "Secure infrastructure built to scale with your business." },
];

const loginSchema = z.object({
  email: z.string().email("Please enter a valid email"),
  password: z.string().min(1, "Password is required"),
});

const registerSchema = z
  .object({
    name: z.string().min(2, "Name must be at least 2 characters"),
    email: z.string().email("Please enter a valid email"),
    password: z.string().min(8, "Password must be at least 8 characters"),
    confirmPassword: z.string(),
  })
  .refine((data) => data.password === data.confirmPassword, {
    message: "Passwords don't match",
    path: ["confirmPassword"],
  });

const forgotPasswordSchema = z.object({
  email: z.string().email("Please enter a valid email"),
});

const resetPasswordSchema = z
  .object({
    otp: z.string().regex(/^\d{6}$/, "OTP must be 6 digits"),
    newPassword: z.string().min(8, "Password must be at least 8 characters"),
    confirmPassword: z.string(),
  })
  .refine((data) => data.newPassword === data.confirmPassword, {
    message: "Passwords don't match",
    path: ["confirmPassword"],
  });

type LoginFormData = z.infer<typeof loginSchema>;
type RegisterFormData = z.infer<typeof registerSchema>;
type ForgotPasswordFormData = z.infer<typeof forgotPasswordSchema>;
type ResetPasswordFormData = z.infer<typeof resetPasswordSchema>;

type ViewType = "login" | "register" | "register-otp" | "forgot-password" | "reset-password";

const fieldClass =
  "h-11 rounded-xl border border-white/10 bg-white/[0.04] text-white placeholder:text-slate-500 focus-visible:border-cyan-500/50 focus-visible:ring-2 focus-visible:ring-cyan-500/25";

export default function LoginPage() {
  const [location, setLocation] = useLocation();
  const initialTab = location === "/register" ? "register" : "login";
  const [activeView, setActiveView] = useState<ViewType>(initialTab);
  const [showPassword, setShowPassword] = useState(false);
  const [isLoading, setIsLoading] = useState(false);
  const [showLoadingAnimation, setShowLoadingAnimation] = useState(false);
  const [pendingRedirect, setPendingRedirect] = useState<string | null>(null);
  const [userName, setUserName] = useState<string>("");
  const [forgotPasswordEmail, setForgotPasswordEmail] = useState<string>("");
  const [otpTimer, setOtpTimer] = useState(0);
  const [registerOtpCode, setRegisterOtpCode] = useState<string>("");
  const [canResendOtp, setCanResendOtp] = useState(false);
  const { toast } = useToast();
  useSessionExpiredNotice();
  const { branding } = useBranding();

  useEffect(() => {
    if (otpTimer > 0) {
      const timer = setTimeout(() => setOtpTimer(otpTimer - 1), 1000);
      return () => clearTimeout(timer);
    } else if (otpTimer === 0 && (activeView === "register-otp" || activeView === "reset-password")) {
      setCanResendOtp(true);
    }
  }, [otpTimer, activeView]);

  const loginForm = useForm<LoginFormData>({
    resolver: zodResolver(loginSchema),
    defaultValues: { email: "", password: "" },
  });

  const registerForm = useForm<RegisterFormData>({
    resolver: zodResolver(registerSchema),
    defaultValues: { name: "", email: "", password: "", confirmPassword: "" },
  });

  const forgotPasswordForm = useForm<ForgotPasswordFormData>({
    resolver: zodResolver(forgotPasswordSchema),
    defaultValues: { email: "" },
  });

  const resetPasswordForm = useForm<ResetPasswordFormData>({
    resolver: zodResolver(resetPasswordSchema),
    defaultValues: { otp: "", newPassword: "", confirmPassword: "" },
  });

  const handleLoadingComplete = () => {
    if (pendingRedirect) {
      setLocation(pendingRedirect);
    }
  };

  const handleLogin = async (data: LoginFormData) => {
    setIsLoading(true);
    try {
      const response = await fetch("/api/auth/login", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(data),
      });

      const result = await response.json();

      if (!response.ok) {
        throw new Error(result.error || "Login failed");
      }

      AuthStorage.setAuthData(result.token, result.user, result.refreshToken, result.expiresIn);
      setUserName(result.user.name || result.user.email.split("@")[0]);

      toast({ title: "Welcome back!", description: "Login successful" });

      const redirectPath =
        result.user.role === "admin" || result.user.role === "super_admin" ? "/admin" : "/app";
      setPendingRedirect(redirectPath);
      setShowLoadingAnimation(true);
    } catch (error: any) {
      toast({
        title: "Login failed",
        description: error.message || "Invalid credentials",
        variant: "destructive",
      });
    } finally {
      setIsLoading(false);
    }
  };

  const handleSendRegistrationOTP = async (data: RegisterFormData) => {
    setIsLoading(true);
    try {
      const response = await fetch("/api/auth/send-otp", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          email: data.email,
          name: data.name,
        }),
      });

      const result = await response.json();

      if (!response.ok) {
        const msg = result.error || "Failed to send verification code";
        throw new Error(result.code ? `${msg} (${result.code})` : msg);
      }

      toast({
        title: "Code sent!",
        description: result.devOtpHint
          ? `Dev mode: open the terminal running the server — the OTP is printed there (DEV_OTP_LOG_ONLY). (${data.email})`
          : `Check your email at ${data.email}`,
      });

      setActiveView("register-otp");
      setOtpTimer(300);
      setCanResendOtp(false);
      setRegisterOtpCode("");
    } catch (error: any) {
      toast({
        title: "Failed to send code",
        description: error.message,
        variant: "destructive",
      });
    } finally {
      setIsLoading(false);
    }
  };

  const handleResendRegistrationOTP = async () => {
    const data = registerForm.getValues();
    setIsLoading(true);
    try {
      const response = await fetch("/api/auth/send-otp", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          email: data.email,
          name: data.name,
        }),
      });

      const result = await response.json();

      if (!response.ok) {
        const msg = result.error || "Failed to resend verification code";
        throw new Error(result.code ? `${msg} (${result.code})` : msg);
      }

      toast({
        title: "Code resent!",
        description: result.devOtpHint
          ? "Dev mode: new OTP is in the server terminal (DEV_OTP_LOG_ONLY)."
          : "A new verification code has been sent to your email",
      });

      setOtpTimer(300);
      setCanResendOtp(false);
      setRegisterOtpCode("");
    } catch (error: any) {
      toast({
        title: "Failed to resend code",
        description: error.message,
        variant: "destructive",
      });
    } finally {
      setIsLoading(false);
    }
  };

  const handleVerifyAndRegister = async (e: React.FormEvent) => {
    e.preventDefault();
    if (registerOtpCode.length !== 6) {
      toast({ title: "Invalid code", description: "Please enter a 6-digit code", variant: "destructive" });
      return;
    }

    setIsLoading(true);
    // Verification and registration are two separate calls sharing one catch block below —
    // this flag lets the catch tell which one actually failed instead of always blaming
    // verification, which is misleading when verification succeeded and only the
    // registration call (e.g. "Email already registered") failed.
    let otpVerified = false;
    try {
      const verifyResponse = await fetch("/api/auth/verify-otp", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          email: registerForm.getValues().email,
          otpCode: registerOtpCode,
        }),
      });

      const verifyResult = await verifyResponse.json();

      if (!verifyResponse.ok) {
        throw new Error(verifyResult.error || "Invalid verification code");
      }
      otpVerified = true;

      const registerData = registerForm.getValues();
      const registerResponse = await fetch("/api/auth/register", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          email: registerData.email,
          password: registerData.password,
          name: registerData.name,
        }),
      });

      const result = await registerResponse.json();

      if (!registerResponse.ok) {
        throw new Error(result.error || "Registration failed");
      }

      AuthStorage.setAuthData(result.token, result.user, result.refreshToken, result.expiresIn);
      setUserName(result.user.name || result.user.email.split("@")[0]);

      toast({
        title: "Account created!",
        description: `Welcome, ${result.user.name}`,
      });

      const redirectPath = (result.user.role === "admin" || result.user.role === "super_admin") ? "/admin" : "/app";
      setPendingRedirect(redirectPath);
      setShowLoadingAnimation(true);
    } catch (error: any) {
      toast({
        title: otpVerified ? "Registration failed" : "Verification failed",
        description: error.message,
        variant: "destructive",
      });
    } finally {
      setIsLoading(false);
    }
  };

  const handleBackToRegisterDetails = () => {
    setActiveView("register");
    setRegisterOtpCode("");
    setOtpTimer(0);
    setCanResendOtp(false);
  };

  const handleForgotPasswordSubmit = async (data: ForgotPasswordFormData) => {
    setIsLoading(true);
    try {
      const response = await fetch("/api/auth/forgot-password/send-otp", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ email: data.email }),
      });
      const result = await response.json();

      if (response.ok) {
        setForgotPasswordEmail(data.email);
        setOtpTimer(300);
        setCanResendOtp(false);
        setActiveView("reset-password");
        toast({
          title: "Code sent!",
          description: result.devOtpHint
            ? "Dev mode: OTP is in the server terminal (DEV_OTP_LOG_ONLY)."
            : "Check your email for the verification code",
        });
      } else {
        toast({
          title: "Failed to send code",
          description: result.error || "Something went wrong",
          variant: "destructive",
        });
      }
    } catch (error: any) {
      toast({
        title: "Failed to send code",
        description: error.message || "Something went wrong",
        variant: "destructive",
      });
    } finally {
      setIsLoading(false);
    }
  };

  const handleResendForgotPasswordOTP = async () => {
    if (otpTimer > 0) return;
    setIsLoading(true);
    try {
      const response = await fetch("/api/auth/forgot-password/send-otp", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ email: forgotPasswordEmail }),
      });
      const result = await response.json();

      if (response.ok) {
        setOtpTimer(300);
        setCanResendOtp(false);
        // The previous (now-invalid) code was left in the field otherwise, submittable
        // without the user realizing it no longer matches what was just re-sent.
        resetPasswordForm.setValue("otp", "");
        toast({
          title: "Code resent!",
          description: result.devOtpHint
            ? "Dev mode: new OTP is in the server terminal (DEV_OTP_LOG_ONLY)."
            : "Check your email for the new code",
        });
      } else {
        toast({
          title: "Failed to resend",
          description: result.error || "Something went wrong",
          variant: "destructive",
        });
      }
    } catch (error: any) {
      toast({
        title: "Failed to resend",
        description: error.message || "Something went wrong",
        variant: "destructive",
      });
    } finally {
      setIsLoading(false);
    }
  };

  const handleResetPassword = async (data: ResetPasswordFormData) => {
    setIsLoading(true);
    try {
      const verifyResponse = await fetch("/api/auth/forgot-password/verify-otp", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ email: forgotPasswordEmail, otpCode: data.otp }),
      });
      const verifyResult = await verifyResponse.json();

      if (!verifyResponse.ok) {
        toast({
          title: "Invalid code",
          description: verifyResult.error || "Please check the code and try again",
          variant: "destructive",
        });
        setIsLoading(false);
        return;
      }

      const resetResponse = await fetch("/api/auth/forgot-password/reset", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          email: forgotPasswordEmail,
          newPassword: data.newPassword,
        }),
      });
      const resetResult = await resetResponse.json();

      if (resetResponse.ok) {
        toast({ title: "Password reset!", description: "You can now login with your new password" });
        resetPasswordForm.reset();
        forgotPasswordForm.reset();
        setActiveView("login");
      } else {
        toast({
          title: "Failed to reset password",
          description: resetResult.error || "Something went wrong",
          variant: "destructive",
        });
      }
    } catch (error: any) {
      toast({
        title: "Failed to reset password",
        description: error.message || "Something went wrong",
        variant: "destructive",
      });
    } finally {
      setIsLoading(false);
    }
  };

  const getCardTitle = () => {
    switch (activeView) {
      case "login":
        return "Welcome back";
      case "register":
        return "Create account";
      case "register-otp":
        return "Verify email";
      case "forgot-password":
        return "Forgot password?";
      case "reset-password":
        return "Reset password";
    }
  };

  const getCardDescription = () => {
    switch (activeView) {
      case "login":
        return "Sign in to continue to your dashboard";
      case "register":
        return "Get started with your free account";
      case "register-otp":
        return `Enter the code sent to ${registerForm.getValues().email}`;
      case "forgot-password":
        return "Enter your email to receive a reset code";
      case "reset-password":
        return `Enter the code sent to ${forgotPasswordEmail}`;
    }
  };

  const primaryBtnClass =
    "h-12 w-full rounded-full border-0 bg-gradient-to-r from-blue-600 via-blue-500 to-blue-600 text-base font-semibold text-white shadow-lg shadow-blue-500/25 transition hover:from-blue-500 hover:via-blue-400 hover:to-blue-500 disabled:opacity-60";

  return (
    <>
      <AILoadingAnimation isVisible={showLoadingAnimation} onComplete={handleLoadingComplete} userName={userName} />

      <div className="relative min-h-screen overflow-hidden" data-testid="login-page">
        <div className="pointer-events-none fixed inset-0 hero-app-bg" aria-hidden />

        <div className="relative z-10 flex min-h-screen flex-col">
          <header className="flex shrink-0 items-center justify-between gap-4 border-b border-white/10 px-4 py-4 sm:px-6">
            <Link href="/">
              <Button
                variant="ghost"
                size="sm"
                className="text-foreground hover:bg-white/10 hover:text-white"
                data-testid="button-back-home"
              >
                <ArrowLeft className="mr-2 h-4 w-4" />
                Home
              </Button>
            </Link>
            <Link href="/" className="shrink-0" data-testid="link-logo">
              {(branding.logo_url_dark || branding.logo_url) && (
                <img
                  src={(branding.logo_url_dark || branding.logo_url) ?? undefined}
                  alt={branding.app_name || ""}
                  className="h-10 w-auto max-w-[190px] object-contain sm:h-11"
                />
              )}
            </Link>
          </header>

          <div className="relative flex flex-1 flex-col lg:flex-row">
            <div className="dark relative hidden shrink-0 overflow-hidden border-r border-white/10 px-12 py-14 lg:flex lg:w-[46%] lg:flex-col lg:justify-center xl:w-[42%]">
              <div className="hero-app-bg absolute inset-0" aria-hidden />
              <div className="pointer-events-none absolute -left-24 top-1/3 h-72 w-72 rounded-full bg-cyan-500/15 blur-[100px]" aria-hidden />
              <div className="pointer-events-none absolute -right-16 bottom-0 h-56 w-56 rounded-full bg-teal-500/10 blur-[90px]" aria-hidden />

              <motion.div
                initial={{ opacity: 0, y: 16 }}
                animate={{ opacity: 1, y: 0 }}
                transition={{ duration: 0.5 }}
                className="relative z-10 max-w-md"
              >
                <div className="mb-6 inline-flex items-center gap-2 rounded-full border border-cyan-400/20 bg-cyan-500/10 px-3 py-1.5 text-xs font-medium text-cyan-300">
                  <Sparkles className="h-3.5 w-3.5" />
                  AI Voice Agent Platform
                </div>

                <h1 className="font-heading text-3xl font-semibold leading-tight tracking-tight text-white xl:text-4xl">
                  Build AI voice agents that work for your business.
                </h1>
                <p className="font-body mt-4 text-base leading-relaxed text-slate-400">
                  Launch, manage, and scale intelligent phone agents that sound human and get things done.
                </p>

                <div className="mt-10 space-y-6">
                  {brandHighlights.map((item) => (
                    <div key={item.title} className="flex items-start gap-3.5">
                      <div className="flex h-10 w-10 shrink-0 items-center justify-center rounded-xl border border-white/10 bg-white/[0.04]">
                        <item.icon className="h-5 w-5 text-cyan-300" />
                      </div>
                      <div>
                        <p className="font-heading text-sm font-semibold text-white">{item.title}</p>
                        <p className="font-body mt-0.5 text-sm leading-relaxed text-slate-400">{item.description}</p>
                      </div>
                    </div>
                  ))}
                </div>
              </motion.div>
            </div>

            <div className="flex flex-1 items-center justify-center px-4 py-10 sm:px-8 sm:py-14">
              <div className="w-full max-w-[440px] space-y-8">
                <motion.div
                  initial={{ opacity: 0, y: 12 }}
                  animate={{ opacity: 1, y: 0 }}
                  transition={{ duration: 0.45 }}
                  key={activeView}
                >
                  <Card
                    className={cn(
                      "border border-white/10 bg-slate-950/80 shadow-[0_24px_80px_rgba(0,0,0,0.45)] backdrop-blur-xl",
                      "ring-1 ring-white/[0.04]",
                    )}
                    data-testid="login-card"
                  >
                    <CardHeader className="space-y-1 pb-4 text-center sm:text-left">
                      {(activeView === "forgot-password" || activeView === "reset-password") && (
                        <div className="mb-2 flex justify-center sm:justify-start">
                          <div className="flex h-14 w-14 items-center justify-center rounded-2xl border border-cyan-400/25 bg-gradient-to-br from-cyan-500/15 to-blue-600/10">
                            {activeView === "forgot-password" ? (
                              <Mail className="h-7 w-7 text-cyan-400" />
                            ) : (
                              <KeyRound className="h-7 w-7 text-cyan-400" />
                            )}
                          </div>
                        </div>
                      )}

                      <CardTitle className="font-heading text-2xl font-semibold tracking-tight text-white">{getCardTitle()}</CardTitle>
                      <CardDescription className="font-body text-sm leading-relaxed text-slate-500">{getCardDescription()}</CardDescription>
                    </CardHeader>

                    <CardContent className="pt-0">
                      {(activeView === "login" || activeView === "register") && (
                        <Tabs value={activeView} onValueChange={(v) => setActiveView(v as ViewType)}>
                          <TabsList className="mb-6 grid h-11 w-full grid-cols-2 rounded-full border border-white/10 bg-white/[0.04] p-1">
                            <TabsTrigger
                              value="login"
                              data-testid="tab-login"
                              className="rounded-full font-medium data-[state=active]:bg-gradient-to-r data-[state=active]:from-blue-600 data-[state=active]:to-blue-500 data-[state=active]:text-white data-[state=inactive]:text-slate-500"
                            >
                              Sign in
                            </TabsTrigger>
                            <TabsTrigger
                              value="register"
                              data-testid="tab-register"
                              className="rounded-full font-medium data-[state=active]:bg-gradient-to-r data-[state=active]:from-blue-600 data-[state=active]:to-blue-500 data-[state=active]:text-white data-[state=inactive]:text-slate-500"
                            >
                              Sign up
                            </TabsTrigger>
                          </TabsList>

                          <TabsContent value="login" className="mt-0 outline-none">
                            <form onSubmit={loginForm.handleSubmit(handleLogin)} className="space-y-4">
                              <div className="space-y-2">
                                <Label htmlFor="login-email" className="text-slate-700">
                                  Email
                                </Label>
                                <Input
                                  id="login-email"
                                  type="email"
                                  autoComplete="username"
                                  placeholder="you@example.com"
                                  className={fieldClass}
                                  aria-invalid={!!loginForm.formState.errors.email}
                                  aria-describedby={loginForm.formState.errors.email ? "login-email-error" : undefined}
                                  {...loginForm.register("email")}
                                  data-testid="input-login-email"
                                />
                                {loginForm.formState.errors.email && (
                                  <p id="login-email-error" className="text-sm text-red-400">{loginForm.formState.errors.email.message}</p>
                                )}
                              </div>

                              <div className="space-y-2">
                                <Label htmlFor="login-password" className="text-slate-700">
                                  Password
                                </Label>
                                <div className="relative">
                                  <Input
                                    id="login-password"
                                    type={showPassword ? "text" : "password"}
                                    autoComplete="current-password"
                                    placeholder="••••••••"
                                    className={cn(fieldClass, "pr-11")}
                                    aria-invalid={!!loginForm.formState.errors.password}
                                    aria-describedby={loginForm.formState.errors.password ? "login-password-error" : undefined}
                                    {...loginForm.register("password")}
                                    data-testid="input-login-password"
                                  />
                                  <Button
                                    type="button"
                                    variant="ghost"
                                    size="icon"
                                    className="absolute right-0.5 top-1/2 h-9 w-9 -translate-y-1/2 text-slate-400 hover:bg-white/10 hover:text-white"
                                    onClick={() => setShowPassword(!showPassword)}
                                    aria-label={showPassword ? "Hide password" : "Show password"}
                                    aria-pressed={showPassword}
                                    data-testid="button-toggle-password"
                                  >
                                    {showPassword ? <EyeOff className="h-4 w-4" /> : <Eye className="h-4 w-4" />}
                                  </Button>
                                </div>
                                {loginForm.formState.errors.password && (
                                  <p id="login-password-error" className="text-sm text-red-400">{loginForm.formState.errors.password.message}</p>
                                )}
                                <div className="flex justify-end">
                                  <button
                                    type="button"
                                    onClick={() => {
                                      forgotPasswordForm.setValue("email", loginForm.getValues("email"));
                                      setActiveView("forgot-password");
                                    }}
                                    className="font-body text-sm text-cyan-400 hover:text-cyan-300"
                                    data-testid="link-forgot-password"
                                  >
                                    Forgot password?
                                  </button>
                                </div>
                              </div>

                              <Button type="submit" className={primaryBtnClass} disabled={isLoading} data-testid="button-login-submit">
                                {isLoading ? (
                                  <>
                                    <Loader2 className="mr-2 h-4 w-4 animate-spin" />
                                    Signing in…
                                  </>
                                ) : (
                                  "Sign in"
                                )}
                              </Button>
                            </form>
                          </TabsContent>

                          <TabsContent value="register" className="mt-0 outline-none">
                            <form onSubmit={registerForm.handleSubmit(handleSendRegistrationOTP)} className="space-y-4">
                              <div className="space-y-2">
                                <Label htmlFor="register-name" className="text-slate-700">
                                  Full name
                                </Label>
                                <Input
                                  id="register-name"
                                  type="text"
                                  autoComplete="name"
                                  placeholder="Jane Doe"
                                  className={fieldClass}
                                  aria-invalid={!!registerForm.formState.errors.name}
                                  aria-describedby={registerForm.formState.errors.name ? "register-name-error" : undefined}
                                  {...registerForm.register("name")}
                                  data-testid="input-register-name"
                                />
                                {registerForm.formState.errors.name && (
                                  <p id="register-name-error" className="text-sm text-red-400">{registerForm.formState.errors.name.message}</p>
                                )}
                              </div>

                              <div className="space-y-2">
                                <Label htmlFor="register-email" className="text-slate-700">
                                  Email
                                </Label>
                                <Input
                                  id="register-email"
                                  type="email"
                                  autoComplete="email"
                                  placeholder="you@example.com"
                                  className={fieldClass}
                                  aria-invalid={!!registerForm.formState.errors.email}
                                  aria-describedby={registerForm.formState.errors.email ? "register-email-error" : undefined}
                                  {...registerForm.register("email")}
                                  data-testid="input-register-email"
                                />
                                {registerForm.formState.errors.email && (
                                  <p id="register-email-error" className="text-sm text-red-400">{registerForm.formState.errors.email.message}</p>
                                )}
                              </div>

                              <div className="space-y-2">
                                <Label htmlFor="register-password" className="text-slate-700">
                                  Password
                                </Label>
                                <div className="relative">
                                  <Input
                                    id="register-password"
                                    type={showPassword ? "text" : "password"}
                                    autoComplete="new-password"
                                    placeholder="At least 8 characters"
                                    className={cn(fieldClass, "pr-11")}
                                    aria-invalid={!!registerForm.formState.errors.password}
                                    aria-describedby={registerForm.formState.errors.password ? "register-password-error" : undefined}
                                    {...registerForm.register("password")}
                                    data-testid="input-register-password"
                                  />
                                  <Button
                                    type="button"
                                    variant="ghost"
                                    size="icon"
                                    className="absolute right-0.5 top-1/2 h-9 w-9 -translate-y-1/2 text-slate-400 hover:bg-white/10 hover:text-white"
                                    onClick={() => setShowPassword(!showPassword)}
                                    aria-label={showPassword ? "Hide password" : "Show password"}
                                    aria-pressed={showPassword}
                                  >
                                    {showPassword ? <EyeOff className="h-4 w-4" /> : <Eye className="h-4 w-4" />}
                                  </Button>
                                </div>
                                {registerForm.formState.errors.password && (
                                  <p id="register-password-error" className="text-sm text-red-400">{registerForm.formState.errors.password.message}</p>
                                )}
                              </div>

                              <div className="space-y-2">
                                <Label htmlFor="register-confirm" className="text-slate-700">
                                  Confirm password
                                </Label>
                                <Input
                                  id="register-confirm"
                                  type="password"
                                  autoComplete="new-password"
                                  placeholder="Repeat password"
                                  className={fieldClass}
                                  aria-invalid={!!registerForm.formState.errors.confirmPassword}
                                  aria-describedby={registerForm.formState.errors.confirmPassword ? "register-confirm-error" : undefined}
                                  {...registerForm.register("confirmPassword")}
                                  data-testid="input-register-confirm"
                                />
                                {registerForm.formState.errors.confirmPassword && (
                                  <p id="register-confirm-error" className="text-sm text-red-400">{registerForm.formState.errors.confirmPassword.message}</p>
                                )}
                              </div>

                              <Button type="submit" className={primaryBtnClass} disabled={isLoading} data-testid="button-register-submit">
                                {isLoading ? (
                                  <>
                                    <Loader2 className="mr-2 h-4 w-4 animate-spin" />
                                    Sending code…
                                  </>
                                ) : (
                                  "Send verification code"
                                )}
                              </Button>
                            </form>
                          </TabsContent>
                        </Tabs>
                      )}

                      {activeView === "register-otp" && (
                        <form onSubmit={handleVerifyAndRegister} className="space-y-4">
                          <div className="mb-2 text-center sm:text-left">
                            <div className="mb-4 flex justify-center sm:justify-start">
                              <div className="flex h-12 w-12 items-center justify-center rounded-xl border border-cyan-400/20 bg-cyan-500/10">
                                <Mail className="h-6 w-6 text-cyan-400" />
                              </div>
                            </div>
                            <h3 className="font-heading text-lg font-semibold text-white">Check your inbox</h3>
                            <p className="font-body mt-1 text-sm text-slate-500">
                              Code sent to{" "}
                              <strong className="text-slate-700">{registerForm.getValues().email}</strong>
                            </p>
                            <p className="font-body mt-2 text-xs leading-relaxed text-slate-500">
                              The real code is only in the email from your sender (e.g. Atlas AI / noreply@…)—it is{" "}
                              <span className="text-slate-500">not</span> shown on this page. Check{" "}
                              <strong className="text-slate-500">Spam</strong>,{" "}
                              <strong className="text-slate-500">Promotions</strong>, and wait 1–2 minutes.
                            </p>
                          </div>

                          <div className="space-y-2">
                            <Label htmlFor="register-otp" className="text-slate-700">
                              Verification code
                            </Label>
                            <Input
                              id="register-otp"
                              type="text"
                              placeholder="6 digits from email"
                              maxLength={6}
                              autoComplete="one-time-code"
                              inputMode="numeric"
                              value={registerOtpCode}
                              onChange={(e) => setRegisterOtpCode(e.target.value.replace(/\D/g, ""))}
                              className={cn(fieldClass, "text-center font-mono text-lg tracking-[0.35em]")}
                              data-testid="input-register-otp"
                            />
                            {otpTimer > 0 && (
                              <p className="text-center text-sm text-slate-500">
                                Expires in {Math.floor(otpTimer / 60)}:{String(otpTimer % 60).padStart(2, "0")}
                              </p>
                            )}
                          </div>

                          <Button
                            type="submit"
                            className={primaryBtnClass}
                            disabled={isLoading || registerOtpCode.length !== 6}
                            data-testid="button-verify-register"
                          >
                            {isLoading ? (
                              <>
                                <Loader2 className="mr-2 h-4 w-4 animate-spin" />
                                Verifying…
                              </>
                            ) : (
                              "Verify & create account"
                            )}
                          </Button>

                          <div className="flex gap-2">
                            <Button
                              type="button"
                              variant="outline"
                              className="flex-1 rounded-full border-white/15 bg-transparent text-slate-300 hover:bg-white/10 hover:text-white"
                              onClick={handleBackToRegisterDetails}
                              disabled={isLoading}
                              data-testid="button-back-register"
                            >
                              <ArrowLeft className="mr-2 h-4 w-4" />
                              Back
                            </Button>
                            <Button
                              type="button"
                              variant="outline"
                              className="flex-1 rounded-full border-white/15 bg-transparent text-slate-300 hover:bg-white/10 hover:text-white"
                              onClick={handleResendRegistrationOTP}
                              disabled={isLoading || !canResendOtp}
                              data-testid="button-resend-register-otp"
                            >
                              {canResendOtp
                                ? "Resend code"
                                : `Resend (${Math.floor(otpTimer / 60)}:${String(otpTimer % 60).padStart(2, "0")})`}
                            </Button>
                          </div>
                        </form>
                      )}

                      {activeView === "forgot-password" && (
                        <form
                          onSubmit={forgotPasswordForm.handleSubmit(handleForgotPasswordSubmit)}
                          className="flex flex-col gap-4"
                        >
                          <div className="space-y-2">
                            <Label htmlFor="forgot-email" className="text-slate-700">
                              Email
                            </Label>
                            <Input
                              id="forgot-email"
                              type="email"
                              autoComplete="username"
                              placeholder="you@example.com"
                              className={fieldClass}
                              aria-invalid={!!forgotPasswordForm.formState.errors.email}
                              aria-describedby={forgotPasswordForm.formState.errors.email ? "forgot-email-error" : undefined}
                              {...forgotPasswordForm.register("email")}
                              data-testid="input-forgot-email"
                            />
                            {forgotPasswordForm.formState.errors.email && (
                              <p id="forgot-email-error" className="text-sm text-red-400">{forgotPasswordForm.formState.errors.email.message}</p>
                            )}
                          </div>

                          <div className="flex flex-col gap-3">
                            <Button type="submit" className={primaryBtnClass} disabled={isLoading} data-testid="button-send-code">
                              {isLoading ? (
                                <>
                                  <Loader2 className="mr-2 h-4 w-4 animate-spin" />
                                  Sending…
                                </>
                              ) : (
                                "Send reset code"
                              )}
                            </Button>

                            <Button
                              type="button"
                              variant="ghost"
                              className="w-full rounded-full text-slate-400 hover:bg-white/10 hover:text-white"
                              onClick={() => setActiveView("login")}
                              data-testid="button-back-to-login"
                            >
                              <ArrowLeft className="mr-2 h-4 w-4" />
                              Back to sign in
                            </Button>
                          </div>
                        </form>
                      )}

                      {activeView === "reset-password" && (
                        <form onSubmit={resetPasswordForm.handleSubmit(handleResetPassword)} className="space-y-4">
                          <div className="space-y-2">
                            <Label htmlFor="reset-otp" className="text-slate-700">
                              Verification code
                            </Label>
                            <Input
                              id="reset-otp"
                              type="text"
                              placeholder="6 digits from email"
                              autoComplete="one-time-code"
                              inputMode="numeric"
                              maxLength={6}
                              className={cn(fieldClass, "text-center font-mono text-lg tracking-[0.35em]")}
                              {...resetPasswordForm.register("otp")}
                              onChange={(e) => resetPasswordForm.setValue("otp", e.target.value.replace(/\D/g, ""))}
                              data-testid="input-reset-otp"
                            />
                            {resetPasswordForm.formState.errors.otp && (
                              <p className="text-sm text-red-400">{resetPasswordForm.formState.errors.otp.message}</p>
                            )}
                            <div className="flex justify-center">
                              {otpTimer > 0 ? (
                                <span className="text-sm text-slate-500">
                                  Resend in {Math.floor(otpTimer / 60)}:{String(otpTimer % 60).padStart(2, "0")}
                                </span>
                              ) : (
                                <button
                                  type="button"
                                  onClick={handleResendForgotPasswordOTP}
                                  className="text-sm text-cyan-400 hover:text-cyan-300"
                                  disabled={isLoading}
                                  data-testid="button-resend-otp"
                                >
                                  Resend code
                                </button>
                              )}
                            </div>
                          </div>

                          <div className="space-y-2">
                            <Label htmlFor="reset-password" className="text-slate-700">
                              New password
                            </Label>
                            <div className="relative">
                              <Input
                                id="reset-password"
                                type={showPassword ? "text" : "password"}
                                autoComplete="new-password"
                                placeholder="New password"
                                className={cn(fieldClass, "pr-11")}
                                aria-invalid={!!resetPasswordForm.formState.errors.newPassword}
                                aria-describedby={resetPasswordForm.formState.errors.newPassword ? "reset-password-error" : undefined}
                                {...resetPasswordForm.register("newPassword")}
                                data-testid="input-reset-password"
                              />
                              <Button
                                type="button"
                                variant="ghost"
                                size="icon"
                                className="absolute right-0.5 top-1/2 h-9 w-9 -translate-y-1/2 text-slate-400 hover:bg-white/10 hover:text-white"
                                onClick={() => setShowPassword(!showPassword)}
                                aria-label={showPassword ? "Hide password" : "Show password"}
                                aria-pressed={showPassword}
                              >
                                {showPassword ? <EyeOff className="h-4 w-4" /> : <Eye className="h-4 w-4" />}
                              </Button>
                            </div>
                            {resetPasswordForm.formState.errors.newPassword && (
                              <p id="reset-password-error" className="text-sm text-red-400">{resetPasswordForm.formState.errors.newPassword.message}</p>
                            )}
                          </div>

                          <div className="space-y-2">
                            <Label htmlFor="reset-confirm" className="text-slate-700">
                              Confirm new password
                            </Label>
                            <Input
                              id="reset-confirm"
                              type="password"
                              autoComplete="new-password"
                              placeholder="Confirm password"
                              className={fieldClass}
                              aria-invalid={!!resetPasswordForm.formState.errors.confirmPassword}
                              aria-describedby={resetPasswordForm.formState.errors.confirmPassword ? "reset-confirm-error" : undefined}
                              {...resetPasswordForm.register("confirmPassword")}
                              data-testid="input-reset-confirm"
                            />
                            {resetPasswordForm.formState.errors.confirmPassword && (
                              <p id="reset-confirm-error" className="text-sm text-red-400">{resetPasswordForm.formState.errors.confirmPassword.message}</p>
                            )}
                          </div>

                          <Button type="submit" className={primaryBtnClass} disabled={isLoading} data-testid="button-reset-password">
                            {isLoading ? (
                              <>
                                <Loader2 className="mr-2 h-4 w-4 animate-spin" />
                                Resetting…
                              </>
                            ) : (
                              "Reset password"
                            )}
                          </Button>

                          <Button
                            type="button"
                            variant="ghost"
                            className="w-full rounded-full text-slate-400 hover:bg-white/10 hover:text-white"
                            onClick={() => {
                              setActiveView("forgot-password");
                              resetPasswordForm.reset();
                            }}
                            data-testid="button-back-to-email"
                          >
                            <ArrowLeft className="mr-2 h-4 w-4" />
                            Change email
                          </Button>
                        </form>
                      )}
                    </CardContent>
                  </Card>
                </motion.div>

                <p className="text-center font-body text-xs leading-relaxed text-slate-500">
                  By continuing, you agree to our{" "}
                  <Link href="/terms" className="text-cyan-400 hover:text-cyan-300">
                    Terms
                  </Link>{" "}
                  and{" "}
                  <Link href="/privacy" className="text-cyan-400 hover:text-cyan-300">
                    Privacy Policy
                  </Link>
                  .
                </p>
              </div>
            </div>
          </div>
        </div>
      </div>
    </>
  );
}
