"use client";

import { Suspense, useEffect, useRef, useState } from "react";
import { usePathname } from "next/navigation";
import { motion, AnimatePresence } from "framer-motion";
import { Sidebar } from "@/components/sidebar";
import { TopNav } from "@/components/top-nav";
import { TopProgressBar } from "@/components/top-progress-bar";
import { Surface } from "@/components/ui/surface";
import { UserButton } from "@/components/user-button";
import { useWorkHub } from "@/lib/work-hub-store";
import { createWorkspace, labelWorkspaces, switchWorkspace } from "@/lib/workspaces";
import { Button } from "@/components/ui/button";
import { RotateCcwIcon, XIcon } from "@/components/icons";

/** Replaces the page: without a loaded workspace, nothing done on it would be saved. */
function WorkspaceUnavailable() {
  const { user, signOut, workspaceLoadError, workspaces } = useWorkHub();
  const [isCreating, setIsCreating] = useState(false);

  return (
    <Surface role="alert" className="mx-auto w-full max-w-md space-y-4 p-8 text-center">
      <h2 className="text-xl font-semibold text-[var(--foreground)]">Workspace unavailable</h2>
      <p className="text-sm leading-6 text-[var(--muted)]">{workspaceLoadError}</p>
      <div className="flex flex-col gap-2">
        <Button onClick={() => window.location.reload()}>Try again</Button>
        {user &&
          labelWorkspaces(workspaces, user.uid).map(({ id, label }) => (
            <Button
              key={id}
              variant="secondary"
              onClick={() => void switchWorkspace(user.uid, id)}
            >
              Open {label}
            </Button>
          ))}
        {user && (
          <Button
            variant="ghost"
            disabled={isCreating}
            onClick={() => {
              setIsCreating(true);
              void createWorkspace(user, "My Workspace").finally(() => setIsCreating(false));
            }}
          >
            Create a new workspace
          </Button>
        )}
        <Button variant="ghost" onClick={() => void signOut()}>
          Sign out
        </Button>
      </div>
    </Surface>
  );
}

