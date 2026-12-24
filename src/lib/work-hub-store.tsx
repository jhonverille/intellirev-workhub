"use client";

import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useLayoutEffect,
  useMemo,
  useReducer,
  useRef,
  useState,
  type ReactNode,
} from "react";
import {
  emptyWorkspaceData,
  normalizeWorkspaceData,
  STORAGE_KEY,
  UNSAVED_KEY,
} from "@/lib/default-data";
import type {
  AssignmentRequest,
  Note,
  NoteDraft,
  Project,
  ProjectDraft,
  QuickLink,
  QuickLinkDraft,
  Role,
  Task,
  TaskDraft,
  ThemePreference,
  WorkspaceData,
  WorkspaceSettings,
  ActivityEvent,
} from "@/lib/types";
import { makeAcceptance, nextAcceptanceSteps } from "@/lib/assignment-requests";
import { makeId } from "@/lib/utils";
import {
  canContribute,
  canEmptyFromTrash,
  canManage,
  canView,
  viewableWorkspace,
  type VisibilityScoped,
} from "@/lib/visibility";
import { createWorkspace, loadWorkspaceSummaries, type WorkspaceSummary } from "@/lib/workspaces";
import {
  allRemoteItems,
  changedFields,
  combineById,
  combineCollections,
  fromStoredItems,
  isOwnerOnly,
  ITEMS_COLLECTION,
  ITEMS_SCHEMA_VERSION,
  planItemWrites,
  PRIVATE_ITEMS_COLLECTION,
  REQUESTS_COLLECTION,
  resolveSharing,
  sameItem,
  toStoredItems,
  withStoredUpdates,
  type ItemWrite,
  type RemoteItems,
  type StoredItem,
} from "@/lib/workspace-items";
import { auth, db, googleProvider } from "./firebase";
import { usePathname } from "next/navigation";
import {
  onAuthStateChanged,
  signInWithRedirect,
  signInWithPopup,
  getRedirectResult,
  signOut as firebaseSignOut,
  GoogleAuthProvider,
  type User,
} from "firebase/auth";
import {
  addDoc,
  arrayUnion,
  collection,
  deleteDoc,
  deleteField,
  doc,
  getDoc,
  onSnapshot,
  query,
  setDoc,
  updateDoc,
  where,
  writeBatch,
  type FirestoreError,
  type Query,
} from "firebase/firestore";

export type ItemType = keyof WorkspaceData["trash"];
type AnyItem = Task | Project | Note | QuickLink;
type ItemRef = { type: ItemType; id: string };
type Deletion = { type: ItemType; ids: string[] };

type WorkspaceContextValue = {
  data: WorkspaceData;
  initialized: boolean;
  storageError: string | null;
  resolvedTheme: "light" | "dark";
  createTask: (draft: TaskDraft) => void;
  updateTask: (id: string, draft: TaskDraft) => void;
  toggleTaskCompletion: (id: string) => void;
  createProject: (draft: ProjectDraft) => void;
  updateProject: (id: string, draft: ProjectDraft) => void;
  createNote: (draft: NoteDraft) => void;
  updateNote: (id: string, draft: NoteDraft) => void;
  createLink: (draft: QuickLinkDraft) => void;
  updateLink: (id: string, draft: QuickLinkDraft) => void;
  requestAssignment: (itemId: string, itemType: "project" | "task", itemName: string, toId: string) => void;
  respondToAssignment: (requestId: string, status: "accepted" | "declined") => void;
  /** Moves items to the trash, leaving out any this member may not delete. */
  deleteItems: (type: ItemType, ids: string[]) => void;
  restoreItem: (type: ItemType, id: string) => void;
  permanentDeleteItem: (type: ItemType, id: string) => void;
  emptyTrash: () => void;
  undoLastDeletion: () => void;
  lastDeletion: Deletion | null;
  clearLastDeletion: () => void;
  /** May edit, delete or restore the item. */
  canManageItem: (item: VisibilityScoped) => boolean;
  /** May change the item's status and comment on it. */
  canContributeTo: (item: VisibilityScoped) => boolean;
  /** An item to show in full once its page is open, chosen from search. */
  openItem: ItemRef | null;
  setOpenItem: (item: ItemRef | null) => void;
  updateSettings: (settings: WorkspaceSettings) => void;
  setTheme: (theme: ThemePreference) => void;
  importData: (data: WorkspaceData) => void;
  user: User | null;
  signIn: () => Promise<void>;
  signOut: () => Promise<void>;
  isSyncing: boolean;
  isOnline: boolean;
  saveError: string | null;
  clearSaveError: () => void;
  isAuthenticating: boolean;
  authError: string | null;
  clearAuthError: () => void;
  currentWorkspaceId: string | null;
  /** Every workspace this member can open. */
  workspaces: WorkspaceSummary[];
  workspaceLoadError: string | null;
  userRole: Role;
};

type State = {
  data: WorkspaceData;
};

type Action =
  | { type: "replace"; payload: WorkspaceData }
  | { type: "upsert-task"; payload: Task }
  | { type: "toggle-task"; payload: string }
  | { type: "upsert-project"; payload: Project }
  | { type: "upsert-note"; payload: Note }
  | { type: "upsert-link"; payload: QuickLink }
  | { type: "send-assignment-request"; payload: AssignmentRequest }
  | { type: "respond-to-assignment-request"; payload: { requestId: string; status: "accepted" | "declined" } }
  | { type: "delete-items"; payload: Deletion }
  | { type: "restore-items"; payload: Deletion }
  | { type: "permanent-delete"; payload: ItemRef }
  | { type: "add-assignee"; payload: { itemType: "project" | "task"; itemId: string; userId: string } }
  | { type: "remove-requests"; payload: string[] }
  | { type: "empty-trash"; payload: string | undefined }
  | { type: "update-settings"; payload: WorkspaceSettings };

const ENTITY_TYPES: Record<ItemType, ActivityEvent["entityType"]> = {
  tasks: "task",
  projects: "project",
  notes: "note",
  links: "link",
};

const WorkspaceContext = createContext<WorkspaceContextValue | null>(null);

function upsertById<T extends { id: string }>(items: T[], nextItem: T) {
  const index = items.findIndex((item) => item.id === nextItem.id);

  if (index === -1) {
    return [nextItem, ...items];
  }

  return items.map((item) => (item.id === nextItem.id ? nextItem : item));
}

/** Marks when items were deleted or restored; the trash shows and sorts by it. */
function touch(items: AnyItem[]): AnyItem[] {
  const updatedAt = new Date().toISOString();
  return items.map((item) => ({ ...item, updatedAt }));
}

