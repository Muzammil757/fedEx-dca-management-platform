// RecoverIQ logo: the rising-arc icon in a gold-outlined square (docs/design/DESIGN.md).
import { cn } from "@/lib/utils";

export function LogoMark({ size = 28, className }: { size?: number; className?: string }) {
  const icon = Math.round(size * 0.54);
  return (
    <span
      aria-hidden="true"
      className={cn("inline-flex shrink-0 items-center justify-center border-[1.5px] border-gold", className)}
      style={{ width: size, height: size, borderRadius: Math.round(size * 0.24) }}
    >
      <svg
        width={icon}
        height={icon}
        viewBox="0 0 24 24"
        fill="none"
        stroke="#B08A3E"
        strokeWidth={size > 30 ? 1.8 : 2}
        strokeLinecap="round"
        strokeLinejoin="round"
      >
        <path d="M4 18c4-1 7-4 9-8s4-5 7-6" />
        <path d="M15.5 4h4.5v4.5" />
      </svg>
    </span>
  );
}

export function Logo({
  size = 28,
  textClassName,
  className,
}: {
  size?: number;
  textClassName?: string;
  className?: string;
}) {
  return (
    <span className={cn("inline-flex items-center gap-2.5", className)}>
      <LogoMark size={size} />
      <span className={cn("font-serif text-[19px] tracking-[0.01em] text-sidebar-text-active", textClassName)}>
        RecoverIQ
      </span>
    </span>
  );
}
