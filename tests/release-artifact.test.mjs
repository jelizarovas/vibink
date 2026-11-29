import assert from "node:assert/strict";
import test from "node:test";
import { cp, mkdir, mkdtemp, readdir, readFile, rm, writeFile } from "node:fs/promises";
import { join, relative, sep } from "node:path";
import { fileURLToPath } from "node:url";
import { spawnSync } from "node:child_process";
import { deflateRawSync } from "node:zlib";
import vm from "node:vm";
import { sourceFingerprint } from "../scripts/build-provenance.mjs";

test("publish verification accepts exact generated provenance and rejects altered source or metadata", async (t) => {
  const root = fileURLToPath(new URL("../", import.meta.url));
  const scratch = join(root, ".validation"); await mkdir(scratch, { recursive: true });
  const directory = await mkdtemp(join(scratch, "release-artifact-test-"));
  t.after(() => rm(directory, { recursive: true, force: true }));
  const tree = join(directory, "package"), zip = join(directory, "package.zip");
  await cp(join(root, "extension"), tree, { recursive: true });
  const releaseScript = await readFile(join(root, "scripts", "release.mjs"), "utf8");
  const zipFunctions = releaseScript.slice(releaseScript.indexOf("async function collectFiles"), releaseScript.indexOf("function publishGitHubRelease"));
  const context = vm.createContext({ readdir, readFile, writeFile, join, relative, sep, deflateRawSync, Buffer });
  vm.runInContext(zipFunctions, context);
  const provenance = `export const BUILD_INFO = Object.freeze(${JSON.stringify({ kind: "release-package", sourceSha256: await sourceFingerprint(join(root, "extension")) })});\n`;
  const verify = async () => {
    await context.createZip(tree, zip);
    return spawnSync(process.execPath, [join(root, "scripts", "verify-package.mjs"), zip, "extension"], { cwd: root, encoding: "utf8", windowsHide: true });
  };
  await writeFile(join(tree, "build-info.js"), provenance);
  let result = await verify(); assert.equal(result.status, 0, result.stderr);
  for (const invalid of [provenance.replace("release-package", "local-build"), provenance.replace(/[a-f0-9]{64}/, "0".repeat(64)), `${provenance}globalThis.unexpected = true;\n`]) {
    await writeFile(join(tree, "build-info.js"), invalid);
    result = await verify(); assert.notEqual(result.status, 0); assert.match(result.stderr, /build-info\.js/);
  }
  await writeFile(join(tree, "build-info.js"), provenance);
  await writeFile(join(tree, "content.js"), `${await readFile(join(tree, "content.js"), "utf8")}\n// unexpected change\n`);
  result = await verify(); assert.notEqual(result.status, 0); assert.match(result.stderr, /content\.js/);
});
