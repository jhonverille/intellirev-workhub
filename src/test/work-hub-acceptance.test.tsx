import { useEffect } from "react";
import { act, render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { vi } from "vitest";
import DashboardPage from "@/app/(workspace)/dashboard/page";
import { makeAcceptance, nextAcceptanceSteps, requestsToAnswer } from "@/lib/assignment-requests";
import { defaultWorkspaceData } from "@/lib/default-data";
import type { AssignmentRequest, Project, Task, WorkspaceData } from "@/lib/types";
import { WorkHubProvider, useWorkHub } from "@/lib/work-hub-store";
import { listDocs, readDoc, seedDoc, setFakeUser, type FakeUser } from "@/test/fakes/firebase-fake";
import {
  privateWorkspaceDocPath,
  readItem,
  readStoredItems,
  requestDocPath,
  requestsCollectionPath,
  signInWithWorkspace,
  testUser,
  TEST_WORKSPACE_ID,
  workspaceDocPath,
} from "@/test/test-utils";

// Unrelated to requests, and it runs queries the Firestore fake does not support.
vi.mock("@/components/workspace/activity-feed", () => ({ ActivityFeed: () => null }));

/**
 * Accepting a request for a private item, seen from both sides. The invited
 * member cannot read the item, so its owner's client has to finish the job.
 */

const owner = testUser;
const sam: FakeUser = {
  uid: "user-2",
  email: "sam@example.com",
  displayName: "Sam",
  photoURL: null,
};
const EPOCH = new Date(0).toISOString();

const emptyContent = {
  tasks: [],
  projects: [],
  notes: [],
  links: [],
  trash: { tasks: [], projects: [], notes: [], links: [] },
};

const privateTask: Task = {
  id: "secret",
  title: "Secret plan",
  description: "",
  priority: "medium",
  status: "to do",
  dueDate: null,
  projectId: null,
  completed: false,
  assigneeIds: [],
  visibility: "private",
  ownerId: owner.uid,
  createdAt: EPOCH,
  updatedAt: EPOCH,
};

const privateProject: Project = {
  id: "secret",
  name: "Secret plan",
  description: "",
  status: "active",
  deadline: null,
  assigneeIds: [],
  visibility: "private",
  ownerId: owner.uid,
  createdAt: EPOCH,
  updatedAt: EPOCH,
};

function makeRequest(overrides: Partial<AssignmentRequest> = {}): AssignmentRequest {
  return {
    id: "req",
    itemId: "secret",
    itemType: "task",
    itemName: "Secret plan",
    fromId: owner.uid,
    fromName: "Jordan Lee",
    toId: sam.uid,
    status: "pending",
    timestamp: EPOCH,
    ...overrides,
  };
}

const samAccepts = (request: AssignmentRequest) =>
  makeAcceptance(request, { id: sam.uid, name: "Sam" });

let hub: ReturnType<typeof useWorkHub>;

function Probe() {
  const value = useWorkHub();
  useEffect(() => {
    hub = value;
  }, [value]);
  return null;
}

async function settle() {
  await act(async () => {
    await new Promise((resolve) => setTimeout(resolve, 50));
  });
}

/** Opens the app as one member, on their own browser, until `during` is done. */
async function asMember(user: FakeUser, during: () => void | Promise<void> = () => {}) {
  window.localStorage.clear();
  setFakeUser(user);
  const view = render(
    <WorkHubProvider>
      <Probe />
      <DashboardPage />
    </WorkHubProvider>,
  );
  await waitFor(() => expect(hub.data.id).toBe(TEST_WORKSPACE_ID));
  await settle();
  await during();
  await settle();
  view.unmount();
}

function seedWorkspace(privateItems: Partial<WorkspaceData> = { tasks: [privateTask] }) {
  signInWithWorkspace(emptyContent, owner);
  const workspace = readDoc(workspaceDocPath()) as WorkspaceData;
  seedDoc(workspaceDocPath(), {
    ...workspace,
    members: {
      ...workspace.members,
      [sam.uid]: { ...sam, role: "member", joinedAt: EPOCH },
    },
  });
  seedDoc(`users/${sam.uid}`, {
    uid: sam.uid,
    email: sam.email,
    currentWorkspaceId: TEST_WORKSPACE_ID,
    workspaceIds: [TEST_WORKSPACE_ID],
  });
  seedDoc(privateWorkspaceDocPath(owner), {
    ...defaultWorkspaceData,
    ...emptyContent,
    ...privateItems,
  });
}

function seedRequest(request: AssignmentRequest) {
  seedDoc(requestDocPath(request.id), request as unknown as Record<string, unknown>);
}

const requestCount = () => listDocs(requestsCollectionPath()).size;

describe("accepting a request for a private item", () => {
  it.each([
    { itemType: "task" as const, items: { tasks: [privateTask] } },
    { itemType: "project" as const, items: { projects: [privateProject] } },
  ])("shares the $itemType once both members have opened the app", async ({ itemType, items }) => {
    seedWorkspace(items);

    await asMember(owner, () => {
      act(() => hub.requestAssignment("secret", itemType, "Secret plan", sam.uid));
    });
    expect(requestCount()).toBe(1);
    // Asking must not publish the item.
    expect(readStoredItems().size).toBe(0);

    await asMember(sam, async () => {
      await userEvent.setup().click(screen.getByRole("button", { name: "Accept" }));
      expect(screen.queryByRole("button", { name: "Accept" })).not.toBeInTheDocument();
      expect(screen.getByText(/once their owner next opens Work Hub/)).toBeInTheDocument();
    });
    expect(requestCount()).toBe(2);

    await asMember(owner);
    expect(readItem("secret")).toMatchObject({ ownerId: owner.uid, assigneeIds: [sam.uid] });
    expect(requestCount()).toBe(0);
    const mine = readDoc(privateWorkspaceDocPath(owner)) as WorkspaceData;
    expect([...mine.tasks, ...mine.projects]).toEqual([]);

    await asMember(sam, () => {
      const visible = [...hub.data.tasks, ...hub.data.projects].map((item) => item.id);
      expect(visible).toEqual(["secret"]);
      expect(screen.queryByText(/once their owner next opens/)).not.toBeInTheDocument();
    });
  });

  it("does not share an item its owner never offered", async () => {
    seedWorkspace();
    seedRequest(samAccepts(makeRequest()));

    await asMember(owner);

    expect(readStoredItems().size).toBe(0);
    expect(requestCount()).toBe(0);
    const mine = readDoc(privateWorkspaceDocPath(owner)) as WorkspaceData;
    expect(mine.tasks).toMatchObject([{ id: "secret", assigneeIds: [] }]);
  });

  it("clears the request if the item is gone by the time it is accepted", async () => {
    seedWorkspace({ tasks: [] });
    seedRequest(makeRequest());
    seedRequest(samAccepts(makeRequest()));

    await asMember(owner);

    expect(requestCount()).toBe(0);
    expect(readStoredItems().size).toBe(0);
  });
});

describe("nextAcceptanceSteps", () => {
  const data = { tasks: [privateTask, { ...privateTask, id: "other" }], projects: [] };
  const request = makeRequest();
  const acceptance = samAccepts(request);
  const clearOnly = [{ type: "clear", requestIds: [acceptance.id] }];

  it.each([
    ["was sent to someone else", makeRequest({ toId: "user-3" })],
    ["was sent by someone else", makeRequest({ fromId: "user-3" })],
  ])("ignores an acceptance of a request that %s", (_reason, original) => {
    expect(
      nextAcceptanceSteps({ ...data, assignmentRequests: [original, acceptance] }, owner.uid),
    ).toEqual(clearOnly);
  });

  it("assigns the item that was offered, not one named by the acceptance", () => {
    const swapped = { ...acceptance, itemId: "other" };
    expect(
      nextAcceptanceSteps({ ...data, assignmentRequests: [request, swapped] }, owner.uid),
    ).toEqual([{ type: "assign", itemType: "task", itemId: "secret", userId: sam.uid }]);
  });

  it("does not let one member's acceptance hide a request from another", () => {
    const mine = makeRequest({ toId: "user-3" });
    expect(requestsToAnswer([mine, acceptance], "user-3")).toEqual([mine]);
    expect(requestsToAnswer([request, acceptance], sam.uid)).toEqual([]);
  });
});
