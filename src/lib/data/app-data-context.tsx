/**
 * App Data Context - Single Source of Truth for All Pages
 * 
 * This context provides:
 * - Centralized data fetching
 * - Automatic refresh on mutations
 * - Consistent loading/error states across all pages
 * - Cross-page data coherence
 */

"use client";

import React, { createContext, useContext, useState, useEffect, useCallback, useRef, ReactNode } from "react";
import { usePathname } from "next/navigation";
import type { AppData, Case, CreateCaseInput } from "@/lib/data/types";
import { useAuth } from "@/lib/auth/auth-context";
import { isActiveStatus } from "@/lib/workflow/case-workflow";

// Fields PATCH /api/cases/:id accepts. Status changes, payments, contact
// attempts and allocation have their own endpoints (src/lib/data/case-api.ts);
// the server rejects status, paidAmount, isEscalated, stage, lastContact,
// contactAttempts, priority (computed by the engine) and dcaAgencyId here.
export interface UpdateCaseInput {
  notes?: string;
  nextFollowUp?: string | null;
  isPaused?: boolean;
  pauseReason?: string | null;
}

interface AppDataContextType {
  // Data
  data: AppData | null;
  
  // Loading & Error states
  isLoading: boolean;
  error: string | null;
  
  // Actions
  refresh: () => Promise<void>;
  // After a change: show the case the server returned at once, then reload
  // everything in the background (the full reload takes a few seconds).
  caseChanged: (updated?: Case) => void;
  createCase: (input: CreateCaseInput) => Promise<{ success: boolean; case?: Case; error?: string }>;
  updateCase: (caseId: string, input: UpdateCaseInput) => Promise<{ success: boolean; case?: Case; error?: string }>;
  
  // Derived helpers
  getCaseById: (id: string) => Case | undefined;
  getCustomerById: (id: string) => AppData["customers"][0] | undefined;
  getDcaAgencyById: (id: string) => AppData["dcaAgencies"][0] | undefined;
}

const AppDataContext = createContext<AppDataContextType | null>(null);

// The scoped endpoints that together make up AppData. Each one returns only
// what the signed-in user may see (server-side scoped(user)).
const ENDPOINTS = {
  // Active cases only: closed and written-off ones are in the Completed
  // Cases list (/api/cases/archive).
  cases: "/api/cases?active=true",
  customers: "/api/customers",
  agencies: "/api/dca-agencies",
  activities: "/api/activity-logs?limit=50",
  dashboard: "/api/dashboard",
} as const;

const byNewest = <T extends { updatedAt?: string; createdAt: string }>(a: T, b: T) =>
  new Date(b.updatedAt ?? b.createdAt).getTime() - new Date(a.updatedAt ?? a.createdAt).getTime();

function buildAppData(
  user: AppData["user"],
  parts: {
    cases: { cases: Case[] };
    customers: { customers: AppData["customers"] };
    agencies: { agencies: AppData["dcaAgencies"] };
    activities: { logs: AppData["activities"] };
    dashboard: {
      dashboard: Pick<
        AppData,
        "dashboardMetrics" | "slaMetrics" | "casesByStatus" | "casesByPriority" | "dcaPerformance" | "kpis"
      >;
    };
  }
): AppData {
  const activities = parts.activities.logs;
  return {
    ...withCases(parts.cases.cases),
    customers: parts.customers.customers,
    dcaAgencies: parts.agencies.agencies,
    activities,
    ...parts.dashboard.dashboard,
    recentActivities: [...activities].sort(byNewest).slice(0, 20),
    user,
  };
}

// The case list and the lists derived from it.
function withCases(cases: Case[]) {
  return {
    cases,
    criticalCases: cases.filter((c) => c.priority === "critical" || c.slaStatus === "breached"),
    slaBreachchedCases: cases.filter((c) => c.slaStatus === "breached"),
    atRiskCases: cases.filter((c) => c.slaStatus === "at-risk"),
    recentlyUpdatedCases: [...cases].sort(byNewest).slice(0, 10),
  };
}

