/**
 * Shared workspace content as individual documents.
 *
 * Everything used to live in one `workspaces/{id}` document that each client
 * rewrote wholesale. `setDoc(..., {merge: true})` does not merge *inside* an
 * array, so two members editing different tasks would clobber each other: the
 * second write replaced `tasks[]` with a copy that never contained the first
 * member's task. A single document is also capped at 1 MiB.
 *
 * Items now live in `workspaces/{id}/items/{itemId}`, one document each, so two
 * members touching different items never write the same document. This module
 * holds the pure translation between that storage shape and the in-memory
 * `WorkspaceData` the app renders, plus the diff that decides what to write.
 */
import { normalizeWorkspaceData } from "@/lib/default-data";
import type { ItemUpdate, WorkspaceData } from "@/lib/types";

export type ItemKind = "task" | "project" | "note" | "link";

/** The stored form: the item, its kind, and whether it sits in the recycle bin. */
export type StoredItem = {
  id: string;
  kind: ItemKind;
  deleted: boolean;
  visibility?: "public" | "private";
  ownerId?: string;
  assigneeIds?: string[];
  updates?: ItemUpdate[];
  [field: string]: unknown;
};

export const ITEMS_COLLECTION = "items";

/**
 * Private items shared with specific people. They need a collection of their own
 * because every member's client reads the whole of `items`: firestore.rules can
 * only hide a document from someone if their client never has to ask for it.
 */
export const PRIVATE_ITEMS_COLLECTION = "private_items";

export type ItemCollection = typeof ITEMS_COLLECTION | typeof PRIVATE_ITEMS_COLLECTION;

/**
 * Assignment requests, one document each. They were an array on the workspace
 * document, so accepting one rewrote the whole array and could drop a request
 * another member had just answered.
 */
export const REQUESTS_COLLECTION = "requests";

/** Workspaces carrying this version keep their content in the subcollection. */
export const ITEMS_SCHEMA_VERSION = 2;

const KIND_TO_ACTIVE_FIELD: Record<ItemKind, keyof Pick<WorkspaceData, "tasks" | "projects" | "notes" | "links">> = {
  task: "tasks",
  project: "projects",
  note: "notes",
  link: "links",
};

/**
 * Only an unshared private item belongs to its owner alone. A private item with
 * assignees is "private but shared": it has to live in shared storage so those
 * members can read it at all, and the page filters decide who actually sees it.
 */
export function isOwnerOnly(item: {
  visibility?: "public" | "private";
  assigneeIds?: string[];
}) {
  return item.visibility === "private" && (item.assigneeIds?.length ?? 0) === 0;
}

type Sharing = {
  visibility?: "public" | "private";
  ownerId?: string;
  assigneeIds?: string[];
};

/**
 * Who owns and can see an item after an edit. Any save of a private item used to
 * hand it to whoever saved and clear its assignees, so an assignee posting an
 * update took the item away from its owner.
 *
 * - Editing never changes the owner. An item with none is claimed when it is
 *   made private, since otherwise nobody could see it.
 * - Only the owner can switch an item between public and private.
 * - Switching to private ("Only You") clears the assignees. An item that is
 *   already private keeps them.
 */
export function resolveSharing(current: Sharing, draft: Sharing, userId: string | undefined) {
  const mayChangeVisibility = !current.ownerId || current.ownerId === userId;
  const visibility = mayChangeVisibility
    ? (draft.visibility ?? current.visibility)
    : current.visibility;
  const becomesPrivate = visibility === "private" && current.visibility !== "private";

  return {
    visibility,
    ownerId: current.ownerId ?? (visibility === "private" ? userId : undefined),
    assigneeIds: becomesPrivate ? [] : (draft.assigneeIds ?? current.assigneeIds ?? []),
  };
}

function store(kind: ItemKind, item: { id: string }, deleted: boolean): StoredItem {
  return { ...item, kind, deleted };
}

/**
 * The shared items this client believes should exist, keyed by id. Items private
 * to their owner are excluded: those belong to the per-user document.
 */
export function toStoredItems(data: Collections): Map<string, StoredItem> {
  return collectItems(data, (item) => !isOwnerOnly(item));
}

/** The rest: what this member's private document should hold. */
export function toOwnItems(data: Collections): Map<string, StoredItem> {
  return collectItems(data, isOwnerOnly);
}

