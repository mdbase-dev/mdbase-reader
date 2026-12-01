// @vitest-environment happy-dom
// @vitest-environment-options {"url": "https://reader.mdbase.dev/"}
import { createReaderMdbase, type Mdbase } from "@mdbase-reader/connect/native";
import { afterEach, expect, it, vi } from "vitest";

import { version } from "../package.json";

import manifest from "./generated/mdbase-app.json";

vi.mock(import("@mdbase-dev/sdk"), async (importOriginal) => {
  const sdk = await importOriginal();
  return { ...sdk, createMdbase: vi.fn(sdk.createMdbase) };
});

afterEach(() => {
  vi.unstubAllGlobals();
  vi.unstubAllEnvs();
  vi.resetModules();
});

async function readerSdk(): Promise<() => Mdbase> {
  return (await import("./sdk-application.js")).readerSdk;
}

it("constructs the live entry on its own origin without IO and leaves the phase to start()", async () => {
  // Present but never used: construction must not allocate a Worker or channel.
  const worker = vi.fn(() => {
    throw new Error("No test Worker allocation");
  });
  const channel = vi.fn(() => {
    throw new Error("No test channel allocation");
  });
  vi.stubGlobal("Worker", worker);
  vi.stubGlobal("MessageChannel", channel);
  const entry = createReaderMdbase({ environment: "lab", manifest, version });
  expect(entry.getSnapshot().status).toBe("not_started");
  expect(worker).not.toHaveBeenCalled();
  expect(channel).not.toHaveBeenCalled();
  await entry.close();
});

it("selects the native entry for production with the production environment", async () => {
  vi.stubEnv("VITE_MDBASE_ENV", "production");
  // Present but never used: construction must not allocate a Worker or channel.
  vi.stubGlobal(
    "Worker",
    vi.fn(() => {
      throw new Error("No test Worker allocation");
    }),
  );
  vi.stubGlobal(
    "MessageChannel",
    vi.fn(() => {
      throw new Error("No test channel allocation");
    }),
  );
  const sdk = await import("@mdbase-dev/sdk");
  // The committed bundled manifest declares the production origin.
  const entry = (await readerSdk())();
  expect(vi.mocked(sdk.createMdbase).mock.lastCall?.[0].version).toBe(version);
  expect(entry.getSnapshot().status).toBe("not_started");
  await entry.close();
});

it("never retargets a staging build onto the bundled production manifest", async () => {
  vi.stubEnv("VITE_MDBASE_ENV", "staging");
  await expect(async () => (await readerSdk())()).rejects.toThrow(/staging/u);
});

it("refuses an unknown build environment instead of choosing an entry", async () => {
  vi.stubEnv("VITE_MDBASE_ENV", "qa");
  await expect(async () => (await readerSdk())()).rejects.toThrow(/Unsupported/u);
});