// One case as the server returned it after a change. Write responses may
// leave out the customer and agency, so those are kept or looked up. A
// case that is closed or written off leaves the active list.
function applyCaseTo(data: AppData, updated: Case): AppData {
  const old = data.cases.find((c) => c.id === updated.id);
  if (!old) return data;
  if (!isActiveStatus(updated.status)) {
    return { ...data, ...withCases(data.cases.filter((c) => c.id !== updated.id)) };
  }
  const agency =
    updated.dcaAgencyId === old.dcaAgencyId
      ? old.dcaAgency
      : (data.dcaAgencies.find((a) => a.id === updated.dcaAgencyId) ?? undefined);
  const merged: Case = {
    ...old,
    ...updated,
    customer: updated.customer ?? old.customer,
    dcaAgency: updated.dcaAgency ?? agency,
  };
  return { ...data, ...withCases(data.cases.map((c) => (c.id === updated.id ? merged : c))) };
}

export function AppDataProvider({ children }: { children: ReactNode }) {
  const [data, setData] = useState<AppData | null>(null);
  const [isLoading, setIsLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const pathname = usePathname();
  const { user: authUser, isLoading: authLoading } = useAuth();
  const userId = authUser?.id ?? null;
  // Fetches can overlap (the 30-second refresh, a refresh after a change):
  // only the newest one may set the data, so an older response arriving
  // late cannot bring back a status that has just changed.
  const fetchSeq = useRef(0);

  // Skip fetching on login page
  const isLoginPage = pathname === "/login";

  const fetchData = useCallback(async () => {
    // Nothing to fetch on the login page or without a signed-in user
    if (isLoginPage || !authUser) {
      setData(null);
      setIsLoading(false);
      return;
    }

    const mine = ++fetchSeq.current;
    try {
      setError(null);
      const keys = Object.keys(ENDPOINTS) as (keyof typeof ENDPOINTS)[];
      const responses = await Promise.all(
        keys.map((key) => fetch(ENDPOINTS[key], { credentials: "include", cache: "no-store" }))
      );
      if (mine !== fetchSeq.current) return;

      if (responses.some((response) => response.status === 401)) {
        // Not authenticated - just set data to null, don't redirect
        // Let the DashboardLayout or individual pages handle the redirect
        setData(null);
        return;
      }
      if (responses.some((response) => !response.ok)) {
        throw new Error("Failed to fetch data");
      }

      const bodies = await Promise.all(responses.map((response) => response.json()));
      if (mine !== fetchSeq.current) return;
      const parts = Object.fromEntries(keys.map((key, i) => [key, bodies[i]]));
      setData(
        buildAppData(
          { id: authUser.id, email: authUser.email, name: authUser.name, role: authUser.role },
          parts as Parameters<typeof buildAppData>[1]
        )
      );
    } catch (err) {
      if (mine !== fetchSeq.current) return;
      console.error("Fetch error:", err);
      setError(err instanceof Error ? err.message : "An error occurred");
    } finally {
      if (mine === fetchSeq.current) setIsLoading(false);
    }
    // authUser is read through userId; refetch only when the user changes
  }, [isLoginPage, userId]);

  const refresh = useCallback(async () => {
    setIsLoading(true);
    await fetchData();
  }, [fetchData]);

  const caseChanged = useCallback(
    (updated?: Case) => {
      if (updated) {
        // Responses already in flight predate the change: drop them.
        fetchSeq.current += 1;
        setData((prev) => (prev ? applyCaseTo(prev, updated) : prev));
      }
      void fetchData();
    },
    [fetchData]
  );

  const createCase = useCallback(async (input: CreateCaseInput): Promise<{ success: boolean; case?: Case; error?: string }> => {
    try {
      const response = await fetch("/api/cases", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        credentials: "include",
        body: JSON.stringify(input),
      });

      const result = await response.json();

      if (response.ok && result.success) {
        // Refresh all data to ensure cross-page consistency
        await refresh();
        return { success: true, case: result.case };
      } else {
        return { success: false, error: result.error || "Failed to create case" };
      }
    } catch (err) {
      return { success: false, error: "Network error" };
    }
  }, [refresh]);

  // Update existing case - triggers full refresh to update all KPIs
  const updateCase = useCallback(async (caseId: string, input: UpdateCaseInput): Promise<{ success: boolean; case?: Case; error?: string }> => {
    try {
      const response = await fetch(`/api/cases/${caseId}`, {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        credentials: "include",
        body: JSON.stringify(input),
      });

      const result = await response.json();

      if (response.ok && result.success) {
        // Refresh all data to ensure cross-page consistency (KPIs, dashboards, etc.)
        await refresh();
        return { success: true, case: result.case };
      } else {
        return { success: false, error: result.error || "Failed to update case" };
      }
    } catch (err) {
      return { success: false, error: "Network error" };
    }
  }, [refresh]);

  // Helper functions to get entities by ID
  const getCaseById = useCallback((id: string) => {
    return data?.cases.find(c => c.id === id);
  }, [data]);

  const getCustomerById = useCallback((id: string) => {
    return data?.customers.find(c => c.id === id);
  }, [data]);

  const getDcaAgencyById = useCallback((id: string) => {
    return data?.dcaAgencies.find(a => a.id === id);
  }, [data]);

  // Initial fetch, once the session check has finished
  useEffect(() => {
    if (authLoading) return;
    if (!isLoginPage) {
      fetchData();
    } else {
      setIsLoading(false);
    }
  }, [fetchData, isLoginPage, authLoading]);

  // Auto-refresh every 30 seconds for real-time feel (only when not on login)
  useEffect(() => {
    if (isLoginPage || !userId) return;
    
    const interval = setInterval(() => {
      fetchData();
    }, 30000);

    return () => clearInterval(interval);
  }, [fetchData, isLoginPage, userId]);

  const value: AppDataContextType = {
    data,
    isLoading,
    error,
    refresh,
    caseChanged,
    createCase,
    updateCase,
    getCaseById,
    getCustomerById,
    getDcaAgencyById,
  };

  return (
    <AppDataContext.Provider value={value}>
      {children}
    </AppDataContext.Provider>
  );
}

