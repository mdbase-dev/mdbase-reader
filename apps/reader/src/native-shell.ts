import { readerDeploymentOrigins, type ReaderBuildEnvironment } from "./build-environment.js";

import type { Mdbase, MdbaseSignInOpener } from "@mdbase-reader/connect/native";

/** The bridge object Capacitor's native shells inject before any page script. */
interface CapacitorBridge {
  isNativePlatform?(): boolean;
  getPlatform?(): string;
}

export type NativeShellPlatform = "ios" | "android";

/**
 * The native shell this page runs in, or null on the web. Read from the
 * injected bridge so the web build loads no Capacitor code to find out.
 */
export function nativeShellPlatform(
  bridge: unknown = (globalThis as { Capacitor?: unknown }).Capacitor,
): NativeShellPlatform | null {
  const capacitor = bridge as CapacitorBridge | undefined;
  if (!capacitor?.isNativePlatform?.()) {
    return null;
  }
  const platform = capacitor.getPlatform?.();
  return platform === "ios" || platform === "android" ? platform : null;
}

/**
 * This page's app origin in a native shell. iOS pages run on
 * `capacitor://<host>`, which browsers may report as an opaque "null" origin;
 * Android pages run on the deployment's own https origin.
 */
export function nativeAppOrigin(
  environment: ReaderBuildEnvironment,
  platform: NativeShellPlatform,
): string {
  const deployment = new URL(readerDeploymentOrigins[environment]);
  return platform === "ios" ? `capacitor://${deployment.host}` : deployment.origin;
}

export interface NativeShell {
  readonly origin: string;
  readonly signIn: MdbaseSignInOpener;
  /** Follow sign-in and grant returns from the system browser. */
  follow(sdk: Mdbase): () => void;
}

/**
 * Prepare Reader for a native shell before its workspace loads: the shell's
 * platform services, Reader's capture service over native HTTP, and EPUB
 * resources held in memory (the WebViews run no service worker for the app).
 */
export async function startNativeShell(
  environment: ReaderBuildEnvironment,
  platform: NativeShellPlatform,
  manifest: { readonly homepage: string; readonly redirect_uris: readonly string[] },
): Promise<NativeShell> {
  const [native, { installReaderPlatform }, { routeCaptureService }, epub] = await Promise.all([
    import("@mdbase-reader/capacitor"),
    import("./reader-platform.js"),
    import("./web-capture-client.js"),
    import("@mdbase-reader/renderer-epub/resource-mode"),
  ]);
  installReaderPlatform(native.createCapacitorPlatform());
  routeCaptureService(native.nativeServiceFetch(readerDeploymentOrigins[environment]));
  epub.holdEpubResourcesInMemory();
  return {
    origin: nativeAppOrigin(environment, platform),
    signIn: native.nativeSignInOpener(manifest),
    follow: (sdk) =>
      native.followNativeSignInReturn(
        manifest,
        () => sdk.setForeground(true),
        async (url) => (await import("@mdbase-dev/sdk/app-grant")).deliverAppGrantCallback(url),
      ),
  };
}
