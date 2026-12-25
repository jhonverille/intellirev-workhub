import type { ReactNode } from "react";
import { Surface } from "@/components/ui/surface";

type EmptyStateProps = {
  icon: ReactNode;
  title: string;
  description: string;
  action?: ReactNode;
};

export function EmptyState({
  icon,
  title,
  description,
  action,
}: EmptyStateProps) {
  return (
    <Surface className="flex flex-col items-start gap-5 p-6 sm:p-8">
      <div className="text-[var(--accent)]">{icon}</div>
      <div className="space-y-2">
        <h3 className="text-3xl text-[var(--foreground)]">
          {title}
        </h3>
        <p className="max-w-xl text-[15px] leading-7 text-[var(--muted)]">
          {description}
        </p>
      </div>
      {action}
    </Surface>
  );
}
