import { render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import InviteContent from "@/app/invite/InviteContent";
import { WorkHubProvider } from "@/lib/work-hub-store";
import {
  acceptInvite,
  cancelInvite,
  createInvite,
  leaveWorkspace,
  removeMember,
} from "@/lib/workspaces";
import { denyWrites, failSignIn, listDocs, neverConfirmWrites, readDoc, seedDoc, setFakeUser } from "@/test/fakes/firebase-fake";
import { giveWorkspaceTo, settle, signInWithWorkspace, testUser, TEST_WORKSPACE_ID, workspaceDocPath } from "@/test/test-utils";

vi.mock("next/navigation", async (original) => ({
  ...(await original<typeof import("next/navigation")>()),
  usePathname: () => "/invite/link",
  useRouter: () => ({ push: vi.fn() }),
}));

const sam = { uid: "sam", email: "sam@example.com", displayName: "Sam", photoURL: null };
const kim = { ...sam, uid: "kim" };
const members = () => readDoc(workspaceDocPath())?.members as Record<string, { role: string }>;

beforeEach(() => {
  signInWithWorkspace();
});

describe("invite links", () => {
  it("let one person in, once", async () => {
    const link = await createInvite(testUser.uid, TEST_WORKSPACE_ID);
    expect(await acceptInvite(sam, link)).toBe("joined");
    expect(members().sam).toMatchObject({ role: "member", inviteId: link });
    expect(readDoc("users/sam")).toMatchObject({ currentWorkspaceId: TEST_WORKSPACE_ID });

    expect(await acceptInvite(kim, link)).toBe("used");
    expect(members().kim).toBeUndefined();
  });

  it("open the workspace only after the server has let the person in", async () => {
    const link = await createInvite(testUser.uid, TEST_WORKSPACE_ID);
    denyWrites([workspaceDocPath()]);
    await expect(acceptInvite(sam, link)).rejects.toThrow(/permissions/);
    expect(readDoc("users/sam")).toBeUndefined();
    expect(readDoc(`invites/${link}`)).toMatchObject({ status: "active" });
  });

  it("stop working when cancelled, expired, or made before links expired", async () => {
    const link = await createInvite(testUser.uid, TEST_WORKSPACE_ID);
    await cancelInvite(link);
    expect(await acceptInvite(sam, link)).toBe("used");

    const base = { workspaceId: TEST_WORKSPACE_ID, createdBy: testUser.uid, status: "active" };
    seedDoc("invites/late", { ...base, expiresAt: new Date(Date.now() - 1000) });
    seedDoc("invites/old", base);
    expect(await acceptInvite(sam, "late")).toBe("expired");
    expect(await acceptInvite(sam, "old")).toBe("expired");
    expect(await acceptInvite(sam, "missing")).toBe("invalid");
  });

  it("do not cost the owner their role when they open their own link", async () => {
    const link = await createInvite(testUser.uid, TEST_WORKSPACE_ID);
    expect(await acceptInvite(testUser, link)).toBe("already-member");
    expect(members()[testUser.uid].role).toBe("owner");
    expect(await acceptInvite(sam, link)).toBe("joined");
  });

  it("do not leave a new person with an empty workspace of their own", async () => {
    const link = await createInvite(testUser.uid, TEST_WORKSPACE_ID);
    setFakeUser(sam);
    render(
      <WorkHubProvider>
        <InviteContent inviteId={link} />
      </WorkHubProvider>,
    );
    await waitFor(() => expect(members().sam).toBeDefined());
    await settle();
    expect(screen.queryByText("This link did not work")).not.toBeInTheDocument();
    expect([...listDocs("workspaces").keys()]).toEqual([TEST_WORKSPACE_ID]);
  });

  it("are not held up by the warning about unsaved changes", async () => {
    const link = await createInvite(testUser.uid, TEST_WORKSPACE_ID);
    const privateDoc = `private_workspaces/${TEST_WORKSPACE_ID}_sam`;
    setFakeUser(sam);
    neverConfirmWrites([privateDoc]);
    render(
      <WorkHubProvider>
        <InviteContent inviteId={link} />
      </WorkHubProvider>,
    );
    await waitFor(() => expect(readDoc(privateDoc)).toBeDefined());
    await settle();

    const leaving = new Event("beforeunload", { cancelable: true });
    window.dispatchEvent(leaving);
    expect(leaving.defaultPrevented).toBe(false);
  });

  it.each([
    ["auth/popup-closed-by-user", /sign-in cancelled/i],
    ["auth/network-request-failed", /check your internet connection/i],
  ])("say why signing in failed (%s)", async (code, message) => {
    vi.spyOn(console, "error").mockImplementation(() => {});
    setFakeUser(null);
    failSignIn(code);
    render(
      <WorkHubProvider>
        <InviteContent inviteId="link" />
      </WorkHubProvider>,
    );
    await userEvent.click(await screen.findByRole("button", { name: "Sign in to continue" }));
    expect(await screen.findByRole("alert")).toHaveTextContent(message);
    expect(screen.getByRole("button", { name: "Sign in to continue" })).toBeEnabled();
  });
});

it("removes only the chosen member", async () => {
  const link = await createInvite(testUser.uid, TEST_WORKSPACE_ID);
  await acceptInvite(sam, link);
  await removeMember(TEST_WORKSPACE_ID, "sam");
  expect(Object.keys(members())).toEqual([testUser.uid]);
});

it("lets a member leave, and takes the workspace off their list", async () => {
  giveWorkspaceTo("user-2");
  await leaveWorkspace(testUser.uid, TEST_WORKSPACE_ID);
  expect(Object.keys(members())).toEqual(["user-2"]);
  expect(readDoc(`users/${testUser.uid}`)).toMatchObject({ currentWorkspaceId: null, workspaceIds: [] });
});
