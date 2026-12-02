import { createWebPlatform, type ReaderPlatform } from "@mdbase-reader/platform";

let installed: ReaderPlatform | null = null;
let web: ReaderPlatform | null = null;

/** A native shell installs its platform services before the workspace opens. */
export function installReaderPlatform(platform: ReaderPlatform): void {
  installed = platform;
}

/** The platform services for this page: the native shell's, or the web's. */
export function readerPlatform(): ReaderPlatform {
  return installed ?? (web ??= createWebPlatform());
}