function collectItems(
  data: Collections,
  belongs: (item: { visibility?: "public" | "private"; assigneeIds?: string[] }) => boolean,
): Map<string, StoredItem> {
  const result = new Map<string, StoredItem>();

  const add = (
    kind: ItemKind,
    items: Array<{ id: string; visibility?: "public" | "private"; assigneeIds?: string[] }>,
    deleted: boolean,
  ) => {
    for (const item of items) {
      if (!belongs(item)) continue;
      result.set(item.id, store(kind, item, deleted));
    }
  };

  add("task", data.tasks, false);
  add("project", data.projects, false);
  add("note", data.notes, false);
  add("link", data.links, false);
  add("task", data.trash.tasks, true);
  add("project", data.trash.projects, true);
  add("note", data.trash.notes, true);
  add("link", data.trash.links, true);

  return result;
}

/** Every item, wherever it is stored. */
export function toAllItems(data: Collections): Map<string, StoredItem> {
  return collectItems(data, () => true);
}

export type Collections = Pick<WorkspaceData, "tasks" | "projects" | "notes" | "links" | "trash">;

function emptyCollections(): Collections {
  return {
    tasks: [],
    projects: [],
    notes: [],
    links: [],
    trash: { tasks: [], projects: [], notes: [], links: [] },
  };
}

/** Split stored documents back into the active and trashed collections. */
export function fromStoredItems(items: Iterable<StoredItem>): Collections {
  const result = emptyCollections();

  for (const stored of items) {
    const field = KIND_TO_ACTIVE_FIELD[stored.kind];
    if (!field) continue;

    // Strip the storage-only fields; the rest is the domain item as written.
    const item: Record<string, unknown> = { ...stored };
    delete item.kind;
    delete item.deleted;

    const target = stored.deleted ? result.trash[field] : result[field];
    (target as unknown[]).push(item);
  }

  return result;
}

const PRIVATE_LISTS = ["tasks", "projects", "notes", "links", "trash"] as const;

/**
 * A member's private document keeps its items in a map, `items.{id}`, so that two
 * of their devices saving different items do not touch the same field.
 */
export function readPrivateItems(stored: Record<string, unknown> | undefined): Map<string, StoredItem> {
  const items = (stored?.items ?? {}) as Record<string, StoredItem>;
  return new Map(
    // An edit can reach an item another device has just deleted for good, which
    // leaves only the edited fields behind.
    Object.entries(items).filter(([id, item]) => item.id === id && KIND_TO_ACTIVE_FIELD[item.kind]),
  );
}

/** Older versions kept the items in lists, and replaced those on every save. */
export function hasPrivateLists(stored: Record<string, unknown> | undefined): boolean {
  const { trash, ...active } = normalizeWorkspaceData(stored);
  return [active, trash].some((lists) =>
    COLLECTION_FIELDS.some((field) => lists[field].length > 0),
  );
}

/**
 * The same document with its lists moved into the map. A page still running an
 * older version can add lists again later, so the newer copy of an item counts.
 */
export function movePrivateLists(stored: Record<string, unknown>): Record<string, unknown> {
  const lists = normalizeWorkspaceData(stored);
  const items = readPrivateItems(stored);
  for (const [id, item] of collectItems(lists, () => true)) {
    const current = items.get(id);
    if (!current || String(item.updatedAt ?? "") > String(current.updatedAt ?? "")) items.set(id, item);
  }

  const next: Record<string, unknown> = { ...stored, items: Object.fromEntries(items) };
  for (const field of PRIVATE_LISTS) delete next[field];
  return next;
}

/**
 * What to send so storage matches `desired`. Items absent from `desired` were
 * permanently deleted (emptying the bin), so their documents go too — trashing
 * only flips `deleted`.
 */
export function diffItems(
  desired: Map<string, StoredItem>,
  remote: Map<string, StoredItem>,
): { writes: StoredItem[]; deletes: string[] } {
  const writes: StoredItem[] = [];
  const deletes: string[] = [];

  for (const [id, item] of desired) {
    const current = remote.get(id);
    if (!current || !sameItem(current, item)) {
      writes.push(item);
    }
  }

  for (const id of remote.keys()) {
    if (!desired.has(id)) {
      deletes.push(id);
    }
  }

  return { writes, deletes };
}

/** What storage holds, per collection, limited to what this member may see. */
export type RemoteItems = Record<ItemCollection, Map<string, StoredItem>>;

export function noRemoteItems(): RemoteItems {
  return { [ITEMS_COLLECTION]: new Map(), [PRIVATE_ITEMS_COLLECTION]: new Map() };
}

