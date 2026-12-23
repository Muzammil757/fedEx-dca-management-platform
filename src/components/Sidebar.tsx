"use client";

import Link from "next/link";
import { usePathname } from "next/navigation";
import { useAuth } from "@/lib/auth/auth-context";
import { canOpenPage } from "@/lib/auth/page-access";
import { Logo } from "@/components/shared/logo";
import { cn } from "@/lib/utils";

interface NavItem {
  href: string;
  label: string;
}

// Labels follow docs/design/screens; routes are unchanged.
const navItems: NavItem[] = [
  { href: "/", label: "Dashboard" },
  { href: "/cases", label: "Cases" },
  { href: "/ai-insights", label: "Recovery insights" },
  { href: "/sla-monitoring", label: "SLA monitoring" },
  { href: "/dca-performance", label: "Agencies" },
  { href: "/collaboration", label: "Collaboration" },
  // Admin only (src/lib/auth/page-access.ts).
  { href: "/automation", label: "Automation" },
  { href: "/audit-log", label: "Audit log" },
];

function isActive(pathname: string, href: string) {
  return href === "/" ? pathname === "/" : pathname === href || pathname.startsWith(`${href}/`);
}

// The nav list, shared by the desktop sidebar and the mobile drawer.
export function NavList({ onNavigate }: { onNavigate?: () => void }) {
  const pathname = usePathname();
  const { user } = useAuth();
  // Hide links the middleware would redirect away from.
  const visibleItems = user
    ? navItems.filter((item) => canOpenPage(user.role, item.href))
    : navItems;

  return (
    <nav aria-label="Main" className="flex flex-col gap-1">
      {visibleItems.map((item) => {
        const active = isActive(pathname, item.href);
        return (
          <Link
            key={item.href}
            href={item.href}
            onClick={onNavigate}
            aria-current={active ? "page" : undefined}
            className={cn(
              "flex min-h-10 items-center gap-2.5 rounded-md px-3 text-sm transition-colors pointer-coarse:min-h-11",
              active
                ? "bg-sidebar-active text-sidebar-text-active"
                : "text-sidebar-text hover:bg-sidebar-active/60 hover:text-sidebar-text-active"
            )}
          >
            <span
              aria-hidden="true"
              className={cn("size-1.5 shrink-0 rounded-full", active ? "bg-gold" : "bg-transparent")}
            />
            {item.label}
          </Link>
        );
      })}
    </nav>
  );
}

// Desktop sidebar; below lg the header opens the same nav in a drawer.
export function Sidebar() {
  return (
    <aside className="fixed inset-y-0 left-0 z-40 hidden w-[232px] flex-col overflow-y-auto bg-sidebar px-3.5 py-6 lg:flex">
      <Link href="/" className="mb-[22px] px-2.5 text-inherit hover:text-inherit" aria-label="RecoverIQ, dashboard">
        <Logo />
      </Link>
      <NavList />
    </aside>
  );
}
