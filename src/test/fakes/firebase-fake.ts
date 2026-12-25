/**
 * In-memory stand-ins for `firebase/auth` and `firebase/firestore`.
 *
 * The store (`src/lib/work-hub-store.tsx`) drives itself entirely from an auth
 * listener plus two Firestore snapshot listeners. Against the real SDK in jsdom
 * that means `onAuthStateChanged` fires `null`, the store takes its logout branch
 * and wipes state out from under the test. These fakes let a test say "this user
 * is signed in, this is what the workspace doc holds" and — importantly for the
 * public/private merge — decide the order snapshots arrive in.
 */

type DocData = Record<string, unknown>;
type SnapshotListener = (snapshot: FakeSnapshot) => void;

export type FakeSnapshot = {
  exists: () => boolean;
  data: () => DocData | undefined;
  id: string;
  metadata: { fromCache: boolean };
};

export type FakeRef = { __ref: true; path: string; filters?: FakeFilter[] };

type FakeFilter = { field: string; op: "==" | "array-contains"; value: unknown };

export type FakeQuerySnapshot = {
  docs: Array<{ id: string; data: () => DocData; exists: () => boolean }>;
  size: number;
  empty: boolean;
  metadata: { fromCache: boolean };
  forEach: (fn: (doc: { id: string; data: () => DocData }) => void) => void;
};

const docs = new Map<string, DocData>();
const listeners = new Map<string, Set<SnapshotListener>>();
const collectionListeners = new Map<string, Set<() => void>>();

const heldPaths = new Set<string>();
// Paths whose next writes are refused, as firestore.rules would.
const deniedPaths = new Set<string>();
// Paths whose writes land locally but are never confirmed, as when offline.
const unconfirmedPaths = new Set<string>();
// Held until a test says the connection is back.
const heldConfirmations = new Map<string, Promise<void>>();
const lastWrites = new Map<string, DocData>();
// Writes per path. A sync bug shows up as a write count that never settles,
// which is otherwise invisible until a test runs the heap out of memory.
const writeCounts = new Map<string, number>();
const pendingInitial = new Map<string, Set<SnapshotListener>>();
let autoIdCounter = 0;
let isLoadingFromCache = false;
// Without a connection: what this browser last saw, and its writes since. Others
// go on writing to `docs`.
let offline: { seen: Map<string, DocData>; queue: Array<() => void> } | null = null;

const visibleDocs = () => offline?.seen ?? docs;

// --- test control surface ---------------------------------------------------

export function resetFirestore() {
  docs.clear();
  listeners.clear();
  collectionListeners.clear();
  pendingInitial.clear();
  heldPaths.clear();
  deniedPaths.clear();
  unconfirmedPaths.clear();
  heldConfirmations.clear();
  lastWrites.clear();
  writeCounts.clear();
  autoIdCounter = 0;
  isLoadingFromCache = false;
  offline = null;
}

export function seedDoc(path: string, data: DocData) {
  docs.set(path, checked(data) as DocData);
}

export function readDoc(path: string) {
  return docs.get(path);
}

/**
 * A write by someone else: it lands and notifies listeners, but is not counted
 * as a write by the client under test.
 */
export function simulateRemoteWrite(path: string, data: DocData) {
  docs.set(path, checked(data) as DocData);
  notify(path);
}

/** Every document directly under a collection path, keyed by document id. */
export function listDocs(collectionPath: string) {
  const prefix = collectionPath + "/";
  const result = new Map<string, DocData>();
  for (const [path, data] of docs) {
    if (!path.startsWith(prefix)) continue;
    const rest = path.slice(prefix.length);
    if (rest.includes("/")) continue;
    result.set(rest, data);
  }
  return result;
}

const setOnLine = (isOnLine: boolean) =>
  Object.defineProperty(window.navigator, "onLine", { configurable: true, get: () => isOnLine });

/** Before rendering: the page is opened without a connection, and without Firestore data. */
export function startOffline() {
  setOnLine(false);
  offline = { seen: new Map(), queue: [] };
}

export function loseConnection() {
  setOnLine(false);
  window.dispatchEvent(new Event("offline"));
}

export function restoreConnection() {
  setOnLine(true);
  window.dispatchEvent(new Event("online"));
}

const notifyAll = () => {
  for (const path of listeners.keys()) notify(path, true);
  for (const set of collectionListeners.values()) set.forEach((listener) => listener());
};

