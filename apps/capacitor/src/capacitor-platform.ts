import { Browser } from "@capacitor/browser";
import { Directory, Filesystem } from "@capacitor/filesystem";
import { Share } from "@capacitor/share";
import { t } from "@lingui/core/macro";
import { BrowserStorage, pickBrowserFile } from "@mdbase-reader/platform";

import type { ReaderPlatform } from "@mdbase-reader/platform";

function blobToBase64(blob: Blob): Promise<string> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onerror = () => reject(reader.error ?? new Error(t`Could not read export data.`));
    reader.onload = () => {
      if (typeof reader.result !== "string") {
        reject(new Error(t`The export could not be encoded.`));
        return;
      }
      resolve(reader.result.split(",")[1] ?? "");
    };
    reader.readAsDataURL(blob);
  });
}

/** A file name that stays one path segment in the app's cache directory. */
function cacheFileName(name: string): string {
  const safe = name.replaceAll(/[\p{Cc}\\/:*?"<>|]/gu, "-").trim();
  return safe && safe !== "." && safe !== ".." ? safe : "export";
}

/**
 * The native shells keep the web app's storage (the WebView's own
 * `localStorage` and IndexedDB stay on the device with the app) and file
 * picking (the WebView offers the system document picker), and replace the
 * two things a WebView cannot do: downloads and opening another app's page.
 */
export function createCapacitorPlatform(): ReaderPlatform {
  return {
    kind: "capacitor",
    storage: new BrowserStorage(),
    pickFile: pickBrowserFile,
    async saveFile(name, blob) {
      // A WebView has no downloads folder. Write the export to the app's cache
      // and offer the system share sheet, where people can save it to Files,
      // Drive or another app.
      const written = await Filesystem.writeFile({
        path: `exports/${cacheFileName(name)}`,
        data: await blobToBase64(blob),
        directory: Directory.Cache,
        recursive: true,
      });
      try {
        await Share.share({ title: name, files: [written.uri] });
      } catch (reason) {
        // Closing the share sheet is not a failure.
        if (!/cancel/iu.test(reason instanceof Error ? reason.message : String(reason))) {
          throw reason;
        }
      }
    },
    async openExternal(url) {
      await Browser.open({ url: url.toString() });
    },
  };
}
