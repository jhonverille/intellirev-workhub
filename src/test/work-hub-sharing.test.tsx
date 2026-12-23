import { useEffect } from "react";
import { act, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { DetailDialog } from "@/components/workspace/detail-dialog";
import type { Note, Project, Task, WorkspaceData } from "@/lib/types";
import { useWorkHub } from "@/lib/work-hub-store";
import { resolveSharing } from "@/lib/workspace-items";
import { readDoc } from "@/test/fakes/firebase-fake";
import {
  privateWorkspaceDocPath,
  readItem,
  readStoredItems,
  renderWithProvider,
  signInWithWorkspace,
  testUser,
} from "@/test/test-utils";

/**
 * A private item with assignees is shared with exactly those people. Saving it
 * must not change who owns it or who can see it.
 */

const ME = testUser.uid;
const OWNER = "user-2";
const EPOCH = new Date(0).toISOString();

const emptyContent = {
  tasks: [],
  projects: [],
  notes: [],
  links: [],
  trash: { tasks: [], projects: [], notes: [], links: [] },
};

type Shared = { ownerId: string; assigneeIds: string[]; visibility: "public" | "private" };

const mineToShare: Shared = { ownerId: ME, assigneeIds: [OWNER], visibility: "private" };
const sharedWithMe: Shared = { ownerId: OWNER, assigneeIds: [ME], visibility: "private" };

const makeTask = (sharing: Shared): Task => ({
  id: "item",
  title: "Shared item",
  description: "",
  priority: "medium",
  status: "to do",
  dueDate: null,
  projectId: null,
  completed: false,
  createdAt: EPOCH,
  updatedAt: EPOCH,
  ...sharing,
});

const makeProject = (sharing: Shared): Project => ({
  id: "item",
  name: "Shared item",
  description: "",
  status: "active",
  deadline: null,
  createdAt: EPOCH,
  updatedAt: EPOCH,
  ...sharing,
});

const makeNote = (sharing: Shared): Note => ({
  id: "item",
  title: "Shared item",
  content: "",
  tags: [],
  createdAt: EPOCH,
  updatedAt: EPOCH,
  ...sharing,
});

const kinds = [
  {
    type: "task" as const,
    content: (sharing: Shared) => ({ tasks: [makeTask(sharing)] }),
    rename: () => hub.updateTask("item", { ...hub.data.tasks[0], title: "Renamed" }),
    renamed: { title: "Renamed" },
  },
  {
    type: "project" as const,
    content: (sharing: Shared) => ({ projects: [makeProject(sharing)] }),
    rename: () => hub.updateProject("item", { ...hub.data.projects[0], name: "Renamed" }),
    renamed: { name: "Renamed" },
  },
  {
    type: "note" as const,
    content: (sharing: Shared) => ({ notes: [makeNote(sharing)] }),
    rename: () => hub.updateNote("item", { ...hub.data.notes[0], title: "Renamed" }),
    renamed: { title: "Renamed" },
  },
];

let hub: ReturnType<typeof useWorkHub>;

function Harness({ type }: { type: "task" | "project" | "note" }) {
  const value = useWorkHub();
  useEffect(() => {
    hub = value;
  }, [value]);
  return <DetailDialog open onClose={() => {}} itemType={type} itemId="item" />;
}

async function settle() {
  await act(async () => {
    await new Promise((resolve) => setTimeout(resolve, 50));
  });
}

/** Everything in this member's own document, which nobody else can read. */
function privateItemIds() {
  const data = readDoc(privateWorkspaceDocPath()) as WorkspaceData;
  return [...data.tasks, ...data.projects, ...data.notes].map((item) => item.id);
}

async function open(type: "task" | "project" | "note", content: Partial<WorkspaceData>) {
  signInWithWorkspace({ ...emptyContent, ...content });
  renderWithProvider(<Harness type={type} />);
  await screen.findByText("Collaborators");
  await settle();
}

describe.each(kinds)("a private $type shared with specific members", (kind) => {
  it("stays with its owner when an assignee posts an update", async () => {
    await open(kind.type, kind.content(sharedWithMe));

    const user = userEvent.setup();
    await user.type(screen.getByPlaceholderText(/Share progress/), "Halfway there");
    await user.click(screen.getByRole("button", { name: "Post update" }));

    await waitFor(() => expect(readItem("item")?.updates).toHaveLength(1));
    await settle();

    expect(readItem("item")).toMatchObject({
      ...sharedWithMe,
      updates: [{ authorId: ME, content: "Halfway there" }],
    });
    expect(privateItemIds()).toEqual([]);
  });

  it("keeps its assignees when the owner edits it", async () => {
    await open(kind.type, kind.content(mineToShare));

    act(() => kind.rename());
    await settle();

    expect(readItem("item")).toMatchObject({ ...mineToShare, ...kind.renamed });
    expect(privateItemIds()).toEqual([]);
  });

  it("is still withdrawn from everyone when the owner switches it from public to private", async () => {
    await open(kind.type, kind.content({ ...mineToShare, visibility: "public" }));

    act(() => {
      if (kind.type === "task") {
        hub.updateTask("item", { ...hub.data.tasks[0], visibility: "private" });
      } else if (kind.type === "project") {
        hub.updateProject("item", { ...hub.data.projects[0], visibility: "private" });
      } else {
        hub.updateNote("item", { ...hub.data.notes[0], visibility: "private" });
      }
    });
    await settle();

    expect(readItem("item")).toBeUndefined();
    expect(privateItemIds()).toEqual(["item"]);
  });
});

it("keeps a task added to someone else's private project visible to both of them", async () => {
  await open("project", { projects: [makeProject(sharedWithMe)] });

  act(() =>
    hub.createTask({
      title: "New task",
      description: "",
      priority: "medium",
      status: "to do",
      dueDate: null,
      projectId: "item",
      assigneeIds: [],
      visibility: "private",
    }),
  );
  await settle();

  const tasks = [...readStoredItems().values()].filter((item) => item.kind === "task");
  expect(tasks).toHaveLength(1);
  expect(tasks[0]).toMatchObject({ title: "New task", ...sharedWithMe });
  expect(privateItemIds()).toEqual([]);
});

describe("resolveSharing", () => {
  it("does not let anyone but the owner change visibility", () => {
    const publicItem = { ...sharedWithMe, visibility: "public" as const };
    expect(resolveSharing(publicItem, { visibility: "private" }, ME)).toEqual(publicItem);
    expect(resolveSharing(sharedWithMe, { visibility: "public" }, ME)).toEqual(sharedWithMe);
  });

  it("gives an ownerless item to whoever makes it private", () => {
    expect(resolveSharing({ visibility: "public" }, { visibility: "private" }, ME)).toEqual({
      visibility: "private",
      ownerId: ME,
      assigneeIds: [],
    });
  });
});