function workspaceReducer(state: State, action: Action): State {
  switch (action.type) {
    case "replace":
      return { ...state, data: action.payload };
    case "upsert-task":
      return {
        ...state,
        data: {
          ...state.data,
          tasks: upsertById(state.data.tasks, action.payload),
        },
      };
    case "toggle-task":
      return {
        ...state,
        data: {
          ...state.data,
          tasks: state.data.tasks.map((task) =>
            task.id === action.payload
              ? {
                  ...task,
                  completed: !task.completed,
                  status: !task.completed ? "done" : "to do",
                  updatedAt: new Date().toISOString(),
                }
              : task,
          ),
        },
      };
    case "upsert-project":
      return {
        ...state,
        data: {
          ...state.data,
          projects: upsertById(state.data.projects, action.payload),
        },
      };
    case "upsert-note":
      return {
        ...state,
        data: {
          ...state.data,
          notes: upsertById(state.data.notes, action.payload),
        },
      };
    case "upsert-link":
      return {
        ...state,
        data: {
          ...state.data,
          links: upsertById(state.data.links, action.payload),
        },
      };
    case "delete-items": {
      const { type, ids } = action.payload;
      const items = state.data[type] as AnyItem[];
      return {
        ...state,
        data: {
          ...state.data,
          [type]: items.filter((item) => !ids.includes(item.id)),
          trash: {
            ...state.data.trash,
            [type]: [
              ...touch(items.filter((item) => ids.includes(item.id))),
              ...state.data.trash[type],
            ],
          },
        },
      };
    }
    case "restore-items": {
      const { type, ids } = action.payload;
      const binned = state.data.trash[type] as AnyItem[];
      return {
        ...state,
        data: {
          ...state.data,
          [type]: [
            ...touch(binned.filter((item) => ids.includes(item.id))),
            ...state.data[type],
          ],
          trash: {
            ...state.data.trash,
            [type]: binned.filter((item) => !ids.includes(item.id)),
          },
        },
      };
    }
    case "permanent-delete": {
      const { type, id } = action.payload;
      return {
        ...state,
        data: {
          ...state.data,
          trash: {
            ...state.data.trash,
            [type]: (state.data.trash[type] as AnyItem[]).filter((item) => item.id !== id),
          },
        },
      };
    }
    case "empty-trash": {
      const keep = (item: { ownerId?: string }) => !canEmptyFromTrash(item, action.payload);
      const { trash } = state.data;
      return {
        ...state,
        data: {
          ...state.data,
          trash: {
            tasks: trash.tasks.filter(keep),
            projects: trash.projects.filter(keep),
            notes: trash.notes.filter(keep),
            links: trash.links.filter(keep),
          },
        },
      };
    }
    case "add-assignee": {
      const { itemType, itemId, userId } = action.payload;
      const assign = <T extends { id: string; assigneeIds: string[] }>(items: T[]) =>
        items.map((item) =>
          item.id === itemId
            ? { ...item, assigneeIds: [...new Set([...item.assigneeIds, userId])] }
            : item,
        );
      return {
        ...state,
        data:
          itemType === "task"
            ? { ...state.data, tasks: assign(state.data.tasks) }
            : { ...state.data, projects: assign(state.data.projects) },
      };
    }
    case "remove-requests":
      return {
        ...state,
        data: {
          ...state.data,
          assignmentRequests: state.data.assignmentRequests?.filter(
            (r) => !action.payload.includes(r.id),
          ),
        },
      };
    case "update-settings":
      return {
        ...state,
        data: {
          ...state.data,
          settings: action.payload,
        },
      };
    case "send-assignment-request": {
      const isDuplicate = state.data.assignmentRequests?.some(
        (r) =>
          r.itemId === action.payload.itemId &&
          r.toId === action.payload.toId &&
          r.status === "pending"
      );
      if (isDuplicate) {
        return state;
      }
      return {
        ...state,
        data: {
          ...state.data,
          assignmentRequests: [
            ...(state.data.assignmentRequests || []),
            action.payload,
          ],
        },
      };
    }
    case "respond-to-assignment-request": {
      const { requestId, status } = action.payload;
      const request = state.data.assignmentRequests?.find((r) => r.id === requestId);
      if (!request) return state;

      const accept = <T extends { id: string; assigneeIds: string[] }>(items: T[]) =>
        items.map((item) =>
          status === "accepted" && item.id === request.itemId
            ? { ...item, assigneeIds: [...new Set([...item.assigneeIds, request.toId])] }
            : item,
        );

      return {
        ...state,
        data: {
          ...state.data,
          projects: request.itemType === "project" ? accept(state.data.projects) : state.data.projects,
          tasks: request.itemType === "task" ? accept(state.data.tasks) : state.data.tasks,
          assignmentRequests: state.data.assignmentRequests?.filter((r) => r.id !== requestId),
        },
      };
    }
    default:
      return state;
  }
}

function resolveTheme(theme: ThemePreference) {
  if (theme === "system") {
    return window.matchMedia("(prefers-color-scheme: dark)").matches
      ? "dark"
      : "light";
  }

  return theme;
}

/**
 * Produces a stable JSON hash by sorting object keys recursively.
 * This prevents false "data changed" positives caused by field-order
 * differences between what the client writes and what Firestore returns.
 */
function stableHash(value: unknown): string {
  if (value === null || typeof value !== "object") return JSON.stringify(value);
  if (Array.isArray(value)) return `[${value.map(stableHash).join(",")}]`;
  const sorted = Object.keys(value as object)
    // Never stored, so the same as not being there.
    .filter((k) => (value as Record<string, unknown>)[k] !== undefined)
    .sort()
    .map((k) => `${JSON.stringify(k)}:${stableHash((value as Record<string, unknown>)[k])}`);
  return `{${sorted.join(",")}}`;
}

/**
 * Restoring a backup. Items in the file come back as they were. Items made since
 * go to the trash rather than disappearing, and other people's private items are
 * neither added nor touched. Who owns and belongs to the workspace never comes
 * from the file.
 */
function mergeImportedData(imported: unknown, current: WorkspaceData, userId: string): WorkspaceData {
  const file = normalizeWorkspaceData(imported);
  const usable = (item: AnyItem) => item.visibility !== "private" || item.ownerId === userId;

  const restore = <T extends AnyItem>(
    active: T[],
    binned: T[],
    currentActive: T[],
    currentBinned: T[],
  ) => {
    const claim = (item: T): T => ({ ...item, ownerId: item.ownerId ?? userId });
    const nextActive = active.filter(usable).map(claim);
    const nextBinned = binned.filter(usable).map(claim);
    const inFile = new Set([...nextActive, ...nextBinned].map((item) => item.id));
    const others = (item: T) => !inFile.has(item.id);
    const mayBin = (item: T) => canManage(item, userId, true);

    return {
      active: [...nextActive, ...currentActive.filter((item) => others(item) && !mayBin(item))],
      binned: [
        ...(touch(currentActive.filter((item) => others(item) && mayBin(item))) as T[]),
        ...nextBinned,
        ...currentBinned.filter(others),
      ],
    };
  };

  const tasks = restore(file.tasks, file.trash.tasks, current.tasks, current.trash.tasks);
  const projects = restore(file.projects, file.trash.projects, current.projects, current.trash.projects);
  const notes = restore(file.notes, file.trash.notes, current.notes, current.trash.notes);
  const links = restore(file.links, file.trash.links, current.links, current.trash.links);

  return {
    ...current,
    tasks: tasks.active,
    projects: projects.active,
    notes: notes.active,
    links: links.active,
    trash: {
      tasks: tasks.binned,
      projects: projects.binned,
      notes: notes.binned,
      links: links.binned,
    },
    settings: file.settings,
  };
}

/**
 * Firestore rejects `undefined` field values outright — one undefined optional
 * field (an unset `visibility`, say) throws and takes the entire sync write with
 * it. Optional fields are pervasive in the domain model, so drop the empty keys
 * on the way out instead of enabling `ignoreUndefinedProperties` globally, which
 * would hide the same mistake in writes that do matter.
 */
function sanitizeForFirestore<T>(value: T): T {
  if (Array.isArray(value)) {
    return value.map((item) => sanitizeForFirestore(item)) as unknown as T;
  }

  if (value && typeof value === "object") {
    const result: Record<string, unknown> = {};
    for (const [key, item] of Object.entries(value)) {
      if (item === undefined) continue;
      result[key] = sanitizeForFirestore(item);
    }
    return result as T;
  }

  return value;
}

/** Everything in a workspace, including what is in the trash. */
function everyItem(data: WorkspaceData): AnyItem[] {
  return [data, data.trash].flatMap((collections) => [
    ...collections.tasks,
    ...collections.projects,
    ...collections.notes,
    ...collections.links,
  ]);
}

/** What a private document holds: its items by id, and all of it as one hash. */
type PrivateContent = { items: Map<string, string>; hash: string };

function describePrivateContent(data: WorkspaceData): PrivateContent {
  // Items are read back normalized, so compare them that way.
  const active = normalizeWorkspaceData(data);
  const binned = normalizeWorkspaceData(data.trash);
  const items = new Map<string, string>();
  for (const [state, content] of [["active", active], ["binned", binned]] as const) {
    for (const item of [...content.tasks, ...content.projects, ...content.notes, ...content.links]) {
      items.set(item.id, `${state}:${stableHash(item)}`);
    }
  }
  return {
    items,
    hash: stableHash([[...items].sort(), active.settings, active.assignmentRequests]),
  };
}

/**
 * What this member's private document should hold: their own items and
 * preferences. Trash is filtered too: sending the whole bin put other members'
 * deleted items in a document only this member can read, and this member's
 * private deletions in the shared one.
 */
function toPrivateData(data: WorkspaceData): WorkspaceData {
  return {
    ...data,
    members: {}, // Skip member map in private
    tasks: data.tasks.filter(isOwnerOnly),
    projects: data.projects.filter(isOwnerOnly),
    notes: data.notes.filter(isOwnerOnly),
    links: data.links.filter(isOwnerOnly),
    trash: {
      tasks: data.trash.tasks.filter(isOwnerOnly),
      projects: data.trash.projects.filter(isOwnerOnly),
      notes: data.trash.notes.filter(isOwnerOnly),
      links: data.trash.links.filter(isOwnerOnly),
    },
    // Requests live on the workspace document only. Writing [] here keeps the
    // per-user doc authoritative-empty, so a private doc written by an older
    // build cannot feed stale requests back through the merge.
    assignmentRequests: [],
  };
}

