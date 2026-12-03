import { createReaderMdbase } from "@mdbase-reader/connect/native/application";

import { assertReaderManifestOrigin, readerBuildEnvironment } from "./build-environment.js";
import bundledManifest from "./generated/mdbase-app.json";

import type { NativeShell } from "./native-shell.js";
import type { Mdbase } from "@mdbase-reader/connect/native";

let entry: Mdbase | null = null;

/**
 * The one mdbase entry for this page, from the bundled canonical manifest. It is
 * created on first use (construction is IO-free) and never closed by the UI;
 * registration, Worker and storage start on `start()`. The SDK environment is
 * this build's exact environment, and a manifest bundled for another
 * environment's origin refuses instead of being retargeted. In a native shell the
 * entry runs under the shell's app origin and signs in through the system browser.
 */
export function readerSdk(native?: Pick<NativeShell, "origin" | "signIn">): Mdbase {
  if (!entry) {
    const environment = readerBuildEnvironment(import.meta.env.VITE_MDBASE_ENV);
    assertReaderManifestOrigin(environment, bundledManifest.homepage);
    entry = createReaderMdbase({
      environment,
      manifest: bundledManifest,
      ...(native ? { origin: native.origin, signIn: native.signIn } : {}),
    });
  }
  return entry;
}

export { bundledManifest as readerManifest };