export function allRemoteItems(remote: RemoteItems): Map<string, StoredItem> {
  return new Map([...remote[ITEMS_COLLECTION], ...remote[PRIVATE_ITEMS_COLLECTION]]);
}

export type ItemWrite = {
  collection: ItemCollection;
  item: StoredItem;
  /** The stored version, when this changes one rather than adding it. */
  existing?: StoredItem;
  /** The collection to remove it from in the same write, when it changes place. */
  movedFrom?: ItemCollection;
};

/**
 * `diffItems` across both collections. Older versions kept private items in
 * `items`, where every member could read them; the owner's client moves its own.
 * Nobody else may delete the old copy, so for them it stays where it is.
 */
export function planItemWrites(
  desired: Map<string, StoredItem>,
  remote: RemoteItems,
  userId: string,
): { writes: ItemWrite[]; deletes: Array<{ collection: ItemCollection; id: string }> } {
  const placed = noRemoteItems();
  for (const [id, item] of desired) {
    const isPrivate =
      item.visibility === "private" &&
      (item.ownerId === userId || !remote[ITEMS_COLLECTION].has(id));
    placed[isPrivate ? PRIVATE_ITEMS_COLLECTION : ITEMS_COLLECTION].set(id, item);
  }

  const writes: ItemWrite[] = [];
  const deletes: Array<{ collection: ItemCollection; id: string }> = [];
  for (const collection of [ITEMS_COLLECTION, PRIVATE_ITEMS_COLLECTION] as const) {
    const diff = diffItems(placed[collection], remote[collection]);
    for (const item of diff.writes) {
      writes.push({ collection, item, existing: remote[collection].get(item.id) });
    }
    for (const id of diff.deletes) deletes.push({ collection, id });
  }

  // A move is one write, so a failure cannot leave the item in neither place.
  const remaining = deletes.filter(({ collection, id }) => {
    const move = writes.find((write) => write.item.id === id && write.collection !== collection);
    if (move) move.movedFrom = collection;
    return !move;
  });

  return { writes, deletes: remaining };
}

export type FieldChanges = {
  set: Record<string, unknown>;
  remove: string[];
  /** Comments to append, so two people posting at once both keep theirs. */
  newUpdates: ItemUpdate[];
};

/**
 * Only the fields that differ. Saving whole items would put back the old value
 * of every field somebody else had just changed.
 */
export function changedFields(existing: StoredItem, wanted: StoredItem): FieldChanges {
  const changes: FieldChanges = { set: {}, remove: [], newUpdates: [] };

  for (const key of new Set([...Object.keys(existing), ...Object.keys(wanted)])) {
    if (stableValue(existing[key]) === stableValue(wanted[key])) continue;

    if (key === "updates") {
      const before = updatesOf(existing);
      const after = updatesOf(wanted);
      if (before.every((update, index) => stableValue(update) === stableValue(after[index]))) {
        changes.newUpdates = after.slice(before.length);
        continue;
      }
    }

    if (wanted[key] === undefined) changes.remove.push(key);
    else changes.set[key] = wanted[key];
  }

  return changes;
}

function updatesOf(item: object | undefined): ItemUpdate[] {
  return (item as { updates?: ItemUpdate[] } | undefined)?.updates ?? [];
}

/**
 * `local` with any comments only `stored` has. Comments are never edited or
 * removed, so one missing locally is always one that has not arrived yet.
 */
export function withStoredUpdates<T extends { id: string }>(local: T, stored: object | undefined): T {
  const mine = updatesOf(local);
  const theirs = updatesOf(stored);
  const missing = theirs.filter((update) => !mine.some((own) => own.id === update.id));
  if (missing.length === 0) return local;

  const added = mine.filter((own) => !theirs.some((update) => update.id === own.id));
  return { ...local, updates: [...theirs, ...added] };
}

/** Field-by-field comparison; key order in a Firestore document is not stable. */
export function sameItem(left: StoredItem, right: StoredItem): boolean {
  const keys = new Set([...Object.keys(left), ...Object.keys(right)]);

  for (const key of keys) {
    if (stableValue(left[key]) !== stableValue(right[key])) {
      return false;
    }
  }

  return true;
}

/** Fields that only make sense together, so they are never taken from two versions. */
const FIELD_GROUPS = [
  ["status", "completed"],
  ["visibility", "ownerId", "assigneeIds"],
];

