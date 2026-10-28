/**
 * Full-screen split auth layout: black editorial panel beside a form panel.
 *
 * Adapted from the upstream snippet for this codebase:
 *  - `SunIcon` -> `Sun`. `lucide-react` is aliased to the Phosphor shim
 *    (see vite.config.ts + client/src/lib/lucide-react.tsx), which exports `Sun`.
 *  - Tailwind v4 -> v3.4 syntax: `bg-linear-*` -> `bg-gradient-*`, and the numeric
 *    z-utilities (`z-1`/`z-2`/`z-99`) -> arbitrary values, since v3's scale is 0/10/20/.../50.
 *  - The decorative stripe gradient keeps its exact stops via an inline style, because v3
 *    has no `via-[69%]` position syntax.
 *  - `<a href>` -> wouter `<Link>`, so navigation stays client-side.
 *
 * Presentational only: it owns field state and format validation, and hands the caller a
 * submit. Network calls, redirects and toasts belong to the page using it.
 */
import { Sun as Sunburst } from "lucide-react";
import { useState } from "react";
import { Link } from "wouter";
import { cn } from "@/lib/utils";

/** Exact stop list from the original `via-[69%]` gradient, which Tailwind v3 cannot express. */
const STRIPE_GRADIENT =
  "linear-gradient(90deg, #ffffff00 0%, #000000 69%, #ffffff30 100%)";

export interface FullScreenSignupProps {
  /** Panel heading. */
  headline?: string;
  /** Form-side title. */
  title?: string;
  /** Form-side subtitle. */
  subtitle?: string;
  /** Submit button label. */
  submitLabel?: string;
  /** Render the name field and require it (registration). */
  withName?: boolean;
  /** Minimum password length enforced client-side. */
  minPasswordLength?: number;
  /** Disables the form and shows a busy label. */
  loading?: boolean;
  /** Server-side error to show above the submit button. */
  error?: string | null;
  /** Footer prompt, e.g. "Already have an account?" */
  footerPrompt?: string;
  footerLinkLabel?: string;
  footerLinkHref?: string;
  /** Called only after client-side validation passes. */
  onSubmit?: (values: { email: string; password: string; name: string }) => void;
}

