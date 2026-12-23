"use client";

// Phone toolbars: secondary actions move into a "More" menu below 640px.
// Pages hide the matching buttons with max-sm:hidden; desktop is unchanged.
import { MoreHorizontal } from "lucide-react";
import type { ReactNode } from "react";
import { Button } from "@/components/ui/button";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";
import { cn } from "@/lib/utils";

export type MoreItem = {
  label: string;
  onSelect: () => void;
  disabled?: boolean;
  icon?: ReactNode;
  hidden?: boolean;
};

export function MoreMenu({ items, className }: { items: MoreItem[]; className?: string }) {
  const visible = items.filter((item) => !item.hidden);
  if (visible.length === 0) return null;
  return (
    <DropdownMenu modal={false}>
      <DropdownMenuTrigger asChild>
        <Button variant="outline" className={cn("sm:hidden", className)} aria-label="More actions">
          <MoreHorizontal aria-hidden="true" /> More
        </Button>
      </DropdownMenuTrigger>
      <DropdownMenuContent align="end" collisionPadding={8} className="min-w-52">
        {visible.map((item) => (
          <DropdownMenuItem key={item.label} disabled={item.disabled} onSelect={item.onSelect}>
            {item.icon}
            {item.label}
          </DropdownMenuItem>
        ))}
      </DropdownMenuContent>
    </DropdownMenu>
  );
}