/** Sends one planned write, touching only what changed on an existing item. */
function saveItem(workspaceId: string, { collection: name, item, existing, movedFrom }: ItemWrite) {
  const ref = doc(db, "workspaces", workspaceId, name, item.id);

  if (movedFrom) {
    const batch = writeBatch(db);
    batch.set(ref, sanitizeForFirestore(item));
    batch.delete(doc(db, "workspaces", workspaceId, movedFrom, item.id));
    return batch.commit();
  }

  if (!existing) return setDoc(ref, sanitizeForFirestore(item));

  const { set, remove, newUpdates } = changedFields(existing, item);
  return updateDoc(ref, {
    ...sanitizeForFirestore(set),
    ...Object.fromEntries(remove.map((key) => [key, deleteField()])),
    ...(newUpdates.length ? { updates: arrayUnion(...sanitizeForFirestore(newUpdates)) } : {}),
  });
}

/**
 * Ids sent to the server but not confirmed yet, kept in the browser so that work
 * done offline survives closing the page. Without this list there is no telling
 * an unsent change from a copy that is merely out of date.
 */
function readUnsavedIds(syncKey: string): string[] {
  try {
    const stored = JSON.parse(window.localStorage.getItem(UNSAVED_KEY) ?? "null");
    return stored?.syncKey === syncKey && Array.isArray(stored.ids) ? stored.ids : [];
  } catch {
    return [];
  }
}

function describeSaveError(error: unknown) {
  return (error as { code?: string } | null)?.code === "permission-denied"
    ? "You don't have permission to make that change, so it was not saved."
    : "Your last change could not be saved. Please try it again.";
}

/** Membership and workspace identity are owner-only in firestore.rules, so ordinary sync leaves them out. */
function stripOwnerOnlyFields(data: WorkspaceData): WorkspaceData {
  const next = { ...data };
  delete next.members;
  delete next.ownerId;
  delete next.id;
  return next;
}

/**
 * Writes a single activity event to the `activity` subcollection of the workspace.
 * Private items are never logged — the caller is responsible for this guard.
 */
function logActivity({
  user,
  workspaceId,
  action,
  entityType,
  entityName,
}: {
  user: { uid: string; displayName: string | null; photoURL: string | null };
  workspaceId: string;
  action: ActivityEvent["action"];
  entityType: ActivityEvent["entityType"];
  entityName: string;
}) {
  const activityRef = collection(db, "workspaces", workspaceId, "activity");
  const event: Omit<ActivityEvent, "id"> = {
    workspaceId,
    userId: user.uid,
    userDisplayName: user.displayName ?? "Unknown",
    userPhotoURL: user.photoURL,
    action,
    entityType,
    entityName,
    timestamp: new Date().toISOString(),
  };
  addDoc(activityRef, event).catch((err) =>
    console.warn("[WorkHub] Activity log write failed:", err),
  );
}

