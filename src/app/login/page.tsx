"use client";

// Sign-in page: docs/design/screens/Login.html.
import { useState } from "react";
import { AlertCircle, ArrowRight, Eye, EyeOff, Lock, Mail } from "lucide-react";
import { Logo } from "@/components/shared/logo";
import { useAuth } from "@/lib/auth/auth-context";
import { LOGIN_TAB_LABELS, type LoginRole } from "@/lib/auth/login-roles";
import { cn } from "@/lib/utils";
import demoAccounts from "@/lib/db/demo-accounts.json";

// Role tabs. Each fills in a seeded demo email (never a password); the admin
// email comes from .env.local, so it is typed in.
const PERSONAS: { key: LoginRole; label: string; email: string }[] = [
  { key: "enterprise_admin", label: LOGIN_TAB_LABELS.enterprise_admin, email: "" },
  { key: "dca_manager", label: LOGIN_TAB_LABELS.dca_manager, email: demoAccounts.secondAgency.manager.email },
  { key: "dca_agent", label: LOGIN_TAB_LABELS.dca_agent, email: demoAccounts.firstAgency.agents[0].email },
];

function CenteredMessage({ title, children }: { title?: string; children: React.ReactNode }) {
  return (
    <div className="flex min-h-screen items-center justify-center bg-canvas px-6">
      <div className="flex flex-col items-center gap-4 text-center" role="status">
        <div aria-hidden="true" className="size-10 animate-spin rounded-full border-2 border-divider border-t-gold" />
        {title && <h1 className="font-serif text-2xl text-ink">{title}</h1>}
        <p className="text-muted-foreground">{children}</p>
      </div>
    </div>
  );
}

