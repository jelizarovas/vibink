#!/usr/bin/env node

import { cp, lstat, rm, writeFile } from "node:fs/promises";
import { sourceFingerprint } from "./build-provenance.mjs";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";

const scriptsDirectory = dirname(fileURLToPath(import.meta.url));
const projectRoot = resolve(scriptsDirectory, "..");
const sourceDirectory = join(projectRoot, "extension");
const outputDirectory = join(projectRoot, "dist");

async function requireDirectory(directory, label) {
  let details;
  try {
    details = await lstat(directory);
  } catch {
    throw new Error(`${label} does not exist: ${directory}`);
  }

  if (!details.isDirectory()) {
    throw new Error(`${label} is not a directory: ${directory}`);
  }
}

await requireDirectory(sourceDirectory, "Extension source directory");
await rm(outputDirectory, { force: true, recursive: true });
await cp(sourceDirectory, outputDirectory, {
  errorOnExist: false,
  force: true,
  recursive: true,
});

console.log(`[build] Copied extension/ to dist/.`);
const buildInfo = { kind: process.argv.includes("--release-package") ? "release-package" : "local-build", sourceSha256: await sourceFingerprint(outputDirectory) };
await writeFile(join(outputDirectory, "build-info.js"), `export const BUILD_INFO = Object.freeze(${JSON.stringify(buildInfo)});\n`, "utf8");
