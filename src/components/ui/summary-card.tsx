import type { ReactNode } from "react";
import { Surface } from "@/components/ui/surface";

type SummaryCardProps = {
  label: string;
  value: string;
  meta: string;
  icon: ReactNode;
};

export function SummaryCard({ label, value, meta, icon }: SummaryCardProps) {
  return (
    <Surface className="p-6">
      <div className="flex items-center justify-between gap-4 text-[var(--accent)]">
        <p className="eyebrow">{label}</p>
        {icon}
      </div>
      <p className="mt-2 font-display text-6xl leading-none text-[var(--foreground)]">{value}</p>
      <p className="mt-4 border-t border-[var(--line)] pt-4 text-sm text-[var(--muted)]">{meta}</p>
    </Surface>
  );
}
