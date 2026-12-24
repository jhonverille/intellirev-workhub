import { useEffect } from "react";
import { act, waitFor } from "@testing-library/react";
import type { WorkspaceData } from "@/lib/types";
import { useWorkHub } from "@/lib/work-hub-store";
import {
  denyWrites,
  getWriteCount,
  readDoc,
  seedDoc,
  simulateRemoteWrite,
} from "@/test/fakes/firebase-fake";
import { sampleWorkspaceData } from "@/test/sample-data";
import {
  emptyContent,
  makeTask,
  privateWorkspaceDocPath,
  readItem,
  renderWithProvider,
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

const privateDoc = () => readDoc(privateWorkspaceDocPath()) as WorkspaceData;
const ids = (items: Array<{ id: string }>) => items.map(({ id }) => id).sort();
const seedPrivate = (content: Partial<WorkspaceData>) =>
  seedDoc(privateWorkspaceDocPath(), {
    settings: sampleWorkspaceData.settings,
    ...emptyContent,
    ...content,
  });

async function open(content: Partial<WorkspaceData>, privateContent?: Partial<WorkspaceData>) {
  signInWithWorkspace({ ...emptyContent, ...content });
  if (privateContent) seedPrivate(privateContent);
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

    const [mine] = privateDoc().tasks;
    await act(async () =>
      simulateRemoteWrite(privateWorkspaceDocPath(), {
        ...privateDoc(),
        tasks: [{ ...mine, title: "From the phone" }],
      }),
    );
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