export function getWriteCount(path: string) {
  return writeCounts.get(path) ?? 0;
}

/**
 * Hold back the *first* snapshot for these paths so a test can choose the
 * arrival order via `emitInitialSnapshot`. Every other path delivers normally,
 * and later writes always notify immediately — matching how Firestore echoes
 * local mutations.
 */
export function holdSnapshots(paths: string[]) {
  paths.forEach((path) => heldPaths.add(path));
}

export function emitInitialSnapshot(path: string) {
  heldPaths.delete(path);
  const waiting = pendingInitial.get(path);
  if (!waiting) return;
  pendingInitial.delete(path);
  waiting.forEach((listener) => listener(snapshotFor(path)));
}

/**
 * From now on first snapshots arrive before the page can redraw, as they do for
 * documents the browser still has from an earlier visit.
 */
export function loadFromCache() {
  isLoadingFromCache = true;
}

/** Refuse writes to these paths the way the security rules do. */
export function denyWrites(paths: string[]) {
  paths.forEach((path) => deniedPaths.add(path));
}

/** Writes to these paths are echoed at once, but never confirmed by the server. */
export function neverConfirmWrites(paths: string[]) {
  paths.forEach((path) => unconfirmedPaths.add(path));
}

/** Like `neverConfirmWrites`, until the returned function is called. */
export function holdConfirmations(paths: string[]) {
  let confirm = () => {};
  const confirmed = new Promise<void>((resolve) => (confirm = resolve));
  paths.forEach((path) => heldConfirmations.set(path, confirmed));
  return () => {
    paths.forEach((path) => heldConfirmations.delete(path));
    confirm();
  };
}

/** What the last `setDoc` to this path sent, before it was merged. */
export function getLastWrite(path: string) {
  return lastWrites.get(path);
}

/** Someone else deletes a document, and the client under test has not heard yet. */
export function removeQuietly(path: string) {
  docs.delete(path);
}

// --- firestore doubles -----------------------------------------------------

function snapshotFor(path: string): FakeSnapshot {
  const data = visibleDocs().get(path);
  return {
    exists: () => data !== undefined,
    data: () => data,
    metadata: { fromCache: offline !== null },
    id: path.split("/").pop() ?? path,
  };
}

/**
 * A sync loop (two listeners echoing each other, say) writes without ever
 * settling. Left alone it exhausts the heap and takes the worker down with it,
 * which reads as an infrastructure failure rather than the bug it is. Fail fast
 * with something a person can act on instead.
 */
const MAX_WRITES_PER_PATH = 200;

function assertAllowed(path: string) {
  if (deniedPaths.has(path)) {
    throw Object.assign(new Error("Missing or insufficient permissions."), {
      code: "permission-denied",
    });
  }
}

function recordWrite(path: string) {
  const next = (writeCounts.get(path) ?? 0) + 1;
  writeCounts.set(path, next);
  if (next > MAX_WRITES_PER_PATH) {
    throw new Error(
      `Runaway sync: ${next} writes to ${path} in one test. The store is likely ` +
        "dispatching remote state that differs from local state on every echo.",
    );
  }
}

/** Firestore paths alternate collection/document, so odd depth is a collection. */
function isCollectionPath(path: string) {
  return path.split("/").length % 2 === 1;
}

function parentCollectionOf(path: string) {
  const parts = path.split("/");
  parts.pop();
  return parts.join("/");
}

function matches(data: DocData, filters: FakeFilter[]) {
  return filters.every(({ field, op, value }) =>
    op === "=="
      ? data[field] === value
      : Array.isArray(data[field]) && (data[field] as unknown[]).includes(value),
  );
}

function querySnapshotFor(path: string, filters: FakeFilter[] = []): FakeQuerySnapshot {
  const prefix = `${path}/`;
  const docs = [...visibleDocs()]
    .filter(([docPath]) => docPath.startsWith(prefix) && !docPath.slice(prefix.length).includes("/"))
    .filter(([, data]) => matches(data, filters))
    .map(([docPath, data]) => ({
      id: docPath.slice(prefix.length),
      data: () => data,
      exists: () => true,
    }));

  return {
    docs,
    size: docs.length,
    empty: docs.length === 0,
    metadata: { fromCache: offline !== null },
    forEach: (fn) => docs.forEach(fn),
  };
}

