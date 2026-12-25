import { useEffect } from "react";
import { act, waitFor } from "@testing-library/react";
import type { WorkspaceData } from "@/lib/types";
import { useWorkHub } from "@/lib/work-hub-store";
import {
  denyWrites,
  getLastWrite,
  getWriteCount,
  holdConfirmations,
  readDoc,
  removeQuietly,
  seedDoc,
  simulateRemoteWrite,
} from "@/test/fakes/firebase-fake";
import { sampleWorkspaceData } from "@/test/sample-data";
import {
  emptyContent,
  itemDocPath,
  makeTask,
  privateItemsPath,
  privateWorkspaceDocPath,
  readItem,
  readPrivateData as privateDoc,
  renderWithProvider,
  seedPrivateData,
  settle,
  signInWithWorkspace,
  TEST_WORKSPACE_ID,
} from "@/test/test-utils";

/** One action can touch private and shared items, which are stored apart. */

let hub: ReturnType<typeof useWorkHub>;

function Probe() {
  const value = useWorkHub();
  useEffect(() => {
    hub = value;
  }, [value]);
  return null;
}

const secret = makeTask({ id: "secret", title: "Secret", visibility: "private" });
const shared = makeTask({ id: "open", title: "Open" });

/** A change to one stored item by the member's other device. */
const changeElsewhere = (id: string, change: Record<string, unknown>) => {
  const stored = readDoc(privateWorkspaceDocPath())!;
  const items = stored.items as Record<string, object>;
  return act(async () =>
    simulateRemoteWrite(privateWorkspaceDocPath(), {
      ...stored,
      items: { ...items, [id]: { ...items[id], ...change } },
    }),
  );
};
const ids = (items: Array<{ id: string }>) => items.map(({ id }) => id).sort();

async function open(content: Partial<WorkspaceData>, privateContent?: Partial<WorkspaceData>) {
  signInWithWorkspace({ ...emptyContent, ...content });
  if (privateContent) seedPrivateData(privateContent);
  renderWithProvider(<Probe />);
  await waitFor(() => expect(hub.data.id).toBe(TEST_WORKSPACE_ID));
  await settle();
}

describe("private and shared items changed together", () => {
  it("are all imported", async () => {
    await open({});
    const file = {
      ...sampleWorkspaceData,
      ...emptyContent,
      tasks: [shared, secret],
      notes: [{ ...sampleWorkspaceData.notes[0], id: "note", ownerId: secret.ownerId, visibility: "private" as const }],
    };
    act(() => hub.importData(file));
    await settle();

    expect(ids(hub.data.tasks)).toEqual(["open", "secret"]);
    expect(ids(hub.data.notes)).toEqual(["note"]);
    expect(ids(privateDoc().tasks)).toEqual(["secret"]);
    expect(ids(privateDoc().notes)).toEqual(["note"]);
    expect(readItem("open")).toBeDefined();
    expect(readItem("secret")).toBeUndefined();
  });

  it("are all deleted, and all come back with Undo", async () => {
    await open({ tasks: [shared] }, { tasks: [secret] });

    act(() => hub.deleteItems("tasks", ["open", "secret"]));
    await settle();
    expect(hub.data.tasks).toEqual([]);
    expect(ids(hub.data.trash.tasks)).toEqual(["open", "secret"]);
    expect(privateDoc().tasks).toEqual([]);
    expect(ids(privateDoc().trash.tasks)).toEqual(["secret"]);

    act(() => hub.undoLastDeletion());
    await settle();
    expect(ids(hub.data.tasks)).toEqual(["open", "secret"]);
    expect(hub.data.trash.tasks).toEqual([]);
    expect(ids(privateDoc().tasks)).toEqual(["secret"]);
  });

  it("are all gone after Empty trash", async () => {
    await open(
      { trash: { ...emptyContent.trash, tasks: [shared] } },
      { trash: { ...emptyContent.trash, tasks: [secret] } },
    );
    expect(ids(hub.data.trash.tasks)).toEqual(["open", "secret"]);

    act(() => hub.emptyTrash());
    await settle();
    expect(hub.data.trash.tasks).toEqual([]);
    expect(privateDoc().trash.tasks).toEqual([]);
    expect(readItem("open")).toBeUndefined();
  });
});

