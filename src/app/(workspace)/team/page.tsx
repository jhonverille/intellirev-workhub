"use client";

import { useState, useEffect, useMemo } from "react";
import { useWorkHub } from "@/lib/work-hub-store";
import { formatDate } from "@/lib/utils";
import {
  cancelInvite,
  createInvite,
  leaveWorkspace,
  removeMember,
  renameWorkspace,
  watchOpenInvites,
  type Invite,
} from "@/lib/workspaces";
import { ConfirmDialog } from "@/components/confirm-dialog";
import { Button } from "@/components/ui/button";
import { SectionHeader } from "@/components/ui/section-header";
import { Surface } from "@/components/ui/surface";
import { Input } from "@/components/ui/input";
import { Badge } from "@/components/ui/badge";
import {
  UserIcon,
  LinkIcon,
  CheckIcon,
  FolderIcon,
  CheckSquareIcon,
  NoteIcon,
} from "@/components/icons";
import type { Member } from "@/lib/types";

function Avatar({ member, size = "md" }: { member: Member; size?: "sm" | "md" | "lg" }) {
  const initials = member.displayName
    ? member.displayName[0].toUpperCase()
    : member.email[0].toUpperCase();

  const sizeClasses = {
    sm: "h-9 w-9 text-sm",
    md: "h-12 w-12 text-base",
    lg: "h-20 w-20 text-3xl",
  };

  return (
    <div
      className={`${sizeClasses[size]} flex-shrink-0 rounded-full flex items-center justify-center font-bold bg-[var(--accent-muted)] text-[var(--accent)] border-2 border-[var(--accent)]`}
    >
      {initials}
    </div>
  );
}

function RenameWorkspace({
  name,
  disabled,
  onRename,
}: {
  name: string;
  disabled: boolean;
  onRename: (name: string) => void;
}) {
  const [draft, setDraft] = useState(name);
  const next = draft.trim();
  const isUnchanged = !next || next === name;

  return (
    <form
      className="mt-6 flex flex-col gap-3 border-t border-[var(--line)] pt-5 sm:flex-row sm:items-center"
      onSubmit={(event) => {
        event.preventDefault();
        if (!isUnchanged) onRename(next);
      }}
    >
      <Input
        aria-label="Workspace name"
        value={draft}
        onChange={(event) => setDraft(event.target.value)}
        maxLength={60}
        className="h-11 sm:max-w-sm"
      />
      <Button type="submit" variant="secondary" disabled={disabled || isUnchanged}>
        Rename workspace
      </Button>
    </form>
  );
}

