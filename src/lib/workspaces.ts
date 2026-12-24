/**
 * Workspaces, their members and invites. Everything here is a one-off action;
 * keeping a workspace's content in sync is the store's job. Each is allowed or
 * refused by firestore.rules, so the checks in the UI are only for clarity.
 */
import {
  arrayRemove,
  arrayUnion,
  collection,
  deleteField,
  doc,
  getDoc,
  onSnapshot,
  query,
  setDoc,
  updateDoc,
  where,
  writeBatch,
} from "firebase/firestore";
import type { User } from "firebase/auth";
import { db } from "@/lib/firebase";
import type { Member, Role } from "@/lib/types";
import { makeId } from "@/lib/utils";
import { ITEMS_SCHEMA_VERSION } from "@/lib/workspace-items";

type Account = Pick<User, "uid" | "email" | "displayName" | "photoURL">;

export type WorkspaceSummary = { id: string; name: string };

export type Invite = { id: string; createdAt: string; expiresAt: Date };

/** firestore.rules refuse invites that last longer than 8 days. */
const INVITE_DAYS = 7;

function toMember(user: Account, role: Role): Member {
  return {
    uid: user.uid,
    email: user.email ?? "",
    displayName: user.displayName,
    photoURL: user.photoURL,
    role,
    joinedAt: new Date().toISOString(),
  };
}

export async function createWorkspace(user: Account, name: string) {
  const id = makeId();
  const timestamp = new Date().toISOString();
  await setDoc(doc(db, "workspaces", id), {
    schemaVersion: ITEMS_SCHEMA_VERSION,
    id,
    name,
    ownerId: user.uid,
    members: { [user.uid]: toMember(user, "owner") },
    createdAt: timestamp,
    updatedAt: timestamp,
  });
  await setDoc(
    doc(db, "users", user.uid),
    { currentWorkspaceId: id, workspaceIds: arrayUnion(id) },
    { merge: true },
  );
}

export async function renameWorkspace(workspaceId: string, name: string) {
  await updateDoc(doc(db, "workspaces", workspaceId), { name });
}

export async function switchWorkspace(userId: string, workspaceId: string) {
  await setDoc(
    doc(db, "users", userId),
    { currentWorkspaceId: workspaceId, workspaceIds: arrayUnion(workspaceId) },
    { merge: true },
  );
}

/** The workspaces this member can still open. Ones they were removed from are left out. */
export async function loadWorkspaceSummaries(workspaceIds: string[]): Promise<WorkspaceSummary[]> {
  const results = await Promise.allSettled(
    workspaceIds.map((id) => getDoc(doc(db, "workspaces", id))),
  );
  return results.flatMap((result, index) =>
    result.status === "fulfilled" && result.value.exists()
      ? [{ id: workspaceIds[index], name: (result.value.data()?.name as string) || "Untitled workspace" }]
      : [],
  );
}

export async function removeMember(workspaceId: string, memberId: string) {
  await updateDoc(doc(db, "workspaces", workspaceId), {
    [`members.${memberId}`]: deleteField(),
  });
}

/** Clears the current workspace, so the store opens another or makes a new one. */
export async function leaveWorkspace(userId: string, workspaceId: string) {
  const batch = writeBatch(db);
  batch.update(doc(db, "workspaces", workspaceId), { [`members.${userId}`]: deleteField() });
  batch.set(
    doc(db, "users", userId),
    { currentWorkspaceId: null, workspaceIds: arrayRemove(workspaceId) },
    { merge: true },
  );
  await batch.commit();
}

export async function createInvite(userId: string, workspaceId: string) {
  const id = makeId();
  await setDoc(doc(db, "invites", id), {
    workspaceId,
    createdBy: userId,
    createdAt: new Date().toISOString(),
    expiresAt: new Date(Date.now() + INVITE_DAYS * 24 * 60 * 60 * 1000),
    status: "active",
  });
  return id;
}

export async function cancelInvite(inviteId: string) {
  await updateDoc(doc(db, "invites", inviteId), { status: "revoked" });
}

/** Links that would still let someone in, newest first. */
export function watchOpenInvites(
  userId: string,
  workspaceId: string,
  onChange: (invites: Invite[]) => void,
) {
  const ownInvites = query(
    collection(db, "invites"),
    where("createdBy", "==", userId),
    where("workspaceId", "==", workspaceId),
  );
  return onSnapshot(
    ownInvites,
    (snapshot) =>
      onChange(
        snapshot.docs
          .map((invite) => ({ id: invite.id, data: invite.data() }))
          .filter(({ data }) => data.status === "active" && !hasExpired(data.expiresAt))
          .map(({ id, data }) => ({
            id,
            createdAt: data.createdAt as string,
            expiresAt: toDate(data.expiresAt) as Date,
          }))
          .sort((a, b) => b.createdAt.localeCompare(a.createdAt)),
      ),
    (error) => console.error("[WorkHub] Could not load invite links:", error),
  );
}

export type JoinResult = "joined" | "already-member" | "invalid" | "used" | "expired";

export async function acceptInvite(user: Account, inviteId: string): Promise<JoinResult> {
  const inviteRef = doc(db, "invites", inviteId);
  const invite = (await getDoc(inviteRef)).data();
  if (!invite) return "invalid";

  const workspaceId = invite.workspaceId as string;
  const workspaceRef = doc(db, "workspaces", workspaceId);

  // Checked before anything else: joining again would replace this member's
  // entry, which for the owner means losing their own role.
  if (await isMember(workspaceId, user.uid)) {
    await switchWorkspace(user.uid, workspaceId);
    return "already-member";
  }

  if (invite.status !== "active") return "used";
  if (hasExpired(invite.expiresAt)) return "expired";

  // One write: the rules only admit someone who uses the invite up as they join.
  const batch = writeBatch(db);
  batch.update(workspaceRef, {
    // Names the invite so the rules can check it.
    [`members.${user.uid}`]: { ...toMember(user, "member"), inviteId },
  });
  batch.update(inviteRef, { status: "used", usedBy: user.uid });
  await batch.commit();
  // Not in the batch: this browser sees its own writes before the server does,
  // and would open the workspace while still being refused as a non-member.
  await switchWorkspace(user.uid, workspaceId);
  return "joined";
}

async function isMember(workspaceId: string, userId: string) {
  try {
    const workspace = await getDoc(doc(db, "workspaces", workspaceId));
    return userId in (workspace.data()?.members ?? {});
  } catch {
    // Only members may read a workspace, so a refusal is the answer.
    return false;
  }
}

function toDate(value: unknown): Date | null {
  if (value instanceof Date) return value;
  const timestamp = value as { toDate?: () => Date } | null | undefined;
  return timestamp?.toDate?.() ?? null;
}

/** Links from older versions have no expiry, and the rules no longer accept them. */
function hasExpired(expiresAt: unknown) {
  const date = toDate(expiresAt);
  return !date || date.getTime() <= Date.now();
}
