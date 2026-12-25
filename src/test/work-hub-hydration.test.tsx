import { useEffect } from "react";
import { act, screen, waitFor } from "@testing-library/react";
import { STORAGE_KEY } from "@/lib/default-data";
import { sampleWorkspaceData } from "@/test/sample-data";
import type { Task, WorkspaceData } from "@/lib/types";
import { useWorkHub } from "@/lib/work-hub-store";
import {
  emitInitialSnapshot,
  getWriteCount,
  holdSnapshots,
  listDocs,
  loadFromCache,
  readDoc,
  seedDoc,
  simulateRemoteWrite,
} from "@/test/fakes/firebase-fake";
import {
  itemsCollectionPath,
  privateWorkspaceDocPath,
  readPrivateData,
  seedPrivateData,
  readItem,
  renderWithProvider,
  signInWithWorkspace,
  testUser,
  TEST_WORKSPACE_ID,
  workspaceDocPath,
} from "@/test/test-utils";

/**
 * Nothing may be saved until the workspace, its items AND the member's private
 * document have all been read. Saving earlier deletes whatever had not loaded.
 */

const EPOCH = new Date(0).toISOString();
const OTHER_WORKSPACE_ID = "ws-2";

const emptyContent = {
  tasks: [],
  projects: [],
  notes: [],
  links: [],
  trash: { tasks: [], projects: [], notes: [], links: [] },
};

function makeTask(overrides: Partial<Task> & Pick<Task, "id" | "title">): Task {
  return {
    description: "",
    priority: "medium",
    status: "to do",
    dueDate: null,
    projectId: null,
    completed: false,
    assigneeIds: [],
    visibility: "public",
    ownerId: testUser.uid,
    createdAt: EPOCH,
    updatedAt: EPOCH,
    ...overrides,
  };
}

const publicTask = makeTask({ id: "public", title: "Public" });
const privateTask = makeTask({ id: "private", title: "Private", visibility: "private" });

let hub: ReturnType<typeof useWorkHub>;

function Probe() {
  const value = useWorkHub();
  useEffect(() => {
    hub = value;
  }, [value]);
  return (
    <p data-testid="titles">
      {value.initialized
        ? value.data.tasks
            .map((task) => task.title)
            .sort()
            .join(",")
        : "loading"}
    </p>
  );
}

/** Long enough for a wrongly permitted save to happen. */
async function settle() {
  await act(async () => {
    await new Promise((resolve) => setTimeout(resolve, 50));
  });
}

function seedLocalCache(overrides: Partial<WorkspaceData> = {}) {
  window.localStorage.setItem(
    STORAGE_KEY,
    JSON.stringify({
      ...sampleWorkspaceData,
      ...emptyContent,
      id: TEST_WORKSPACE_ID,
      ...overrides,
    }),
  );
}

function seedPrivateDoc(tasks: Task[]) {
  seedPrivateData({ tasks });
}

function privateTitles() {
  return readPrivateData().tasks
    .map((task) => task.title)
    .sort();
}

function addTask(title: string, visibility: "public" | "private") {
  act(() =>
    hub.createTask({
      title,
      description: "",
      priority: "medium",
      status: "to do",
      dueDate: null,
      projectId: null,
      assigneeIds: [],
      visibility,
    }),
  );
}