export function WorkHubProvider({ children }: { children: ReactNode }) {
  const [state, dispatch] = useReducer(workspaceReducer, {
    data: emptyWorkspaceData,
  });
  const [initialized, setInitialized] = useState(false);
  const [storageError, setStorageError] = useState<string | null>(null);
  const [resolvedTheme, setResolvedTheme] = useState<"light" | "dark">("light");
  const [lastDeletion, setLastDeletion] = useState<Deletion | null>(null);
  const [openItem, setOpenItem] = useState<ItemRef | null>(null);
  const [user, setUser] = useState<User | null>(null);
  const [isConnecting, setIsConnecting] = useState(false);
  const [pendingSaves, setPendingSaves] = useState(0);
  const [saveError, setSaveError] = useState<string | null>(null);
  const [isOnline, setIsOnline] = useState(true);
  const [isAuthenticating, setIsAuthenticating] = useState(false);
  const [remoteDataHash, setRemoteDataHash] = useState<string | null>(null);
  const [authError, setAuthError] = useState<string | null>(null);
  const [currentWorkspaceId, setCurrentWorkspaceId] = useState<string | null>(null);
  const [workspaceIds, setWorkspaceIds] = useState<string[]>([]);
  const [workspaces, setWorkspaces] = useState<WorkspaceSummary[]>([]);
  const [needsWorkspace, setNeedsWorkspace] = useState(false);
  const [workspaceLoadError, setWorkspaceLoadError] = useState<string | null>(null);
  // Layout of the workspace being synced, and whether its item documents have
  // been read once. Writing before that first read would republish stale local
  // content over a workspace this client has not seen yet.
  const [itemsSchemaVersion, setItemsSchemaVersion] = useState<number | null>(null);
  // Kept in state, not a ref, so that saving always compares local content with
  // the snapshot it was merged from. Against a newer one, a change someone else
  // just made would look like something to undo.
  const [remoteItems, setRemoteItems] = useState<RemoteItems | null>(null);
  // The same for this member's private document. Null while there is none.
  const [remotePrivate, setRemotePrivate] = useState<PrivateContent | null>(null);
  // The `{workspaceId}_{uid}` whose shared AND private data has been merged into
  // local state. Nothing is saved to Firestore for any other pair: until then,
  // local state is missing content, and saving it would delete that content.
  const [hydratedKey, setHydratedKey] = useState<string | null>(null);
  const pathname = usePathname();

  /** Every save goes through here, so none can fail without the member being told. */
  const trackSave = useCallback((save: Promise<unknown>, onFailure?: () => void) => {
    setPendingSaves((count) => count + 1);
    save
      .catch((error) => {
        console.error("[WorkHub] Save failed:", error);
        onFailure?.();
        setSaveError(describeSaveError(error));
      })
      .finally(() => setPendingSaves((count) => count - 1));
  }, []);

  useEffect(() => {
    const update = () => setIsOnline(navigator.onLine);
    update();
    window.addEventListener("online", update);
    window.addEventListener("offline", update);
    return () => {
      window.removeEventListener("online", update);
      window.removeEventListener("offline", update);
    };
  }, []);

  // Someone following an invite is about to get a workspace, so do not make them
  // an empty one of their own as well.
  const isOnInvitePage = pathname?.startsWith("/invite") ?? false;

  // Closing the page now would lose whatever has not reached the server. Nothing
  // is edited on the invite page, and a warning there would stop it from opening
  // the workspace that was just joined.
  useEffect(() => {
    if (pendingSaves === 0 || isOnInvitePage) return;
    const warn = (event: BeforeUnloadEvent) => event.preventDefault();
    window.addEventListener("beforeunload", warn);
    return () => window.removeEventListener("beforeunload", warn);
  }, [pendingSaves, isOnInvitePage]);

  // Clear auth error when the user navigates
  useEffect(() => {
    setAuthError(null);
  }, [pathname]);

  // 1. Initial Local Storage Load
  useEffect(() => {
    try {
      const stored = window.localStorage.getItem(STORAGE_KEY);
      if (stored) {
        const parsed = normalizeWorkspaceData(JSON.parse(stored));
        dispatch({ type: "replace", payload: parsed });
      }
    } catch (err) {
      console.error("[WorkHub] Local storage load error:", err);
      setStorageError("Failed to load local data.");
    }
  }, []);

  const lastUserIdRef = useRef<string | null>(null);

  // 2. Auth & User Profile Lifecycle
  useEffect(() => {
    let isMounted = true;
    let userUnsubscribe: (() => void) | null = null;

    // Capture the result of a redirect sign-in if the user was just redirected back
    getRedirectResult(auth).catch((err) => {
      console.error("[WorkHub] Redirect sign-in error:", err);
      setAuthError(err.message || "Redirect sign-in failed.");
    });

    const unsubscribeAuth = onAuthStateChanged(auth, async (firebaseUser) => {
      // Account Switch Protection: If the user changed, wipe the slate clean before syncing
      const previousUserId = lastUserIdRef.current;
      lastUserIdRef.current = firebaseUser?.uid ?? null;
      if (firebaseUser && previousUserId && firebaseUser.uid !== previousUserId) {
        dispatch({ type: "replace", payload: normalizeWorkspaceData({}) });
        setRemoteDataHash(null);
        window.localStorage.removeItem(STORAGE_KEY);
        window.localStorage.removeItem(UNSAVED_KEY);
      }

      setUser(firebaseUser);
      if (firebaseUser) {
        setAuthError(null);
      }


      // Cleanup any previous snapshot listener
      if (userUnsubscribe) {
        userUnsubscribe();
        userUnsubscribe = null;
      }

      if (!firebaseUser) {
        if (isMounted) {
          setCurrentWorkspaceId(null);
          setWorkspaceIds([]);
          setNeedsWorkspace(false);
          // Only mark as initialized AFTER resetting state to prevent stale sync
          window.localStorage.removeItem(STORAGE_KEY);
          window.localStorage.removeItem(UNSAVED_KEY);
          dispatch({ type: "replace", payload: normalizeWorkspaceData({}) });
          setRemoteDataHash(null);
          setInitialized(true);
        }
        return;
      }

      setWorkspaceLoadError(null);
      const userDocRef = doc(db, "users", firebaseUser.uid);

      try {
        // Ensure user document exists (Migration/New User)
        const docSnap = await getDoc(userDocRef);
        if (!docSnap.exists() && isMounted) {
          await setDoc(userDocRef, {
            uid: firebaseUser.uid,
            email: firebaseUser.email,
            displayName: firebaseUser.displayName,
            photoURL: firebaseUser.photoURL,
            createdAt: new Date().toISOString(),
            // Merged, because accepting an invite may write this document first.
          }, { merge: true });
        }
      } catch (err: unknown) {
        console.error("[WorkHub] User doc check/create error:", err);
        if (isMounted) {
          setWorkspaceLoadError(
            err instanceof Error ? err.message : "Failed to connect to user profile.",
          );
          setInitialized(true);
          return;
        }
      }

      // Start listening to the user document for workspace changes
      userUnsubscribe = onSnapshot(userDocRef, (snap) => {
        if (!isMounted) return;
        
        if (snap.exists()) {
          const userData = snap.data();
          const ids: string[] = userData.workspaceIds ?? [];
          const targetId: string | null = userData.currentWorkspaceId || ids[0] || null;
          setWorkspaceIds([...new Set(targetId ? [targetId, ...ids] : ids)]);
          setCurrentWorkspaceId(targetId);
          setNeedsWorkspace(!targetId);
        }
        setInitialized(true);
      }, (err) => {
        console.error("[WorkHub] User snapshot error:", err);
        if (isMounted) {
          setWorkspaceLoadError("Lost connection to user profile. Please check your internet.");
          setInitialized(true);
        }
      });
    });

    return () => {
      isMounted = false;
      unsubscribeAuth();
      if (userUnsubscribe) userUnsubscribe();
    };
  }, []);

  const creatingWorkspaceRef = useRef(false);
  useEffect(() => {
    if (!user || !needsWorkspace || isOnInvitePage || creatingWorkspaceRef.current) return;
    creatingWorkspaceRef.current = true;
    createWorkspace(user, "My Workspace")
      .catch((error) => {
        console.error("[WorkHub] Could not create a workspace:", error);
        setWorkspaceLoadError("Could not create your workspace. Check your connection and reload.");
      })
      .finally(() => {
        creatingWorkspaceRef.current = false;
      });
  }, [user, needsWorkspace, isOnInvitePage]);

  // Reloaded when the open workspace is renamed, so the list shows its new name.
  const workspaceName = state.data.name;
  useEffect(() => {
    let isCurrent = true;
    void loadWorkspaceSummaries(workspaceIds).then((summaries) => {
      if (isCurrent) setWorkspaces(summaries);
    });
    return () => {
      isCurrent = false;
    };
  }, [workspaceIds, workspaceName]);

  // Ids written to storage but not yet seen echoed back. The local copy of
  // these wins during a merge; everything else defers to storage.
  const pendingItemIdsRef = useRef<Set<string>>(new Set());
  // Applies the latest snapshots to local state again.
  const refreshRef = useRef<() => void>(() => {});
  const syncStartedAtRef = useRef("");
  // The latest save of the private document, until it is confirmed or refused.
  const privateSaveRef = useRef<Promise<unknown> | null>(null);
  // How many unconfirmed saves each item has; mirrored to UNSAVED_KEY.
  const unsavedRef = useRef<Map<string, number>>(new Map());
  const countUnsaved = useCallback((syncKey: string, id: string, change: 1 | -1) => {
    const count = (unsavedRef.current.get(id) ?? 0) + change;
    if (count > 0) unsavedRef.current.set(id, count);
    else unsavedRef.current.delete(id);
    try {
      window.localStorage.setItem(
        UNSAVED_KEY,
        JSON.stringify({ syncKey, ids: [...unsavedRef.current.keys()] }),
      );
    } catch {
      // Storage is full or blocked: the save itself is unaffected.
    }
  }, []);
  const pendingRequestIdsRef = useRef<Set<string>>(new Set());
  const lastPrivateWriteHashRef = useRef<string | null>(null);
  // Read by the request handlers, which are created once per context value and
  // would otherwise close over a stale layout flag.
  const itemsSchemaVersionRef = useRef<number | null>(null);
  const stateDataRef = useRef(state.data);
  // Before any snapshot can be merged, or it would drop the change just made.
  useLayoutEffect(() => {
    stateDataRef.current = state.data;
  }, [state.data]);

  // 3. Workspace Sync (Remote -> Local)
  useEffect(() => {
    if (!user || !initialized || !currentWorkspaceId) {
      if (initialized && !currentWorkspaceId) setIsConnecting((prev) => (prev ? false : prev));
      return;
    }

    const syncKey = `${currentWorkspaceId}_${user.uid}`;
    const syncStartedAt = new Date().toISOString();
    syncStartedAtRef.current = syncStartedAt;
    // Left over from the previous workspace, these would carry its items into
    // this one.
    pendingItemIdsRef.current = new Set();
    pendingRequestIdsRef.current = new Set();
    privateSaveRef.current = null;
    lastPrivateWriteHashRef.current = null;
    unsavedRef.current = new Map();
    setRemoteItems(null);
    setRemotePrivate(null);
    setWorkspaceLoadError(null);
    // Show nothing from the previous workspace while this one loads.
    if (stateDataRef.current.id !== currentWorkspaceId) {
      dispatch({
        type: "replace",
        payload: { ...emptyWorkspaceData, settings: stateDataRef.current.settings },
      });
    }

    const wsDocRef = doc(db, "workspaces", currentWorkspaceId);
    const privateWsRef = doc(db, "private_workspaces", syncKey);
    const itemsRef = collection(db, "workspaces", currentWorkspaceId, ITEMS_COLLECTION);
    const privateItemsRef = collection(
      db,
      "workspaces",
      currentWorkspaceId,
      PRIVATE_ITEMS_COLLECTION,
    );
    const requestsRef = collection(db, "workspaces", currentWorkspaceId, REQUESTS_COLLECTION);
    setIsConnecting(true);

    let lastPublicData: WorkspaceData | null = null;
    let lastPrivateData: WorkspaceData | null = null;
    let storedPrivate: PrivateContent | null = null;
    // Settings are personal, but older workspaces stored them in the shared doc.
    // Until this member has a private doc, fall back to the shared copy so their
    // first load carries the workspace settings over.
    let lastPrivateExists = false;
    // Settings hydrate once and are then owned locally. Every other field is
    // merged as a union, which tolerates a stale snapshot; a whole-value field
    // does not. Re-adopting settings from every snapshot made the listeners
    // fight: the shared write echoes before the private one lands, so one echo
    // pushed the old theme back while the next pushed the new one forward.
    let settingsSource: "none" | "shared" | "private" = "none";
    // One entry per listener below, null until its first snapshot arrives.
    const itemSnapshots: Array<Map<string, StoredItem> | null> = [null, null, null];
    let storedItems: Map<string, StoredItem> | null = null;
    const requestSnapshots: AssignmentRequest[][] = [[], []];
    let remoteRequests: AssignmentRequest[] = [];
    let accessLost = false;
    let migrationStarted = false;
    let hydrationSeeded = false;

    /**
     * Copy a legacy workspace's arrays into item documents, then mark the
     * document migrated. Only the owner runs this, so two members cannot race
     * writing the same documents; everyone else keeps reading the arrays until
     * the flag flips.
     */
    const migrateLegacyWorkspace = async (legacy: WorkspaceData) => {
      migrationStarted = true;
      const legacyItems = [...toStoredItems(legacy).values()];
      const legacyRequests = legacy.assignmentRequests || [];

      try {
        await Promise.all([
          ...legacyItems.map((item) =>
            setDoc(
              doc(db, "workspaces", currentWorkspaceId, ITEMS_COLLECTION, item.id),
              sanitizeForFirestore(item),
            ),
          ),
          ...legacyRequests.map((request) =>
            setDoc(
              doc(db, "workspaces", currentWorkspaceId, REQUESTS_COLLECTION, request.id),
              sanitizeForFirestore(request),
              // Only its sender may create a request, so other members' cannot
              // be carried over. That must not hold up everything else.
            ).catch((error) => console.warn("[WorkHub] Request not migrated:", error)),
          ),
        ]);
        await updateDoc(wsDocRef, { schemaVersion: ITEMS_SCHEMA_VERSION });
      } catch (err) {
        // Leave the flag unset so the next snapshot retries rather than leaving
        // the workspace half-migrated.
        migrationStarted = false;
        console.error("[WorkHub] Migration failed:", err);
      }
    };

    /**
     * Runs once, just before the first merge. Marks the ids whose cached copy is
     * newer than storage: changes that were never confirmed last time, and edits
     * made while loading. The merge keeps those and the persist effect writes
     * them out. Every other difference means the cache is out of date, and saving
     * it would undo what other people did in the meantime.
     *
     * Only for a cache belonging to this workspace, so that nothing from one is
     * ever published into another.
     */
    const seedPendingFromCache = () => {
      const cached = stateDataRef.current;
      if (cached.id !== currentWorkspaceId) return;

      for (const id of readUnsavedIds(syncKey)) pendingItemIdsRef.current.add(id);
      for (const item of everyItem(cached)) {
        if (item.updatedAt >= syncStartedAt) pendingItemIdsRef.current.add(item.id);
      }
    };

    /**
     * Forget the pending ids that storage has caught up with, so that it is
     * authoritative for them again. An item can be moving between the shared
     * collections and the private document, so both have to match.
     */
    const retirePending = () => {
      if (pendingItemIdsRef.current.size === 0 || !storedItems || !lastPrivateData) return;

      const wantedShared = toStoredItems(stateDataRef.current);
      const wantedPrivate = describePrivateContent(toPrivateData(stateDataRef.current));
      for (const id of [...pendingItemIdsRef.current]) {
        const wanted = wantedShared.get(id);
        const stored = storedItems.get(id);
        const isSharedSettled = wanted
          ? Boolean(stored && sameItem(stored, withStoredUpdates(wanted, stored)))
          : !stored;
        const isPrivateSettled = wantedPrivate.items.get(id) === storedPrivate?.items.get(id);
        if (isSharedSettled && isPrivateSettled) pendingItemIdsRef.current.delete(id);
      }
    };

    const mergeAndDispatch = () => {
      // Always wait for the workspace document before merging. It is the source
      // of truth for membership and assignmentRequests, and it says which
      // storage layout to read. If only another listener has fired, bail out —
      // this one will fire shortly and trigger a proper merge then.
      //
      // The private document is just as necessary: merging without it drops this
      // member's private items from local state, and the persist effect would
      // then save that empty list over the real one.
      if (accessLost || !lastPublicData || !lastPrivateData) return;

      const base = lastPublicData;
      const migrated = base.schemaVersion === ITEMS_SCHEMA_VERSION;

      // Once migrated, content lives in the subcollection. Wait for its first
      // snapshot so this client cannot merge — and then republish — a workspace
      // it has not actually read yet.
      if (migrated && !storedItems) return;

      if (migrated && !hydrationSeeded) {
        hydrationSeeded = true;
        seedPendingFromCache();
        retirePending();
      }

      const priv = lastPrivateData;
      const current = stateDataRef.current;

      const shared = migrated
        ? fromStoredItems((storedItems as Map<string, StoredItem>).values())
        : {
            tasks: base.tasks,
            projects: base.projects,
            notes: base.notes,
            links: base.links,
            trash: base.trash,
          };

      const combined = combineCollections(
        shared,
        {
          tasks: priv.tasks,
          projects: priv.projects,
          notes: priv.notes,
          links: priv.links,
          trash: priv.trash,
        },
        current,
        migrated
          ? { localPriorityIds: pendingItemIdsRef.current }
          : // Legacy mode has no per-item diff, so local items the snapshot has
            // not caught up with have to be retained by hand.
            { retainUnknownLocals: true },
      );

      // Migrated workspaces keep each request in its own document, so answering
      // one cannot disturb another. Legacy workspaces still carry the array on
      // the workspace document; union it by id there.
      const mergeRequests = () => {
        if (migrated) {
          return combineById(
            remoteRequests,
            current.assignmentRequests || [],
            pendingRequestIdsRef.current,
          );
        }

        const byId = new Map<string, AssignmentRequest>();
        for (const request of base.assignmentRequests || []) byId.set(request.id, request);
        for (const request of priv.assignmentRequests || []) byId.set(request.id, request);
        for (const request of current.assignmentRequests || []) {
          if (!byId.has(request.id)) byId.set(request.id, request);
        }
        return [...byId.values()];
      };

      // Adopt the private doc's settings the first time it appears (a returning
      // member), or the shared doc's once while no private doc exists (migration
      // from when settings were workspace-wide). After that the local value wins
      // and syncs outward.
      const resolveSettings = () => {
        if (lastPrivateExists && settingsSource !== "private") {
          settingsSource = "private";
          return priv.settings;
        }
        if (!lastPrivateExists && settingsSource === "none") {
          settingsSource = "shared";
          return base.settings;
        }
        return current.settings;
      };

      const mergedData: WorkspaceData = {
        ...base,
        ...combined,
        assignmentRequests: mergeRequests(),
        settings: resolveSettings(),
      };

      const remoteHash = stableHash(mergedData);
      const localHash = stableHash(current);

      setRemoteDataHash(remoteHash);
      // Batched with the dispatch below, so the persist effect never sees this
      // key alongside local state from before the merge.
      setHydratedKey(syncKey);
      if (remoteHash !== localHash) {
        dispatch({ type: "replace", payload: mergedData });
      }
    };

    refreshRef.current = mergeAndDispatch;

    /** This member was removed: stop syncing and take the content off the screen. */
    const loseAccess = () => {
      accessLost = true;
      setHydratedKey(null);
      dispatch({
        type: "replace",
        payload: { ...emptyWorkspaceData, settings: stateDataRef.current.settings },
      });
      setWorkspaceLoadError(
        "You no longer have access to this workspace. Choose another one, or ask its owner for a new invite.",
      );
      setIsConnecting(false);
    };

    /** Nothing is merged or saved until every listener has loaded, so say so. */
    const onLoadError = (message: string) => (error: FirestoreError) => {
      console.error("[WorkHub] Sync error:", error);
      if (accessLost) return;
      setWorkspaceLoadError(message);
      setIsConnecting(false);
    };

    const unsubPublic = onSnapshot(wsDocRef, (snapshot) => {
      if (snapshot.exists()) {
        lastPublicData = normalizeWorkspaceData(snapshot.data());
        if (!lastPublicData.members?.[user.uid]) {
          loseAccess();
          return;
        }
        itemsSchemaVersionRef.current = lastPublicData.schemaVersion ?? 1;
        setItemsSchemaVersion(lastPublicData.schemaVersion ?? 1);

        if (
          lastPublicData.schemaVersion !== ITEMS_SCHEMA_VERSION &&
          lastPublicData.ownerId === user.uid &&
          !migrationStarted
        ) {
          void migrateLegacyWorkspace(lastPublicData);
        }
      } else {
        setWorkspaceLoadError("Workspace not found or access denied.");
      }
      mergeAndDispatch();
      setIsConnecting(false);
    }, (error) => {
      if (error.code === "permission-denied") loseAccess();
      else onLoadError("Failed to connect to workspace.")(error);
    });

    const applyItemSnapshots = () => {
      const [shared, owned, assigned] = itemSnapshots;
      if (!shared || !owned || !assigned) return;

      const collections: RemoteItems = {
        [ITEMS_COLLECTION]: shared,
        [PRIVATE_ITEMS_COLLECTION]: new Map([...owned, ...assigned]),
      };
      storedItems = allRemoteItems(collections);
      retirePending();

      // Batched with the merge, so the persist effect sees both or neither.
      setRemoteItems(collections);
      mergeAndDispatch();
      setIsConnecting(false);
    };

    // Each query matches one of the ways firestore.rules let a member read items.
    const itemSources: Query[] = [
      itemsRef,
      query(privateItemsRef, where("ownerId", "==", user.uid)),
      query(privateItemsRef, where("assigneeIds", "array-contains", user.uid)),
    ];
    const unsubItems = itemSources.map((source, index) =>
      onSnapshot(source, (snapshot) => {
        const next = new Map<string, StoredItem>();
        snapshot.docs.forEach((docSnapshot) => {
          const item = { ...(docSnapshot.data() as StoredItem), id: docSnapshot.id };
          // Other people's private items that have not been moved out of `items`
          // yet. Leaving them out here keeps them off every screen, and out of
          // the exports and the browser's copy.
          if (canView(item, user.uid)) next.set(docSnapshot.id, item);
        });
        itemSnapshots[index] = next;
        applyItemSnapshots();
      }, onLoadError("Failed to load workspace content.")),
    );

    const applyRequestSnapshots = () => {
      const byId = new Map(requestSnapshots.flat().map((request) => [request.id, request]));
      remoteRequests = [...byId.values()];

      // Retire pending ids the snapshot has caught up with.
      if (pendingRequestIdsRef.current.size > 0) {
        const localIds = new Set(
          (stateDataRef.current.assignmentRequests || []).map((request) => request.id),
        );
        for (const id of [...pendingRequestIdsRef.current]) {
          const settled = localIds.has(id) ? byId.has(id) : !byId.has(id);
          if (settled) pendingRequestIdsRef.current.delete(id);
        }
      }

      mergeAndDispatch();
    };

    const unsubRequests = ["fromId", "toId"].map((side, index) =>
      onSnapshot(query(requestsRef, where(side, "==", user.uid)), (snapshot) => {
        requestSnapshots[index] = snapshot.docs.map((docSnapshot) => ({
          ...(docSnapshot.data() as AssignmentRequest),
          id: docSnapshot.id,
        }));
        applyRequestSnapshots();
      }, (error) => {
        console.error("[WorkHub] Assignment request sync error:", error);
      }),
    );

    const unsubPrivate = onSnapshot(privateWsRef, (snapshot) => {
      if (snapshot.exists()) {
        lastPrivateData = normalizeWorkspaceData(snapshot.data());
        lastPrivateExists = true;
        storedPrivate = describePrivateContent(lastPrivateData);
      } else {
        lastPrivateData = normalizeWorkspaceData({});
        lastPrivateExists = false;
        storedPrivate = null;
      }
      retirePending();
      // Batched with the merge, like the items.
      setRemotePrivate(storedPrivate);
      mergeAndDispatch();
    }, onLoadError("Failed to load your private items."));

    return () => {
      unsubPublic();
      unsubItems.forEach((unsubscribe) => unsubscribe());
      unsubRequests.forEach((unsubscribe) => unsubscribe());
      unsubPrivate();
      setHydratedKey(null);
    };
  }, [user, initialized, currentWorkspaceId]);

  // Persist to LocalStorage AND Firestore
  useEffect(() => {
    if (!initialized) {
      return;
    }

    try {
      window.localStorage.setItem(STORAGE_KEY, JSON.stringify(state.data));
      setStorageError((prev) => (prev === null ? prev : null));

      if (!user || !currentWorkspaceId) {
        return;
      }

      // CLOBBERING PROTECTION: see hydratedKey. Also covers switching workspace,
      // when local state still holds the previous workspace's items.
      const syncKey = `${currentWorkspaceId}_${user.uid}`;
      const changedThisSession = (item: AnyItem) => item.updatedAt >= syncStartedAtRef.current;
      if (hydratedKey !== syncKey) {
        // Saved once loading finishes. Noted in case the page is closed first.
        const edited = everyItem(state.data).filter(changedThisSession);
        if (state.data.id === currentWorkspaceId && edited.length > 0) {
          const ids = new Set([...readUnsavedIds(syncKey), ...edited.map((item) => item.id)]);
          window.localStorage.setItem(UNSAVED_KEY, JSON.stringify({ syncKey, ids: [...ids] }));
        }
        return;
      }

      // An item is the owner's alone only while it has no assignees. A private
      // item that has been shared with specific members must live in shared
      // storage, or those members cannot read it at all.
      const isSharedItem = (item: {
        visibility?: "public" | "private";
        assigneeIds?: string[];
      }) => !isOwnerOnly(item);

      /**
       * Saves the private document if it should hold something else than it does,
       * and marks what changed as pending. Call it before any other save starts:
       * the first echo is merged at once, and would undo changes not yet marked.
       * Returns how to start the save, or null if there is nothing to save.
       */
      const planPrivateSave = () => {
        const privateData = toPrivateData(state.data);
        const wanted = describePrivateContent(privateData);
        if (wanted.hash === lastPrivateWriteHashRef.current) return null;
        const isStored = wanted.hash === remotePrivate?.hash && !privateSaveRef.current;
        lastPrivateWriteHashRef.current = wanted.hash;
        if (isStored) return null;

        const changedIds = [
          ...new Set([...wanted.items.keys(), ...(remotePrivate?.items.keys() ?? [])]),
        ].filter((id) => wanted.items.get(id) !== remotePrivate?.items.get(id));
        for (const id of changedIds) pendingItemIdsRef.current.add(id);

        return (after?: Promise<unknown>) => {
          const write = () =>
            setDoc(
              doc(db, "private_workspaces", syncKey),
              sanitizeForFirestore(privateData),
              { merge: true },
            );
          for (const id of changedIds) countUnsaved(syncKey, id, 1);
          const save: Promise<unknown> = (after ? after.then(write) : write()).finally(() => {
            for (const id of changedIds) countUnsaved(syncKey, id, -1);
            if (privateSaveRef.current === save) privateSaveRef.current = null;
          });
          privateSaveRef.current = save;
          trackSave(save, () => {
            // Refused: show what is really stored rather than what was wanted.
            for (const id of changedIds) pendingItemIdsRef.current.delete(id);
            refreshRef.current();
          });
        };
      };

      if (itemsSchemaVersion === ITEMS_SCHEMA_VERSION) {
        // CLOBBERING PROTECTION: only write once the item documents have been
        // read, so a client that has just signed in cannot publish its local
        // seed data over a workspace it has not seen.
        if (!remoteItems) {
          return;
        }

        const { writes, deletes } = planItemWrites(
          toStoredItems(state.data),
          remoteItems,
          user.uid,
        );
        // All of them before any save starts: the first one's echo is merged at
        // once, and would undo the changes still waiting their turn.
        for (const { item } of writes) pendingItemIdsRef.current.add(item.id);
        for (const { id } of deletes) pendingItemIdsRef.current.add(id);
        const startPrivateSave = planPrivateSave();

        const track = (id: string, start: () => Promise<unknown>) => {
          countUnsaved(syncKey, id, 1);
          const save = start();
          trackSave(
            save.finally(() => countUnsaved(syncKey, id, -1)),
            () => {
              // Refused: show what is really stored rather than what was wanted.
              pendingItemIdsRef.current.delete(id);
              refreshRef.current();
            },
          );
          return save;
        };

        // Private items being shared for the first time leave the private
        // document, so that one is only saved once their new copies are stored.
        const newlyShared: Promise<unknown>[] = [];
        for (const write of writes) {
          const save = track(write.item.id, () => saveItem(currentWorkspaceId, write));
          if (remotePrivate?.items.has(write.item.id)) newlyShared.push(save);
        }
        startPrivateSave?.(newlyShared.length > 0 ? Promise.all(newlyShared) : undefined);

        const privateIds = new Set(
          everyItem(state.data).filter(isOwnerOnly).map((item) => item.id),
        );
        for (const { collection: name, id } of deletes) {
          const remove = () => deleteDoc(doc(db, "workspaces", currentWorkspaceId, name, id));
          // Becoming private: only once the private copy is stored.
          const privateSave = privateIds.has(id) ? privateSaveRef.current : null;
          track(id, () => (privateSave ? privateSave.then(remove) : remove()));
        }
        return;
      }

      // Legacy whole-document write, used until the owner migrates this
      // workspace. Two members editing different items still clobber each other
      // here — ending that is what the migration above is for.
      if (remoteDataHash !== null && stableHash(state.data) !== remoteDataHash) {
        const baseData = state.data;

        // Partial: the shared document deliberately omits the personal and
        // owner-only fields, so it is not a whole WorkspaceData.
        const publicData: Partial<WorkspaceData> = {
          ...stripOwnerOnlyFields(baseData),
          tasks: baseData.tasks.filter(isSharedItem),
          projects: baseData.projects.filter(isSharedItem),
          notes: baseData.notes.filter(isSharedItem),
          links: baseData.links.filter(isSharedItem),
          trash: {
            tasks: baseData.trash.tasks.filter(isSharedItem),
            projects: baseData.trash.projects.filter(isSharedItem),
            notes: baseData.trash.notes.filter(isSharedItem),
            links: baseData.trash.links.filter(isSharedItem),
          },
        };

        // assignmentRequests is intentionally excluded from this write.
        // Requests are written atomically via arrayUnion in requestAssignment()
        // and removed directly via updateDoc in respondToAssignment().
        // Including them in a full-doc setDoc would let any member's stale local
        // state silently overwrite requests they haven't received yet.
        // The key is deleted rather than set to undefined: Firestore rejects
        // undefined field values outright, which failed the whole sync write.
        delete publicData.assignmentRequests;

        // Settings are per-member (theme, display name, list preferences) and
        // live in the private doc. Writing them here made one member's theme
        // change the theme for the whole workspace.
        delete publicData.settings;

        const publicPromise = setDoc(
          doc(db, "workspaces", currentWorkspaceId),
          sanitizeForFirestore(publicData),
          { merge: true },
        );
        trackSave(publicPromise);
        planPrivateSave()?.();
      }
    } catch {
      setStorageError(
        "Work Hub could not save your latest changes. Your current session still works, but changes may not persist.",
      );
    }
  }, [
    initialized,
    state.data,
    user,
    remoteDataHash,
    currentWorkspaceId,
    itemsSchemaVersion,
    remoteItems,
    remotePrivate,
    hydratedKey,
    trackSave,
    countUnsaved,
  ]);

  // Finish requests other members accepted for this member's private items. Must
  // stay below the persist effect: an assignment is then queued for saving before
  // the documents that asked for it are deleted.
  useEffect(() => {
    if (
      !user ||
      !currentWorkspaceId ||
      itemsSchemaVersion !== ITEMS_SCHEMA_VERSION ||
      hydratedKey !== `${currentWorkspaceId}_${user.uid}`
    ) {
      return;
    }

    for (const step of nextAcceptanceSteps(state.data, user.uid)) {
      if (step.type === "assign") {
        dispatch({ type: "add-assignee", payload: step });
        continue;
      }
      for (const id of step.requestIds) {
        pendingRequestIdsRef.current.add(id);
        trackSave(deleteDoc(doc(db, "workspaces", currentWorkspaceId, REQUESTS_COLLECTION, id)));
      }
      dispatch({ type: "remove-requests", payload: step.requestIds });
    }
  }, [state.data, user, currentWorkspaceId, itemsSchemaVersion, hydratedKey, trackSave]);

  useEffect(() => {
    if (!initialized) {
      return;
    }

    const root = document.documentElement;
    const applyTheme = () => {
      const theme = resolveTheme(state.data.settings.theme);
      root.classList.toggle("dark", theme === "dark");
      root.dataset.theme = theme;
      setResolvedTheme(theme);
    };

    applyTheme();
    const media = window.matchMedia("(prefers-color-scheme: dark)");
    const onChange = () => applyTheme();
    media.addEventListener("change", onChange);
    return () => media.removeEventListener("change", onChange);
  }, [initialized, state.data.settings.theme]);

  const visibleData = useMemo(() => viewableWorkspace(state.data, user?.uid), [state.data, user]);

  const contextValue: WorkspaceContextValue = useMemo(() => {
    const isHead = Boolean(user) && state.data.ownerId === user?.uid;
    const canManageItem = (item: VisibilityScoped) => canManage(item, user?.uid, isHead);
    const canContributeTo = (item: VisibilityScoped) => canContribute(item, user?.uid, isHead);
    const manageableIds = (items: readonly AnyItem[], ids: string[]) =>
      items.filter((item) => ids.includes(item.id) && canManageItem(item)).map((item) => item.id);

    /** Private items never appear in the activity feed, which everyone can read. */
    const record = (
      action: ActivityEvent["action"],
      entityType: ActivityEvent["entityType"],
      entityName: string,
      visibility: VisibilityScoped["visibility"],
    ) => {
      if (!user || !currentWorkspaceId || visibility === "private") return;
      logActivity({ user, workspaceId: currentWorkspaceId, action, entityType, entityName });
    };

    /**
     * The part of an edit this member may make: all of it on items they manage,
     * and only comments and progress on items they are assigned to.
     */
    const allowedChanges = <T extends object>(current: VisibilityScoped, draft: T): Partial<T> | null => {
      if (canManageItem(current)) return draft;
      if (!canContributeTo(current)) return null;
      const progress = ["status", "completed", "updates"];
      return Object.fromEntries(
        Object.entries(draft).filter(([key]) => progress.includes(key)),
      ) as Partial<T>;
    };

    return {
      data: visibleData,
      initialized,
      storageError,
      resolvedTheme,
      canManageItem,
      canContributeTo,
      openItem,
      setOpenItem,
      createTask: (draft: TaskDraft) => {
        const timestamp = new Date().toISOString();
        let visibility = draft.visibility;
        let ownerId = draft.ownerId;
        
        if (draft.projectId) {
          const matchedProject = state.data.projects.find(p => p.id === draft.projectId);
          if (matchedProject && matchedProject.visibility === "private") {
            visibility = "private";
            ownerId = matchedProject.ownerId;
          }
        }

        dispatch({
          type: "upsert-task",
          payload: {
            ...draft,
            visibility,
            ownerId: ownerId || user?.uid,
            assigneeIds:
              visibility !== "private"
                ? draft.assigneeIds
                : // Added to someone else's private project: the task is theirs, so
                  // assign its creator. With no assignees it would be filed in the
                  // creator's private document, where neither of them can see it.
                  user && ownerId && ownerId !== user.uid
                  ? [user.uid]
                  : [],
            id: makeId(),
            completed: draft.completed ?? draft.status === "done",
            createdAt: timestamp,
            updatedAt: timestamp,
          },
        });
        record("created", "task", draft.title, visibility);
      },
      updateTask: (id: string, draft: TaskDraft) => {
        const current = state.data.tasks.find((task) => task.id === id);
        const changes = current && allowedChanges(current, draft);
        if (!current || !changes) {
          return;
        }
        const next = { ...current, ...changes };
        const sharing = resolveSharing(current, changes, user?.uid);
        const completed = changes.completed ?? next.status === "done";

        dispatch({
          type: "upsert-task",
          payload: { ...next, id, ...sharing, completed, updatedAt: new Date().toISOString() },
        });
        record(completed && !current.completed ? "completed" : "updated", "task", next.title, sharing.visibility);
      },
      toggleTaskCompletion: (id: string) => {
        const task = state.data.tasks.find((item) => item.id === id);
        if (!task || !canContributeTo(task)) return;
        dispatch({ type: "toggle-task", payload: id });
        record(task.completed ? "updated" : "completed", "task", task.title, task.visibility);
      },
      createProject: (draft: ProjectDraft) => {
        const timestamp = new Date().toISOString();
        const newId = makeId();
        dispatch({
          type: "upsert-project",
          payload: {
            ...draft,
            id: newId,
            assigneeIds: draft.visibility === "private" ? [] : draft.assigneeIds,
            ownerId: user?.uid,
            createdAt: timestamp,
            updatedAt: timestamp,
          },
        });
        record("created", "project", draft.name, draft.visibility);
      },
      updateProject: (id: string, draft: ProjectDraft) => {
        const current = state.data.projects.find((project) => project.id === id);
        const changes = current && allowedChanges(current, draft);
        if (!current || !changes) {
          return;
        }
        const next = { ...current, ...changes };
        const sharing = resolveSharing(current, changes, user?.uid);

        dispatch({
          type: "upsert-project",
          payload: { ...next, id, ...sharing, updatedAt: new Date().toISOString() },
        });
        record("updated", "project", next.name, sharing.visibility);
      },
      createNote: (draft: NoteDraft) => {
        const timestamp = new Date().toISOString();
        dispatch({
          type: "upsert-note",
          payload: {
            ...draft,
            id: makeId(),
            ownerId: user?.uid,
            assigneeIds: draft.visibility === "private" ? [] : draft.assigneeIds,
            createdAt: timestamp,
            updatedAt: timestamp,
          },
        });
        record("created", "note", draft.title, draft.visibility);
      },
      updateNote: (id: string, draft: NoteDraft) => {
        const current = state.data.notes.find((note) => note.id === id);
        const changes = current && allowedChanges(current, draft);
        if (!current || !changes) {
          return;
        }
        const next = { ...current, ...changes };
        const sharing = resolveSharing(current, changes, user?.uid);

        dispatch({
          type: "upsert-note",
          payload: { ...next, id, ...sharing, updatedAt: new Date().toISOString() },
        });
        record("updated", "note", next.title, sharing.visibility);
      },
      createLink: (draft: QuickLinkDraft) => {
        const timestamp = new Date().toISOString();
        dispatch({
          type: "upsert-link",
          payload: {
            ...draft,
            id: makeId(),
            ownerId: user?.uid,
            createdAt: timestamp,
            updatedAt: timestamp,
          },
        });
        record("created", "link", draft.title, draft.visibility);
      },
      updateLink: (id: string, draft: QuickLinkDraft) => {
        const current = state.data.links.find((link) => link.id === id);
        if (!current || !canManageItem(current)) {
          return;
        }
        const { visibility, ownerId } = resolveSharing(current, draft, user?.uid);

        dispatch({
          type: "upsert-link",
          payload: {
            ...current,
            ...draft,
            id,
            visibility,
            ownerId,
            updatedAt: new Date().toISOString(),
          },
        });
        record("updated", "link", draft.title, visibility);
      },
      deleteItems: (type: ItemType, ids: string[]) => {
        const items = state.data[type] as AnyItem[];
        const allowed = manageableIds(items, ids);
        if (allowed.length === 0) return;

        dispatch({ type: "delete-items", payload: { type, ids: allowed } });
        setLastDeletion({ type, ids: allowed });
        for (const item of items.filter(({ id }) => allowed.includes(id))) {
          record("deleted", ENTITY_TYPES[type], "name" in item ? item.name : item.title, item.visibility);
        }
      },
      restoreItem: (type: ItemType, id: string) => {
        const ids = manageableIds(state.data.trash[type], [id]);
        dispatch({ type: "restore-items", payload: { type, ids } });
      },
      permanentDeleteItem: (type: ItemType, id: string) => {
        if (manageableIds(state.data.trash[type], [id]).length === 0) return;
        dispatch({ type: "permanent-delete", payload: { type, id } });
      },
      emptyTrash: () => dispatch({ type: "empty-trash", payload: user?.uid }),
      requestAssignment: (itemId: string, itemType: "project" | "task", itemName: string, toId: string) => {
        if (!user || !currentWorkspaceId) return;

        // Prevent duplicate pending requests before dispatching
        const alreadyPending = stateDataRef.current.assignmentRequests?.some(
          (r) => r.itemId === itemId && r.toId === toId && r.status === "pending"
        );
        if (alreadyPending) return;

        const newRequest: AssignmentRequest = {
          id: makeId(),
          itemId,
          itemType,
          itemName,
          fromId: user.uid,
          fromName: user.displayName || user.email || "Unknown User",
          toId,
          status: "pending",
          timestamp: new Date().toISOString(),
        };

        // 1. Update local state immediately (optimistic)
        dispatch({ type: "send-assignment-request", payload: newRequest });

        // 2. One document per request, so sending or answering one never
        //    rewrites another member's request.
        if (itemsSchemaVersionRef.current === ITEMS_SCHEMA_VERSION) {
          pendingRequestIdsRef.current.add(newRequest.id);
          trackSave(
            setDoc(
              doc(db, "workspaces", currentWorkspaceId, REQUESTS_COLLECTION, newRequest.id),
              sanitizeForFirestore(newRequest),
            ),
          );
          return;
        }

        // Legacy layout: append atomically so a concurrent full-document write
        // cannot drop it.
        const wsRef = doc(db, "workspaces", currentWorkspaceId);
        trackSave(updateDoc(wsRef, { assignmentRequests: arrayUnion(newRequest) }));
      },
      respondToAssignment: (requestId: string, status: "accepted" | "declined") => {
        if (!currentWorkspaceId) return;

        const { assignmentRequests, tasks, projects } = stateDataRef.current;
        const request = assignmentRequests?.find((r) => r.id === requestId);
        const items = request?.itemType === "task" ? tasks : projects;
        if (user && request && status === "accepted" && !items.some((i) => i.id === request.itemId)) {
          // A private item this member cannot read yet: ask its owner's client to
          // assign them. The legacy layout has nowhere to put that, so leave the
          // request unanswered there rather than using it up for nothing.
          if (itemsSchemaVersionRef.current !== ITEMS_SCHEMA_VERSION) return;

          const acceptance = makeAcceptance(request, {
            id: user.uid,
            name: user.displayName || user.email || "Unknown User",
          });
          if (assignmentRequests?.some((r) => r.id === acceptance.id)) return;

          pendingRequestIdsRef.current.add(acceptance.id);
          dispatch({ type: "send-assignment-request", payload: acceptance });
          trackSave(
            setDoc(
              doc(db, "workspaces", currentWorkspaceId, REQUESTS_COLLECTION, acceptance.id),
              sanitizeForFirestore(acceptance),
            ),
          );
          return;
        }

        // 1. Update local state immediately (optimistic)
        dispatch({
          type: "respond-to-assignment-request",
          payload: { requestId, status },
        });

        // 2. Answering removes just this request's document. The assignment it
        //    grants is carried by the item document, written by the persist diff.
        if (itemsSchemaVersionRef.current === ITEMS_SCHEMA_VERSION) {
          pendingRequestIdsRef.current.add(requestId);
          trackSave(
            deleteDoc(doc(db, "workspaces", currentWorkspaceId, REQUESTS_COLLECTION, requestId)),
          );
          return;
        }

        // Legacy layout: the whole array has to be rewritten, which is why two
        // members answering different requests could lose one of them.
        const updatedRequests = (stateDataRef.current.assignmentRequests || []).filter(
          (r) => r.id !== requestId
        );
        const wsRef = doc(db, "workspaces", currentWorkspaceId);
        trackSave(updateDoc(wsRef, { assignmentRequests: updatedRequests }));
      },
      undoLastDeletion: () => {
        if (!lastDeletion) return;
        dispatch({ type: "restore-items", payload: lastDeletion });
        setLastDeletion(null);
      },
      updateSettings: (payload: WorkspaceSettings) => dispatch({ type: "update-settings", payload }),
      setTheme: (theme: ThemePreference) => {
        dispatch({
          type: "update-settings",
          payload: { ...state.data.settings, theme },
        });
      },
      importData: (payload: WorkspaceData) => {
        if (!user || !isHead) return;
        dispatch({
          type: "replace",
          payload: mergeImportedData(payload, stateDataRef.current, user.uid),
        });
      },
      signIn: async () => {
        setAuthError(null);
        setIsAuthenticating(true);
        try {
          // Re-enable popup. Redirect often fails due to strict third-party cookie blocking in modern browsers.
          await signInWithPopup(auth, googleProvider);
          setIsAuthenticating(false);
        } catch (error: unknown) {
          const authFailure = error as { code?: string; message?: string };
          // Do NOT console.error here because Next.js 15 dev server intercepts it
          // and shows a huge error overlay, which interrupts the fallback redirect UX.
          
          if (authFailure.code === "auth/popup-blocked") {
            // Do NOT set an error string here. We want a silent fallback so the user 
            // just sees the loading spinner continue as they are seamlessly redirected.
            try {
              // Creating a fresh provider to avoid state leak
              const freshProvider = new GoogleAuthProvider();
              freshProvider.setCustomParameters({ prompt: "select_account" });
              await signInWithRedirect(auth, freshProvider);
            } catch (redirectError: unknown) {
              const failure = redirectError as { message?: string };
              setAuthError(failure.message || "Redirect failed.");
              setIsAuthenticating(false);
            }
          } else if (
            authFailure.code === "auth/popup-closed-by-user" ||
            authFailure.code === "auth/cancelled-by-user"
          ) {
            setAuthError("Sign-in cancelled or interrupted.");
            setIsAuthenticating(false);
          } else {
            console.error("Unhandled sign in error:", error);
            setAuthError(authFailure.message || "Sign in failed.");
            setIsAuthenticating(false);
          }
        }
      },
      signOut: async () => {
        try {
          await firebaseSignOut(auth);
          // Sanitization: Clear local storage and reset all in-memory state
          window.localStorage.removeItem(STORAGE_KEY);
          window.localStorage.removeItem(UNSAVED_KEY);
          dispatch({ type: "replace", payload: normalizeWorkspaceData({}) });
          setRemoteDataHash(null);
          setCurrentWorkspaceId(null);
          // Hard reload the browser to clear completely the Firebase auth internal iframe cache.
          // This prevents the "popup blocked on second attempt" bug caused by state retention.
          window.location.reload();
        } catch (error: unknown) {
          console.error("Sign out failed", error);
        }
      },
      user,
      isSyncing: isConnecting || pendingSaves > 0,
      isOnline,
      saveError,
      clearSaveError: () => setSaveError(null),
      isAuthenticating,
      authError,
      clearAuthError: () => setAuthError(null),
      currentWorkspaceId,
      workspaces,
      workspaceLoadError,
      userRole: (state.data.members?.[user?.uid || ""]?.role as Role) || "guest",
      lastDeletion,
      clearLastDeletion: () => setLastDeletion(null),
    };
  }, [
    state.data,
    visibleData,
    initialized,
    storageError,
    resolvedTheme,
    user,
    isConnecting,
    pendingSaves,
    isOnline,
    saveError,
    authError,
    isAuthenticating,
    currentWorkspaceId,
    workspaces,
    workspaceLoadError,
    lastDeletion,
    openItem,
    trackSave,
  ]);

  return (
    <WorkspaceContext.Provider value={contextValue}>
      {children}
    </WorkspaceContext.Provider>
  );
}

export function useWorkHub() {
  const context = useContext(WorkspaceContext);
  if (!context) {
    throw new Error("useWorkHub must be used within a WorkHubProvider");
  }
  return context;
}
