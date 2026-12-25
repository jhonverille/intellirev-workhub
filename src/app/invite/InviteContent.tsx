"use client";

import { useEffect, useRef, useState } from "react";
import { useRouter } from "next/navigation";
import { formatAuthError } from "@/lib/auth-errors";
import { useWorkHub } from "@/lib/work-hub-store";
import { acceptInvite, type JoinResult } from "@/lib/workspaces";
import { Button } from "@/components/ui/button";
import { Surface } from "@/components/ui/surface";
import { UserIcon } from "@/components/icons";

const problems: Partial<Record<JoinResult, string>> = {
  invalid: "This invite link is not valid. Ask the workspace owner for a new one.",
  used: "This invite link has already been used or was cancelled. Ask the workspace owner for a new one.",
  expired: "This invite link has expired. Ask the workspace owner for a new one.",
};

export default function InviteContent({ inviteId }: { inviteId: string }) {
  const router = useRouter();
  const { user, signIn, initialized, isAuthenticating, authError } = useWorkHub();
  const [error, setError] = useState<string | null>(null);
  // An invite works once, so a second attempt would report it as already used.
  const attempted = useRef(false);

  useEffect(() => {
    if (!initialized || !user || attempted.current) return;
    attempted.current = true;

    acceptInvite(user, inviteId)
      .then((result) => {
        const problem = problems[result];
        if (problem) setError(problem);
        // A full load: someone invited back to the workspace they had open was
        // refused it a moment ago, and only a fresh start asks again.
        else window.location.assign("/dashboard");
      })
      .catch((err) => {
        console.error("[WorkHub] Joining failed:", err);
        setError("Could not join the workspace. Check your connection, then open the link again.");
      });
  }, [initialized, user, inviteId]);

  if (error) {
    return (
      <InviteMessage title="This link did not work" text={error}>
        <Button onClick={() => router.push("/dashboard")} className="w-full">
          Go to Dashboard
        </Button>
      </InviteMessage>
    );
  }

  if (initialized && !user) {
    return (
      <InviteMessage
        title="Workspace invitation"
        text="You've been invited to join a workspace. Sign in to accept."
      >
        {authError && (
          <p role="alert" className="text-sm font-medium text-[var(--warning)]">
            {formatAuthError(authError)}
          </p>
        )}
        <Button onClick={signIn} disabled={isAuthenticating} className="w-full">
          {isAuthenticating ? "Signing in..." : "Sign in to continue"}
        </Button>
      </InviteMessage>
    );
  }

  return (
    <div className="flex min-h-screen items-center justify-center bg-[var(--background)]">
      <div className="text-[var(--muted)] animate-pulse">Joining workspace...</div>
    </div>
  );
}

function InviteMessage({
  title,
  text,
  children,
}: {
  title: string;
  text: string;
  children: React.ReactNode;
}) {
  return (
    <div className="flex min-h-screen items-center justify-center bg-[var(--background)] p-6">
      <Surface className="w-full max-w-md space-y-6 p-8 text-center">
        <div className="mx-auto flex h-16 w-16 items-center justify-center rounded-full bg-[var(--surface-strong)] text-[var(--foreground)]">
          <UserIcon className="h-8 w-8" />
        </div>
        <div className="space-y-2">
          <h1 className="text-xl font-bold text-[var(--foreground)]">{title}</h1>
          <p className="text-sm text-[var(--muted)]">{text}</p>
        </div>
        {children}
      </Surface>
    </div>
  );
}
