"use client";

import { useState } from "react";
import { ChevronDown, LogOut, Menu } from "lucide-react";
import { NotificationBell } from "@/components/NotificationBell";
import { NavList } from "@/components/Sidebar";
import { Logo, LogoMark } from "@/components/shared/logo";
import { Button } from "@/components/ui/button";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuLabel,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";
import { Sheet, SheetContent, SheetTitle, SheetTrigger } from "@/components/ui/sheet";
import { useAuth } from "@/lib/auth/auth-context";
import { ROLE_LABELS } from "@/lib/auth/login-roles";

function initials(name: string | undefined) {
  if (!name) return "?";
  const parts = name.trim().split(/\s+/);
  return ((parts[0]?.[0] ?? "") + (parts.length > 1 ? parts[parts.length - 1][0] : "")).toUpperCase();
}

export function Header() {
  const [navOpen, setNavOpen] = useState(false);
  const { user, logout } = useAuth();
  const roleLabel = user ? ROLE_LABELS[user.role] : "Guest";

  return (
    <header className="sticky top-0 z-30 border-b border-border bg-topbar">
      <div className="flex min-h-[68px] items-center gap-3 px-4 sm:px-6 lg:px-8">
        {/* Below lg: menu button and logo mark; the nav opens in a drawer. */}
        <div className="flex items-center gap-2 lg:hidden">
          <Sheet open={navOpen} onOpenChange={setNavOpen}>
            <SheetTrigger asChild>
              <Button variant="outline" size="icon" aria-label="Open navigation">
                <Menu className="size-[18px]" />
              </Button>
            </SheetTrigger>
            <SheetContent side="left" className="w-[264px] border-r-0 bg-sidebar px-3.5 py-6 text-sidebar-text-active [&>button]:text-sidebar-text [&>button:hover]:bg-sidebar-active">
              <SheetTitle className="sr-only">Navigation</SheetTitle>
              <div className="mb-[22px] px-2.5">
                <Logo />
              </div>
              <NavList onNavigate={() => setNavOpen(false)} />
            </SheetContent>
          </Sheet>
          <LogoMark size={28} />
        </div>

        <div className="ml-auto flex shrink-0 items-center gap-3 sm:gap-[18px]" data-header-right>
          <NotificationBell />

          <DropdownMenu modal={false}>
            <DropdownMenuTrigger asChild>
              <button
                type="button"
                className="flex min-h-11 items-center gap-2.5 rounded-md px-1.5 text-left transition-colors hover:bg-accent"
                aria-label={`Account menu, ${user?.name ?? "user"}, ${roleLabel}`}
              >
                <span
                  aria-hidden="true"
                  className="flex size-9 shrink-0 items-center justify-center rounded-full bg-sidebar-active text-[13px] text-sidebar-text-active"
                >
                  {initials(user?.name)}
                </span>
                <span className="hidden leading-tight sm:block">
                  <span className="block text-sm font-medium text-ink">{user?.name || "User"}</span>
                  <span className="block text-xs text-muted-foreground">{roleLabel}</span>
                </span>
                <ChevronDown className="size-4 text-muted-foreground" aria-hidden="true" />
              </button>
            </DropdownMenuTrigger>
            <DropdownMenuContent align="end" collisionPadding={8} className="w-60 max-w-[calc(100vw-1rem)]">
              <DropdownMenuLabel className="font-normal">
                <span className="block text-sm font-medium text-ink">{user?.name}</span>
                <span className="block truncate text-xs text-muted-foreground">{user?.email}</span>
                <span className="mt-1 block text-xs text-muted-foreground">{roleLabel}</span>
              </DropdownMenuLabel>
              <DropdownMenuSeparator />
              <DropdownMenuItem onSelect={() => logout()} className="min-h-10 text-danger-fg focus:bg-danger-bg focus:text-danger-fg">
                <LogOut className="size-4 text-danger" aria-hidden="true" />
                Sign out
              </DropdownMenuItem>
            </DropdownMenuContent>
          </DropdownMenu>
        </div>
      </div>
    </header>
  );
}
