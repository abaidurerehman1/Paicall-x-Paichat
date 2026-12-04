import { useState } from "react";
import { useLocation } from "wouter";
import { motion } from "framer-motion";
import { useForm } from "react-hook-form";
import { zodResolver } from "@hookform/resolvers/zod";
import { z } from "zod";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Form, FormControl, FormField, FormItem, FormLabel, FormMessage } from "@/components/ui/form";
import { useToast } from "@/hooks/use-toast";
import { useSessionExpiredNotice } from "@/hooks/use-session-expired-notice";
import { useBranding } from "@/components/BrandingProvider";
import { Eye, EyeOff, Shield, ArrowLeft, Loader2, Lock } from "lucide-react";
import { Link } from "wouter";
import { cn } from "@/lib/utils";
import TeamAuth from "@/lib/team-auth";

const loginSchema = z.object({
  email: z.string().email("Please enter a valid email"),
  password: z.string().min(1, "Password is required"),
});

type LoginFormData = z.infer<typeof loginSchema>;

const fieldClass =
  "h-11 rounded-xl border border-border bg-background text-foreground placeholder:text-muted-foreground focus-visible:border-amber-400/35 focus-visible:ring-2 focus-visible:ring-amber-500/25";

const primaryBtnClass =
  "h-12 w-full rounded-full border-0 bg-gradient-to-r from-amber-500 to-orange-600 text-base font-semibold text-white shadow-lg shadow-amber-500/20 transition hover:from-amber-400 hover:to-orange-500 disabled:opacity-60";