/**
 * Combines a change made here with what others have stored since. `base` is the
 * version the change started from. Each side keeps what it changed; where both
 * changed the same thing the newer edit counts, except that private stays
 * private. `overruled` says that something changed here was given up.
 */
export function rebaseItem(
  base: StoredItem | null,
  mine: StoredItem,
  theirs: StoredItem,
): { item: StoredItem; overruled: boolean } {
  const isNewer = String(mine.updatedAt ?? "") >= String(theirs.updatedAt ?? "");
  if (!base) {
    const [item, other] = isNewer ? [mine, theirs] : [theirs, mine];
    return { item: withStoredUpdates(item, other), overruled: !isNewer };
  }

  const item: StoredItem = { ...theirs };
  let overruled = false;
  let keptMine = updatesOf(mine).length > updatesOf(base).length;
  const single = new Set([...Object.keys(base), ...Object.keys(mine), ...Object.keys(theirs)]);
  for (const key of ["updates", "updatedAt", ...FIELD_GROUPS.flat()]) single.delete(key);

  for (const group of [...FIELD_GROUPS, ...[...single].map((key) => [key])]) {
    const isSame = (left: StoredItem, right: StoredItem) =>
      group.every((key) => stableValue(left[key]) === stableValue(right[key]));
    if (isSame(mine, base) || isSame(mine, theirs)) continue;

    if (!isSame(theirs, base)) {
      const isMineKept =
        group.includes("visibility") && mine.visibility !== theirs.visibility
          ? mine.visibility === "private"
          : isNewer;
      if (!isMineKept) {
        overruled = true;
        continue;
      }
    }
    keptMine = true;
    for (const key of group) item[key] = mine[key];
  }

  if (keptMine && isNewer) item.updatedAt = mine.updatedAt;
  return { item: withStoredUpdates({ ...item, updates: mine.updates ?? theirs.updates }, theirs), overruled };
}

export type RebaseOptions = {
  /** Items changed here that storage does not hold yet. */
  ids: Iterable<string>;
  /** Per item, the stored version that `local` was last brought up to date with. */
  basis: Map<string, StoredItem | null>;
  stored: Map<string, StoredItem>;
  /**
   * Whether an item missing from `stored` is really gone. While a save is on its
   * way, or before everything has loaded, it can be between two places.
   */
  isGone: (id: string) => boolean;
};

export type Rebased = {
  local: Collections;
  /** Gone from storage since the change was started. The change went with it. */
  gone: StoredItem[];
  /** Items where somebody else's newer change was kept instead. */
  overruled: StoredItem[];
  /** Missing, but perhaps only for now: `basis` still holds for these. */
  waiting: string[];
};

/** Brings the changed items in `local` up to date with `stored`. */
export function rebaseItems(local: Collections, options: RebaseOptions): Rebased {
  const { basis, stored, isGone } = options;
  const items = toAllItems(local);
  const result: Omit<Rebased, "local"> = { gone: [], overruled: [], waiting: [] };

  for (const id of options.ids) {
    const base = basis.get(id) ?? null;
    const mine = items.get(id);
    const theirs = stored.get(id);

    if (!mine) {
      // Deleted for good here, but taken out of the trash by someone since.
      if (base?.deleted && theirs && !theirs.deleted) items.set(id, theirs);
    } else if (theirs) {
      const { item, overruled } = rebaseItem(base, mine, theirs);
      items.set(id, item);
      if (overruled) result.overruled.push(item);
    } else if (base) {
      if (isGone(id)) {
        items.delete(id);
        result.gone.push(mine);
      } else {
        result.waiting.push(id);
      }
    }
  }

  return { ...result, local: fromStoredItems(items.values()) };
}

function stableValue(value: unknown): string {
  if (value === null || value === undefined) return "null";
  if (Array.isArray(value)) return `[${value.map(stableValue).join(",")}]`;
  if (typeof value === "object") {
    return `{${Object.keys(value as object)
      .sort()
      .map((key) => `${JSON.stringify(key)}:${stableValue((value as Record<string, unknown>)[key])}`)
      .join(",")}}`;
  }
  return JSON.stringify(value);
}

const COLLECTION_FIELDS = ["tasks", "projects", "notes", "links"] as const;
type CollectionField = (typeof COLLECTION_FIELDS)[number];

type AnyItem = { id: string; updatedAt?: string };