function notify(path: string, isFromHere = false) {
  // Without a connection only this browser's own writes are heard of.
  if (offline && !isFromHere) return;
  listeners.get(path)?.forEach((listener) => listener(snapshotFor(path)));

  // A document write is also a change to the collection holding it.
  collectionListeners.get(parentCollectionOf(path))?.forEach((listener) => listener());
}

/**
 * The real SDK throws on `undefined` field values unless the app opts into
 * `ignoreUndefinedProperties` (this one does not), and a rejected write takes the
 * whole sync with it. Fakes that quietly dropped undefined hid exactly that bug,
 * so reject it here too — same message shape as the SDK.
 */
function assertNoUndefined(value: unknown, path: string): void {
  if (value === undefined) {
    throw new Error(
      `Function setDoc() called with invalid data. Unsupported field value: undefined (found in field ${path})`,
    );
  }
  if (Array.isArray(value)) {
    value.forEach((item, index) => assertNoUndefined(item, `${path}[${index}]`));
    return;
  }
  if (value && typeof value === "object" && !(value instanceof Date)) {
    for (const [key, item] of Object.entries(value)) {
      assertNoUndefined(item, path ? `${path}.${key}` : key);
    }
  }
}

function checked<T>(value: T): T {
  assertNoUndefined(value, "");
  return value;
}

const ARRAY_UNION = "__arrayUnion";
const ARRAY_REMOVE = "__arrayRemove";
const DELETE_FIELD = "__deleteField";

type Sentinel = { [ARRAY_UNION]?: unknown[]; [ARRAY_REMOVE]?: unknown[]; [DELETE_FIELD]?: true };

/** Applies field sentinels, and dotted paths such as `members.user-1`. */
function applyPatch(current: DocData, patch: DocData): DocData {
  const next: DocData = { ...current };
  for (const [key, value] of Object.entries(patch)) {
    const dot = key.indexOf(".");
    if (dot > 0) {
      const parent = key.slice(0, dot);
      next[parent] = applyPatch((next[parent] as DocData) ?? {}, { [key.slice(dot + 1)]: value });
      continue;
    }

    const sentinel = (value && typeof value === "object" ? value : {}) as Sentinel;
    const existing = Array.isArray(next[key]) ? (next[key] as unknown[]) : [];
    if (sentinel[ARRAY_UNION]) {
      next[key] = [...existing, ...sentinel[ARRAY_UNION].filter((item) => !existing.includes(item))];
    } else if (sentinel[ARRAY_REMOVE]) {
      next[key] = existing.filter((item) => !sentinel[ARRAY_REMOVE]!.includes(item));
    } else if (sentinel[DELETE_FIELD]) {
      delete next[key];
    } else {
      next[key] = checked(value);
    }
  }
  return next;
}

/** `merge: true` also merges inside maps, down to the fields given. */
function mergeDeep(current: DocData, patch: DocData): DocData {
  const next: DocData = { ...current };
  for (const [key, value] of Object.entries(patch)) {
    const isMap =
      value !== null &&
      typeof value === "object" &&
      Object.getPrototypeOf(value) === Object.prototype &&
      Object.keys(value).length > 0 &&
      ![ARRAY_UNION, ARRAY_REMOVE, DELETE_FIELD].some((sentinel) => sentinel in value);
    // Field names in a map are taken literally, so a dot is not a path here.
    const merged = isMap
      ? mergeDeep((next[key] as DocData) ?? {}, value as DocData)
      : applyPatch({ value: next[key] }, { value }).value;
    if (merged === undefined) delete next[key];
    else next[key] = merged;
  }
  return next;
}

type FakeWrite = { path: string; next: () => DocData | undefined };

/** All or nothing, like a batch: nothing is stored if any write is refused. */
function commitWrites(writes: FakeWrite[]): Promise<void> {
  if (offline) {
    const { seen, queue } = offline;
    // Shown at once, and sent as it is when the connection is back.
    for (const { path, next } of writes) {
      const data = next();
      if (data === undefined) seen.delete(path);
      else seen.set(path, data);
    }
    writes.forEach(({ path }) => notify(path, true));
    return new Promise((resolve, reject) => {
      queue.push(() => {
        try {
          resolve(commitWrites(writes));
        } catch (error) {
          reject(error);
        }
      });
    });
  }
  writes.forEach(({ path }) => assertAllowed(path));
  const results = writes.map(({ path, next }) => ({ path, data: next() }));
  for (const { path, data } of results) {
    if (data === undefined) docs.delete(path);
    else docs.set(path, data);
    if (data !== undefined) recordWrite(path);
  }
  results.forEach(({ path }) => notify(path));
  const isConfirmed = !writes.some(({ path }) => unconfirmedPaths.has(path));
  if (!isConfirmed) return new Promise(() => {});
  return Promise.all(writes.map(({ path }) => heldConfirmations.get(path))).then(() => {});
}

