import { useEffect } from "react";
import { act, cleanup, screen, waitFor } from "@testing-library/react";
import { STORAGE_KEY, UNSAVED_KEY } from "@/lib/default-data";
import type { ItemUpdate, Task } from "@/lib/types";
import { ITEMS_COLLECTION, PRIVATE_ITEMS_COLLECTION } from "@/lib/workspace-items";
import { useWorkHub } from "@/lib/work-hub-store";
import {
  getWriteCount,
  loseConnection,
  neverConfirmWrites,
  readDoc,
  removeQuietly,
  restoreConnection,
  seedDoc,
  simulateRemoteWrite,
  startOffline,
} from "@/test/fakes/firebase-fake";
import {
  emptyContent,
  itemDocPath,
  makeTask,
  privateWorkspaceDocPath,
  readItem,
  readPrivateData,
  renderWithProvider,
  settle,
  signInWithLegacyWorkspace,
  signInWithWorkspace,
  testUser,
  TEST_WORKSPACE_ID,
} from "@/test/test-utils";

/** Working without a connection, while others go on working with one. */

let hub: ReturnType<typeof useWorkHub>;

function Probe() {
  const value = useWorkHub();
  useEffect(() => {
    hub = value;
  }, [value]);
  return <p data-testid="titles">{value.data.tasks.map((task) => task.title).sort().join(",")}</p>;
}

const start = async () => {
  renderWithProvider(<Probe />);
  await waitFor(() => expect(hub.data.id).toBe(TEST_WORKSPACE_ID));
  await settle();
};
const goOffline = async () => {
  await act(async () => loseConnection());
  await settle();
};
const goOnline = async () => {
  await act(async () => restoreConnection());
  await settle();
};
/** Closes the page and opens it again, still without a connection. */
const reopenOffline = async () => {
  cleanup();
  startOffline();
  await start();
};

const task = makeTask({ id: "a", title: "First", description: "Text" });
const edit = async (id: string, changes: Partial<Task>) => {
  const current = hub.data.tasks.find((item) => item.id === id)!;
  act(() => hub.updateTask(id, { ...current, ...changes }));
  await settle();
};
/** Another member's change, later than any made here unless told otherwise. */
const later = "2999-01-01T00:00:00.000Z";
const byOthers = (changes: Record<string, unknown>, id = "a") => {
  simulateRemoteWrite(itemDocPath(id), { ...readItem(id), updatedAt: later, ...changes });
};
const comment = (id: string): ItemUpdate => ({
  id,
  authorId: id,
  authorName: id,
  authorPhotoURL: null,
  content: id,
  createdAt: new Date(0).toISOString(),
});
const titles = () => screen.getByTestId("titles").textContent;

describe("opening the app without a connection", () => {
  it("shows the last workspace, and does not take no answer for an empty one", async () => {
    const mine = makeTask({ id: "p", title: "Private", visibility: "private" });
    signInWithWorkspace({ ...emptyContent, tasks: [task] });
    seedDoc(privateWorkspaceDocPath(), { items: { p: { ...mine, kind: "task", deleted: false } } });
    await start();

    await reopenOffline();
    expect(titles()).toBe("First,Private");
    expect(hub.workspaceLoadError).toBeNull();
    expect(hub.syncNotice).toBeNull();

    await goOnline();
    expect(titles()).toBe("First,Private");
    expect(readPrivateData().tasks).toHaveLength(1);
  });

  it("says so when this browser has no workspace of this member", async () => {
    vi.spyOn(console, "error").mockImplementation(() => {});
    signInWithWorkspace({ ...emptyContent, tasks: [task] });
    window.localStorage.setItem(
      STORAGE_KEY,
      JSON.stringify({ ...emptyContent, id: "ws-9", members: { someone: {} }, tasks: [task] }),
    );
    startOffline();
    renderWithProvider(<Probe />);
    await waitFor(() => expect(hub.workspaceLoadError).toMatch(/offline/));
    expect(hub.currentWorkspaceId).toBeNull();
  });

  it("saves what was added, changed and deleted for good, once connected", async () => {
    const trashed = makeTask({ id: "t", title: "Trashed" });
    signInWithWorkspace({
      ...emptyContent,
      tasks: [task],
      trash: { ...emptyContent.trash, tasks: [trashed] },
    });
    await start();
    await reopenOffline();

    await edit("a", { title: "Changed offline" });
    act(() => hub.createTask({ ...makeTask({ id: "x", title: "Added offline" }) }));
    act(() => hub.permanentDeleteItem("tasks", "t"));
    await settle();
    expect(readItem("a")).toMatchObject({ title: "First" });

    // Closed once more before the connection returns.
    await reopenOffline();
    expect(titles()).toBe("Added offline,Changed offline");
    await goOnline();

    expect(titles()).toBe("Added offline,Changed offline");
    expect(readItem("a")).toMatchObject({ title: "Changed offline" });
    expect(readItem("t")).toBeUndefined();
    await waitFor(() => expect(window.localStorage.getItem(UNSAVED_KEY)).toBeNull());
  });

  it("also keeps changes in a workspace on the old layout", async () => {
    // Someone else's, so that this member's page does not move it to the new one.
    signInWithLegacyWorkspace({ ...emptyContent, tasks: [task] });
    const path = `workspaces/${TEST_WORKSPACE_ID}`;
    seedDoc(path, { ...readDoc(path), ownerId: "user-2" });
    await start();
    await reopenOffline();
    await edit("a", { title: "Changed offline" });
    await reopenOffline();
    expect(titles()).toBe("Changed offline");

    await goOnline();
    expect(titles()).toBe("Changed offline");
    expect(readDoc(path)!.tasks).toMatchObject([{ title: "Changed offline" }]);
    await waitFor(() => expect(window.localStorage.getItem(UNSAVED_KEY)).toBeNull());
  });
});