describe("saving waits for hydration", () => {
  it.each([
    ["a fresh browser", false],
    ["a cached workspace", true],
  ])("keeps private and shared items when the private document arrives last, from %s", async (_name, cached) => {
    if (cached) seedLocalCache({ tasks: [publicTask, privateTask] });
    signInWithWorkspace({ ...emptyContent, tasks: [publicTask] });
    seedPrivateDoc([privateTask]);
    holdSnapshots([privateWorkspaceDocPath()]);

    renderWithProvider(<Probe />);
    await settle();

    expect(getWriteCount(privateWorkspaceDocPath())).toBe(0);
    expect(readItem("public")).toBeDefined();

    await act(async () => emitInitialSnapshot(privateWorkspaceDocPath()));
    await settle();

    expect(screen.getByTestId("titles")).toHaveTextContent("Private,Public");
    expect(privateTitles()).toEqual(["Private"]);
    expect(readItem("public")).toMatchObject({ deleted: false });
  });

  it("keeps edits made while the private document is still loading", async () => {
    seedLocalCache({ tasks: [publicTask, privateTask] });
    signInWithWorkspace({ ...emptyContent, tasks: [publicTask] });
    seedPrivateDoc([privateTask]);
    holdSnapshots([privateWorkspaceDocPath()]);

    renderWithProvider(<Probe />);
    await settle();
    addTask("Early public", "public");
    addTask("Early private", "private");
    await settle();

    await act(async () => emitInitialSnapshot(privateWorkspaceDocPath()));
    await settle();

    expect(screen.getByTestId("titles")).toHaveTextContent(
      "Early private,Early public,Private,Public",
    );
    expect(privateTitles()).toEqual(["Early private", "Private"]);
    const sharedTitles = [...listDocs(itemsCollectionPath()).values()].map((item) => item.title);
    expect(sharedTitles.sort()).toEqual(["Early public", "Public"]);
  });

  it("does not bring back a private item that was removed on another device", async () => {
    seedLocalCache({ tasks: [privateTask] });
    signInWithWorkspace({ ...emptyContent, tasks: [publicTask] });
    seedPrivateDoc([]);

    renderWithProvider(<Probe />);
    await waitFor(() => expect(screen.getByTestId("titles")).toHaveTextContent("Public"));
    await settle();

    expect(screen.getByTestId("titles")).not.toHaveTextContent("Private");
    expect(privateTitles()).toEqual([]);
  });

  it("does not write one workspace's items into another while switching", async () => {
    signInWithWorkspace({ ...emptyContent, tasks: [publicTask] });
    renderWithProvider(<Probe />);
    await waitFor(() => expect(screen.getByTestId("titles")).toHaveTextContent("Public"));
    await settle();

    const otherDoc = workspaceDocPath(OTHER_WORKSPACE_ID);
    const otherItems = itemsCollectionPath(OTHER_WORKSPACE_ID);
    seedDoc(otherDoc, {
      schemaVersion: 2,
      id: OTHER_WORKSPACE_ID,
      name: "Other",
      ownerId: "user-2",
      members: { [testUser.uid]: { uid: testUser.uid, role: "member" } },
      assignmentRequests: [],
    });
    seedDoc(`${otherItems}/theirs`, {
      ...makeTask({ id: "theirs", title: "Theirs", ownerId: "user-2" }),
      kind: "task",
      deleted: false,
    });

    // The new workspace's items arrive before its document, and the member
    // edits what is still the old workspace on screen.
    holdSnapshots([otherDoc]);
    await act(async () =>
      simulateRemoteWrite(`users/${testUser.uid}`, {
        uid: testUser.uid,
        currentWorkspaceId: OTHER_WORKSPACE_ID,
        workspaceIds: [TEST_WORKSPACE_ID, OTHER_WORKSPACE_ID],
      }),
    );
    await settle();
    act(() => hub.toggleTaskCompletion("public"));
    await settle();
    expect([...listDocs(otherItems).keys()]).toEqual(["theirs"]);

    await act(async () => emitInitialSnapshot(otherDoc));
    await settle();

    expect(screen.getByTestId("titles")).toHaveTextContent("Theirs");
    expect([...listDocs(otherItems).keys()]).toEqual(["theirs"]);
    expect(readItem("public")).toMatchObject({ deleted: false });
  });

  it("does not carry items into a workspace in the old layout that loads at once", async () => {
    signInWithWorkspace({ ...emptyContent, tasks: [publicTask] });
    seedPrivateData({ tasks: [privateTask] });
    const oldDoc = workspaceDocPath(OTHER_WORKSPACE_ID);
    const oldPrivateDoc = `private_workspaces/${OTHER_WORKSPACE_ID}_${testUser.uid}`;
    seedDoc(oldDoc, {
      ...emptyContent,
      id: OTHER_WORKSPACE_ID,
      name: "Old",
      ownerId: "user-2",
      members: { [testUser.uid]: { uid: testUser.uid, role: "member" } },
      tasks: [makeTask({ id: "old", title: "Old" })],
    });
    renderWithProvider(<Probe />);
    await waitFor(() => expect(screen.getByTestId("titles")).toHaveTextContent("Private"));
    await settle();

    loadFromCache();
    await act(async () =>
      simulateRemoteWrite(`users/${testUser.uid}`, {
        uid: testUser.uid,
        currentWorkspaceId: OTHER_WORKSPACE_ID,
        workspaceIds: [TEST_WORKSPACE_ID, OTHER_WORKSPACE_ID],
      }),
    );
    await settle();
    expect(hub.data.tasks.map((task) => task.title)).toEqual(["Old"]);

    // This layout saves everything on screen with the next change.
    act(() => hub.toggleTaskCompletion("old"));
    await settle();
    expect((readDoc(oldDoc)?.tasks as Task[]).map((task) => [task.id, task.completed])).toEqual([
      ["old", true],
    ]);
    expect(JSON.stringify(readDoc(oldPrivateDoc) ?? {})).not.toContain("Private");
    expect(readItem("public")).toMatchObject({ deleted: false });
  });
});
