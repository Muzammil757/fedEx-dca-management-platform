"use client";

// Date filter: a field styled like the inputs that opens the calendar in a
// popover. Value in and out is "yyyy-mm-dd" (or "" for no date), as the
// native date input it replaces.
import { useState } from "react";
import { CalendarDays } from "lucide-react";
import { Calendar } from "@/components/ui/calendar";
import { Popover, PopoverContent, PopoverTrigger } from "@/components/ui/popover";
import { cn } from "@/lib/utils";

const pad = (n: number) => String(n).padStart(2, "0");
const toValue = (d: Date) => `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
const fromValue = (v: string): Date | undefined => {
  const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(v);
  return m ? new Date(Number(m[1]), Number(m[2]) - 1, Number(m[3])) : undefined;
};
const label = new Intl.DateTimeFormat("en-IN", { day: "numeric", month: "short", year: "numeric" });

export function DateField({
  id,
  value,
  onChange,
  ariaLabel,
  placeholder = "Any date",
  className,
}: {
  id?: string;
  value: string;
  onChange: (value: string) => void;
  ariaLabel?: string;
  placeholder?: string;
  className?: string;
}) {
  const [open, setOpen] = useState(false);
  const selected = fromValue(value);
  return (
    <Popover open={open} onOpenChange={setOpen}>
      <PopoverTrigger asChild>
        <button
          id={id}
          type="button"
          aria-label={ariaLabel ? `${ariaLabel}: ${selected ? label.format(selected) : placeholder}` : undefined}
          className={cn(
            "flex h-10 min-w-0 items-center gap-2 rounded-md border border-input-border bg-panel px-3 text-left text-sm whitespace-nowrap text-ink transition-[color,box-shadow] outline-none",
            "focus-visible:border-gold focus-visible:ring-[3px] focus-visible:ring-gold/25 data-[state=open]:border-gold",
            className,
          )}
        >
          <CalendarDays className="size-4 shrink-0 text-muted-foreground" aria-hidden="true" />
          <span className={cn("truncate", !selected && "text-muted-foreground")}>
            {selected ? label.format(selected) : placeholder}
          </span>
        </button>
      </PopoverTrigger>
      <PopoverContent align="start" collisionPadding={8} className="w-auto p-0">
        <Calendar
          mode="single"
          selected={selected}
          defaultMonth={selected}
          onSelect={(d) => {
            onChange(d ? toValue(d) : "");
            setOpen(false);
          }}
        />
      </PopoverContent>
    </Popover>
  );
}
