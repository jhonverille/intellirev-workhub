/**
 * Next asks for a page's preload files as `tasks/__next.a.b.txt`, but an export
 * made on Windows writes them as `tasks/__next.a/b.txt`, because Next only
 * replaces forward slashes when it builds the name. Every preload was then a
 * 404 on the live site. This renames them; on other systems it finds nothing.
 */
import { readdirSync, renameSync, rmSync } from "node:fs";
import path from "node:path";

const outDir = path.resolve(process.argv[2] ?? "out");

function filesUnder(dir) {
  return readdirSync(dir, { withFileTypes: true }).flatMap((entry) => {
    const full = path.join(dir, entry.name);
    return entry.isDirectory() ? filesUnder(full) : [full];
  });
}

function flatten(dir) {
  let count = 0;
  for (const entry of readdirSync(dir, { withFileTypes: true })) {
    if (!entry.isDirectory() || entry.name === "_next") continue;
    const full = path.join(dir, entry.name);
    if (!entry.name.startsWith("__next.")) {
      count += flatten(full);
      continue;
    }
    for (const file of filesUnder(full)) {
      renameSync(file, path.join(dir, path.relative(dir, file).split(path.sep).join(".")));
      count += 1;
    }
    rmSync(full, { recursive: true });
  }
  return count;
}

const renamed = flatten(outDir);
if (renamed > 0) console.log(`Renamed ${renamed} preload files.`);
