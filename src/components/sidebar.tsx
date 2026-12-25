"use client";

import Link from "next/link";
import Image from "next/image";
import { usePathname } from "next/navigation";
import { motion } from "framer-motion";
import {
  CalendarIcon,
  CheckSquareIcon,
  DashboardIcon,
  FolderIcon,
  LinkIcon,
  NoteIcon,
  SettingsIcon,
  TrashIcon,
  UserIcon,
} from "@/components/icons";
import { requestsToAnswer } from "@/lib/assignment-requests";
import { appNavigation } from "@/lib/navigation";
import { useWorkHub } from "@/lib/work-hub-store";
import { cn } from "@/lib/utils";
import { labelWorkspaces, switchWorkspace } from "@/lib/workspaces";
import { Select } from "@/components/ui/select";

const iconMap = {
  dashboard: DashboardIcon,
  projects: FolderIcon,
  calendar: CalendarIcon,
  tasks: CheckSquareIcon,
  notes: NoteIcon,
  links: LinkIcon,
  team: UserIcon,
  trash: TrashIcon,
  settings: SettingsIcon,
} as const;

type SidebarProps = {
  mobile?: boolean;
  onNavigate?: () => void;
};

export function Sidebar({ mobile = false, onNavigate }: SidebarProps) {
  const pathname = usePathname();
  const { data, user, workspaces, currentWorkspaceId, isOnline } = useWorkHub();
  const pendingCount = requestsToAnswer(data.assignmentRequests || [], user?.uid).length;

  return (
    <aside
      className={cn(
        "flex h-full flex-col",
        mobile
          ? "w-full max-w-xs overflow-y-auto border-l border-[var(--line)] bg-[var(--background)]"
          : "w-60 border-r border-[var(--line)]",
      )}
    >
      <Link href="/dashboard" onClick={onNavigate} className="flex h-[81px] shrink-0 items-center gap-3 border-b border-[var(--line)] px-5">
        <span className="flex h-10 w-10 shrink-0 items-center justify-center overflow-hidden bg-[#0d0d0c]">
          <Image src="/logo.png" alt="Work Hub Logo" width={40} height={40} className="h-full w-full scale-[1.7] object-contain" />
        </span>
        <span className="min-w-0 truncate font-display text-3xl uppercase leading-none text-[var(--foreground)]">
          {data.name || "Work Hub"}
        </span>
      </Link>

      {user && workspaces.some((workspace) => workspace.id !== currentWorkspaceId) && (
        <label className="block border-b border-[var(--line)] px-6 py-5 font-mono text-[11px] uppercase text-[var(--muted)]">
          Switch workspace
          <Select
            className="mt-2 font-sans normal-case"
            value={currentWorkspaceId ?? ""}
            disabled={!isOnline}
            onChange={(event) => {
              void switchWorkspace(user.uid, event.target.value);
              onNavigate?.();
            }}
          >
            {!workspaces.some(({ id }) => id === currentWorkspaceId) && (
              <option value={currentWorkspaceId ?? ""}>Choose a workspace</option>
            )}
            {labelWorkspaces(workspaces, user.uid).map(({ id, label }) => (
              <option key={id} value={id}>
                {label}
              </option>
            ))}
          </Select>
        </label>
      )}

      <nav className="flex flex-1 flex-col py-4">
        {appNavigation.map((item) => {
          const Icon = iconMap[item.icon as keyof typeof iconMap];
          const active = pathname === item.href;

          return (
            <Link
              key={item.href}
              href={item.href}
              onClick={onNavigate}
              className={cn(
                "relative flex items-center gap-3 px-6 py-3 text-sm uppercase transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-[var(--accent)]",
                active
                  ? "font-semibold text-[var(--foreground)]"
                  : "text-[var(--muted)] hover:text-[var(--foreground)]",
              )}
            >
              {active && (
                <motion.div
                  layoutId="sidebar-active"
                  className="absolute inset-y-0 left-0 w-1 bg-[var(--accent)]"
                  transition={{ type: "spring", stiffness: 380, damping: 30 }}
                />
              )}
              
              <Icon className={cn("h-4 w-4", active && "text-[var(--accent)]")} />
              <span className="flex-1">{item.label}</span>
              {item.href === "/dashboard" && pendingCount > 0 && (
                <span className="flex h-5 w-5 items-center justify-center bg-[var(--accent)] font-mono text-[11px] text-[var(--accent-foreground)]">
                  {pendingCount}
                </span>
              )}
            </Link>
          );
        })}
      </nav>
    </aside>
  );
}
