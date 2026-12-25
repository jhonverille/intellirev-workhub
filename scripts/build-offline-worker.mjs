/** Writes the exported site's list of files into its offline worker. */
import { createHash } from "node:crypto";
import { readdirSync, readFileSync, writeFileSync } from "node:fs";
import path from "node:path";

const outDir = path.resolve(process.argv[2] ?? "out");
const NAME = "offline-worker.js";
/** An invite cannot be accepted offline, and nobody opens an error page. */
const SKIPPED = /^\/(404|_not-found|invite)(\.|\/|$)/;

/** Hosting serves `tasks.html` as `/tasks`, and redirects from the longer name. */
const toAddress = (file) => file.replace(/\.html$/, "").replace(/^\/index$/, "/");

const hash = createHash("sha256");
const files = readdirSync(outDir, { recursive: true, withFileTypes: true })
  .filter((entry) => entry.isFile() && entry.name !== NAME)
  .map((entry) => path.join(entry.parentPath, entry.name))
  .map((full) => ({ full, name: `/${path.relative(outDir, full).split(path.sep).join("/")}` }))
  .filter(({ name }) => !SKIPPED.test(name))
  .sort((a, b) => (a.name < b.name ? -1 : 1));
for (const { full, name } of files) hash.update(name).update(readFileSync(full));

const worker = readFileSync(new URL(NAME, import.meta.url), "utf8")
  .replace("__VERSION__", hash.digest("hex").slice(0, 16))
  .replace('["__FILES__"]', () => JSON.stringify(files.map(({ name }) => toAddress(name))));
writeFileSync(path.join(outDir, NAME), worker);
console.log(`Offline worker lists ${files.length} files.`);