describe("the private document", () => {
  it("is not saved again just because the workspace was opened", async () => {
    await open({ tasks: [shared] }, { tasks: [secret] });
    expect(ids(hub.data.tasks)).toEqual(["open", "secret"]);
    expect(getWriteCount(privateWorkspaceDocPath())).toBe(0);
  });

  it("is not saved back over a change from the member's other device", async () => {
    await open({}, { tasks: [secret] });
    act(() => hub.updateTask("secret", { ...secret, title: "From here" }));
    await settle();
    const writes = getWriteCount(privateWorkspaceDocPath());

    await changeElsewhere("secret", { title: "From the phone" });
    await settle();
    expect(hub.data.tasks[0].title).toBe("From the phone");
    expect(getWriteCount(privateWorkspaceDocPath())).toBe(writes);

    // The same edit as before is still a change, and has to be saved.
    act(() => hub.updateTask("secret", { ...secret, title: "From here" }));
    await settle();
    expect(privateDoc().tasks[0].title).toBe("From here");
  });

  it("shows what is really stored when a save is refused", async () => {
    vi.spyOn(console, "error").mockImplementation(() => {});
    await open({}, { tasks: [secret] });
    denyWrites([privateWorkspaceDocPath()]);

    act(() => hub.updateTask("secret", { ...secret, title: "Refused" }));
    await settle();
    expect(hub.data.tasks[0].title).toBe("Secret");
    expect(hub.saveError).toMatch(/permission/);
    expect(hub.isSyncing).toBe(false);
  });
});

describe("the same member on two devices", () => {
  const other = makeTask({ id: "other", title: "Other", visibility: "private" });

  /** Runs a change here without this device having heard of the other's change. */
  const beforeHearing = async (elsewhere: Record<string, object | null>, here: () => void) => {
    const path = privateWorkspaceDocPath();
    const stored = readDoc(path)!;
    const items = { ...(stored.items as Record<string, object>) };
    for (const [id, change] of Object.entries(elsewhere)) {
      if (change) items[id] = { ...items[id], ...change };
      else delete items[id];
    }
    // Stored, but no listener is told.
    seedDoc(path, { ...stored, items });
    act(here);
    await settle();
  };

  it("keeps changes to different items", async () => {
    await open({}, { tasks: [secret, other] });
    await beforeHearing({ other: { title: "From the phone" } }, () =>
      hub.updateTask("secret", { ...secret, title: "From here" }),
    );
    const titles = privateDoc().tasks.map((task) => task.title).sort();
    expect(titles).toEqual(["From here", "From the phone"]);
    expect(hub.data.tasks.map((task) => task.title).sort()).toEqual(titles);
  });

  it("keeps an item added elsewhere", async () => {
    await open({}, { tasks: [secret] });
    await beforeHearing({ other: { ...other, kind: "task", deleted: false } }, () =>
      hub.deleteItems("tasks", ["secret"]),
    );
    expect(ids(privateDoc().tasks)).toEqual(["other"]);
    expect(ids(privateDoc().trash.tasks)).toEqual(["secret"]);
  });

  it("sends only the parts of an item that changed", async () => {
    await open({}, { tasks: [secret, other] });
    act(() => hub.updateTask("secret", { ...secret, priority: "high" }));
    await settle();
    expect(getLastWrite(privateWorkspaceDocPath())).toEqual({
      items: { secret: { priority: "high", updatedAt: expect.any(String) } },
    });
  });

  it("does not show what is left of an item deleted elsewhere", async () => {
    await open({}, { tasks: [secret, other] });
    await beforeHearing({ secret: null }, () =>
      hub.updateTask("secret", { ...secret, title: "Too late" }),
    );
    expect(hub.data.tasks.every((task) => task.id && task.createdAt)).toBe(true);
    expect(hub.data.tasks.some((task) => task.id === "other")).toBe(true);
  });

  it("does not put back the settings of the other device", async () => {
    await open({}, { tasks: [secret] });
    const stored = readDoc(privateWorkspaceDocPath())!;
    await act(async () =>
      simulateRemoteWrite(privateWorkspaceDocPath(), {
        ...stored,
        settings: { ...sampleWorkspaceData.settings, theme: "dark" },
      }),
    );
    act(() => hub.updateTask("secret", { ...secret, title: "From here" }));
    await settle();
    expect(privateDoc().settings.theme).toBe("dark");
  });
});

