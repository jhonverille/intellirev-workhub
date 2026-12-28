import { useState } from "react";
import { act, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import CalendarPage from "@/app/(workspace)/calendar/page";
import SettingsPage from "@/app/(workspace)/settings/page";
import TasksPage from "@/app/(workspace)/tasks/page";
import TeamPage from "@/app/(workspace)/team/page";
import { AppShell } from "@/components/app-shell";
import { LinkForm } from "@/components/forms/link-form";
import { Dialog } from "@/components/ui/dialog";
import { UserButton } from "@/components/user-button";
import { STORAGE_KEY, UNSAVED_KEY } from "@/lib/default-data";
import { useWorkHub } from "@/lib/work-hub-store";
import { labelWorkspaces } from "@/lib/workspaces";
import { emitInitialSnapshot, holdSnapshots, loseConnection } from "@/test/fakes/firebase-fake";
import { sampleWorkspaceData } from "@/test/sample-data";
import {
  emptyContent,
  makeTask,
  readItem,
  renderWithProvider,
  settle,
  signInWithWorkspace,
  testUser,
  TEST_WORKSPACE_ID,
  workspaceDocPath,
} from "@/test/test-utils";

const pushSpy = vi.fn();

vi.mock("next/navigation", () => ({
  usePathname: () => "/tasks",
  useRouter: () => ({ push: pushSpy }),
  useSearchParams: () => new URLSearchParams(),
}));

describe("a form in a dialog", () => {
  function Example({ onSubmit = () => {} }: { onSubmit?: () => void }) {
    const [updates, setUpdates] = useState(0);
    return (
      <>
        <button onClick={() => setUpdates(updates + 1)}>Update page</button>
        <Dialog open title="Create link" onClose={() => {}}>
          <LinkForm onSubmit={onSubmit} onCancel={() => {}} />
        </Dialog>
      </>
    );
  }

  it("starts in the first field, and stays where the person is typing", async () => {
    render(<Example />);
    await waitFor(() => expect(screen.getByLabelText("Title")).toHaveFocus());

    const category = screen.getByLabelText("Category");
    category.focus();
    // The page behind the form changes, as it does when someone else saves.
    fireEvent.click(screen.getByText("Update page"));
    await settle();
    expect(category).toHaveFocus();
  });
});

describe("links", () => {
  it("do not make an older shared link private when it is edited", () => {
    const link = { ...sampleWorkspaceData.links[0], visibility: undefined };
    render(<LinkForm initialValue={link} onSubmit={() => {}} onCancel={() => {}} />);
    expect(screen.getByLabelText("Privacy")).toHaveValue("public");
  });

  it("accept web addresses only", async () => {
    const user = userEvent.setup();
    const onSubmit = vi.fn();
    render(<LinkForm onSubmit={onSubmit} onCancel={() => {}} />);
    await user.type(screen.getByLabelText("Title"), "Board");
    await user.type(screen.getByLabelText("Category"), "Work");

    await user.type(screen.getByLabelText("URL"), "javascript:alert(1)");
    await user.click(screen.getByRole("button", { name: "Save link" }));
    expect(onSubmit).not.toHaveBeenCalled();
    expect(screen.getByText(/full web address/)).toBeInTheDocument();

    await user.clear(screen.getByLabelText("URL"));
    await user.type(screen.getByLabelText("URL"), "https://example.com/board");
    await user.click(screen.getByRole("button", { name: "Save link" }));
    expect(onSubmit).toHaveBeenCalledWith({
      title: "Board",
      category: "Work",
      url: "https://example.com/board",
      visibility: "public",
    });
  });
});

describe("the calendar", () => {
  it("opens the task that is clicked", async () => {
    const today = new Date();
    const dueDate = [
      today.getFullYear(),
      String(today.getMonth() + 1).padStart(2, "0"),
      String(today.getDate()).padStart(2, "0"),
    ].join("-");
    signInWithWorkspace({ ...emptyContent, tasks: [makeTask({ id: "due", title: "Due today", dueDate })] });

    let opened: unknown;
    function Opened() {
      opened = useWorkHub().openItem;
      return null;
    }
    renderWithProvider(
      <>
        <CalendarPage />
        <Opened />
      </>,
    );

    await userEvent.click(await screen.findByRole("button", { name: "Due today" }));
    expect(pushSpy).toHaveBeenCalledWith("/tasks");
    expect(opened).toEqual({ type: "tasks", id: "due" });
  });
});

describe("hidden finished tasks", () => {
  it("are explained, and shown when asked for", async () => {
    const { settings } = sampleWorkspaceData;
    signInWithWorkspace({
      ...emptyContent,
      tasks: [makeTask({ id: "done", title: "Finished", status: "done", completed: true })],
      settings: { ...settings, preferences: { ...settings.preferences, showCompletedTasks: false } },
    });
    renderWithProvider(<TasksPage />);

    expect(await screen.findByText("Everything is done")).toBeInTheDocument();
    expect(screen.queryByText("Finished")).not.toBeInTheDocument();

    await userEvent.selectOptions(screen.getByLabelText("Status"), "done");
    expect(screen.getByText("Finished")).toBeInTheDocument();
  });
});

describe("the settings page", () => {
  const { settings } = sampleWorkspaceData;

  it("says when preferences are saved", async () => {
    signInWithWorkspace({ ...emptyContent, settings: { ...settings, theme: "light" } });
    renderWithProvider(<SettingsPage />);
    await settle();

    await userEvent.selectOptions(screen.getByLabelText("Theme preference"), "dark");
    await userEvent.click(screen.getByRole("button", { name: "Save settings" }));
    expect(screen.getByText("Preferences saved.")).toBeInTheDocument();
    expect(screen.getByLabelText("Theme preference")).toHaveValue("dark");
  });

  it("says when a file is imported, even if it changes the settings", async () => {
    signInWithWorkspace({ ...emptyContent, settings: { ...settings, theme: "light" } });
    const { container } = renderWithProvider(<SettingsPage />);
    await screen.findByRole("button", { name: "Import" });
    await settle();

    const file = {
      ...emptyContent,
      tasks: [makeTask({ id: "imported", title: "Imported" })],
      settings: { ...settings, theme: "dark" },
    };
    await userEvent.upload(
      container.querySelector<HTMLInputElement>('input[type="file"]')!,
      new File([JSON.stringify(file)], "export.json", { type: "application/json" }),
    );
    const dialog = await screen.findByRole("dialog");
    await userEvent.click(within(dialog).getByRole("button", { name: "Import" }));

    expect(screen.getByText("Workspace imported.")).toBeInTheDocument();
    expect(screen.getByLabelText("Theme preference")).toHaveValue("dark");
    await waitFor(() => expect(readItem("imported")).toBeDefined());
  });

  it("does not take a file until the workspace has loaded, which would undo the import", async () => {
    signInWithWorkspace(emptyContent);
    holdSnapshots([workspaceDocPath()]);
    // What the browser kept from the last visit is on screen straight away.
    window.localStorage.setItem(
      STORAGE_KEY,
      JSON.stringify({
        ...sampleWorkspaceData,
        ...emptyContent,
        id: TEST_WORKSPACE_ID,
        ownerId: testUser.uid,
        members: { [testUser.uid]: { uid: testUser.uid, email: testUser.email, role: "owner" } },
      }),
    );
    renderWithProvider(<SettingsPage />);

    expect(await screen.findByRole("button", { name: "Import" })).toBeDisabled();
    await act(async () => emitInitialSnapshot(workspaceDocPath()));
    await waitFor(() => expect(screen.getByRole("button", { name: "Import" })).toBeEnabled());
  });
});

it("counts what this member can see for the workspace, not for its owner", async () => {
  signInWithWorkspace({ ...emptyContent, tasks: [makeTask({ id: "one", title: "One" })] });
  renderWithProvider(<TeamPage />);

  const counts = await screen.findByRole("list", { name: "What you can see here" });
  expect(within(counts).getAllByRole("listitem").map((item) => item.textContent)).toEqual([
    "1 task",
    "0 projects",
    "0 notes",
    "0 links",
  ]);
});

it("opens the menu on the side of its button", async () => {
  signInWithWorkspace(emptyContent);
  const user = userEvent.setup();
  renderWithProvider(<AppShell>Page</AppShell>);
  await user.click(await screen.findByRole("button", { name: "Open navigation" }));

  const close = screen.getByRole("button", { name: "Close navigation" });
  expect(close.previousElementSibling).toContainElement(
    within(close.parentElement!).getByRole("link", { name: "Tasks" }),
  );
  await user.click(close);
  expect(close).not.toBeInTheDocument();
});

it("closes the account menu with Escape", async () => {
  signInWithWorkspace(emptyContent);
  renderWithProvider(<UserButton />);
  await userEvent.click(await screen.findByRole("button", { name: /Jordan Lee/ }));
  expect(screen.getByText("Sign Out")).toBeInTheDocument();
  await act(() => userEvent.keyboard("{Escape}"));
  await waitFor(() => expect(screen.queryByText("Sign Out")).not.toBeInTheDocument());
});

it("asks before signing out would lose changes made offline", async () => {
  signInWithWorkspace({ ...emptyContent, tasks: [makeTask({ id: "a", title: "First" })] });
  let toggle = () => {};
  function Probe() {
    const { data, toggleTaskCompletion } = useWorkHub();
    toggle = () => toggleTaskCompletion("a");
    return <p>{data.tasks.length} tasks</p>;
  }
  renderWithProvider(
    <>
      <UserButton />
      <Probe />
    </>,
  );
  await screen.findByText("1 tasks");
  await settle();
  await act(async () => loseConnection());
  act(() => toggle());
  await settle();

  await userEvent.click(screen.getByRole("button", { name: /Jordan Lee/ }));
  await userEvent.click(screen.getByText("Sign Out"));
  const dialog = await screen.findByRole("dialog", { name: "Sign out without saving?" });
  await userEvent.click(within(dialog).getByRole("button", { name: "Cancel" }));
  expect(screen.getByRole("button", { name: /Jordan Lee/ })).toBeInTheDocument();
  expect(window.localStorage.getItem(UNSAVED_KEY)).not.toBeNull();
});

it("tells apart workspaces that share a name", () => {
  const workspace = (id: string, name: string, ownerId: string, ownerName?: string) => ({ id, name, ownerId, ownerName });
  const labels = labelWorkspaces(
    [
      workspace("1", "My Workspace", "me"),
      workspace("2", "My Workspace", "sam", "Sam"),
      workspace("3", "Design", "sam", "Sam"),
      workspace("4", "My Workspace", "me"),
    ],
    "me",
  ).map(({ label }) => label);
  expect(labels).toEqual(["My Workspace (yours) 1", "My Workspace (Sam)", "Design", "My Workspace (yours) 2"]);
});
