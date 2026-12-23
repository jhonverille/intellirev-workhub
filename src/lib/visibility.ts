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
