import { useEffect } from "react";
import { act, screen, waitFor } from "@testing-library/react";
import { STORAGE_KEY, UNSAVED_KEY } from "@/lib/default-data";
import type { ItemUpdate, Task } from "@/lib/types";
import { useWorkHub } from "@/lib/work-hub-store";
import {
  denyWrites,
  listDocs,
  readDoc,
  seedDoc,
  simulateRemoteWrite,
} from "@/test/fakes/firebase-fake";
import { sampleWorkspaceData } from "@/test/sample-data";
import {
  emptyContent,
  itemDocPath,
  itemsCollectionPath,
  makeTask,
  privateItemsPath,
  privateWorkspaceDocPath,
  readPrivateData,
  readItem,
  renderWithProvider,
  seedUnsaved,
  settle,
  signInWithWorkspace,
  testUser,
  TEST_WORKSPACE_ID,
  workspaceDocPath,
} from "@/test/test-utils";

/** What reaches the server, and what the member is told when something does not. */

let hub: ReturnType<typeof useWorkHub>;

function Probe() {
  const value = useWorkHub();
  useEffect(() => {
    hub = value;
  }, [value]);
  return <p data-testid="titles">{value.data.tasks.map((task) => task.title).join(",")}</p>;
}

async function open(tasks: Task[]) {
  signInWithWorkspace({ ...emptyContent, tasks });
  renderWithProvider(<Probe />);
  await waitFor(() => expect(hub.data.id).toBe(TEST_WORKSPACE_ID));
  await settle();
}

function seedBrowserCopy(tasks: Task[]) {
  window.localStorage.setItem(
    STORAGE_KEY,
    JSON.stringify({ ...sampleWorkspaceData, ...emptyContent, id: TEST_WORKSPACE_ID, tasks }),
  );
}

const comment = (id: string, authorId: string): ItemUpdate => ({
  id,
  authorId,
  authorName: authorId,
  authorPhotoURL: null,
  content: id,
  createdAt: new Date(0).toISOString(),
});

const task = makeTask({ id: "a", title: "Stored" });

describe("a browser copy from an earlier visit", () => {
  it("does not undo what others changed, added or deleted since", async () => {
    seedBrowserCopy([
      makeTask({ id: "a", title: "Old title" }),
      makeTask({ id: "gone", title: "Deleted by someone else" }),
    ]);
    await open([task, makeTask({ id: "new", title: "Added by someone else" })]);

    expect(screen.getByTestId("titles")).toHaveTextContent("Stored,Added by someone else");
    expect(readItem("a")).toMatchObject({ title: "Stored" });
    expect(readItem("new")).toBeDefined();
    expect(readItem("gone")).toBeUndefined();
  });

  it("still sends a change that was never confirmed", async () => {
    seedBrowserCopy([makeTask({ id: "a", title: "Edited offline" })]);
    seedUnsaved(["a"]);
    await open([task]);

    expect(readItem("a")).toMatchObject({ title: "Edited offline" });
    expect(JSON.parse(window.localStorage.getItem(UNSAVED_KEY) ?? "{}").ids).toEqual([]);
  });

  it("is not used for unconfirmed changes from another workspace", async () => {
    seedBrowserCopy([makeTask({ id: "a", title: "Edited offline" })]);
    seedUnsaved(["a"], testUser, "ws-other");
    await open([task]);
    expect(readItem("a")).toMatchObject({ title: "Stored" });
  });
});

