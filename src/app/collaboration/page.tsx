"use client";

import { useState, useMemo } from "react";
import { DashboardLayout } from "@/components/DashboardLayout";
import { Button } from "@/components/ui/button";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs";
import { Textarea } from "@/components/ui/textarea";
import {
  MessageSquare,
  FileText,
  Clock,
  Building2,
  Eye,
  Edit3,
  AlertTriangle,
} from "lucide-react";
import { PageHeader, Panel } from "@/components/shared/page";
import { StatusDot, Tag, type Tone } from "@/components/shared/status";
import { EmptyState, ErrorState, LoadingState } from "@/components/shared/states";
import { useAppData } from "@/lib/data/app-data-context";
import { cn } from "@/lib/utils";

const NOTE_TYPE: Record<string, { tone: Tone; label: string }> = {
  contact: { tone: "neutral", label: "Contact" },
  review: { tone: "recommend", label: "Review" },
  escalation: { tone: "warning", label: "Escalation" },
  alert: { tone: "danger", label: "Alert" },
};

const initials = (name: string) =>
  name
    .split(/[\s.]+/)
    .filter(Boolean)
    .map((n) => n[0]?.toUpperCase())
    .join("")
    .slice(0, 2);

function Initials({ name, className }: { name: string; className?: string }) {
  return (
    <span
      aria-hidden="true"
      className={cn(
        "flex size-8 shrink-0 items-center justify-center rounded-full bg-tile text-xs font-medium text-ink",
        className
      )}
    >
      {initials(name)}
    </span>
  );
}


// Helper to get relative time string
const getRelativeTime = (date: Date): string => {
  const now = new Date();
  const diffMs = now.getTime() - date.getTime();
  const diffMins = Math.floor(diffMs / 60000);
  const diffHours = Math.floor(diffMins / 60);
  const diffDays = Math.floor(diffHours / 24);
  
  if (diffMins < 60) return `${diffMins} min ago`;
  if (diffHours < 24) return `${diffHours} hours ago`;
  if (diffDays < 7) return `${diffDays} days ago`;
  return date.toLocaleDateString();
};

// Helper to get icon for action type
const getIconForAction = (action: string) => {
  if (action.includes("status") || action.includes("update")) return Edit3;
  if (action.includes("note") || action.includes("message")) return MessageSquare;
  if (action.includes("document") || action.includes("file")) return FileText;
  if (action.includes("view")) return Eye;
  if (action.includes("escalat")) return AlertTriangle;
  if (action.includes("assign") || action.includes("allocat")) return Building2;
  return Clock;
};

// Empty fallback - populated from backend via useAppData
const caseNotesFallback: { id: number; author: string; role: string; organization: string; content: string; timestamp: string; type: string }[] = [];

const activityLogFallback: { action: string; user: string; time: string; icon: typeof Clock }[] = [];