export function AppShell({ children }: { children: React.ReactNode }) {
  const {
    initialized,
    storageError,
    user,
    data,
    currentWorkspaceId,
    workspaceLoadError,
    saveError,
    clearSaveError,
    lastDeletion,
    clearLastDeletion,
    undoLastDeletion,
  } = useWorkHub();
  const [sidebarOpen, setSidebarOpen] = useState(false);
  const pathname = usePathname();

  const clearDeletionRef = useRef(clearLastDeletion);
  useEffect(() => {
    clearDeletionRef.current = clearLastDeletion;
  }, [clearLastDeletion]);

  useEffect(() => {
    if (!lastDeletion) return;
    const timer = setTimeout(() => clearDeletionRef.current(), 8000);
    return () => clearTimeout(timer);
  }, [lastDeletion]);

  // The browser's copy is shown straight away, unless it is of another workspace.
  const isLoading =
    !initialized || (!workspaceLoadError && data.id !== currentWorkspaceId);

  if (initialized && !user) {
    return (
      <div className="flex min-h-screen items-center justify-center bg-[var(--background)] px-6">
        <Surface className="w-full max-w-lg p-8">
          <h1 className="text-2xl font-semibold tracking-tight text-[var(--foreground)]">
            Sign in to Work Hub
          </h1>
          <p className="mb-6 mt-2 text-sm leading-6 text-[var(--muted)]">
            Tasks, projects, notes and links for you and your team. Your work is saved to your
            account, so you need to sign in first.
          </p>
          <div className="flex">
            <UserButton />
          </div>
        </Surface>
      </div>
    );
  }

  if (isLoading) {
    return (
      <div className="flex min-h-screen items-center justify-center bg-[var(--background)] px-6">
        <Surface className="w-full max-w-lg p-8">
          <p className="text-sm font-semibold uppercase tracking-[0.18em] text-[var(--accent)]">
            Loading workspace
          </p>
          <h1 className="mt-3 text-2xl font-semibold tracking-tight text-[var(--foreground)]">
            Getting your hub ready
          </h1>
          <p className="mt-2 text-sm leading-6 text-[var(--muted)]">
            Loading your tasks, projects, notes and links.
          </p>
        </Surface>
      </div>
    );
  }

  return (
    <div className="min-h-screen bg-[var(--background)] text-[var(--foreground)]">
      <Suspense fallback={null}>
        <TopProgressBar />
      </Suspense>
      <div className="flex min-h-screen">
        <div className="hidden lg:block">
          <Sidebar />
        </div>

        {sidebarOpen ? (
          <div className="fixed inset-0 z-40 flex lg:hidden">
            <button
              className="flex-1 bg-[rgba(15,23,42,0.28)] backdrop-blur-sm"
              onClick={() => setSidebarOpen(false)}
              aria-label="Close navigation"
            />
            <Sidebar mobile onNavigate={() => setSidebarOpen(false)} />
          </div>
        ) : null}

        <div className="flex min-w-0 flex-1 flex-col">
          <TopNav onOpenSidebar={() => setSidebarOpen(true)} />
          <main className="flex-1 px-4 py-6 sm:px-6 lg:px-8 lg:py-10">
            {[saveError, storageError].map((message) =>
              message ? (
                <Surface
                  key={message}
                  role="alert"
                  className="mb-6 flex items-center justify-between gap-4 border-[color-mix(in_srgb,var(--warning)_20%,var(--line))] bg-[var(--warning-soft)] p-4"
                >
                  <p className="text-sm font-medium text-[var(--warning)]">{message}</p>
                  {message === saveError && (
                    <button
                      onClick={clearSaveError}
                      aria-label="Dismiss"
                      className="shrink-0 rounded-lg p-1 text-[var(--warning)]"
                    >
                      <XIcon className="h-4 w-4" />
                    </button>
                  )}
                </Surface>
              ) : null,
            )}

            <div className="mx-auto w-full max-w-[1240px]">
              <motion.div
                key={pathname}
                initial={{ opacity: 0, y: 6 }}
                animate={{ opacity: 1, y: 0 }}
                transition={{ duration: 0.18, ease: "easeOut" }}
              >
                {workspaceLoadError ? <WorkspaceUnavailable /> : children}
              </motion.div>
            </div>
          </main>
        </div>
      </div>

      <AnimatePresence>
        {lastDeletion && (
          <motion.div
            initial={{ opacity: 0, y: 20, scale: 0.95 }}
            animate={{ opacity: 1, y: 0, scale: 1 }}
            exit={{ opacity: 0, scale: 0.95 }}
            className="fixed bottom-6 left-1/2 z-50 w-max -translate-x-1/2 sm:bottom-10"
          >
            <div className="flex items-center gap-4 rounded-2xl bg-[var(--foreground)] px-4 py-3 text-[var(--background)] shadow-2xl backdrop-blur-xl">
              <p className="text-sm font-medium">{lastDeletion.ids.length === 1 ? "Item" : `${lastDeletion.ids.length} items`} moved to Trash</p>
              <div className="h-4 w-px bg-[var(--background)] opacity-20" />
              <div className="flex items-center gap-1">
                <button
                  onClick={undoLastDeletion}
                  className="flex items-center gap-1.5 rounded-lg px-2 py-1 text-sm font-bold transition hover:bg-[rgba(255,255,255,0.1)]"
                >
                  <RotateCcwIcon className="h-3.5 w-3.5" />
                  Undo
                </button>
                <button
                  onClick={clearLastDeletion}
                  aria-label="Dismiss"
                  className="flex h-7 w-7 items-center justify-center rounded-lg transition hover:bg-[rgba(255,255,255,0.1)]"
                >
                  <XIcon className="h-4 w-4" />
                </button>
              </div>
            </div>
          </motion.div>
        )}
      </AnimatePresence>
    </div>
  );
}