describe.each([
  ["on a page that stays open", false],
  ["on a page closed and opened again", true],
])("changing an item others change too, %s", (_name, isReopened) => {
  const workOffline = async (mine: () => Promise<void>, theirs: () => void) => {
    signInWithWorkspace({ ...emptyContent, tasks: [task] });
    await start();
    await goOffline();
    await mine();
    if (isReopened) await reopenOffline();
    theirs();
    await goOnline();
  };

  it("keeps both when they changed different parts", async () => {
    await workOffline(
      () => edit("a", { title: "Mine", updates: [comment("mine")] }),
      () => byOthers({ description: "Theirs", priority: "high", updates: [comment("theirs")] }),
    );
    const item = readItem("a")!;
    expect(item).toMatchObject({ title: "Mine", description: "Theirs", priority: "high" });
    expect(item.updates!.map(({ id }) => id).sort()).toEqual(["mine", "theirs"]);
    expect(hub.data.tasks[0]).toMatchObject({ title: "Mine", description: "Theirs" });
    expect(hub.syncNotice).toBeNull();
  });

  it("keeps a newer change to the same part, and says so", async () => {
    await workOffline(
      () => edit("a", { title: "Mine" }),
      () => byOthers({ title: "Theirs" }),
    );
    expect(readItem("a")).toMatchObject({ title: "Theirs" });
    expect(titles()).toBe("Theirs");
    expect(hub.syncNotice).toContain('"Theirs"');
  });

  it("replaces an older change to the same part", async () => {
    await workOffline(
      () => edit("a", { title: "Mine" }),
      () => byOthers({ title: "Theirs", updatedAt: "2001-01-01T00:00:00.000Z" }),
    );
    expect(readItem("a")).toMatchObject({ title: "Mine" });
    expect(hub.syncNotice).toBeNull();
  });

  it("does not bring back an item deleted for good", async () => {
    await workOffline(
      () => edit("a", { title: "Mine" }),
      () => removeQuietly(itemDocPath("a")),
    );
    expect(readItem("a")).toBeUndefined();
    expect(titles()).toBe("");
    expect(hub.syncNotice).toContain('"Mine"');
  });

  it("does not make public again what its owner made private", async () => {
    await workOffline(
      () => edit("a", { title: "Mine" }),
      () => {
        removeQuietly(itemDocPath("a"));
        seedDoc(`workspaces/${TEST_WORKSPACE_ID}/${PRIVATE_ITEMS_COLLECTION}/a`, {
          ...task,
          kind: "task",
          deleted: false,
          ownerId: "user-2",
          visibility: "private",
          assigneeIds: ["user-3"],
        });
      },
    );
    expect(readItem("a")).toMatchObject({ visibility: "private", title: "First" });
    expect(titles()).toBe("");
  });

  it("is still saved when nobody else changed it", async () => {
    await workOffline(() => edit("a", { title: "Mine" }), () => {});
    expect(readItem("a")).toMatchObject({ title: "Mine", description: "Text" });
    // Once: not again for every listener that catches up.
    expect(getWriteCount(`workspaces/${TEST_WORKSPACE_ID}/${ITEMS_COLLECTION}/a`)).toBe(1);
  });
});

it("undoing a change before the connection is back leaves nothing to save", async () => {
  signInWithWorkspace({ ...emptyContent, tasks: [task] });
  await start();
  await goOffline();
  await edit("a", { title: "Mine" });
  await edit("a", { title: "First" });
  byOthers({ title: "Theirs" });
  await goOnline();
  expect(readItem("a")).toMatchObject({ title: "Theirs" });
  expect(hub.syncNotice).toBeNull();
});

it("keeps offline changes to one workspace while another is open", async () => {
  signInWithWorkspace({ ...emptyContent, tasks: [task] });
  await start();
  await goOffline();
  await edit("a", { title: "Mine" });

  // Meanwhile the member opened another workspace on another device.
  const profile = { uid: testUser.uid, workspaceIds: [TEST_WORKSPACE_ID, "ws-2"] };
  seedDoc("workspaces/ws-2", {
    schemaVersion: 2,
    id: "ws-2",
    ownerId: testUser.uid,
    members: { [testUser.uid]: { uid: testUser.uid, role: "owner" } },
  });
  seedDoc(`users/${testUser.uid}`, { ...profile, currentWorkspaceId: "ws-2" });
  await goOnline();
  await waitFor(() => expect(hub.data.id).toBe("ws-2"));

  await act(async () =>
    simulateRemoteWrite(`users/${testUser.uid}`, { ...profile, currentWorkspaceId: TEST_WORKSPACE_ID }),
  );
  await settle();
  expect(titles()).toBe("Mine");
  expect(readItem("a")).toMatchObject({ title: "Mine" });
});

it("does not undo someone else's change to an item that is being saved", async () => {
  signInWithWorkspace({ ...emptyContent, tasks: [task] });
  await start();
  neverConfirmWrites([itemDocPath("a")]);
  await edit("a", { title: "Mine" });
  await act(async () => byOthers({ priority: "high" }));
  await settle();
  expect(readItem("a")).toMatchObject({ title: "Mine", priority: "high" });
  expect(hub.data.tasks[0]).toMatchObject({ title: "Mine", priority: "high" });
});
