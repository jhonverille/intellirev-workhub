import type { WorkspaceData } from "@/lib/types";

/**
 * Single definition of who may see a private workspace item.
 *
 * This is an access-control rule, so it must not be restated per page — one
 * page filtering slightly differently is a data leak. Firestore keeps private
 * items in a per-user doc; this guards the items that still travel through
 * shared state (trash, optimistic retention, assignment flows).
 */
export type VisibilityScoped = {
  visibility?: "public" | "private";
  ownerId?: string;
  assigneeIds?: string[];
};

export function canView(
  item: VisibilityScoped,
  userId: string | null | undefined,
): boolean {
  if (item.visibility !== "private") {
    return true;
  }

  if (!userId) {
    return false;
  }

  return item.ownerId === userId || (item.assigneeIds?.includes(userId) ?? false);
}

export function filterViewable<T extends VisibilityScoped>(
  items: T[],
  userId: string | null | undefined,
): T[] {
  return items.filter((item) => canView(item, userId));
}

/**
 * The stricter rule: only what this member owns or has been assigned, whether or
 * not it is private. Some screens use this ("my work") and others use canView
 * ("everything I am allowed to see"), which is a product decision rather than an
 * access-control one — both are named here so the difference is deliberate and
 * changing it is a one-line edit instead of a hunt through pages.
 */
export function isMineOrAssigned(
  item: VisibilityScoped,
  userId: string | null | undefined,
): boolean {
  if (!userId) {
    return false;
  }

  return item.ownerId === userId || (item.assigneeIds?.includes(userId) ?? false);
}

export function filterMineOrAssigned<T extends VisibilityScoped>(
  items: T[],
  userId: string | null | undefined,
): T[] {
  return items.filter((item) => isMineOrAssigned(item, userId));
}

/**
 * What "Empty trash" may delete. The bin is shared, so clearing it must not
 * destroy anything belonging to another member, whether or not it is visible.
 */
export function canEmptyFromTrash(
  item: VisibilityScoped,
  userId: string | null | undefined,
): boolean {
  // An ownerless private item is visible to nobody, so never clear it unseen.
  return item.ownerId ? item.ownerId === userId : item.visibility !== "private";
}

/**
 * Who may edit, bin, restore or permanently delete an item: its owner, or for
 * items that are not private, also the workspace owner, so work left behind by
 * someone who has gone is not stuck. An item with no owner (from older versions)
 * can be managed by anyone. firestore.rules enforce the same (managesItem).
 */
export function canManage(
  item: VisibilityScoped,
  userId: string | null | undefined,
  isWorkspaceOwner = false,
): boolean {
  if (!userId) return false;
  if (item.ownerId === userId) return true;
  return item.visibility !== "private" && (isWorkspaceOwner || !item.ownerId);
}

/** Who may move an item along and comment on it: also the people assigned to it. */
export function canContribute(
  item: VisibilityScoped,
  userId: string | null | undefined,
  isWorkspaceOwner = false,
): boolean {
  return canManage(item, userId, isWorkspaceOwner) || isMineOrAssigned(item, userId);
}

/** The workspace without other people's private items. All screens get this. */
export function viewableWorkspace(
  data: WorkspaceData,
  userId: string | null | undefined,
): WorkspaceData {
  const only = <T extends VisibilityScoped>(items: T[]) => filterViewable(items, userId);
  return {
    ...data,
    tasks: only(data.tasks),
    projects: only(data.projects),
    notes: only(data.notes),
    links: only(data.links),
    trash: {
      tasks: only(data.trash.tasks),
      projects: only(data.trash.projects),
      notes: only(data.trash.notes),
      links: only(data.trash.links),
    },
  };
}
