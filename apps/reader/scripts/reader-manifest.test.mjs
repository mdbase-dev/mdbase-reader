import assert from "node:assert/strict";
import test from "node:test";

import { buildReaderManifest } from "./reader-manifest.mjs";

test("Reader manifest declares exact installation origins for every environment", async () => {
  const manifest = await buildReaderManifest();
  assert.deepEqual(manifest.installation_origins, {
    lab: {
      "app-runtime": ["https://lab.mdbase-reader.pages.dev"],
      mobile: ["capacitor://lab.mdbase-reader.pages.dev"],
    },
    staging: {
      "app-runtime": ["https://staging.mdbase-reader.pages.dev"],
      mobile: ["capacitor://staging.mdbase-reader.pages.dev"],
    },
    production: {
      "app-runtime": ["https://reader.mdbase.dev"],
      mobile: ["capacitor://reader.mdbase.dev"],
    },
  });
});

test("Reader manifest declares the web, Android hand-off and native sign-in redirects", async () => {
  const manifest = await buildReaderManifest();
  assert.deepEqual(manifest.redirect_uris, [
    "https://reader.mdbase.dev/",
    "https://reader.mdbase.dev/?via=app",
    "dev.mdbase.reader://auth/mdbase/callback",
  ]);
});

test("installation origins keep the same app identity and capability scopes", async () => {
  const production = await buildReaderManifest();
  const staging = await buildReaderManifest({
    origin: "https://staging.mdbase-reader.pages.dev",
  });
  assert.equal(staging.homepage, "https://staging.mdbase-reader.pages.dev/");
  assert.deepEqual(staging.installation_origins, production.installation_origins);
  assert.equal(staging.id, production.id);
  assert.deepEqual(staging.requirements, production.requirements);
});