export function useAppData() {
  const context = useContext(AppDataContext);
  if (!context) {
    throw new Error("useAppData must be used within AppDataProvider");
  }
  return context;
}

// Convenience hooks for specific data slices
export function useCases() {
  const { data, isLoading, error } = useAppData();
  return { 
    cases: data?.cases || [], 
    isLoading, 
    error,
    casesByStatus: data?.casesByStatus,
    casesByPriority: data?.casesByPriority,
  };
}

export function useCustomers() {
  const { data, isLoading, error } = useAppData();
  return { customers: data?.customers || [], isLoading, error };
}

export function useDcaAgencies() {
  const { data, isLoading, error } = useAppData();
  return { 
    agencies: data?.dcaAgencies || [], 
    performance: data?.dcaPerformance || [],
    isLoading, 
    error,
  };
}

export function useDashboardMetrics() {
  const { data, isLoading, error } = useAppData();
  return { 
    metrics: data?.dashboardMetrics, 
    sla: data?.slaMetrics,
    casesByStatus: data?.casesByStatus,
    casesByPriority: data?.casesByPriority,
    isLoading, 
    error,
  };
}

export function useSlaData() {
  const { data, isLoading, error } = useAppData();
  return {
    metrics: data?.slaMetrics,
    breachedCases: data?.slaBreachchedCases || [],
    atRiskCases: data?.atRiskCases || [],
    isLoading,
    error,
  };
}

export function useActivities() {
  const { data, isLoading, error } = useAppData();
  return { activities: data?.activities || [], isLoading, error };
}

export function useCriticalCases() {
  const { data, isLoading, error } = useAppData();
  return { 
    criticalCases: data?.criticalCases || [], 
    isLoading, 
    error,
  };
}

export function useCurrentUser() {
  const { data } = useAppData();
  return data?.user || null;
}
