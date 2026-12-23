"use client";

import { Sidebar } from "@/components/Sidebar";
import { Header } from "@/components/Header";
import { ProtectedRoute } from "@/lib/auth/auth-context";
import type { UserRole } from "@/lib/auth/auth-context";

interface DashboardLayoutProps {
  children: React.ReactNode;
  requiredRole?: UserRole;
}

export function DashboardLayout({ children, requiredRole }: DashboardLayoutProps) {
  return (
    <ProtectedRoute requiredRole={requiredRole}>
      <div className="min-h-screen bg-canvas">
        <Sidebar />
        <div className="flex min-w-0 flex-col lg:ml-[232px]">
          <Header />
          <main className="mx-auto w-full max-w-[1680px] min-w-0 px-4 pt-6 pb-10 sm:px-6 lg:px-8 lg:pt-7">
            {children}
          </main>
        </div>
      </div>
    </ProtectedRoute>
  );
}