describe("a save the server refuses", () => {
  it("tells the member, and shows what is really stored", async () => {
    vi.spyOn(console, "error").mockImplementation(() => {});
    await open([task]);
    denyWrites([itemDocPath("a")]);

    act(() => hub.updateTask("a", { ...task, title: "Refused" }));
    await settle();

    expect(hub.saveError).toMatch(/permission/);
    expect(hub.isSyncing).toBe(false);
    expect(screen.getByTestId("titles")).toHaveTextContent("Stored");

    act(() => hub.clearSaveError());
    expect(hub.saveError).toBeNull();
  });

  it("does not lose a private item that could not be shared", async () => {
    vi.spyOn(console, "error").mockImplementation(() => {});
    const secret = makeTask({ id: "secret", title: "Secret", visibility: "private" });
    signInWithWorkspace(emptyContent);
    seedDoc(privateWorkspaceDocPath(), { ...sampleWorkspaceData, ...emptyContent, tasks: [secret] });
    denyWrites([`${privateItemsPath()}/secret`]);
    renderWithProvider(<Probe />);
    await waitFor(() => expect(screen.getByTestId("titles")).toHaveTextContent("Secret"));
    await settle();

    act(() => hub.updateTask("secret", { ...secret, assigneeIds: ["user-2"] }));
    await settle();

    expect(readPrivateData()).toMatchObject({ tasks: [{ id: "secret" }] });
    expect(screen.getByTestId("titles")).toHaveTextContent("Secret");
    expect(hub.saveError).not.toBeNull();
  });
});

describe("two people working on one item", () => {
  it("keeps both comments when they are posted at once", async () => {
    await open([task]);
    seedDoc(itemDocPath("a"), { ...readDoc(itemDocPath("a")), updates: [comment("theirs", "user-2")] });

    act(() => hub.updateTask("a", { ...task, updates: [comment("mine", testUser.uid)] }));
    await settle();

    expect((readItem("a")?.updates ?? []).map(({ id }) => id)).toEqual(["theirs", "mine"]);
    expect(hub.data.tasks[0].updates).toHaveLength(2);
  });
});

describe("private items shared with specific people", () => {
  it("are moved out of the collection everyone reads by their owner", async () => {
    const shared = makeTask({ id: "s", title: "Shared", visibility: "private", assigneeIds: ["user-2"] });
    signInWithWorkspace(emptyContent);
    seedDoc(itemDocPath("s"), { ...shared, kind: "task", deleted: false });
    renderWithProvider(<Probe />);
    await waitFor(() => expect(screen.getByTestId("titles")).toHaveTextContent("Shared"));
    await settle();

    expect([...listDocs(itemsCollectionPath()).keys()]).toEqual([]);
    expect([...listDocs(privateItemsPath()).keys()]).toEqual(["s"]);
  });

  it("never reach a member they are not shared with", async () => {
    const theirs = { visibility: "private" as const, ownerId: "user-2", assigneeIds: ["user-3"] };
    signInWithWorkspace(emptyContent);
    seedDoc(itemDocPath("old"), { ...makeTask({ id: "old", title: "Old place", ...theirs }), kind: "task", deleted: false });
    seedDoc(`${privateItemsPath()}/new`, { ...makeTask({ id: "new", title: "New place", ...theirs }), kind: "task", deleted: false });
    renderWithProvider(<Probe />);
    await waitFor(() => expect(hub.data.id).toBe(TEST_WORKSPACE_ID));
    await settle();

    expect(hub.data.tasks).toEqual([]);
    expect(window.localStorage.getItem(STORAGE_KEY)).not.toMatch(/Old place|New place/);
    // Not seeing an item must not be taken for having deleted it.
    expect(readItem("old")).toBeDefined();
    expect(readItem("new")).toBeDefined();
  });
});

it("stops showing and saving a workspace the member was removed from", async () => {
  await open([task]);
  await act(async () =>
    simulateRemoteWrite(workspaceDocPath(), {
      ...readDoc(workspaceDocPath()),
      members: { "user-2": { uid: "user-2", role: "owner" } },
    }),
  );
  await settle();

  expect(hub.workspaceLoadError).toMatch(/no longer have access/);
  expect(hub.data.tasks).toEqual([]);
  expect(readItem("a")).toMatchObject({ title: "Stored", deleted: false });
});
