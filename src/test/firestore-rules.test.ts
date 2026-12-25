/**
 * The security rules, run against the real rules engine in the Firestore emulator:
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

type Json = string | boolean | Date | Json[] | { [key: string]: Json };

function toValue(value: Json): object {
  if (typeof value === "string") return { stringValue: value };
  if (typeof value === "boolean") return { booleanValue: value };
  if (value instanceof Date) return { timestampValue: value.toISOString() };
  if (Array.isArray(value)) return { arrayValue: { values: value.map(toValue) } };
  return { mapValue: { fields: toFields(value) } };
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

function call(token: string, url: string, method: string, body?: object) {
  return fetch(`http://${host}/v1/${url}`, {
    method,
    headers: { Authorization: `Bearer ${token}`, "Content-Type": "application/json" },
    body: body && JSON.stringify(body),
  });
}

type Data = { [key: string]: Json };
/** Without `fields` the document is replaced; with them, only those change. */
type Write = { path: string; data: Data; fields?: string[] };

/** Every call returns the HTTP status: 200 allowed, 403 denied. */
async function commit(uid: string, writes: Write[]) {
  const response = await call(uid === ADMIN ? ADMIN : tokenFor(uid), `${documents}:commit`, "POST", {
    writes: writes.map(({ path, data, fields }) => ({
      update: { name: `${documents}/${path}`, fields: toFields(data) },
      ...(fields && { updateMask: { fieldPaths: fields } }),
    })),
  });
  return response.status;
}

const write = (uid: string, path: string, data: Data, fields?: string[]) =>
  commit(uid, [{ path, data, fields }]);
const change = (uid: string, path: string, data: Data) => write(uid, path, data, Object.keys(data));
const read = async (uid: string, path: string) =>
  (await call(tokenFor(uid), `${documents}/${path}`, "GET")).status;
const remove = async (uid: string, path: string) =>
  (await call(tokenFor(uid), `${documents}/${path}`, "DELETE")).status;

/** Runs a query on a collection the way the app's listeners do. */
async function list(
  uid: string,
  parent: string,
  collectionId: string,
  filter?: [field: string, op: "EQUAL" | "ARRAY_CONTAINS", value: string],
) {
  const response = await call(tokenFor(uid), `${documents}${parent && `/${parent}`}:runQuery`, "POST", {
    structuredQuery: {
      from: [{ collectionId }],
      ...(filter && {
        where: {
          fieldFilter: { field: { fieldPath: filter[0] }, op: filter[1], value: toValue(filter[2]) },
        },
      }),
    },
  });
  return response.status;
}

async function seed(path: string, data: Data) {
  expect(await write(ADMIN, path, data)).toBe(200);
}

const DAY = 24 * 60 * 60 * 1000;
const inDays = (days: number) => new Date(Date.now() + days * DAY);

function join(uid: string, workspaceId: string, inviteId: string, { role = "member", useUp = true } = {}) {
  const joining: Write = {
    path: `workspaces/${workspaceId}`,
    data: { members: { [uid]: { uid, role, inviteId } } },
    fields: [`members.${uid}`],
  };
  const using: Write = {
    path: `invites/${inviteId}`,
    data: { status: "used", usedBy: uid },
    fields: ["status", "usedBy"],
  };
  return commit(uid, useUp ? [joining, using] : [joining]);
}

beforeEach(async () => {
  if (!host) return;
  await fetch(`http://${host}/emulator/v1/${documents}`, { method: "DELETE" });
});

