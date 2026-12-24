import * as React from "react";
import { cn } from "@/lib/utils";

export interface BadgeProps extends React.HTMLAttributes<HTMLDivElement> {
  variant?: "default" | "secondary" | "destructive" | "outline";
}

const VARIANT_STYLES: Record<NonNullable<BadgeProps["variant"]>, React.CSSProperties> = {
  default: {
    background: "rgba(0, 240, 255, 0.14)",
    color: "#67e8f9",
    borderColor: "rgba(0, 240, 255, 0.35)",
  },
  secondary: {
    background: "rgba(148, 163, 184, 0.16)",
    color: "#cbd5e1",
    borderColor: "rgba(148, 163, 184, 0.3)",
  },
  destructive: {
    background: "rgba(239, 68, 68, 0.16)",
    color: "#fca5a5",
    borderColor: "rgba(239, 68, 68, 0.4)",
  },
  outline: {
    background: "transparent",
    color: "var(--text-primary)",
    borderColor: "var(--glass-border)",
  },
};

function Badge({ className, variant = "default", style, ...props }: BadgeProps) {
  return (
    <div
      className={cn("erp-badge", className)}
      style={{
        padding: "2px 9px",
        fontSize: "0.72rem",
        ...VARIANT_STYLES[variant],
        ...style,
      }}
      {...props}
    />
  );
}

export { Badge };