const setWrite = (ref: FakeRef, data: DocData, options?: { merge?: boolean }): FakeWrite => ({
  path: ref.path,
  next: () => (options?.merge ? mergeDeep(visibleDocs().get(ref.path) ?? {}, data) : (checked(data) as DocData)),
});

const updateWrite = (ref: FakeRef, patch: DocData): FakeWrite => ({
  path: ref.path,
  next: () => {
    const current = visibleDocs().get(ref.path);
    if (!current) throw new Error(`No document to update: ${ref.path}`);
    return applyPatch(current, patch);
  },
});

const deleteWrite = (ref: FakeRef): FakeWrite => ({ path: ref.path, next: () => undefined });

export function createFirestoreMock() {
  return {
    initializeFirestore: () => ({ __db: true }),
    getFirestore: () => ({ __db: true }),

    doc: (_db: unknown, ...segments: string[]): FakeRef => ({
      __ref: true,
      path: segments.join("/"),
    }),

    collection: (_db: unknown, ...segments: string[]): FakeRef => ({
      __ref: true,
      path: segments.join("/"),
    }),

    getDoc: async (ref: FakeRef) => {
      if (offline) {
        throw Object.assign(new Error("Failed to get document because the client is offline."), {
          code: "unavailable",
        });
      }
      return snapshotFor(ref.path);
    },

    disableNetwork: async () => {
      offline ??= { seen: new Map(docs), queue: [] };
      notifyAll();
    },
    enableNetwork: async () => {
      const queue = offline?.queue;
      offline = null;
      if (!queue) return;
      queue.forEach((send) => send());
      notifyAll();
    },

    getDocs: async (ref: FakeRef) => querySnapshotFor(ref.path, ref.filters),

    query: (ref: FakeRef, ...filters: Array<FakeFilter | null>): FakeRef => ({
      ...ref,
      filters: filters.filter((filter): filter is FakeFilter => filter !== null),
    }),
    where: (field: string, op: FakeFilter["op"], value: unknown): FakeFilter => ({ field, op, value }),
    // Ordering and limits do not matter to any test yet.
    orderBy: () => null,
    limit: () => null,

    setDoc: async (ref: FakeRef, data: DocData, options?: { merge?: boolean }) => {
      lastWrites.set(ref.path, data);
      return commitWrites([setWrite(ref, data, options)]);
    },
    updateDoc: async (ref: FakeRef, patch: DocData) => commitWrites([updateWrite(ref, patch)]),
    deleteDoc: async (ref: FakeRef) => commitWrites([deleteWrite(ref)]),

    runTransaction: async (
      _db: unknown,
      run: (transaction: {
        get: (ref: FakeRef) => Promise<FakeSnapshot>;
        set: (ref: FakeRef, data: DocData, options?: { merge?: boolean }) => void;
        delete: (ref: FakeRef) => void;
      }) => Promise<unknown>,
    ) => {
      if (offline) throw Object.assign(new Error("The client is offline."), { code: "unavailable" });
      const writes: FakeWrite[] = [];
      await run({
        get: async (ref) => snapshotFor(ref.path),
        set: (ref, data, options) => void writes.push(setWrite(ref, data, options)),
        delete: (ref) => void writes.push(deleteWrite(ref)),
      });
      return commitWrites(writes);
    },

    writeBatch: () => {
      const writes: FakeWrite[] = [];
      return {
        set: (ref: FakeRef, data: DocData, options?: { merge?: boolean }) =>
          void writes.push(setWrite(ref, data, options)),
        update: (ref: FakeRef, patch: DocData) => void writes.push(updateWrite(ref, patch)),
        delete: (ref: FakeRef) => void writes.push(deleteWrite(ref)),
        commit: async () => commitWrites(writes),
      };
    },

    addDoc: async (ref: FakeRef, data: DocData) => {
      const path = `${ref.path}/auto-${++autoIdCounter}`;
      if (offline) return new Promise(() => {});
      docs.set(path, checked(data) as DocData);
      notify(path);
      return { __ref: true, path } as FakeRef;
    },

    arrayUnion: (...items: unknown[]) => ({ [ARRAY_UNION]: items }),
    arrayRemove: (...items: unknown[]) => ({ [ARRAY_REMOVE]: items }),
    deleteField: () => ({ [DELETE_FIELD]: true }),

    // The store also passes an error callback; these fakes never error, so it is
    // accepted positionally and ignored.
    onSnapshot: (
      ref: FakeRef,
      optionsOrNext: SnapshotListener | { includeMetadataChanges?: boolean },
      nextAfterOptions?: SnapshotListener,
    ) => {
      const next =
        typeof optionsOrNext === "function" ? optionsOrNext : (nextAfterOptions as SnapshotListener);
      const withMetadata = typeof optionsOrNext === "object" && optionsOrNext.includeMetadataChanges;
      if (isCollectionPath(ref.path)) {
        const deliver = next as unknown as (snapshot: FakeQuerySnapshot) => void;
        // Like the real SDK, say nothing when a change leaves this query's
        // results as they were.
        let delivered: Map<string, DocData> | null = null;
        let wasFromCache: boolean | null = null;
        const collectionNext = () => {
          const snapshot = querySnapshotFor(ref.path, ref.filters);
          const results = new Map(snapshot.docs.map((doc) => [doc.id, doc.data()]));
          const isSame =
            delivered?.size === results.size &&
            [...results].every(([id, data]) => delivered?.get(id) === data);
          const { fromCache } = snapshot.metadata;
          if (isSame && (!withMetadata || fromCache === wasFromCache)) return;
          wasFromCache = fromCache;
          delivered = results;
          deliver(snapshot);
        };
        const set = collectionListeners.get(ref.path) ?? new Set<() => void>();
        set.add(collectionNext);
        collectionListeners.set(ref.path, set);

        const first = () => {
          if (collectionListeners.get(ref.path)?.has(collectionNext)) collectionNext();
        };
        if (isLoadingFromCache) first();
        else queueMicrotask(first);

        return () => {
          collectionListeners.get(ref.path)?.delete(collectionNext);
        };
      }

      const set = listeners.get(ref.path) ?? new Set<SnapshotListener>();
      set.add(next);
      listeners.set(ref.path, set);

      if (heldPaths.has(ref.path)) {
        const waiting = pendingInitial.get(ref.path) ?? new Set<SnapshotListener>();
        waiting.add(next);
        pendingInitial.set(ref.path, waiting);
      } else {
        const first = () => {
          if (listeners.get(ref.path)?.has(next)) next(snapshotFor(ref.path));
        };
        if (isLoadingFromCache) first();
        else queueMicrotask(first);
      }

      return () => {
        listeners.get(ref.path)?.delete(next);
        pendingInitial.get(ref.path)?.delete(next);
      };
    },
  };
}

