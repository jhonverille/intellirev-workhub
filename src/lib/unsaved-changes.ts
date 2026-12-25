/**
 * Changes the server has not confirmed, kept in the browser so that work done
 * offline survives closing the page. Each one has the version it started from:
 * without that there is no telling what was changed here from what somebody else
 * has changed since.
 */
import { UNSAVED_KEY } from "@/lib/default-data";
import type { StoredItem } from "@/lib/workspace-items";

export type UnsavedChange = {
  /** What was stored before the change; null if nothing was, missing if not known. */
  base?: StoredItem | null;
  /** The item as changed here; null if it was deleted for good. */
  mine: StoredItem | null;
};

/** Per `{workspaceId}_{uid}`, so that opening another workspace loses nothing. */
type Stored = Record<string, Record<string, UnsavedChange>>;

/** Older versions kept only the ids, of one workspace. */
type OlderFormat = { syncKey: string; ids: string[] };

function read(): Stored | OlderFormat {
  try {
    return JSON.parse(window.localStorage.getItem(UNSAVED_KEY) ?? "null") ?? {};
  } catch {
    return {};
  }
}

const isOlder = (stored: Stored | OlderFormat): stored is OlderFormat => Array.isArray(stored.ids);

/** `cached` is the browser's copy of this workspace, which the older format relied on. */
export function readUnsaved(
  syncKey: string,
  cached: Map<string, StoredItem> | null,
): Map<string, UnsavedChange> {
  const stored = read();
  if (!isOlder(stored)) return new Map(Object.entries(stored[syncKey] ?? {}));
  if (stored.syncKey !== syncKey || !cached) return new Map();
  return new Map(stored.ids.map((id) => [id, { mine: cached.get(id) ?? null }]));
}

/**
 * Stores or, for null, forgets these changes; all of the workspace's if null itself. Leaves all others alone, because
 * another tab may have put them there. Throws when the browser has no room.
 */
export function writeUnsaved(syncKey: string, changes: Map<string, UnsavedChange | null> | null) {
  if (changes?.size === 0) return;
  const stored = read();
  const all: Stored = isOlder(stored) ? {} : stored;
  const entries = new Map(Object.entries((changes && all[syncKey]) ?? {}));
  for (const [id, change] of changes ?? []) {
    if (change) entries.set(id, change);
    else entries.delete(id);
  }

  if (entries.size > 0) all[syncKey] = Object.fromEntries(entries);
  else delete all[syncKey];
  if (Object.keys(all).length > 0) window.localStorage.setItem(UNSAVED_KEY, JSON.stringify(all));
  else window.localStorage.removeItem(UNSAVED_KEY);
}
