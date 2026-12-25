import type { ReactElement } from "react";
import { act, render } from "@testing-library/react";
import { WorkHubProvider } from "@/lib/work-hub-store";
import { sampleWorkspaceData } from "@/test/sample-data";
import { UNSAVED_KEY } from "@/lib/default-data";
import type { Task, WorkspaceData } from "@/lib/types";
import {
  fromStoredItems,
  ITEMS_COLLECTION,
  ITEMS_SCHEMA_VERSION,
  PRIVATE_ITEMS_COLLECTION,
  readPrivateItems,
  REQUESTS_COLLECTION,
  toOwnItems,
  toStoredItems,
  type StoredItem,
} from "@/lib/workspace-items";
import {
  listDocs,
  readDoc,
  seedDoc,
  setFakeUser,
  type FakeUser,
} from "@/test/fakes/firebase-fake";

export const TEST_WORKSPACE_ID = "ws-1";

export const testUser: FakeUser = {
  uid: "user-1",
  email: "jordan@example.com",
  displayName: "Jordan Lee",
  photoURL: null,
};

export function workspaceDocPath(workspaceId = TEST_WORKSPACE_ID) {
  return `workspaces/${workspaceId}`;
}

export function itemsCollectionPath(workspaceId = TEST_WORKSPACE_ID) {
  return `${workspaceDocPath(workspaceId)}/${ITEMS_COLLECTION}`;
}

export function itemDocPath(itemId: string, workspaceId = TEST_WORKSPACE_ID) {
  return `${itemsCollectionPath(workspaceId)}/${itemId}`;
}

export function requestsCollectionPath(workspaceId = TEST_WORKSPACE_ID) {
  return `${workspaceDocPath(workspaceId)}/${REQUESTS_COLLECTION}`;
}

export function requestDocPath(requestId: string, workspaceId = TEST_WORKSPACE_ID) {
  return `${requestsCollectionPath(workspaceId)}/${requestId}`;
}

export function privateWorkspaceDocPath(
  user: FakeUser = testUser,
  workspaceId = TEST_WORKSPACE_ID,
) {
  return `private_workspaces/${workspaceId}_${user.uid}`;
}

/** What a member's private document holds, sorted into tasks, projects and so on. */
export function readPrivateData(user: FakeUser = testUser): WorkspaceData {
  const stored = readDoc(privateWorkspaceDocPath(user));
  return { ...stored, ...fromStoredItems(readPrivateItems(stored).values()) } as WorkspaceData;
}

export function seedPrivateData(content: Partial<WorkspaceData>, user: FakeUser = testUser) {
  seedDoc(privateWorkspaceDocPath(user), {
    settings: sampleWorkspaceData.settings,
    items: Object.fromEntries(toOwnItems({ ...emptyContent, ...content })),
  });
}

/** Where private items shared with specific people are kept. */
export function privateItemsPath(workspaceId = TEST_WORKSPACE_ID) {
  return `${workspaceDocPath(workspaceId)}/${PRIVATE_ITEMS_COLLECTION}`;
}

/** The item documents currently in storage, from both collections, keyed by id. */
export function readStoredItems(workspaceId = TEST_WORKSPACE_ID) {
  return new Map([
    ...listDocs(itemsCollectionPath(workspaceId)),
    ...listDocs(privateItemsPath(workspaceId)),
  ]) as Map<string, StoredItem>;
}

/**
 * Real items always have an owner, and the pages filter on it ("mine or
 * assigned to me"), so fixtures need one too. Explicit owners are left alone —
 * tests use those to stand in for another member's items.
 */
function withOwner<T extends { ownerId?: string }>(items: T[], uid: string): T[] {
  return items.map((item) => (item.ownerId ? item : { ...item, ownerId: uid }));
}

function ownItems(data: WorkspaceData, uid: string): WorkspaceData {
  return {
    ...data,
    tasks: withOwner(data.tasks, uid),
    projects: withOwner(data.projects, uid),
    notes: withOwner(data.notes, uid),
    links: withOwner(data.links, uid),
    trash: {
      tasks: withOwner(data.trash.tasks, uid),
      projects: withOwner(data.trash.projects, uid),
      notes: withOwner(data.trash.notes, uid),
      links: withOwner(data.trash.links, uid),
    },
  };
}

function seedUserDoc(user: FakeUser, workspaceId: string) {
  seedDoc(`users/${user.uid}`, {
    uid: user.uid,
    email: user.email,
    currentWorkspaceId: workspaceId,
    workspaceIds: [workspaceId],
  });
}