describe.skipIf(!host)("invite rules", () => {
  beforeEach(async () => {
    for (const [id, ownerId] of [
      ["victim", "alice"],
      ["attackers", "mallory"],
    ]) {
      await seed(`workspaces/${id}`, {
        ownerId,
        members: { [ownerId]: { uid: ownerId, role: "owner" } },
      });
    }
    const open = { status: "active", expiresAt: inDays(7) };
    await seed("invites/real", { workspaceId: "victim", createdBy: "alice", ...open });
    await seed("invites/own", { workspaceId: "attackers", createdBy: "mallory", ...open });
  });

  it("admits someone holding a real invite, as a member only", async () => {
    expect(await join("bob", "victim", "real", { role: "owner" })).toBe(403);
    expect(await join("bob", "victim", "real")).toBe(200);
  });

  it("admits one person per link", async () => {
    // Joining without using the link up would leave it open for others.
    expect(await join("bob", "victim", "real", { useUp: false })).toBe(403);
    expect(await join("bob", "victim", "real")).toBe(200);
    expect(await join("carol", "victim", "real")).toBe(403);
    expect(await change("alice", "invites/real", { status: "active" })).toBe(403);
  });

  it("does not admit anyone with an expired link, or one without an expiry", async () => {
    const link = { workspaceId: "victim", createdBy: "alice", status: "active" };
    await seed("invites/late", { ...link, expiresAt: inDays(-1) });
    await seed("invites/old", link);
    expect(await join("bob", "victim", "late")).toBe(403);
    expect(await join("bob", "victim", "old")).toBe(403);
  });

  it("does not let a stranger use up a link without joining", async () => {
    expect(await change("mallory", "invites/real", { status: "used", usedBy: "mallory" })).toBe(403);
  });

  it("does not let an invite be re-pointed at another workspace", async () => {
    expect(await change("mallory", "invites/own", { workspaceId: "victim" })).toBe(403);
    expect(await join("mallory", "victim", "own")).toBe(403);
  });

  it("does not let an invite be handed to another creator", async () => {
    expect(await change("mallory", "invites/own", { createdBy: "alice" })).toBe(403);
  });

  it("rejects an invite that was re-pointed before updates were restricted", async () => {
    await seed("invites/forged", {
      workspaceId: "victim",
      createdBy: "mallory",
      status: "active",
      expiresAt: inDays(7),
    });
    expect(await join("mallory", "victim", "forged")).toBe(403);
  });

  it("lets only the workspace owner create one, for a limited time", async () => {
    const link = { workspaceId: "victim", status: "active", expiresAt: inDays(7) };
    expect(await write("mallory", "invites/new", { ...link, createdBy: "mallory" })).toBe(403);
    expect(await write("alice", "invites/new", { ...link, createdBy: "alice", expiresAt: inDays(30) })).toBe(403);
    expect(await write("alice", "invites/new", { ...link, createdBy: "alice" })).toBe(200);
  });

  it("lets only the creator revoke an invite, after which it admits nobody", async () => {
    expect(await change("mallory", "invites/real", { status: "revoked" })).toBe(403);
    expect(await change("alice", "invites/real", { status: "revoked" })).toBe(200);
    expect(await join("bob", "victim", "real")).toBe(403);
  });

  it("lists links only to the person who made them", async () => {
    expect(await list("alice", "", "invites", ["createdBy", "EQUAL", "alice"])).toBe(200);
    expect(await list("mallory", "", "invites", ["createdBy", "EQUAL", "alice"])).toBe(403);
    expect(await list("mallory", "", "invites")).toBe(403);
  });
});