export type CombineOptions = {
  /**
   * Items this client has written but not yet seen echoed back. For these the
   * local copy wins, so an edit is not briefly reverted by an older snapshot,
   * and a restore is not undone by a `deleted: true` document still in flight.
   */
  localPriorityIds?: Set<string>;
  /**
   * Legacy whole-document mode: keep local items the snapshot has not caught up
   * with, and let the local recycle bin hide an item the snapshot still lists as
   * active. Item documents do not need this — the diff writes each item — and it
   * would resurrect anything another member permanently deleted.
   */
  retainUnknownLocals?: boolean;
};

/**
 * Fold shared storage, this member's private document, and pending local state
 * into the collections the app renders.
 */
export function combineCollections(
  shared: Collections,
  privateSide: Collections,
  local: Collections,
  options: CombineOptions = {},
): Collections {
  const localPriorityIds = options.localPriorityIds ?? new Set<string>();
  const result = emptyCollections();

  for (const field of COLLECTION_FIELDS) {
    const active = new Map<string, AnyItem>();
    const trashed = new Map<string, AnyItem>();

    const place = (map: Map<string, AnyItem>, items: readonly AnyItem[]) => {
      for (const item of items) map.set(item.id, item);
    };

    // Remote truth first: shared storage, then this member's private items. An
    // item on its way from one to the other is briefly in both; the newer copy
    // counts, or the change of sharing would be undone.
    place(active, shared[field] as readonly AnyItem[]);
    place(trashed, shared.trash[field] as readonly AnyItem[]);
    const placePrivate = (map: Map<string, AnyItem>, items: readonly AnyItem[]) => {
      for (const item of items) {
        const sharedCopy = active.get(item.id) ?? trashed.get(item.id);
        if (sharedCopy && (item.updatedAt ?? "") <= (sharedCopy.updatedAt ?? "")) continue;
        active.delete(item.id);
        trashed.delete(item.id);
        map.set(item.id, item);
      }
    };
    placePrivate(active, privateSide[field] as readonly AnyItem[]);
    placePrivate(trashed, privateSide.trash[field] as readonly AnyItem[]);

    if (options.retainUnknownLocals) {
      for (const item of local[field] as readonly AnyItem[]) {
        if (!active.has(item.id) && !trashed.has(item.id)) active.set(item.id, item);
      }
      for (const item of local.trash[field] as readonly AnyItem[]) {
        trashed.set(item.id, item);
        active.delete(item.id);
      }
    }

    // Pending writes: whatever the local state says about these ids is newer.
    if (localPriorityIds.size > 0) {
      const localActive = new Map(
        (local[field] as readonly AnyItem[]).map((item) => [item.id, item]),
      );
      const localTrashed = new Map(
        (local.trash[field] as readonly AnyItem[]).map((item) => [item.id, item]),
      );

      for (const id of localPriorityIds) {
        const pendingActive = localActive.get(id);
        const pendingTrashed = localTrashed.get(id);
        if (!pendingActive && !pendingTrashed) {
          // Pending permanent deletion: stay gone even if storage still lists it.
          if (active.has(id) || trashed.has(id)) {
            active.delete(id);
            trashed.delete(id);
          }
          continue;
        }

        const stored = active.get(id) ?? trashed.get(id);
        active.delete(id);
        trashed.delete(id);
        if (pendingTrashed) trashed.set(id, withStoredUpdates(pendingTrashed, stored));
        else if (pendingActive) active.set(id, withStoredUpdates(pendingActive, stored));
      }
    }

    // An item cannot be both live and in the bin.
    for (const id of trashed.keys()) active.delete(id);

    assign(result, field, [...active.values()]);
    assign(result.trash, field, [...trashed.values()]);
  }

  return result;
}

function assign(
  target: Record<CollectionField, unknown>,
  field: CollectionField,
  items: AnyItem[],
) {
  target[field] = items;
}

/**
 * Same rule as `combineCollections`, for a flat list of documents: storage is
 * authoritative except for ids with a write in flight, where the local view wins
 * (so a just-answered request does not flicker back into the list).
 */
export function combineById<T extends { id: string }>(
  remote: readonly T[],
  local: readonly T[],
  pendingIds: Set<string>,
): T[] {
  const byId = new Map(remote.map((entry) => [entry.id, entry]));
  const localById = new Map(local.map((entry) => [entry.id, entry]));

  for (const id of pendingIds) {
    const mine = localById.get(id);
    if (mine) byId.set(id, mine);
    else byId.delete(id);
  }

  return [...byId.values()];
}
