#!/usr/bin/env node
// Copies the Reader web build into the native shells' web directory.
//
// The app store delivers native releases, so the shells carry no offline-shell
// service worker: its registration script is replaced with a no-op, and
// Cloudflare Pages routing files are left out. Everything else is the web build,
// byte for byte.
import { cp, readdir, rm, stat, writeFile } from "node:fs/promises";
import { resolve } from "node:path";

const root = resolve(import.meta.dirname, "..");
const source = resolve(root, "../reader/dist");
const target = resolve(root, "www");

const PAGES_ONLY = new Set(["_redirects", "_routes.json", "_headers"]);
const SHELL_REGISTRATION = "mdbase-shell-register.js";

try {
  await stat(resolve(source, "index.html"));
} catch {
  throw new Error(
    `No Reader build at ${source}. Build it first, for example: pnpm --filter @mdbase-reader/app build`,
  );
}

await rm(target, { recursive: true, force: true });
await cp(source, target, {
  recursive: true,
  filter: (path) => !PAGES_ONLY.has(path.slice(source.length + 1)),
});
const entries = new Set(await readdir(target));
if (entries.has(SHELL_REGISTRATION)) {
  await writeFile(
    resolve(target, SHELL_REGISTRATION),
    "// The native shells are updated by the app store, not an offline-shell worker.\n",
  );
}
console.log(`Copied the Reader build to ${target}`);