export const FullScreenSignup = ({
  headline = "Design and dev partner for startups and founders.",
  title = "Get Started",
  subtitle = "Welcome — let's get started",
  submitLabel = "Create a new account",
  withName = false,
  minPasswordLength = 8,
  loading = false,
  error = null,
  footerPrompt = "Already have an account?",
  footerLinkLabel = "Login",
  footerLinkHref = "/login",
  onSubmit,
}: FullScreenSignupProps) => {
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [name, setName] = useState("");
  const [emailError, setEmailError] = useState("");
  const [passwordError, setPasswordError] = useState("");
  const [nameError, setNameError] = useState("");

  const validateEmail = (value: string) => /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(value);

  const handleSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    if (loading) return;

    let valid = true;

    if (!validateEmail(email)) {
      setEmailError("Please enter a valid email address.");
      valid = false;
    } else {
      setEmailError("");
    }

    if (password.length < minPasswordLength) {
      setPasswordError(`Password must be at least ${minPasswordLength} characters.`);
      valid = false;
    } else {
      setPasswordError("");
    }

    if (withName && !name.trim()) {
      setNameError("Please enter your name.");
      valid = false;
    } else {
      setNameError("");
    }

    if (valid) onSubmit?.({ email, password, name: name.trim() });
  };

  // Matches components/ui/input.tsx so the fields read as part of this app rather than a
  // transplanted light-theme form. The upstream `bg-white text-black` renders as glaring
  // white boxes against the dark panel (--secondary is 12.5% lightness in this theme).
  const fieldClass = (hasError: boolean) =>
    cn(
      "text-sm w-full py-2 px-3 border rounded-lg",
      "bg-background text-foreground placeholder:text-muted-foreground",
      "focus:outline-none focus:ring-1 focus:ring-orange-500",
      "disabled:opacity-60 disabled:cursor-not-allowed",
      hasError ? "border-red-500" : "border-input",
    );

  return (
    <div className="min-h-screen flex items-center justify-center overflow-hidden p-4">
      <div className="w-full relative max-w-5xl overflow-hidden flex flex-col md:flex-row shadow-xl rounded-3xl">
        <div className="w-full h-full z-[2] absolute bg-gradient-to-t from-transparent to-black pointer-events-none" />

        <div className="flex absolute z-[2] overflow-hidden backdrop-blur-2xl pointer-events-none" aria-hidden>
          {Array.from({ length: 6 }).map((_, i) => (
            <div
              key={i}
              className="h-[40rem] z-[2] w-[4rem] opacity-30 overflow-hidden"
              style={{ backgroundImage: STRIPE_GRADIENT }}
            />
          ))}
        </div>

        <div className="w-[15rem] h-[15rem] bg-orange-500 absolute z-[1] rounded-full bottom-0 pointer-events-none" aria-hidden />
        <div className="w-[8rem] h-[5rem] bg-white absolute z-[1] rounded-full bottom-0 pointer-events-none" aria-hidden />

        <div className="bg-black text-white p-8 md:p-12 md:w-1/2 relative overflow-hidden">
          <h1 className="text-2xl md:text-3xl font-medium leading-tight z-10 tracking-tight relative">
            {headline}
          </h1>
        </div>

        <div className="p-8 md:p-12 md:w-1/2 flex flex-col bg-secondary z-[99] text-secondary-foreground border-t md:border-t-0 md:border-l border-white/10">
          <div className="flex flex-col items-start mb-8">
            <div className="text-orange-500 mb-4">
              <Sunburst className="h-10 w-10" />
            </div>
            <h2 className="text-3xl font-medium mb-2 tracking-tight">{title}</h2>
            <p className="text-left opacity-80">{subtitle}</p>
          </div>

          <form className="flex flex-col gap-4" onSubmit={handleSubmit} noValidate>
            {withName && (
              <div>
                <label htmlFor="name" className="block text-sm mb-2">
                  Your name
                </label>
                <input
                  type="text"
                  id="name"
                  autoComplete="name"
                  placeholder="Jane Doe"
                  className={fieldClass(!!nameError)}
                  value={name}
                  onChange={(e) => setName(e.target.value)}
                  disabled={loading}
                  aria-invalid={!!nameError}
                  aria-describedby={nameError ? "name-error" : undefined}
                  data-testid="input-fullscreen-name"
                />
                {nameError && (
                  <p id="name-error" className="text-red-500 text-xs mt-1">
                    {nameError}
                  </p>
                )}
              </div>
            )}

            <div>
              <label htmlFor="email" className="block text-sm mb-2">
                Your email
              </label>
              <input
                type="email"
                id="email"
                autoComplete="email"
                placeholder="you@company.com"
                className={fieldClass(!!emailError)}
                value={email}
                onChange={(e) => setEmail(e.target.value)}
                disabled={loading}
                aria-invalid={!!emailError}
                aria-describedby={emailError ? "email-error" : undefined}
                data-testid="input-fullscreen-email"
              />
              {emailError && (
                <p id="email-error" className="text-red-500 text-xs mt-1">
                  {emailError}
                </p>
              )}
            </div>

            <div>
              <label htmlFor="password" className="block text-sm mb-2">
                {withName ? "Create new password" : "Password"}
              </label>
              <input
                type="password"
                id="password"
                autoComplete={withName ? "new-password" : "current-password"}
                className={fieldClass(!!passwordError)}
                value={password}
                onChange={(e) => setPassword(e.target.value)}
                disabled={loading}
                aria-invalid={!!passwordError}
                aria-describedby={passwordError ? "password-error" : undefined}
                data-testid="input-fullscreen-password"
              />
              {passwordError && (
                <p id="password-error" className="text-red-500 text-xs mt-1">
                  {passwordError}
                </p>
              )}
            </div>

            {error && (
              <p role="alert" className="text-red-500 text-sm">
                {error}
              </p>
            )}

            <button
              type="submit"
              disabled={loading}
              className="w-full bg-orange-500 hover:bg-orange-600 disabled:opacity-60 disabled:cursor-not-allowed text-white font-medium py-2 px-4 rounded-lg transition-colors"
              data-testid="button-fullscreen-submit"
            >
              {loading ? "Please wait…" : submitLabel}
            </button>

            <div className="text-center text-sm opacity-80">
              {footerPrompt}{" "}
              <Link href={footerLinkHref} className="text-secondary-foreground font-medium underline">
                {footerLinkLabel}
              </Link>
            </div>
          </form>
        </div>
      </div>
    </div>
  );
};

export default FullScreenSignup;