describe("a private document from an older version", () => {
  const old = (content: Partial<WorkspaceData>) => ({
    settings: sampleWorkspaceData.settings,
    ...emptyContent,
    ...content,
  });
  const listsLeft = () => {
    const stored = readDoc(privateWorkspaceDocPath())!;
    return ["tasks", "projects", "notes", "links", "trash"].filter((field) => field in stored);
  };

  it("keeps everything, in and out of the trash", async () => {
    signInWithWorkspace(emptyContent);
    const binned = makeTask({ id: "binned", title: "Binned", visibility: "private" });
    seedDoc(
      privateWorkspaceDocPath(),
      old({ tasks: [secret], trash: { ...emptyContent.trash, tasks: [binned] } }),
    );
    renderWithProvider(<Probe />);
    await waitFor(() => expect(hub.data.id).toBe(TEST_WORKSPACE_ID));
    await settle();

    expect(ids(hub.data.tasks)).toEqual(["secret"]);
    expect(ids(hub.data.trash.tasks)).toEqual(["binned"]);
    expect(ids(privateDoc().tasks)).toEqual(["secret"]);
    expect(ids(privateDoc().trash.tasks)).toEqual(["binned"]);
    expect(listsLeft()).toEqual([]);
  });

  it("takes in what a page still running it saves", async () => {
    await open({}, { tasks: [secret] });
    const late = makeTask({ id: "late", title: "Late", visibility: "private" });
    await act(async () =>
      simulateRemoteWrite(privateWorkspaceDocPath(), {
        ...readDoc(privateWorkspaceDocPath()),
        ...old({ tasks: [{ ...secret, title: "Out of date" }, late] }),
      }),
    );
    await settle();
    expect(hub.data.tasks.map((task) => task.title).sort()).toEqual(["Late", "Secret"]);
    expect(listsLeft()).toEqual([]);
  });
});

describe("changing who can see an item while offline", () => {
  const sharing = { ...secret, assigneeIds: ["user-2"] };

  it("does not lose an item shared and then made private again", async () => {
    await open({}, { tasks: [secret] });
    const confirm = holdConfirmations([`${privateItemsPath()}/secret`]);
    act(() => hub.updateTask("secret", sharing));
    await settle();
    act(() => hub.updateTask("secret", { ...sharing, title: "Mine again", assigneeIds: [] }));
    await settle();
    await act(async () => confirm());
    await settle();

    expect(privateDoc().tasks).toMatchObject([{ id: "secret", title: "Mine again" }]);
    expect(readItem("secret")).toBeUndefined();
    expect(hub.data.tasks).toMatchObject([{ title: "Mine again" }]);
    expect(hub.isSyncing).toBe(false);
  });

  it("is saved on both sides or on neither", async () => {
    vi.spyOn(console, "error").mockImplementation(() => {});
    await open({ tasks: [shared] }, { tasks: [secret] });
    denyWrites([privateWorkspaceDocPath()]);
    act(() => hub.updateTask("secret", sharing));
    act(() => hub.updateTask("open", { ...shared, visibility: "private" }));
    await settle();

    expect(readItem("secret")).toBeUndefined();
    expect(readItem("open")).toBeDefined();
    expect(ids(hub.data.tasks)).toEqual(["open", "secret"]);
    expect(hub.data.tasks.find((task) => task.id === "secret")?.assigneeIds).toEqual([]);
  });
});

describe("an item stored both as shared and as private", () => {
  const newer = { ...secret, title: "Newer", updatedAt: "2026-01-01T00:00:00.000Z" };

  it("keeps only the newer copy", async () => {
    await open(
      { tasks: [{ ...newer, visibility: "public" }, { ...shared, title: "Older" }] },
      { tasks: [secret, { ...newer, id: "open" }] },
    );
    await settle();
    expect(hub.data.tasks.map((task) => task.title)).toEqual(["Newer", "Newer"]);
    expect(readItem("secret")).toMatchObject({ title: "Newer" });
    expect(readItem("open")).toBeUndefined();
    expect(ids(privateDoc().tasks)).toEqual(["open"]);
  });

  it("keeps the private copy if another device has just taken back the shared one", async () => {
    await open({}, { tasks: [secret] });
    // Shared on the other device: this one hears of the shared copy first, and
    // by then the item is private again.
    const copy = { ...newer, visibility: "public", kind: "task", deleted: false };
    await act(async () => {
      simulateRemoteWrite(itemDocPath("secret"), copy);
      removeQuietly(itemDocPath("secret"));
    });
    await settle();
    expect(ids(privateDoc().tasks)).toEqual(["secret"]);
  });
});
