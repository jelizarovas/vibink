import { createHash } from "node:crypto";
import { readdir, readFile } from "node:fs/promises";
import { join } from "node:path";

export async function sourceFingerprint(root) {
  const hash = createHash("sha256");
  async function visit(directory, prefix = "") {
    const entries = await readdir(directory, { withFileTypes: true });
    entries.sort((a, b) => a.name < b.name ? -1 : a.name > b.name ? 1 : 0);
    for (const entry of entries) {
      if (!prefix && entry.name === "build-info.js") continue;
      if (entry.isSymbolicLink()) throw new Error("Build input cannot contain links.");
      const relative = `${prefix}${entry.name}`;
      if (entry.isDirectory()) await visit(join(directory, entry.name), `${relative}/`);
      else if (entry.isFile()) { const bytes = await readFile(join(directory, entry.name)); hash.update(`${relative}\0${bytes.length}\0`); hash.update(bytes); }
    }
  }
  await visit(root);
  return hash.digest("hex");
}
