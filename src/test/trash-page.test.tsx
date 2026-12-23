import { screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { vi } from "vitest";
import TrashPage from "@/app/(workspace)/trash/page";
import { canEmptyFromTrash } from "@/lib/visibility";
import type { Task } from "@/lib/types";
import {
  readStoredItems,
  renderWithProvider,
  signInWithWorkspace,
  testUser,
} from "@/test/test-utils";

const EPOCH = new Date(0).toISOString();

function trashed(id: string, overrides: Partial<Task> = {}): Task {
  return {
    id,
    title: id,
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

function signInWithTrash(tasks: Task[]) {
  signInWithWorkspace({
    tasks: [],
    projects: [],
    notes: [],
    links: [],
    trash: { tasks, projects: [], notes: [], links: [] },
  });
}

const theirs = trashed("theirs", { ownerId: "user-2" });
const hidden = trashed("hidden", {
  ownerId: "user-2",
  visibility: "private",
  assigneeIds: ["user-3"],
});

describe("Empty trash", () => {
  it("deletes only this member's items", async () => {
    signInWithTrash([trashed("mine"), theirs, hidden]);
    const confirm = vi.spyOn(window, "confirm").mockReturnValue(true);
    const user = userEvent.setup();
    renderWithProvider(<TrashPage />);

    await user.click(await screen.findByRole("button", { name: "Empty trash" }));

    await waitFor(() => expect([...readStoredItems().keys()].sort()).toEqual(["hidden", "theirs"]));
    expect(confirm).toHaveBeenCalledWith(
      "Permanently delete your 1 item in the trash? Items belonging to other members will stay. This cannot be undone.",
    );
    expect(screen.getByText("theirs")).toBeInTheDocument();
    expect(screen.queryByText("mine")).not.toBeInTheDocument();
    // Nothing of this member's is left to empty.
    expect(screen.queryByRole("button", { name: "Empty trash" })).not.toBeInTheDocument();
  });

  it("deletes nothing when the confirmation is declined", async () => {
    signInWithTrash([trashed("mine")]);
    vi.spyOn(window, "confirm").mockReturnValue(false);
    const user = userEvent.setup();
    renderWithProvider(<TrashPage />);

    await user.click(await screen.findByRole("button", { name: "Empty trash" }));

    expect([...readStoredItems().keys()]).toEqual(["mine"]);
  });

  it("may clear ownerless items, but not ones nobody can see", () => {
    expect(canEmptyFromTrash({ visibility: "public" }, testUser.uid)).toBe(true);
    expect(canEmptyFromTrash({ visibility: "private" }, testUser.uid)).toBe(false);
  });
});
