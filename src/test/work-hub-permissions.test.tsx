import { useEffect } from "react";
import { act, render, screen, waitFor } from "@testing-library/react";
import { Calendar } from "@/components/ui/calendar";
import TasksPage from "@/app/(workspace)/tasks/page";
import type { Task, WorkspaceData } from "@/lib/types";
import { useWorkHub } from "@/lib/work-hub-store";
import { sampleWorkspaceData } from "@/test/sample-data";
import {
  emptyContent,
  giveWorkspaceTo,
  makeTask,
  readItem,
  renderWithProvider,
  settle,
  signInWithWorkspace,
  testUser,
  TEST_WORKSPACE_ID,
} from "@/test/test-utils";

/** Who may change what. firestore-rules.test.ts checks the same on the server. */

const ME = testUser.uid;
let hub: ReturnType<typeof useWorkHub>;

function Probe() {
  const value = useWorkHub();
  useEffect(() => {
    hub = value;
  }, [value]);
  return null;
}

const mine = makeTask({ id: "mine", title: "Mine" });
const theirs = makeTask({ id: "theirs", title: "Theirs", ownerId: "user-2" });
const assigned = makeTask({ id: "assigned", title: "Assigned", ownerId: "user-2", assigneeIds: [ME] });

async function open(role: "owner" | "member", tasks: Task[] = [mine, theirs, assigned]) {
  signInWithWorkspace({ ...emptyContent, tasks });
  if (role === "member") giveWorkspaceTo("user-2");
  renderWithProvider(
    <>
      <Probe />
      <TasksPage />
    </>,
  );
  await waitFor(() => expect(hub.data.id).toBe(TEST_WORKSPACE_ID));
  await settle();
}

const titles = () => hub.data.tasks.map((task) => task.title).sort();

describe("a plain member", () => {
  it("sees everyone's shared tasks but can only tick their own for deletion", async () => {
    await open("member");
    for (const title of ["Mine", "Theirs", "Assigned"]) {
      expect(screen.getByText(title)).toBeInTheDocument();
    }
    expect(screen.getByRole("checkbox", { name: "Select Mine" })).toBeInTheDocument();
    expect(screen.queryByRole("checkbox", { name: "Select Theirs" })).not.toBeInTheDocument();
    expect(screen.queryByRole("checkbox", { name: "Select Assigned" })).not.toBeInTheDocument();
  });

  it("deletes only what they own, and can undo it", async () => {
    await open("member");
    act(() => hub.deleteItems("tasks", ["mine", "theirs", "assigned"]));
    await settle();

    expect(titles()).toEqual(["Assigned", "Theirs"]);
    expect(readItem("mine")).toMatchObject({ deleted: true });
    expect(readItem("theirs")).toMatchObject({ deleted: false });
    expect(hub.lastDeletion).toEqual({ type: "tasks", ids: ["mine"] });

    act(() => hub.undoLastDeletion());
    await settle();
    expect(titles()).toEqual(["Assigned", "Mine", "Theirs"]);
    expect(readItem("mine")).toMatchObject({ deleted: false });
    expect(hub.lastDeletion).toBeNull();
  });

  it("may move an assigned task along, but not rewrite it", async () => {
    await open("member");
    act(() => hub.updateTask("assigned", { ...assigned, title: "Hijacked", status: "in progress" }));
    act(() => hub.updateTask("theirs", { ...theirs, title: "Hijacked", status: "done" }));
    act(() => hub.toggleTaskCompletion("theirs"));
    await settle();

    expect(readItem("assigned")).toMatchObject({ title: "Assigned", status: "in progress" });
    expect(readItem("theirs")).toMatchObject({ title: "Theirs", status: "to do" });
  });

  it("cannot import over the workspace", async () => {
    await open("member");
    act(() => hub.importData({ ...sampleWorkspaceData, ...emptyContent }));
    await settle();
    expect(titles()).toEqual(["Assigned", "Mine", "Theirs"]);
  });
});

describe("the workspace owner", () => {
  it("can manage shared items left by others, but not their private ones", async () => {
    const secret = makeTask({
      id: "secret",
      title: "Secret",
      ownerId: "user-2",
      visibility: "private",
      assigneeIds: [ME],
    });
    await open("owner", [theirs, secret]);
    act(() => hub.deleteItems("tasks", ["theirs", "secret"]));
    await settle();
    expect(titles()).toEqual(["Secret"]);
    expect(readItem("theirs")).toMatchObject({ deleted: true });
  });

  it("restores a backup without destroying newer work or exposing private items", async () => {
    await open("owner", [mine, theirs]);
    const file: WorkspaceData = {
      ...sampleWorkspaceData,
      ...emptyContent,
      tasks: [
        { ...mine, title: "Mine, as it was" },
        makeTask({ id: "x", title: "Not mine", ownerId: "user-2", visibility: "private" }),
      ],
    };
    act(() => hub.importData(file));
    await settle();

    expect(titles()).toEqual(["Mine, as it was"]);
    expect(readItem("theirs")).toMatchObject({ deleted: true, ownerId: "user-2" });
    expect(readItem("x")).toBeUndefined();
  });
});

it("shows a due date on its own day for people behind UTC", () => {
  // Guards the test itself: elsewhere the old code would pass too.
  expect(new Date("2026-03-10").getDate()).toBe(9);

  const now = new Date();
  const dueDate = `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, "0")}-15`;
  render(<Calendar tasks={[makeTask({ id: "due", title: "Mid-month", dueDate })]} projects={[]} onOpenItem={() => {}} />);
  // The 15th appears once: days of the neighbouring months never reach it.
  const day = screen.getByText("15").parentElement?.parentElement;
  expect(day).toHaveTextContent("Mid-month");
});
