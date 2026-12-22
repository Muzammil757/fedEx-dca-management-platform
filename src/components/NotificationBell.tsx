"use client";

// The header's notification bell: the signed-in user's own notifications
// (GET /api/notifications), refreshed every minute and when the window
// regains focus. Opening one marks it read and goes to its case.
import { useCallback, useEffect, useState } from "react";
import { useRouter } from "next/navigation";
import { Bell, CheckCheck } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Popover, PopoverContent, PopoverTrigger } from "@/components/ui/popover";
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

  const load = useCallback(async () => {
    const result = await governanceApi.notifications();
    if (result.ok) {
      setItems(result.data.notifications);
      setUnread(result.data.unread);
    }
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
        <Button variant="ghost" size="icon" className="relative" aria-label={`Notifications, ${unread} unread`}>
          <Bell className="h-5 w-5 text-muted-foreground" />
          {unread > 0 && (
            <span className="absolute -right-0.5 -top-0.5 flex h-4 min-w-4 items-center justify-center rounded-full bg-destructive px-1 text-[10px] font-medium text-white">
              {unread > 99 ? "99+" : unread}
            </span>
          )}
        </Button>
      </PopoverTrigger>
      <PopoverContent align="end" className="w-96 p-0">
        <div className="flex items-center justify-between border-b border-border px-4 py-3">
          <div>
            <p className="text-sm font-semibold text-foreground">Notifications</p>
            <p className="text-xs text-muted-foreground">{unread} unread</p>
          </div>
          <Button variant="ghost" size="sm" onClick={readAll} disabled={unread === 0} className="gap-1 text-xs">
            <CheckCheck className="h-3.5 w-3.5" /> Mark all read
          </Button>
        </div>
        {items.length === 0 ? (
          <p className="px-4 py-8 text-center text-sm text-muted-foreground">No notifications yet.</p>
        ) : (
          <div className="max-h-96 overflow-y-auto">
            <ul className="divide-y divide-border">
              {items.map((item) => (
                <li key={item.id}>
                  <button
                    type="button"
                    onClick={() => openItem(item)}
                    className={`flex w-full gap-3 px-4 py-3 text-left transition-colors hover:bg-secondary ${item.readAt ? "" : "bg-primary/5"}`}
                  >
                    <span className={`mt-1.5 h-2 w-2 shrink-0 rounded-full ${item.readAt ? "bg-transparent" : "bg-primary"}`} />
                    <span className="flex-1">
                      <span className="block text-[11px] font-medium uppercase tracking-wide text-muted-foreground">
                        {TYPE_LABEL[item.type] ?? item.type} · {timeAgo(item.createdAt)}
                      </span>
                      <span className="block text-sm text-foreground">{item.message}</span>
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
