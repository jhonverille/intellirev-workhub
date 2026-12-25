import { cn } from "@/lib/utils";

type BadgeProps = {
  children: string;
  tone?: "neutral" | "accent" | "success" | "warning" | "danger";
  className?: string;
};

const tones: Record<NonNullable<BadgeProps["tone"]>, string> = {
  neutral: "text-[var(--muted)]",
  accent: "text-[var(--accent)]",
  success: "text-[var(--success)]",
  warning: "text-[var(--warning)]",
  danger: "text-[var(--danger)]",
};

export function Badge({ children, tone = "neutral", className }: BadgeProps) {
  return (
    <span
      className={cn(
        "inline-flex w-fit items-center border border-current/35 px-2 py-0.5 font-mono text-[11px] uppercase leading-5",
        tones[tone],
        className,
      )}
    >
      {children}
    </span>
  );
}