function memberMap(user: FakeUser) {
  return {
    [user.uid]: {
      uid: user.uid,
      email: user.email,
      displayName: user.displayName,
      photoURL: user.photoURL,
      role: "owner",
      joinedAt: new Date(0).toISOString(),
    },
  };
}

/**
 * A workspace on the current storage layout: membership and settings on the
 * workspace document, content in the `items` subcollection. Call before
 * rendering so the store's first auth callback already sees the user.
 */
export function signInWithWorkspace(
  data: Partial<WorkspaceData> = sampleWorkspaceData,
  user: FakeUser = testUser,
  workspaceId = TEST_WORKSPACE_ID,
) {
  const content: WorkspaceData = ownItems({ ...sampleWorkspaceData, ...data }, user.uid);

  seedUserDoc(user, workspaceId);
  seedDoc(workspaceDocPath(workspaceId), {
    schemaVersion: ITEMS_SCHEMA_VERSION,
    id: workspaceId,
    name: "Test Workspace",
    ownerId: user.uid,
    members: memberMap(user),
    settings: content.settings,
    // Migrated workspaces keep requests as documents, not on this document.
    assignmentRequests: [],
  });

  for (const [id, item] of toStoredItems(content)) {
    const path = item.visibility === "private" ? privateItemsPath(workspaceId) : itemsCollectionPath(workspaceId);
    seedDoc(`${path}/${id}`, item);
  }

  for (const request of content.assignmentRequests ?? []) {
    seedDoc(
      requestDocPath(request.id, workspaceId),
      request as unknown as Record<string, unknown>,
    );
  }

  setFakeUser(user);
  return { user, workspaceId };
}

/**
 * A workspace as older builds wrote it: all content in arrays on the workspace
 * document, no schemaVersion. Used to exercise the migration and the legacy
 * read path.
 */
export function signInWithLegacyWorkspace(
  data: Partial<WorkspaceData> = sampleWorkspaceData,
  user: FakeUser = testUser,
  workspaceId = TEST_WORKSPACE_ID,
) {
  const content: WorkspaceData = ownItems({ ...sampleWorkspaceData, ...data }, user.uid);

  seedUserDoc(user, workspaceId);
  seedDoc(workspaceDocPath(workspaceId), {
    ...content,
    id: workspaceId,
    name: "Test Workspace",
    ownerId: user.uid,
    members: memberMap(user),
  });

  setFakeUser(user);
  return { user, workspaceId };
}

export function renderWithProvider(ui: ReactElement) {
  return render(<WorkHubProvider>{ui}</WorkHubProvider>);
}

/** Convenience for assertions that only care about one stored item. */
export function readItem(itemId: string, workspaceId = TEST_WORKSPACE_ID) {
  return readStoredItems(workspaceId).get(itemId);
}

/**
 * Marks items as changed in this browser but never confirmed by the server, in the
 * format of older versions, which kept only the ids.
 */
export function seedUnsaved(ids: string[], user: FakeUser = testUser, workspaceId = TEST_WORKSPACE_ID) {
  window.localStorage.setItem(
    UNSAVED_KEY,
    JSON.stringify({ syncKey: `${workspaceId}_${user.uid}`, ids }),
  );
}

/** Call after signInWithWorkspace to make its user a plain member of someone else's workspace. */
export function giveWorkspaceTo(ownerId: string, user: FakeUser = testUser, workspaceId = TEST_WORKSPACE_ID) {
  const member = { displayName: null, photoURL: null, joinedAt: new Date(0).toISOString() };
  seedDoc(workspaceDocPath(workspaceId), {
    ...readDoc(workspaceDocPath(workspaceId)),
    ownerId,
    members: {
      [ownerId]: { ...member, uid: ownerId, email: `${ownerId}@example.com`, role: "owner" },
      [user.uid]: { ...member, uid: user.uid, email: user.email, role: "member" },
    },
  });
}

/** Lets pending saves and snapshots finish. */
export async function settle() {
  await act(async () => {
    await new Promise((resolve) => setTimeout(resolve, 50));
  });
}

export function makeTask(overrides: Partial<Task> & Pick<Task, "id" | "title">): Task {
  return {
    description: "",
    priority: "medium",
    status: "to do",
    dueDate: null,
    projectId: null,
    completed: false,
    assigneeIds: [],
    ownerId: testUser.uid,
    visibility: "public",
    createdAt: new Date(0).toISOString(),
    updatedAt: new Date(0).toISOString(),
    ...overrides,
  };
}

export const emptyContent = {
  tasks: [],
  projects: [],
  notes: [],
  links: [],
  trash: { tasks: [], projects: [], notes: [], links: [] },
};
