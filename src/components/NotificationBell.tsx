"use client";

// The header's notification bell: the signed-in user's own notifications
// (GET /api/notifications), refreshed every minute and when the window
// regains focus. Opening one marks it read and goes to its case.
import { useCallback, useEffect, useState } from "react";
import { useRouter } from "next/navigation";
import { Bell, CheckCheck } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Popover, PopoverContent, PopoverTrigger } from "@/components/ui/popover";
import { EmptyState, ErrorState, LoadingState } from "@/components/shared/states";
import { cn } from "@/lib/utils";
import { governanceApi, type NotificationItem } from "@/lib/data/governance-api";

const REFRESH_MS = 60_000;

const TYPE_LABEL: Record<string, string> = {
  allocation: "Allocation",
  escalation: "Escalation",
  sla_alert: "SLA alert",
  rule: "Automation rule",
  agency_flag: "Agency flagged",
};

function timeAgo(iso: string) {
  const minutes = Math.round((Date.now() - Date.parse(iso)) / 60_000);
  if (minutes < 1) return "just now";
  if (minutes < 60) return `${minutes} min ago`;
  const hours = Math.round(minutes / 60);
  if (hours < 24) return `${hours} h ago`;
  return `${Math.round(hours / 24)} d ago`;
}

export function NotificationBell() {
  const router = useRouter();
  const [open, setOpen] = useState(false);
  const [items, setItems] = useState<NotificationItem[]>([]);
  const [unread, setUnread] = useState(0);
  const [loaded, setLoaded] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const load = useCallback(async () => {
    const result = await governanceApi.notifications();
    if (result.ok) {
      setItems(result.data.notifications);
      setUnread(result.data.unread);
      setError(null);
    } else {
      setError(result.error);
    }
    setLoaded(true);
  }, []);

  useEffect(() => {
    load();
    const timer = setInterval(load, REFRESH_MS);
    window.addEventListener("focus", load);
    return () => {
      clearInterval(timer);
      window.removeEventListener("focus", load);
    };
  }, [load]);

  const openItem = async (item: NotificationItem) => {
    if (!item.readAt) {
      const result = await governanceApi.readNotification(item.id);
      if (result.ok) setUnread(result.data.unread);
      setItems((list) => list.map((n) => (n.id === item.id ? { ...n, readAt: new Date().toISOString() } : n)));
    }
    if (item.caseId) {
      setOpen(false);
      router.push(`/cases/${item.caseId}`);
    }
  };

  const readAll = async () => {
    const result = await governanceApi.readAllNotifications();
    if (result.ok) {
      setUnread(result.data.unread);
      setItems((list) => list.map((n) => (n.readAt ? n : { ...n, readAt: new Date().toISOString() })));
    }
  };

  return (
    <Popover open={open} onOpenChange={(next) => { setOpen(next); if (next) load(); }}>
      <PopoverTrigger asChild>
        <Button
          variant="outline"
          size="icon"
          className="relative border-control-border"
          aria-label={`Notifications, ${unread} unread`}
        >
          <Bell className="size-[18px] text-ink" strokeWidth={1.7} />
          {unread > 0 && (
            <span className="absolute -top-1.5 -right-1.5 flex h-[18px] min-w-[18px] items-center justify-center rounded-full bg-danger px-1 text-[11px] font-medium text-white tabular-nums">
              {unread > 99 ? "99+" : unread}
            </span>
          )}
        </Button>
      </PopoverTrigger>
      <PopoverContent align="end" collisionPadding={8} className="w-[min(24rem,calc(100vw-2rem))] p-0">
        <div className="flex items-center justify-between gap-2 border-b border-divider px-4 py-3">
          <div>
            <p className="font-serif text-lg leading-tight text-ink">Notifications</p>
            <p className="text-xs text-muted-foreground">{unread} unread</p>
          </div>
          <Button variant="ghost" size="sm" onClick={readAll} disabled={unread === 0} className="text-xs">
            <CheckCheck className="size-3.5" /> Mark all read
          </Button>
        </div>
        {!loaded ? (
          <LoadingState rows={3} rowClassName="h-12" className="p-4" label="Loading notifications" />
        ) : error && items.length === 0 ? (
          <div className="p-4">
            <ErrorState message={error} onRetry={load} />
          </div>
        ) : items.length === 0 ? (
          <div className="p-4">
            <EmptyState className="py-8">No notifications yet.</EmptyState>
          </div>
        ) : (
          <div className="max-h-96 overflow-y-auto">
            <ul className="divide-y divide-divider">
              {items.map((item) => (
                <li key={item.id}>
                  <button
                    type="button"
                    onClick={() => openItem(item)}
                    className={cn(
                      "flex min-h-11 w-full gap-3 px-4 py-3 text-left transition-colors hover:bg-accent",
                      !item.readAt && "bg-selected"
                    )}
                  >
                    <span
                      aria-hidden="true"
                      className={cn("mt-1.5 size-2 shrink-0 rounded-full", item.readAt ? "bg-transparent" : "bg-gold")}
                    />
                    <span className="min-w-0 flex-1">
                      <span className="eyebrow block text-[11px] max-sm:text-xs">
                        {TYPE_LABEL[item.type] ?? item.type} · {timeAgo(item.createdAt)}
                      </span>
                      <span className="block text-sm text-ink">{item.message}</span>
                      {!item.readAt && <span className="sr-only">Unread</span>}
                    </span>
                  </button>
                </li>
              ))}
            </ul>
          </div>
        )}
      </PopoverContent>
    </Popover>
  );
}
