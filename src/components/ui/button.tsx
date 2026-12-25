import type { ButtonHTMLAttributes, ReactNode } from "react";
import { cn } from "@/lib/utils";

type ButtonProps = ButtonHTMLAttributes<HTMLButtonElement> & {
  variant?: "primary" | "secondary" | "ghost" | "danger" | "soft";
  size?: "xs" | "sm" | "md" | "lg";
  icon?: ReactNode;
};

const variants: Record<NonNullable<ButtonProps["variant"]>, string> = {
  primary:
    "bg-[var(--primary)] text-[var(--background)] hover:bg-[var(--accent)] hover:text-[var(--accent-foreground)] active:translate-y-px",
  secondary:
    "bg-transparent text-[var(--foreground)] ring-1 ring-inset ring-[var(--line-strong)] hover:bg-[var(--surface-strong)] active:translate-y-px",
  ghost:
    "bg-transparent text-[var(--foreground)] hover:bg-[var(--surface-strong)] active:translate-y-px",
  danger:
    "bg-[var(--danger)] text-[var(--background)] hover:bg-[var(--danger-strong)] active:translate-y-px",
  soft:
    "bg-[var(--surface)] text-[var(--foreground)] ring-1 ring-inset ring-[var(--line-strong)] hover:bg-[var(--surface-strong)] active:translate-y-px",
};

const sizes: Record<NonNullable<ButtonProps["size"]>, string> = {
  xs: "h-7 px-2.5 text-xs",
  sm: "h-9 px-3 text-[13px]",
  md: "h-11 px-5 text-[13px]",
  lg: "h-12 px-6 text-sm",
};

export function Button({
  className,
  variant = "primary",
  size = "md",
  type = "button",
  icon,
  children,
  ...props
}: ButtonProps) {
  return (
    <button
      type={type}
      className={cn(
        "inline-flex items-center justify-center gap-2 whitespace-nowrap font-medium uppercase tracking-[0.02em] transition duration-150 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--accent)] focus-visible:ring-offset-2 focus-visible:ring-offset-[var(--background)] disabled:pointer-events-none disabled:opacity-50",
        variants[variant],
        sizes[size],
        className,
      )}
      {...props}
    >
      {icon}
      {children}
    </button>
  );
}
