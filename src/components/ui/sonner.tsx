"use client"

import { Toaster as Sonner, ToasterProps } from "sonner"

// Light theme only (docs/design/DESIGN.md).
const Toaster = ({ ...props }: ToasterProps) => {
  return (
    <Sonner
      theme="light"
      className="toaster group"
      style={
        {
          "--normal-bg": "#FFFDF8",
          "--normal-text": "#14261F",
          "--normal-border": "#E6DFCF",
          "--success-bg": "#E6F0EA",
          "--success-text": "#1F5A3D",
          "--success-border": "#C9DDD1",
          "--error-bg": "#F8EAE5",
          "--error-text": "#6F2416",
          "--error-border": "#E8C9BF",
          "--warning-bg": "#F6EBD3",
          "--warning-text": "#6E4E10",
          "--warning-border": "#E5D3A8",
          "--border-radius": "10px",
          fontFamily: "var(--font-sans)",
        } as React.CSSProperties
      }
      {...props}
    />
  )
}

export { Toaster }
