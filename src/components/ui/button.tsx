import * as React from "react"
import { Slot } from "@radix-ui/react-slot"
import { cva, type VariantProps } from "class-variance-authority"

import { cn } from "@/lib/utils"

const buttonVariants = cva(
  "inline-flex items-center justify-center gap-2 whitespace-nowrap rounded-md text-sm font-medium transition-colors cursor-pointer disabled:pointer-events-none disabled:opacity-50 [&_svg]:pointer-events-none [&_svg:not([class*='size-'])]:size-4 shrink-0 [&_svg]:shrink-0 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-gold aria-invalid:border-destructive",
  {
    variants: {
      variant: {
        // Primary: deep green
        default:
          "bg-primary text-primary-foreground hover:bg-sidebar-active",
        // Danger-outline: brick text, soft brick border
        destructive:
          "border border-danger-border bg-panel text-danger-fg hover:bg-danger-bg",
        // Secondary: panel with input border
        outline:
          "border border-input-border bg-panel text-ink hover:bg-accent",
        secondary:
          "border border-input-border bg-panel text-ink hover:bg-accent",
        ghost:
          "text-ink hover:bg-accent",
        link: "h-auto px-0 text-gold-text underline-offset-4 hover:text-gold-hover hover:underline",
      },
      size: {
        default: "h-[42px] px-4 has-[>svg]:px-3.5 pointer-coarse:min-h-11",
        sm: "h-9 gap-1.5 px-3 has-[>svg]:px-2.5 pointer-coarse:min-h-11",
        lg: "h-12 px-6 text-[15px] has-[>svg]:px-5",
        icon: "size-10 pointer-coarse:size-11",
      },
    },
    defaultVariants: {
      variant: "default",
      size: "default",
    },
  }
)

function Button({
  className,
  variant,
  size,
  asChild = false,
  ...props
}: React.ComponentProps<"button"> &
  VariantProps<typeof buttonVariants> & {
    asChild?: boolean
  }) {
  const Comp = asChild ? Slot : "button"

  return (
    <Comp
      data-slot="button"
      className={cn(buttonVariants({ variant, size, className }))}
      {...props}
    />
  )
}

export { Button, buttonVariants }