export default function CollaborationPage() {
  // Backend data integration
  const { data, isLoading, error, refresh } = useAppData();
  
  const [newNote, setNewNote] = useState("");
  const [viewRole, setViewRole] = useState("Enterprise");

  // Get activities from backend or use default
  const activities = useMemo(() => {
    if (data?.recentActivities && data.recentActivities.length > 0) {
      return data.recentActivities.map(a => ({
        action: a.description || a.action,
        user: a.userEmail?.split("@")[0] || "System",
        time: getRelativeTime(new Date(a.createdAt)),
        icon: getIconForAction(a.action),
      }));
    }
    return activityLogFallback;
  }, [data?.recentActivities]);

  // Get case notes from backend activities or use empty fallback
  const caseNotes = useMemo(() => {
    if (data?.recentActivities && data.recentActivities.length > 0) {
      return data.recentActivities.slice(0, 10).map((a, idx) => ({
        id: idx + 1,
        author: a.userEmail?.split("@")[0] || "System",
        role: a.action.includes("allocat") ? "DCA Agent" : "Enterprise Recovery",
        organization: "Platform",
        content: a.description || a.action,
        timestamp: new Date(a.createdAt).toLocaleString(),
        type: a.action.includes("escalat") ? "escalation" : 
              a.action.includes("note") ? "review" : 
              a.action.includes("alert") || a.action.includes("SLA") ? "alert" : "contact",
      }));
    }
    return caseNotesFallback;
  }, [data?.recentActivities]);

  // Derive participants from activities and DCA agencies
  const participants = useMemo(() => {
    const participantMap = new Map<string, { name: string; role: string; org: string; active: boolean }>();
    
    // Add participants from activities
    if (data?.recentActivities) {
      data.recentActivities.forEach((a, idx) => {
        const userName = a.userEmail?.split("@")[0] || "System";
        if (!participantMap.has(userName) && userName !== "System") {
          participantMap.set(userName, {
            name: userName.split(".").map(n => n.charAt(0).toUpperCase() + n.slice(1)).join(" "),
            role: a.action.includes("allocat") ? "DCA Agent" : "Recovery Specialist",
            org: "Platform",
            active: idx < 3, // Recent activity = active
          });
        }
      });
    }
    
    // Add DCA contacts as participants
    if (data?.dcaAgencies) {
      data.dcaAgencies.slice(0, 2).forEach(dca => {
        const name = dca.agencyName.split(" ")[0] + " Team";
        if (!participantMap.has(name)) {
          participantMap.set(name, {
            name,
            role: "DCA Partner",
            org: dca.agencyName,
            active: dca.status === "active",
          });
        }
      });
    }
    
    return Array.from(participantMap.values()).slice(0, 5);
  }, [data?.recentActivities, data?.dcaAgencies]);

  // Documents placeholder - derived from case context
  const sharedDocuments = useMemo(() => {
    if (!data?.cases || data.cases.length === 0) return [];
    
    // Generate document names from case numbers
    return data.cases.slice(0, 3).map(c => ({
      name: `Case_${c.caseNumber}_docs.pdf`,
      size: `${Math.floor(Math.random() * 900 + 100)} KB`,
      date: getRelativeTime(new Date(c.updatedAt)),
    }));
  }, [data?.cases]);


  // First load (no data yet) shows skeletons; a failed first load shows Retry.
  const firstLoad = !data && isLoading;
  const loadFailed = !data && !isLoading && Boolean(error);
  const retry = () => void refresh();

  return (
    <DashboardLayout>
      <div className="flex flex-col gap-[22px]">
        <PageHeader
          eyebrow="Enterprise and agencies"
          title="Collaboration"
          description="One channel for updates between the enterprise and its agencies"
          actions={
            <div className="flex rounded-md bg-segment p-1" role="group" aria-label="View as">
              {(["Enterprise", "DCA"] as const).map((role) => (
                <button
                  key={role}
                  type="button"
                  onClick={() => setViewRole(role)}
                  aria-pressed={viewRole === role}
                  className={cn(
                    "min-h-9 rounded-sm px-3.5 text-[13px] transition-colors pointer-coarse:min-h-11",
                    viewRole === role ? "bg-panel font-medium text-ink" : "text-muted-foreground hover:text-ink"
                  )}
                >
                  {role === "DCA" ? "Agency view" : "Enterprise view"}
                </button>
              ))}
            </div>
          }
        />

        {loadFailed && (
          <ErrorState message={`Collaboration updates could not be loaded. ${error}`} onRetry={retry} />
        )}

        <Tabs defaultValue="notes" className="gap-[22px]">
          <TabsList variant="underline">
            <TabsTrigger value="notes">Case notes</TabsTrigger>
            <TabsTrigger value="activity">Activity log</TabsTrigger>
          </TabsList>

          <TabsContent value="notes">
            <div className="grid grid-cols-1 gap-[22px] lg:grid-cols-3">
              <div className="flex min-w-0 flex-col gap-[22px] lg:col-span-2">
                <Panel title="Add an update">
                  <div className="space-y-3">
                    <Textarea
                      placeholder="Type your note. Everyone on the case can see it."
                      aria-label="Update"
                      value={newNote}
                      onChange={(e) => setNewNote(e.target.value)}
                      className="min-h-[100px] resize-none"
                    />
                    <div className="flex flex-wrap items-center justify-between gap-3">
                      <span className="text-xs text-muted-foreground">
                        Posting as {viewRole === "DCA" ? "agency" : "enterprise"} user
                      </span>
                      <Button>Post update</Button>
                    </div>
                  </div>
                </Panel>

                <Panel title="Recent notes" divided>
                  {firstLoad ? (
                    <LoadingState rows={4} rowClassName="h-16" className="p-5" label="Loading notes" />
                  ) : loadFailed ? (
                    <div className="p-5">
                      <ErrorState message="The notes could not be loaded." onRetry={retry} />
                    </div>
                  ) : caseNotes.length === 0 ? (
                    <div className="p-5">
                      <EmptyState>No notes yet.</EmptyState>
                    </div>
                  ) : (
                    <ul className="divide-y divide-divider">
                      {caseNotes.map((note) => {
                        const type = NOTE_TYPE[note.type] ?? NOTE_TYPE.contact;
                        return (
                          <li key={note.id} className="flex gap-3 px-5 py-4">
                            <Initials name={note.author} />
                            <div className="min-w-0 flex-1">
                              <div className="flex flex-wrap items-baseline justify-between gap-x-3 gap-y-1">
                                <p className="text-sm">
                                  <span className="font-medium text-ink">{note.author}</span>
                                  <span className="text-muted-foreground"> · {note.role} · {note.organization}</span>
                                </p>
                                <span className="text-xs text-muted-foreground tabular-nums">{note.timestamp}</span>
                              </div>
                              <p className="mt-1 text-sm leading-relaxed text-ink">{note.content}</p>
                              <Tag tone={type.tone} className="mt-2">{type.label}</Tag>
                            </div>
                          </li>
                        );
                      })}
                    </ul>
                  )}
                </Panel>
              </div>

              <div className="flex min-w-0 flex-col gap-[22px]">
                <Panel title="Participants">
                  {firstLoad ? (
                    <LoadingState rows={3} rowClassName="h-9" label="Loading participants" />
                  ) : participants.length === 0 ? (
                    <EmptyState>No active participants.</EmptyState>
                  ) : (
                    <ul className="space-y-3">
                      {participants.map((participant, idx) => (
                        <li key={idx} className="flex items-center gap-3">
                          <Initials name={participant.name} />
                          <div className="min-w-0 flex-1">
                            <p className="truncate text-sm font-medium">{participant.name}</p>
                            <p className="text-xs text-muted-foreground">{participant.role}</p>
                          </div>
                          {participant.active && <StatusDot tone="success" className="text-xs">Active</StatusDot>}
                        </li>
                      ))}
                    </ul>
                  )}
                </Panel>

                <Panel title="Shared documents">
                  {firstLoad ? (
                    <LoadingState rows={3} rowClassName="h-9" label="Loading documents" />
                  ) : sharedDocuments.length === 0 ? (
                    <EmptyState>No shared documents.</EmptyState>
                  ) : (
                    <ul className="divide-y divide-divider">
                      {sharedDocuments.map((doc, idx) => (
                        <li key={idx} className="flex items-center gap-3 py-2.5">
                          <FileText className="size-4 shrink-0 text-muted-foreground" aria-hidden="true" />
                          <div className="min-w-0 flex-1">
                            <p className="truncate text-sm">{doc.name}</p>
                            <p className="text-xs text-muted-foreground">{doc.size}</p>
                          </div>
                          <span className="text-xs whitespace-nowrap text-muted-foreground">{doc.date}</span>
                        </li>
                      ))}
                    </ul>
                  )}
                  <Button variant="outline" className="mt-3 w-full">
                    Upload document
                  </Button>
                </Panel>
              </div>
            </div>
          </TabsContent>

          <TabsContent value="activity">
            <Panel title="Activity log" divided>
              {firstLoad ? (
                <LoadingState rows={5} rowClassName="h-12" className="p-5" label="Loading activity" />
              ) : loadFailed ? (
                <div className="p-5">
                  <ErrorState message="The activity log could not be loaded." onRetry={retry} />
                </div>
              ) : activities.length === 0 ? (
                <div className="p-5">
                  <EmptyState>No activity yet.</EmptyState>
                </div>
              ) : (
                <ul className="divide-y divide-divider">
                  {activities.map((activity, idx) => {
                    const Icon = activity.icon;
                    return (
                      <li key={idx} className="flex items-center gap-4 px-5 py-3.5">
                        <Icon className="size-4 shrink-0 text-muted-foreground" aria-hidden="true" />
                        <div className="min-w-0 flex-1">
                          <p className="text-sm text-ink">{activity.action}</p>
                          <p className="mt-0.5 text-xs text-muted-foreground">
                            {activity.user} · {activity.time}
                          </p>
                        </div>
                      </li>
                    );
                  })}
                </ul>
              )}
            </Panel>
          </TabsContent>
        </Tabs>
      </div>
    </DashboardLayout>
  );
}
