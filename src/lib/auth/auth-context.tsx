"use client";

import {
  createContext,
  useContext,
  useEffect,
  useState,
  useCallback,
  ReactNode,
} from "react";
import { useRouter } from "next/navigation";
import { Button } from "@/components/ui/button";
import type { LoginRole } from "./login-roles";

// ============================================
// TYPES
// ============================================
export type UserRole = "enterprise_admin" | "dca_manager" | "dca_agent";

export interface User {
  id: string;
  email: string;
  name: string;
  role: UserRole;
  phone: string | null;
  // The DCA agency of a DCA user (null for the enterprise); the case
  // workflow rules need it (src/lib/workflow/case-workflow.ts).
  agencyId: string | null;
}

interface AuthContextType {
  user: User | null;
  isLoading: boolean;
  // Set when the session check failed for a reason other than "signed out"
  // (server error, network); the user may still be signed in.
  authError: string | null;
  isAuthenticated: boolean;
  isAdmin: boolean;
  isDca: boolean;
  login: (email: string, password: string, role: LoginRole) => Promise<{ success: boolean; error?: string }>;
  logout: () => Promise<void>;
  refreshUser: () => Promise<void>;
}

// ============================================
// HELPERS
// ============================================
// ?next= from the login URL, only if it is a same-site path (no open redirect).
function getSafeNextPath(): string | null {
  const next = new URLSearchParams(window.location.search).get("next");
  if (!next || !next.startsWith("/") || next.startsWith("//") || next.startsWith("/\\")) {
    return null;
  }
  return next.startsWith("/login") ? null : next;
}

// ============================================
// CONTEXT
// ============================================
const AuthContext = createContext<AuthContextType | undefined>(undefined);

// ============================================
// PROVIDER
// ============================================
export function AuthProvider({ children }: { children: ReactNode }) {
  const [user, setUser] = useState<User | null>(null);
  const [isLoading, setIsLoading] = useState(true);
  const [authError, setAuthError] = useState<string | null>(null);
  const router = useRouter();

  // Fetch current user. Only a 401 means "signed out" (the API has cleared
  // the cookies, so /login is reachable). Any other failure is an error:
  // redirecting then would loop, because middleware still sees the cookies.
  const fetchUser = useCallback(async () => {
    try {
      setAuthError(null);
      const response = await fetch("/api/auth/me");

      if (response.ok) {
        const data = await response.json();
        setUser(data.user);
      } else if (response.status === 401) {
        setUser(null);
      } else {
        setUser(null);
        setAuthError(`The server could not check your session (error ${response.status}).`);
      }
    } catch (error) {
      console.error("Failed to fetch user:", error);
      setUser(null);
      setAuthError("The server could not be reached to check your session.");
    } finally {
      setIsLoading(false);
    }
  }, []);

  // Initial fetch
  useEffect(() => {
    fetchUser();
  }, [fetchUser]);

  // Login
  // role: the selected sign-in tab; the API refuses another role's account.
  const login = async (email: string, password: string, role: LoginRole) => {
    try {
      setIsLoading(true);
      
      const response = await fetch("/api/auth/login", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ email, password, role }),
      });

      const data = await response.json();

      if (response.ok && data.success) {
        setUser(data.user);

        // Back to the page middleware.ts sent us from (?next=), else by role
        const next = getSafeNextPath();
        if (next) {
          router.push(next);
        } else if (data.user.role === "enterprise_admin") {
          router.push("/");
        } else {
          router.push("/cases");
        }
        
        return { success: true };
      } else {
        return { success: false, error: data.error || "Login failed" };
      }
    } catch (error) {
      console.error("Login error:", error);
      return { success: false, error: "An error occurred during login" };
    } finally {
      setIsLoading(false);
    }
  };

  // Logout. The route clears both cookies even when the server fails, so
  // go to /login whatever the response.
  const logout = async () => {
    try {
      setIsLoading(true);

      await fetch("/api/auth/logout", {
        method: "POST",
      });
    } catch (error) {
      console.error("Logout error:", error);
    } finally {
      setUser(null);
      setAuthError(null);
      setIsLoading(false);
      router.push("/login");
    }
  };

  // Refresh user (also the "Retry" of the session error screen)
  const refreshUser = async () => {
    setIsLoading(true);
    await fetchUser();
  };

  const value: AuthContextType = {
    user,
    isLoading,
    authError,
    isAuthenticated: !!user,
    isAdmin: user?.role === "enterprise_admin",
    isDca: user?.role === "dca_manager" || user?.role === "dca_agent",
    login,
    logout,
    refreshUser,
  };

  return <AuthContext.Provider value={value}>{children}</AuthContext.Provider>;
}