// --- auth doubles ----------------------------------------------------------

export type FakeUser = {
  uid: string;
  email: string | null;
  displayName: string | null;
  photoURL: string | null;
};

let currentUser: FakeUser | null = null;
const authListeners = new Set<(user: FakeUser | null) => void>();

let signInFailure: { code: string; message: string } | null = null;

/** Makes the sign-in window fail, as when Google cannot be reached. */
export function failSignIn(code: string) {
  signInFailure = { code, message: `Firebase: Error (${code}).` };
}

export function resetAuth() {
  currentUser = null;
  signInFailure = null;
  authListeners.clear();
}

/** Set before rendering so the store's first auth callback sees a signed-in user. */
export function setFakeUser(user: FakeUser | null) {
  currentUser = user;
  authListeners.forEach((listener) => listener(user));
}

export const fakeAuth = {
  get currentUser() {
    return currentUser;
  },
};

export function createAuthMock() {
  return {
    getAuth: () => fakeAuth,
    GoogleAuthProvider: class {
      setCustomParameters() {}
    },
    onAuthStateChanged: (
      _auth: unknown,
      callback: (user: FakeUser | null) => void,
    ) => {
      authListeners.add(callback);
      queueMicrotask(() => {
        if (authListeners.has(callback)) callback(currentUser);
      });
      return () => authListeners.delete(callback);
    },
    getRedirectResult: async () => null,
    signInWithPopup: async () => {
      if (signInFailure) throw signInFailure;
      return { user: currentUser };
    },
    signInWithRedirect: async () => undefined,
    signOut: async () => {
      setFakeUser(null);
    },
  };
}