export default function TeamPage() {
  const {
    data,
    user,
    userRole,
    currentWorkspaceId,
  } = useWorkHub();

  const [invites, setInvites] = useState<Invite[]>([]);
  const [copiedId, setCopiedId] = useState<string | null>(null);
  const [isBusy, setIsBusy] = useState(false);
  const [problem, setProblem] = useState<string | null>(null);
  const [removing, setRemoving] = useState<Member | null>(null);
  const [isLeaving, setIsLeaving] = useState(false);

  const isOwner = userRole === "owner";
  const membersList = useMemo(
    () => Object.values(data.members || {}),
    [data.members]
  );

  const head = membersList.find((m) => m.role === "owner");
  const regularMembers = membersList
    .filter((m) => m.role !== "owner")
    .sort((a, b) => (a.displayName ?? a.email).localeCompare(b.displayName ?? b.email));

  const userId = user?.uid;
  useEffect(() => {
    if (!isOwner || !userId || !currentWorkspaceId) return;
    return watchOpenInvites(userId, currentWorkspaceId, setInvites);
  }, [isOwner, userId, currentWorkspaceId]);

  // Entity counts visible to this user
  const entityCounts = useMemo(() => {
    return {
      tasks: data.tasks.length,
      projects: data.projects.length,
      notes: data.notes.length,
      links: data.links.length,
    };
  }, [data]);

  const run = async (action: Promise<unknown>, failure: string) => {
    setIsBusy(true);
    setProblem(null);
    try {
      await action;
    } catch (error) {
      console.error("[WorkHub]", failure, error);
      setProblem(`${failure} Check your connection and try again.`);
    } finally {
      setIsBusy(false);
    }
  };

  const copyInvite = async (inviteId: string) => {
    await navigator.clipboard.writeText(`${window.location.origin}/invite/${inviteId}`);
    setCopiedId(inviteId);
    setTimeout(() => setCopiedId(null), 2000);
  };

  return (
    <div className="space-y-10">
      <SectionHeader
        eyebrow="Workspace"
        title="Team"
        description="Everyone in this workspace. The owner invites and removes people."
      />

      {problem && (
        <p role="alert" className="text-sm font-medium text-[var(--warning)]">
          {problem}
        </p>
      )}

      {/* ── Head / Workspace Owner Card ── */}
      {head && (
        <Surface className="p-0 overflow-hidden">
          <div className="bg-gradient-to-r from-[var(--accent)] to-[color-mix(in_srgb,var(--accent)_70%,var(--background))] p-5 text-white">
            <p className="text-xs font-bold uppercase tracking-widest opacity-80 mb-1">
              Workspace
            </p>
            <h2 className="text-lg font-bold">
              {data.name || "This Workspace"}
            </h2>
          </div>

          <div className="p-6">
            <div className="flex flex-col sm:flex-row items-center sm:items-start gap-5">
              <Avatar member={head} size="lg" />
              <div className="flex-1 text-center sm:text-left space-y-2">
                <div className="flex flex-wrap items-center justify-center sm:justify-start gap-2">
                  <h3 className="text-2xl font-bold text-[var(--foreground)]">
                    {head.displayName || head.email}
                  </h3>
                  {head.uid === user?.uid && (
                    <span className="text-[10px] font-bold bg-[var(--accent)] text-white px-2 py-0.5 rounded-full uppercase tracking-wide">
                      You
                    </span>
                  )}
                </div>
                <p className="text-sm text-[var(--muted)]">{head.email}</p>
                <p className="text-xs text-[var(--muted)]">
                  Owner since {formatDate(head.joinedAt)}
                </p>

                {/* Entity counts */}
                <div className="flex flex-wrap gap-3 pt-2">
                  <span className="inline-flex items-center gap-1.5 text-xs text-[var(--muted)] bg-[var(--surface-strong)] px-3 py-1.5 rounded-full">
                    <CheckSquareIcon className="h-3.5 w-3.5" />
                    {entityCounts.tasks} tasks
                  </span>
                  <span className="inline-flex items-center gap-1.5 text-xs text-[var(--muted)] bg-[var(--surface-strong)] px-3 py-1.5 rounded-full">
                    <FolderIcon className="h-3.5 w-3.5" />
                    {entityCounts.projects} projects
                  </span>
                  <span className="inline-flex items-center gap-1.5 text-xs text-[var(--muted)] bg-[var(--surface-strong)] px-3 py-1.5 rounded-full">
                    <NoteIcon className="h-3.5 w-3.5" />
                    {entityCounts.notes} notes
                  </span>
                  <span className="inline-flex items-center gap-1.5 text-xs text-[var(--muted)] bg-[var(--surface-strong)] px-3 py-1.5 rounded-full">
                    <LinkIcon className="h-3.5 w-3.5" />
                    {entityCounts.links} links
                  </span>
                </div>
              </div>

              <Badge tone="accent" className="hidden sm:inline-flex self-start">
                Owner
              </Badge>
            </div>

            {isOwner && currentWorkspaceId && (
              <RenameWorkspace
                key={currentWorkspaceId}
                name={data.name ?? ""}
                disabled={isBusy}
                onRename={(next) =>
                  void run(renameWorkspace(currentWorkspaceId, next), "Could not rename the workspace.")
                }
              />
            )}
          </div>
        </Surface>
      )}

      {/* ── Members Grid ── */}
      <div className="space-y-4">
        <div className="flex items-center gap-3">
          <h3 className="text-sm font-bold uppercase tracking-wider text-[var(--muted)]">
            Members ({regularMembers.length})
          </h3>
          <div className="h-px flex-1 bg-[var(--line)] opacity-50" />
        </div>

        {regularMembers.length > 0 ? (
          <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-3">
            {regularMembers.map((member) => (
              <Surface
                key={member.uid}
                className="p-5 flex flex-col gap-3 hover:translate-y-[-2px] transition-transform duration-200"
              >
                <div className="flex items-center gap-3">
                  <Avatar member={member} size="md" />
                  <div className="min-w-0 flex-1">
                    <div className="flex items-center gap-2 flex-wrap">
                      <h4 className="text-sm font-semibold text-[var(--foreground)] truncate">
                        {member.displayName || "Unknown User"}
                      </h4>
                      {member.uid === user?.uid && (
                        <span className="text-[10px] font-bold bg-[var(--muted)] text-[var(--foreground)] px-1.5 py-0.5 rounded uppercase tracking-tighter opacity-70">
                          You
                        </span>
                      )}
                    </div>
                    <p className="text-xs text-[var(--muted)] truncate">{member.email}</p>
                  </div>
                </div>

                <div className="flex items-center justify-between text-xs text-[var(--muted)] border-t border-[var(--line)] pt-3 mt-1">
                  <span className="capitalize px-2 py-1 bg-[var(--surface-strong)] rounded-full font-medium">
                    Member
                  </span>
                  <span>Joined {formatDate(member.joinedAt)}</span>
                </div>

                {isOwner ? (
                  <Button
                    variant="ghost"
                    size="sm"
                    disabled={isBusy}
                    aria-label={`Remove ${member.displayName || member.email}`}
                    onClick={() => setRemoving(member)}
                  >
                    Remove from workspace
                  </Button>
                ) : member.uid === user?.uid ? (
                  <Button
                    variant="ghost"
                    size="sm"
                    disabled={isBusy}
                    onClick={() => setIsLeaving(true)}
                  >
                    Leave workspace
                  </Button>
                ) : null}
              </Surface>
            ))}
          </div>
        ) : (
          <Surface className="p-8 text-center">
            <UserIcon className="h-8 w-8 text-[var(--muted)] mx-auto mb-3" />
            <p className="text-sm font-medium text-[var(--foreground)] mb-1">No members yet</p>
            <p className="text-sm text-[var(--muted)]">
              {isOwner
                ? "Generate an invite link below to bring collaborators into this workspace."
                : "The workspace owner hasn't invited any members yet."}
            </p>
          </Surface>
        )}
      </div>

      {/* ── Invite section — owner only ── */}
      {isOwner && (
        <Surface className="p-6 space-y-4">
          <div>
            <h2 className="text-base font-semibold text-[var(--foreground)]">
              Invite New Members
            </h2>
            <p className="text-sm text-[var(--muted)] mt-1 leading-6">
              Each link lets one person join and stops working after 7 days.
            </p>
          </div>

          <Button
            onClick={() => {
              if (!userId || !currentWorkspaceId) return;
              void run(createInvite(userId, currentWorkspaceId), "Could not create an invite link.");
            }}
            disabled={isBusy}
            icon={<UserIcon className="h-4 w-4" />}
            className="w-full sm:w-auto"
          >
            Create invite link
          </Button>

          {invites.length > 0 && (
            <ul className="space-y-3">
              {invites.map((invite) => (
                <li
                  key={invite.id}
                  className="flex flex-col gap-3 rounded-2xl border border-[var(--line)] p-3 sm:flex-row sm:items-center"
                >
                  <span className="min-w-0 flex-1 text-sm text-[var(--muted)]">
                    <span className="block truncate font-mono text-xs text-[var(--foreground)]">
                      {`${window.location.origin}/invite/${invite.id}`}
                    </span>
                    Not used yet. Expires {formatDate(invite.expiresAt.toISOString())}
                  </span>
                  <span className="flex shrink-0 gap-2">
                    <Button
                      variant="secondary"
                      size="sm"
                      onClick={() => void copyInvite(invite.id)}
                      icon={
                        copiedId === invite.id ? (
                          <CheckIcon className="h-4 w-4 text-[var(--success)]" />
                        ) : (
                          <LinkIcon className="h-4 w-4" />
                        )
                      }
                    >
                      {copiedId === invite.id ? "Copied" : "Copy"}
                    </Button>
                    <Button
                      variant="ghost"
                      size="sm"
                      disabled={isBusy}
                      onClick={() => void run(cancelInvite(invite.id), "Could not cancel the link.")}
                    >
                      Cancel link
                    </Button>
                  </span>
                </li>
              ))}
            </ul>
          )}
        </Surface>
      )}

      <ConfirmDialog
        open={Boolean(removing)}
        title={`Remove ${removing?.displayName || removing?.email || "member"}?`}
        description="They lose access to this workspace straight away."
        confirmLabel="Remove"
        body="What they shared with everyone stays, and you can manage it. Their private items stay hidden. They need a new invite link to come back."
        onCancel={() => setRemoving(null)}
        onConfirm={() => {
          if (removing && currentWorkspaceId) {
            void run(removeMember(currentWorkspaceId, removing.uid), "Could not remove them.");
          }
          setRemoving(null);
        }}
      />

      <ConfirmDialog
        open={isLeaving}
        title={`Leave ${data.name || "this workspace"}?`}
        description="You lose access to this workspace straight away."
        confirmLabel="Leave"
        body="This includes your own private items in it, so export them from Settings first if you need them. You need a new invite link to come back."
        onCancel={() => setIsLeaving(false)}
        onConfirm={() => {
          if (userId && currentWorkspaceId) {
            void run(leaveWorkspace(userId, currentWorkspaceId), "Could not leave the workspace.");
          }
          setIsLeaving(false);
        }}
      />
    </div>
  );
}
