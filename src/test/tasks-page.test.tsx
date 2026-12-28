import { screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import LinksPage from "@/app/(workspace)/links/page";
import NotesPage from "@/app/(workspace)/notes/page";
import ProjectsPage from "@/app/(workspace)/projects/page";
import TasksPage from "@/app/(workspace)/tasks/page";
import type { Project } from "@/lib/types";
import {
  emptyContent,
  makeTask,
  readItem,
  readPrivateData,
  readStoredItems,
  renderWithProvider,
  seedPrivateData,
  signInWithWorkspace,
  testUser,
} from "@/test/test-utils";

// Items from older versions have no privacy setting, and everyone can see them.
describe("editing an item from an older version", () => {
  const oldTask = makeTask({ id: "old", title: "Old item" });
  delete oldTask.visibility;
  const oldProject: Project = {
    id: "old",
    name: "Old item",
    description: "",
    status: "active",
    deadline: null,
    assigneeIds: [],
    ownerId: testUser.uid,
    createdAt: new Date(0).toISOString(),
    updatedAt: new Date(0).toISOString(),
  };

  it.each([
    ["task", TasksPage, { tasks: [oldTask] }],
    ["project", ProjectsPage, { projects: [oldProject] }],
  ])("keeps a %s shared with the workspace", async (_kind, Page, content) => {
    signInWithWorkspace({ ...emptyContent, ...content });
    const user = userEvent.setup();
    renderWithProvider(<Page />);

    await screen.findByText("Old item");
    await user.click(screen.getByRole("button", { name: "Edit" }));
    expect(screen.getByLabelText("Privacy")).toHaveValue("public");

    await user.type(screen.getByLabelText("Description"), "Updated");
    await user.click(screen.getByRole("button", { name: "Save changes" }));

    await waitFor(() => expect(readItem("old")).toMatchObject({ description: "Updated" }));
    expect(readItem("old")?.visibility).not.toBe("private");
  });
});

describe("a new item", () => {
  it.each([
    ["New task", TasksPage],
    ["New project", ProjectsPage],
    ["New note", NotesPage],
    ["Save link", LinksPage],
  ])("starts as shared with the workspace (%s)", async (button, Page) => {
    signInWithWorkspace(emptyContent);
    renderWithProvider(<Page />);
    await userEvent.click(await screen.findByRole("button", { name: button }));
    expect(screen.getByLabelText("Privacy")).toHaveValue("public");
  });

  it("is saved where only its owner can read it when made private", async () => {
    signInWithWorkspace(emptyContent);
    const user = userEvent.setup();
    renderWithProvider(<TasksPage />);
    await user.click(await screen.findByRole("button", { name: "New task" }));
    await user.type(screen.getByLabelText("Title"), "Just for me");
    await user.selectOptions(screen.getByLabelText("Privacy"), "private");
    await user.click(screen.getByRole("button", { name: "Create task" }));

    await waitFor(() =>
      expect(readPrivateData().tasks).toMatchObject([{ title: "Just for me", visibility: "private" }]),
    );
    expect(readStoredItems().size).toBe(0);
  });

  it("shows a task as private while a private project is chosen", async () => {
    signInWithWorkspace({
      ...emptyContent,
      projects: [
        {
          id: "secret",
          name: "Secret project",
          description: "",
          status: "active",
          deadline: null,
          assigneeIds: [testUser.uid],
          ownerId: testUser.uid,
          visibility: "private",
          createdAt: new Date(0).toISOString(),
          updatedAt: new Date(0).toISOString(),
        },
      ],
    });
    const user = userEvent.setup();
    renderWithProvider(<TasksPage />);
    await user.click(await screen.findByRole("button", { name: "New task" }));
    await screen.findByRole("option", { name: "Secret project" });
    await user.selectOptions(screen.getByLabelText("Project"), "secret");
    expect(screen.getByLabelText("Privacy")).toHaveValue("private");
    expect(screen.getByLabelText("Privacy")).toBeDisabled();

    await user.selectOptions(screen.getByLabelText("Project"), "");
    expect(screen.getByLabelText("Privacy")).toHaveValue("public");
    expect(screen.getByLabelText("Privacy")).toBeEnabled();
  });
});

describe("the lists", () => {
  const owned = { ownerId: testUser.uid, visibility: "public" as const, assigneeIds: [] };
  const dates = { createdAt: new Date(0).toISOString(), updatedAt: new Date(0).toISOString() };
  const names = ["First", "Second"];
  const content = {
    tasks: names.map((name) => makeTask({ id: name, title: name })),
    projects: names.map((name) => ({
      ...owned, ...dates, id: name, name, description: "", status: "active" as const, deadline: null,
    })),
    notes: names.map((name) => ({ ...owned, ...dates, id: name, title: name, content: "-", tags: [] })),
    links: names.map((name) => ({
      ...owned, ...dates, id: name, title: name, url: "https://example.com", category: "Work",
    })),
  };

  it.each([
    ["tasks", TasksPage],
    ["projects", ProjectsPage],
    ["notes", NotesPage],
    ["links", LinksPage],
  ] as const)("delete one of the %s and leave what is ticked alone", async (type, Page) => {
    signInWithWorkspace({ ...emptyContent, [type]: content[type] });
    const user = userEvent.setup();
    renderWithProvider(<Page />);
    const tick = await screen.findByRole("checkbox", { name: "Select First" });
    const second = screen.getByRole("checkbox", { name: "Select Second" });
    const deleteSecond = async (answer: string) => {
      const buttons = screen.getAllByRole("button", { name: "Delete" });
      const names = screen.getAllByRole("checkbox", { name: /^Select (First|Second)$/ });
      await user.click(buttons[names.indexOf(second)]);
      const dialog = screen.getByRole("dialog");
      expect(second).not.toBeChecked();
      await user.click(within(dialog).getByRole("button", { name: answer }));
    };

    await user.click(tick);
    await deleteSecond("Cancel");
    expect(tick).toBeChecked();
    expect(second).toBeInTheDocument();

    await deleteSecond("Delete");
    await waitFor(() => expect(second).not.toBeInTheDocument());
    expect(tick).toBeChecked();

    await user.click(screen.getByRole("button", { name: "Delete item" }));
    await user.click(within(screen.getByRole("dialog")).getByRole("button", { name: "Delete" }));
    await waitFor(() => expect(tick).not.toBeInTheDocument());
  });

  it.each([
    ["projects", ProjectsPage],
    ["notes", NotesPage],
  ] as const)("say only once that one of the %s is private", async (type, Page) => {
    signInWithWorkspace(emptyContent);
    seedPrivateData({ ...emptyContent, [type]: [{ ...content[type][0], visibility: "private" }] });
    renderWithProvider(<Page />);
    await screen.findByText("First");
    expect(screen.getAllByText("Private")).toHaveLength(1);
  });
});

describe("TasksPage", () => {
  it("creates, edits, and deletes a task", async () => {
    signInWithWorkspace();
    const user = userEvent.setup();

    renderWithProvider(<TasksPage />);

    await screen.findByText("Finish weekly planning");

    await user.click(screen.getByRole("button", { name: "New task" }));
    await user.type(
      screen.getByLabelText("Title"),
      "Prepare monthly review notes",
    );
    await user.type(
      screen.getByLabelText("Description"),
      "Pull highlights and open questions into one draft.",
    );
    await user.click(screen.getByRole("button", { name: "Create task" }));

    await screen.findByText("Prepare monthly review notes");

    await user.type(
      screen.getByPlaceholderText("Search title or description"),
      "monthly review",
    );
    await user.click(screen.getByRole("button", { name: "Edit" }));

    const titleInput = screen.getByLabelText("Title");
    await user.clear(titleInput);
    await user.type(titleInput, "Prepare monthly review brief");
    await user.click(screen.getByRole("button", { name: "Save changes" }));

    await screen.findByText("Prepare monthly review brief");

    await user.click(screen.getByRole("button", { name: "Delete" }));
    const dialog = screen.getByRole("dialog");
    await user.click(within(dialog).getByRole("button", { name: "Delete" }));

    await waitFor(() => {
      expect(
        screen.queryByText("Prepare monthly review brief"),
      ).not.toBeInTheDocument();
    });
  });

  it("filters and clears task results", async () => {
    signInWithWorkspace();
    const user = userEvent.setup();

    renderWithProvider(<TasksPage />);

    await screen.findByText("Finish weekly planning");

    await user.selectOptions(screen.getByLabelText("Status"), "blocked");

    expect(screen.getByText("Book Q2 review block")).toBeInTheDocument();
    expect(screen.queryByText("Finish weekly planning")).not.toBeInTheDocument();

    await user.click(screen.getByRole("button", { name: "Clear filters" }));

    expect(screen.getByText("Finish weekly planning")).toBeInTheDocument();
    expect(screen.getByText("Book Q2 review block")).toBeInTheDocument();
  });
});