export default function LoginPage() {
  const [showPassword, setShowPassword] = useState(false);
  const [showResetHint, setShowResetHint] = useState(false);
  const [isLoading, setIsLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [persona, setPersona] = useState<LoginRole>("enterprise_admin");
  const [formData, setFormData] = useState({ email: "", password: "" });
  const { login, isAuthenticated, isLoading: authLoading } = useAuth();

  const current = PERSONAS.find((p) => p.key === persona) ?? PERSONAS[0];

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setIsLoading(true);
    setError(null);
    const result = await login(formData.email, formData.password, persona);
    // On success the auth context redirects.
    if (!result.success) setError(result.error || "Invalid email or password");
    setIsLoading(false);
  };

  if (authLoading) return <CenteredMessage>Loading…</CenteredMessage>;
  if (isAuthenticated) return <CenteredMessage title="Already signed in">Redirecting…</CenteredMessage>;

  return (
    <div className="flex min-h-screen flex-col bg-canvas text-ink md:flex-row">
      {/* Left: deep green brand panel; on mobile it shrinks above the form. */}
      <section className="relative flex flex-col justify-between gap-8 overflow-hidden bg-sidebar px-6 py-7 text-sidebar-text-active sm:px-10 md:min-h-screen md:flex-[1_1_560px] md:px-14 md:py-12">
        <div
          aria-hidden="true"
          className="pointer-events-none absolute -right-8 -bottom-24 font-serif text-[340px] leading-none text-gold opacity-[0.08] select-none md:-right-[60px] md:-bottom-[150px] md:text-[760px]"
        >
          R
        </div>
        <Logo size={34} textClassName="text-[22px]" className="relative gap-3" />
        <div className="relative max-w-[460px]">
          <h1 className="font-serif text-[30px] leading-[1.12] font-normal tracking-[-0.01em] sm:text-[40px] md:text-[48px]">
            Every overdue account, with a clear owner.
          </h1>
          <div aria-hidden="true" className="my-5 h-0.5 w-12 bg-gold md:my-7" />
          <p className="text-[15px] leading-relaxed text-sidebar-copy md:text-[17px] md:leading-[1.6]">
            One platform for enterprises and their collection agencies: data-driven allocation, enforced service
            levels and a complete audit trail.
          </p>
        </div>
        <p className="relative hidden text-xs tracking-[0.16em] text-sidebar-text md:block">ALLOCATE · ENFORCE · AUDIT</p>
      </section>

      {/* Right: the form. */}
      <section className="flex flex-1 items-center justify-center px-6 py-10 md:flex-[1_1_440px] md:py-12">
        <form onSubmit={handleSubmit} className="flex w-full max-w-[400px] flex-col gap-5">
          <div>
            <h2 className="mb-1.5 font-serif text-[34px] leading-tight font-normal">Sign in</h2>
            <p className="text-[15px] text-muted-foreground">Choose how you work with RecoverIQ</p>
          </div>

          <div role="tablist" aria-label="Account type" className="flex gap-1 rounded-[10px] bg-segment p-1">
            {PERSONAS.map((option) => {
              const selected = persona === option.key;
              return (
                <button
                  key={option.key}
                  type="button"
                  role="tab"
                  aria-selected={selected}
                  onClick={() => {
                    setPersona(option.key);
                    setError(null);
                    setFormData({ email: option.email, password: "" });
                  }}
                  className={cn(
                    "min-h-10 flex-1 cursor-pointer rounded-[7px] border text-sm font-medium text-ink transition-colors pointer-coarse:min-h-11",
                    selected ? "border-[#DCD3BF] bg-panel" : "border-transparent hover:bg-panel/50"
                  )}
                >
                  {option.label}
                </button>
              );
            })}
          </div>

          <div className="flex flex-col gap-[7px]">
            <label htmlFor="email" className="text-sm font-medium">
              Work email
            </label>
            <div className="flex h-[46px] items-center gap-2.5 rounded-md border border-[#DCD3BF] bg-panel px-3.5 focus-within:border-gold focus-within:ring-[3px] focus-within:ring-gold/25">
              <Mail className="size-[18px] shrink-0 text-muted-foreground" strokeWidth={1.6} aria-hidden="true" />
              <input
                id="email"
                type="email"
                autoComplete="username"
                placeholder="you@company.com"
                className="min-w-0 flex-1 bg-transparent text-[15px] text-ink outline-none placeholder:text-muted-foreground/80 focus-visible:outline-none"
                value={formData.email}
                onChange={(e) => setFormData({ ...formData, email: e.target.value })}
                required
              />
            </div>
          </div>

          <div className="flex flex-col gap-[7px]">
            <div className="flex items-baseline justify-between">
              <label htmlFor="password" className="text-sm font-medium">
                Password
              </label>
              <button
                type="button"
                onClick={() => setShowResetHint((v) => !v)}
                aria-expanded={showResetHint}
                aria-controls="reset-hint"
                className="cursor-pointer text-[13px] text-gold-text hover:text-gold-hover hover:underline"
              >
                Forgot password?
              </button>
            </div>
            <div className="flex h-[46px] items-center gap-2.5 rounded-md border border-[#DCD3BF] bg-panel px-3.5 focus-within:border-gold focus-within:ring-[3px] focus-within:ring-gold/25">
              <Lock className="size-[18px] shrink-0 text-muted-foreground" strokeWidth={1.6} aria-hidden="true" />
              <input
                id="password"
                type={showPassword ? "text" : "password"}
                autoComplete="current-password"
                placeholder="••••••••••"
                className="min-w-0 flex-1 bg-transparent text-[15px] text-ink outline-none placeholder:text-muted-foreground/80 focus-visible:outline-none"
                value={formData.password}
                onChange={(e) => setFormData({ ...formData, password: e.target.value })}
                required
              />
              <button
                type="button"
                onClick={() => setShowPassword((v) => !v)}
                aria-label={showPassword ? "Hide password" : "Show password"}
                className="-mr-2 flex size-10 cursor-pointer items-center justify-center rounded-md text-muted-foreground hover:text-ink"
              >
                {showPassword ? <EyeOff className="size-4" /> : <Eye className="size-4" />}
              </button>
            </div>
            {showResetHint && (
              <p id="reset-hint" className="text-[13px] text-muted-foreground">
                Ask your enterprise admin to reset your password.
              </p>
            )}
          </div>

          {error && (
            <div
              role="alert"
              className="flex items-start gap-2.5 rounded-md bg-danger-bg px-3.5 py-3 text-sm leading-[1.45] text-danger-fg"
            >
              <AlertCircle className="mt-px size-[18px] shrink-0 text-danger" strokeWidth={1.8} aria-hidden="true" />
              <span>{error}</span>
            </div>
          )}

          <button
            type="submit"
            disabled={isLoading}
            className="flex h-12 cursor-pointer items-center justify-center gap-2 rounded-md bg-primary text-[15px] font-medium text-primary-foreground transition-colors hover:bg-sidebar-active disabled:cursor-default disabled:opacity-70"
          >
            {isLoading ? (
              <>
                <span aria-hidden="true" className="size-4 animate-spin rounded-full border-2 border-primary-foreground/30 border-t-primary-foreground" />
                Signing in…
              </>
            ) : (
              <>
                Sign in as {current.label}
                <ArrowRight className="size-4" strokeWidth={1.8} aria-hidden="true" />
              </>
            )}
          </button>

          <p className="mt-1 text-center text-[13px] text-muted-foreground">
            Secured with role-based access and a full audit trail
          </p>
        </form>
      </section>
    </div>
  );
}