// ============================================
// HOOK
// ============================================
export function useAuth() {
  const context = useContext(AuthContext);
  
  if (context === undefined) {
    throw new Error("useAuth must be used within an AuthProvider");
  }
  
  return context;
}

// ============================================
// HIGHER ORDER COMPONENTS
// ============================================
export function withAuth<P extends object>(
  Component: React.ComponentType<P>,
  options?: { requiredRole?: UserRole }
) {
  return function AuthenticatedComponent(props: P) {
    const { isAuthenticated, isLoading, user } = useAuth();
    const router = useRouter();

    useEffect(() => {
      if (!isLoading && !isAuthenticated) {
        router.push("/login");
      }
      
      if (!isLoading && options?.requiredRole && user?.role !== options.requiredRole) {
        router.push("/");
      }
    }, [isLoading, isAuthenticated, user, router]);

    if (isLoading) {
      return (
        <div className="flex items-center justify-center min-h-screen">
          <div className="animate-spin rounded-full h-8 w-8 border-b-2 border-primary"></div>
        </div>
      );
    }

    if (!isAuthenticated) {
      return null;
    }

    if (options?.requiredRole && user?.role !== options.requiredRole) {
      return null;
    }

    return <Component {...props} />;
  };
}

// ============================================
// ROUTE PROTECTION COMPONENT
// ============================================
export function ProtectedRoute({
  children,
  requiredRole,
}: {
  children: ReactNode;
  requiredRole?: UserRole;
}) {
  const { isAuthenticated, isLoading, user, authError, refreshUser, logout } = useAuth();
  const router = useRouter();
  const [isRedirecting, setIsRedirecting] = useState(false);

  useEffect(() => {
    // Only a confirmed sign-out (401) goes to /login; see fetchUser.
    if (!isLoading && !isAuthenticated && !authError && !isRedirecting) {
      setIsRedirecting(true);
      router.replace("/login");
    }

    if (!isLoading && isAuthenticated && requiredRole && user?.role !== requiredRole) {
      // Redirect to appropriate page based on actual role
      setIsRedirecting(true);
      if (user?.role === "dca_manager" || user?.role === "dca_agent") {
        router.replace("/cases");
      } else {
        router.replace("/");
      }
    }
  }, [isLoading, isAuthenticated, authError, user, requiredRole, router, isRedirecting]);

  // Show loading while checking auth OR while redirecting
  if (isLoading || isRedirecting) {
    return (
      <div className="flex min-h-screen items-center justify-center bg-canvas px-6">
        <div className="flex flex-col items-center gap-4">
          <div aria-hidden="true" className="h-10 w-10 animate-spin rounded-full border-2 border-divider border-t-gold"></div>
          <p className="text-muted-foreground" role="status">Loading…</p>
        </div>
      </div>
    );
  }

  // The session check failed (server error or network): say so, never spin.
  if (authError) {
    return (
      <div className="flex min-h-screen items-center justify-center bg-canvas px-6">
        <div role="alert" className="flex max-w-sm flex-col items-center gap-4 text-center">
          <p className="font-serif text-2xl text-ink">Could not load your session</p>
          <p className="text-muted-foreground">{authError} Try again, or sign out and log in again.</p>
          <div className="flex gap-3">
            <Button onClick={() => refreshUser()}>Retry</Button>
            <Button variant="outline" onClick={() => logout()}>
              Sign out
            </Button>
          </div>
        </div>
      </div>
    );
  }

  // Only render children if authenticated (and role check passes)
  if (!isAuthenticated) {
    return (
      <div className="flex min-h-screen items-center justify-center bg-canvas px-6">
        <div className="flex flex-col items-center gap-4">
          <div aria-hidden="true" className="h-10 w-10 animate-spin rounded-full border-2 border-divider border-t-gold"></div>
          <p className="text-muted-foreground" role="status">Redirecting to sign in…</p>
        </div>
      </div>
    );
  }

  if (requiredRole && user?.role !== requiredRole) {
    return null;
  }

  return <>{children}</>;
}