export default function AdminTeamLogin() {
  const [, setLocation] = useLocation();
  const [showPassword, setShowPassword] = useState(false);
  const [isLoading, setIsLoading] = useState(false);
  const { toast } = useToast();
  useSessionExpiredNotice();
  const { branding, currentLogo } = useBranding();

  const form = useForm<LoginFormData>({
    resolver: zodResolver(loginSchema),
    defaultValues: { email: "", password: "" },
  });

  const handleLogin = async (data: LoginFormData) => {
    setIsLoading(true);
    try {
      const response = await fetch("/api/admin/team/auth/login", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(data),
        credentials: "include",
      });

      const result = await response.json();

      if (!response.ok) {
        throw new Error(result.error || "Login failed");
      }

      if (!result.token) {
        throw new Error(result.error || "Login response was missing an auth token");
      }

      TeamAuth.setToken(result.token);
      TeamAuth.setMember(result.member);
      TeamAuth.setTeam(result.team);

      toast({
        title: "Welcome!",
        description: `Logged in as ${result.member?.firstName || result.member?.email}`,
      });

      setLocation("/admin");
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

  return (
    <div className="relative min-h-screen overflow-hidden" data-testid="admin-team-login-page">
      <div className="pointer-events-none fixed inset-0 hero-app-bg" aria-hidden />

      <div className="relative z-10 flex min-h-screen flex-col">
        <header className="flex shrink-0 items-center justify-between gap-4 border-b border-border px-4 py-4 sm:px-6">
          <Link href="/">
            <Button
              variant="ghost"
              size="sm"
              className="text-foreground hover:bg-accent hover:text-foreground"
              data-testid="button-back-home"
            >
              <ArrowLeft className="mr-2 h-4 w-4" />
              Home
            </Button>
          </Link>
          <Link href="/" className="shrink-0" data-testid="link-logo">
            {currentLogo ? (
              <img src={currentLogo} alt={branding.app_name} className="h-8 w-auto max-w-[160px] object-contain sm:h-9" />
            ) : (
              <span className="font-heading text-sm font-semibold text-foreground">{branding.app_name}</span>
            )}
          </Link>
        </header>

        <div className="relative flex flex-1 flex-col bg-background lg:flex-row">
          <div className="relative hidden shrink-0 overflow-hidden border-r border-border px-12 py-14 lg:flex lg:w-[46%] lg:flex-col lg:justify-center xl:w-[42%]">
            <div className="pointer-events-none absolute -left-24 top-1/3 h-72 w-72 rounded-full bg-amber-500/15 blur-[100px]" aria-hidden />
            <div className="pointer-events-none absolute -right-16 bottom-0 h-56 w-56 rounded-full bg-orange-500/10 blur-[90px]" aria-hidden />

            <motion.div
              initial={{ opacity: 0, y: 16 }}
              animate={{ opacity: 1, y: 0 }}
              transition={{ duration: 0.5 }}
              className="relative z-10 max-w-md"
            >
              <div className="mb-6 flex h-14 w-14 items-center justify-center rounded-2xl border border-amber-400/25 bg-gradient-to-br from-amber-500/15 to-orange-600/10">
                <Shield className="h-7 w-7 text-amber-300" />
              </div>
              <h1 className="font-heading text-3xl font-semibold leading-tight tracking-tight text-foreground xl:text-4xl">
                Admin Portal
              </h1>
              <p className="font-body mt-4 text-base leading-relaxed text-muted-foreground">
                Administrative access for platform management, oversight, and configuration.
              </p>

              <div className="mt-10 flex items-start gap-3.5">
                <div className="flex h-10 w-10 shrink-0 items-center justify-center rounded-xl border border-border bg-card">
                  <Lock className="h-5 w-5 text-amber-300" />
                </div>
                <div>
                  <p className="font-heading text-sm font-semibold text-foreground">Restricted access</p>
                  <p className="font-body mt-0.5 text-sm leading-relaxed text-muted-foreground">
                    Reserved for authorized platform administrators.
                  </p>
                </div>
              </div>
            </motion.div>
          </div>

          <div className="flex flex-1 items-center justify-center px-4 py-10 sm:px-8 sm:py-14">
            <div className="w-full max-w-[440px] space-y-8">
              <motion.div initial={{ opacity: 0, y: 12 }} animate={{ opacity: 1, y: 0 }} transition={{ duration: 0.45 }}>
                <Card
                  className="border border-border bg-background shadow-[0_24px_80px_rgba(0,0,0,0.45)] backdrop-blur-xl ring-1 ring-white/[0.04]"
                  data-testid="admin-team-login-card"
                >
                  <CardHeader className="space-y-1 pb-4 text-center sm:text-left">
                    <CardTitle className="font-heading text-2xl font-semibold tracking-tight text-foreground">
                      Admin team login
                    </CardTitle>
                    <CardDescription className="font-body text-sm leading-relaxed text-muted-foreground">
                      Sign in with your admin team credentials
                    </CardDescription>
                  </CardHeader>
                  <CardContent className="pt-0">
                    <Form {...form}>
                      <form onSubmit={form.handleSubmit(handleLogin)} className="space-y-4">
                        <FormField
                          control={form.control}
                          name="email"
                          render={({ field }) => (
                            <FormItem>
                              <FormLabel className="text-foreground">Email</FormLabel>
                              <FormControl>
                                <Input
                                  type="email"
                                  autoComplete="username"
                                  placeholder="admin@company.com"
                                  className={fieldClass}
                                  {...field}
                                  disabled={isLoading}
                                  data-testid="input-admin-team-email"
                                />
                              </FormControl>
                              <FormMessage />
                            </FormItem>
                          )}
                        />

                        <FormField
                          control={form.control}
                          name="password"
                          render={({ field }) => (
                            <FormItem>
                              <FormLabel className="text-foreground">Password</FormLabel>
                              <FormControl>
                                <div className="relative">
                                  <Input
                                    type={showPassword ? "text" : "password"}
                                    autoComplete="current-password"
                                    placeholder="Enter your password"
                                    className={cn(fieldClass, "pr-11")}
                                    {...field}
                                    disabled={isLoading}
                                    data-testid="input-admin-team-password"
                                  />
                                  <Button
                                    type="button"
                                    variant="ghost"
                                    size="icon"
                                    className="absolute right-0.5 top-1/2 h-9 w-9 -translate-y-1/2 text-muted-foreground hover:bg-accent hover:text-foreground"
                                    onClick={() => setShowPassword(!showPassword)}
                                    tabIndex={-1}
                                    aria-label={showPassword ? "Hide password" : "Show password"}
                                    aria-pressed={showPassword}
                                    data-testid="button-toggle-admin-password"
                                  >
                                    {showPassword ? <EyeOff className="h-4 w-4" /> : <Eye className="h-4 w-4" />}
                                  </Button>
                                </div>
                              </FormControl>
                              <FormMessage />
                            </FormItem>
                          )}
                        />

                        <Button
                          type="submit"
                          className={primaryBtnClass}
                          disabled={isLoading}
                          data-testid="button-admin-team-login"
                        >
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
                    </Form>

                    <div className="mt-6 text-center">
                      <p className="font-body text-sm text-muted-foreground">
                        Not an admin?{" "}
                        <Link href="/login" className="text-amber-400/90 hover:text-amber-300">
                          Login as user
                        </Link>{" "}
                        or{" "}
                        <Link href="/team/login" className="text-amber-400/90 hover:text-amber-300">
                          team member
                        </Link>
                      </p>
                    </div>
                  </CardContent>
                </Card>
              </motion.div>

              <p className="text-center font-body text-xs leading-relaxed text-muted-foreground">
                Contact the system administrator if you need access or forgot your password.
              </p>
            </div>
          </div>
        </div>
      </div>
    </div>
  );
}
