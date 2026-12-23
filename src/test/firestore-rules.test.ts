/**
 * Invite rules, run against the real rules engine in the Firestore emulator:
 *
 *   npm run test:rules
 *
 * The emulator needs Java, so a plain `npm test` skips this file. It uses the
 * emulator's REST API directly because the setup file replaces the Firebase SDK
 * with in-memory fakes, which do not evaluate rules.
 */

const host = process.env.FIRESTORE_EMULATOR_HOST;
const project = process.env.GCLOUD_PROJECT ?? "demo-work-hub";
const documents = `projects/${project}/databases/(default)/documents`;

/** The emulator treats this token as an admin and skips the rules. */
const ADMIN = "owner";

type Json = string | { [key: string]: Json };

function toValue(value: Json): object {
  return typeof value === "string"
    ? { stringValue: value }
    : { mapValue: { fields: toFields(value) } };
}

function toFields(data: { [key: string]: Json }) {
  return Object.fromEntries(Object.entries(data).map(([key, value]) => [key, toValue(value)]));
}

/** An unsigned token, which only the emulator accepts. */
function tokenFor(uid: string) {
  const encode = (part: object) => Buffer.from(JSON.stringify(part)).toString("base64url");
  const now = Math.floor(Date.now() / 1000);
  const payload = {
    iss: `https://securetoken.google.com/${project}`,
    aud: project,
    sub: uid,
    user_id: uid,
    iat: now,
    exp: now + 3600,
    auth_time: now,
    firebase: { sign_in_provider: "custom", identities: {} },
  };
  return `${encode({ alg: "none", typ: "JWT" })}.${encode(payload)}.`;
}

/** Writes a document and returns the HTTP status: 200 allowed, 403 denied. */
async function write(
  token: string,
  path: string,
  data: { [key: string]: Json },
  updateFields: string[] = [],
) {
  const query = updateFields
    .map((field) => `updateMask.fieldPaths=${encodeURIComponent(field)}`)
    .join("&");
  const response = await fetch(`http://${host}/v1/${documents}/${path}?${query}`, {
    method: "PATCH",
    headers: { Authorization: `Bearer ${token}`, "Content-Type": "application/json" },
    body: JSON.stringify({ fields: toFields(data) }),
  });
  return response.status;
}

async function seed(path: string, data: { [key: string]: Json }) {
  expect(await write(ADMIN, path, data)).toBe(200);
}

function join(uid: string, workspaceId: string, inviteId: string, role = "member") {
  return write(
    tokenFor(uid),
    `workspaces/${workspaceId}`,
    { members: { [uid]: { uid, role, inviteId } } },
    [`members.${uid}`],
  );
}

describe.skipIf(!host)("invite rules", () => {
  beforeEach(async () => {
    await fetch(`http://${host}/emulator/v1/${documents}`, { method: "DELETE" });

    for (const [id, ownerId] of [
      ["victim", "alice"],
      ["attackers", "mallory"],
    ]) {
      await seed(`workspaces/${id}`, {
        ownerId,
        members: { [ownerId]: { uid: ownerId, role: "owner" } },
      });
    }
    await seed("invites/real", { workspaceId: "victim", createdBy: "alice", status: "active" });
    await seed("invites/own", { workspaceId: "attackers", createdBy: "mallory", status: "active" });
  });

  it("admits someone holding a real invite, as a member only", async () => {
    expect(await join("bob", "victim", "real", "owner")).toBe(403);
    expect(await join("bob", "victim", "real")).toBe(200);
  });

  it("does not let an invite be re-pointed at another workspace", async () => {
    const status = await write(tokenFor("mallory"), "invites/own", { workspaceId: "victim" }, [
      "workspaceId",
    ]);
    expect(status).toBe(403);
    expect(await join("mallory", "victim", "own")).toBe(403);
  });

  it("does not let an invite be handed to another creator", async () => {
    const status = await write(tokenFor("mallory"), "invites/own", { createdBy: "alice" }, [
      "createdBy",
    ]);
    expect(status).toBe(403);
  });

  it("rejects an invite that was re-pointed before updates were restricted", async () => {
    await seed("invites/forged", {
      workspaceId: "victim",
      createdBy: "mallory",
      status: "active",
    });
    expect(await join("mallory", "victim", "forged")).toBe(403);
  });

  it("does not let anyone create an invite for a workspace they do not own", async () => {
    const forged = { workspaceId: "victim", createdBy: "mallory", status: "active" };
    expect(await write(tokenFor("mallory"), "invites/new", forged)).toBe(403);
  });

  it("lets only the creator revoke an invite, after which it admits nobody", async () => {
    const revoke = (uid: string) =>
      write(tokenFor(uid), "invites/real", { status: "revoked" }, ["status"]);
    expect(await revoke("mallory")).toBe(403);
    expect(await revoke("alice")).toBe(200);
    expect(await join("bob", "victim", "real")).toBe(403);
  });
});
