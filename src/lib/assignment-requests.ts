/**
 * Accepting a request for an item this member cannot read yet.
 *
 * An unshared private item lives in its owner's private document, so the person
 * being invited cannot add themselves to it. Accepting instead leaves an
 * "acceptance" next to the request, and the owner's client, the only one able to
 * write the item, assigns them and clears both documents.
 *
 * Security: any member can write an acceptance, so one counts only while the
 * request it answers still exists. firestore.rules guarantee that a request's
 * `fromId` is its real author and that requests are never edited, so an owner
 * only ever shares an item they offered, with the person they offered it to.
 */
import type { AssignmentRequest, WorkspaceData } from "@/lib/types";

/** Requests for this member that they have neither accepted nor declined. */
export function requestsToAnswer(requests: readonly AssignmentRequest[], userId?: string) {
  const answered = new Set(
    requests.filter((r) => r.replyTo && r.fromId === userId).map((r) => r.replyTo),
  );
  return requests.filter(
    (r) => r.toId === userId && r.status === "pending" && !answered.has(r.id),
  );
}

/** Requests this member accepted that the item's owner has not processed yet. */
export function acceptancesInProgress(requests: readonly AssignmentRequest[], userId?: string) {
  return requests.filter((r) => r.replyTo && r.fromId === userId);
}

export function makeAcceptance(
  request: AssignmentRequest,
  from: { id: string; name: string },
): AssignmentRequest {
  return {
    // Derived, so accepting twice cannot leave two acceptances.
    id: `${request.id}-accepted`,
    replyTo: request.id,
    itemId: request.itemId,
    itemType: request.itemType,
    itemName: request.itemName,
    fromId: from.id,
    fromName: from.name,
    toId: request.fromId,
    status: "accepted",
    timestamp: new Date().toISOString(),
  };
}

export type AcceptanceStep =
  | { type: "assign"; itemType: "project" | "task"; itemId: string; userId: string }
  | { type: "clear"; requestIds: string[] };

/**
 * What the owner's client should do about the acceptances addressed to it.
 * Assigning comes first and clearing on a later pass, once the assignment is in
 * local state and its write is queued, so an interruption cannot lose both.
 */
export function nextAcceptanceSteps(
  data: Pick<WorkspaceData, "tasks" | "projects" | "assignmentRequests">,
  userId: string,
): AcceptanceStep[] {
  const requests = data.assignmentRequests ?? [];
  const steps: AcceptanceStep[] = [];

  for (const acceptance of requests) {
    if (!acceptance.replyTo || acceptance.toId !== userId) continue;

    const request = requests.find(
      (r) =>
        r.id === acceptance.replyTo &&
        r.status === "pending" &&
        r.fromId === userId &&
        r.toId === acceptance.fromId,
    );
    // Withdrawn, already handled, or never sent by this member.
    if (!request) {
      steps.push({ type: "clear", requestIds: [acceptance.id] });
      continue;
    }

    // Always the item named by the request; the acceptance is not trusted.
    const items = request.itemType === "task" ? data.tasks : data.projects;
    const item = items.find((i) => i.id === request.itemId);
    if (item && item.ownerId === userId && !item.assigneeIds.includes(request.toId)) {
      steps.push({
        type: "assign",
        itemType: request.itemType,
        itemId: item.id,
        userId: request.toId,
      });
    } else {
      steps.push({ type: "clear", requestIds: [request.id, acceptance.id] });
    }
  }

  return steps;
}
