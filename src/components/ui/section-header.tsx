import type { ReactNode } from "react";

type SectionHeaderProps = {
  eyebrow?: string;
  title: string;
  description?: string;
  action?: ReactNode;
};

export function SectionHeader({
  eyebrow,
  title,
  description,
  action,
}: SectionHeaderProps) {
  return (
    <div className="flex flex-col gap-5 border-b border-[var(--line)] pb-8 sm:flex-row sm:items-end sm:justify-between">
      <div className="space-y-3">
        {eyebrow ? (
          <p className="eyebrow">
            {eyebrow}
          </p>
        ) : null}
        <div className="space-y-2">
          <h1 className="text-5xl text-[var(--foreground)] sm:text-7xl">
            {title}
          </h1>
          {description ? (
            <p className="max-w-3xl text-[15px] leading-7 text-[var(--muted)]">
              {description}
            </p>
          ) : null}
        </div>
      </div>
      {action}
    </div>
  );
}