/** Alice owns the workspace; Bob, Carol and Dan are members; Mallory is not. */
describe.skipIf(!host)("workspace content rules", () => {
  const ws = "workspaces/w";
  const item = (ownerId: string, more: Data = {}): Data => ({
    title: "Title",
    status: "to do",
    ownerId,
    visibility: "public",
    assigneeIds: [],
    ...more,
  });

  beforeEach(async () => {
    const members = Object.fromEntries(
      ["alice", "bob", "carol", "dan"].map((uid) => [
        uid,
        { uid, role: uid === "alice" ? "owner" : "member" },
      ]),
    );
    await seed(ws, { ownerId: "alice", name: "Team", members });
    await seed(`${ws}/items/bobs`, item("bob", { assigneeIds: ["carol"] }));
    await seed(`${ws}/private_items/secret`, item("bob", { visibility: "private", assigneeIds: ["carol"] }));
    await seed(`${ws}/requests/r`, { fromId: "bob", toId: "carol" });
  });

  it("lets everyone read shared items, but only their owner and the workspace owner edit or delete them", async () => {
    const bobs = `${ws}/items/bobs`;
    expect(await list("dan", ws, "items")).toBe(200);
    expect(await read("mallory", bobs)).toBe(403);
    for (const uid of ["carol", "dan", "mallory"]) {
      expect(await change(uid, bobs, { title: "Changed" })).toBe(403);
      expect(await change(uid, bobs, { deleted: true })).toBe(403);
      expect(await remove(uid, bobs)).toBe(403);
    }
    expect(await change("bob", bobs, { title: "Changed" })).toBe(200);
    expect(await change("alice", bobs, { deleted: true })).toBe(200);
    expect(await remove("alice", bobs)).toBe(200);
  });

  it("lets members delete what is already gone, and nobody else", async () => {
    for (const path of ["items/gone", "private_items/gone", "requests/gone"]) {
      expect(await remove("dan", `${ws}/${path}`)).toBe(200);
      expect(await remove("mallory", `${ws}/${path}`)).toBe(403);
    }
  });

  it("lets an assigned person move an item along and comment", async () => {
    const progress = { status: "done", completed: true, updates: [{ id: "1" }], updatedAt: "now" };
    expect(await change("carol", `${ws}/items/bobs`, progress)).toBe(200);
    expect(await change("carol", `${ws}/private_items/secret`, progress)).toBe(200);
    expect(await change("dan", `${ws}/items/bobs`, progress)).toBe(403);
  });

  it("lets a member accept an assignment for themself only", async () => {
    const bobs = `${ws}/items/bobs`;
    expect(await change("dan", bobs, { assigneeIds: ["carol", "alice"] })).toBe(403);
    expect(await change("dan", bobs, { assigneeIds: ["dan"] })).toBe(403);
    expect(await change("dan", bobs, { assigneeIds: ["carol", "dan"] })).toBe(200);
  });

  it("does not let an item change hands or be created in someone else's name", async () => {
    expect(await change("bob", `${ws}/items/bobs`, { ownerId: "dan" })).toBe(403);
    expect(await write("bob", `${ws}/items/new`, item("dan"))).toBe(403);
    expect(await write("bob", `${ws}/items/new`, item("bob"))).toBe(200);
    // Restoring a backup.
    expect(await write("alice", `${ws}/items/restored`, item("dan"))).toBe(200);
  });

  it("shows a private item only to its owner and the people it is shared with", async () => {
    const secret = `${ws}/private_items/secret`;
    expect(await read("bob", secret)).toBe(200);
    expect(await read("carol", secret)).toBe(200);
    for (const uid of ["alice", "dan", "mallory"]) expect(await read(uid, secret)).toBe(403);
    expect(await remove("carol", secret)).toBe(403);
    expect(await remove("alice", secret)).toBe(403);
    expect(await remove("bob", secret)).toBe(200);
  });

  it("allows exactly the private item queries the app makes", async () => {
    for (const uid of ["bob", "carol", "dan"]) {
      expect(await list(uid, ws, "private_items", ["ownerId", "EQUAL", uid])).toBe(200);
      expect(await list(uid, ws, "private_items", ["assigneeIds", "ARRAY_CONTAINS", uid])).toBe(200);
    }
    expect(await list("dan", ws, "private_items")).toBe(403);
    expect(await list("dan", ws, "private_items", ["ownerId", "EQUAL", "bob"])).toBe(403);
    expect(await list("mallory", ws, "private_items", ["ownerId", "EQUAL", "mallory"])).toBe(403);
  });

  it("creates private items for yourself, or in a private project shared with you", async () => {
    const isPrivate = { visibility: "private" };
    expect(await write("bob", `${ws}/private_items/1`, item("bob", isPrivate))).toBe(200);
    expect(await write("carol", `${ws}/private_items/2`, item("bob", { ...isPrivate, assigneeIds: ["carol"] }))).toBe(200);
    expect(await write("dan", `${ws}/private_items/3`, item("bob", isPrivate))).toBe(403);
    expect(await write("bob", `${ws}/private_items/4`, item("bob"))).toBe(403);
  });

  it("shows an assignment request only to the two people involved", async () => {
    expect(await list("bob", ws, "requests", ["fromId", "EQUAL", "bob"])).toBe(200);
    expect(await list("carol", ws, "requests", ["toId", "EQUAL", "carol"])).toBe(200);
    expect(await list("dan", ws, "requests")).toBe(403);
    expect(await read("alice", `${ws}/requests/r`)).toBe(403);
    expect(await write("dan", `${ws}/requests/x`, { fromId: "bob", toId: "dan" })).toBe(403);
    expect(await remove("dan", `${ws}/requests/r`)).toBe(403);
    expect(await remove("carol", `${ws}/requests/r`)).toBe(200);
  });

  // An empty value for a listed field deletes it.
  const dropMember = (uid: string, member: string) => write(uid, ws, {}, [`members.${member}`]);

  it("lets a member leave, and only the owner remove others or rename", async () => {
    expect(await dropMember("bob", "carol")).toBe(403);
    expect(await dropMember("alice", "carol")).toBe(200);
    expect(await read("carol", `${ws}/items/bobs`)).toBe(403);
    expect(await dropMember("bob", "bob")).toBe(200);
    expect(await change("dan", ws, { name: "Mine" })).toBe(403);
    expect(await change("dan", ws, { ownerId: "dan" })).toBe(403);
    expect(await change("alice", ws, { name: "New name" })).toBe(200);
  });

  it("records activity only in your own name", async () => {
    expect(await write("dan", `${ws}/activity/1`, { userId: "bob" })).toBe(403);
    expect(await write("dan", `${ws}/activity/1`, { userId: "dan" })).toBe(200);
  });
});
