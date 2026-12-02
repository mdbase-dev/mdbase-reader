import { App } from "@capacitor/app";
import { Browser } from "@capacitor/browser";
import { Capacitor } from "@capacitor/core";

import {
  grantCallbackFromHandoff,
  grantResultOnReturn,
  isNativeSignInReturn,
  nativeGrantReturnUrl,
  READER_NATIVE_RETURN_URL,
} from "./grant-return.js";

/** The SDK's `signIn` option for the native shells (`MdbaseSignInOpener`). */
export interface NativeSignInOpener {
  readonly returnUrl: string;
  readonly grantReturnUrl?: string;
  open(url: string): Promise<void>;
  close(): Promise<void>;
}

export interface ReaderManifestRedirects {
  readonly homepage: string;
  readonly redirect_uris: readonly string[];
}

/** Sign-in and grants open in the system browser and return to the app. */
export function nativeSignInOpener(manifest: ReaderManifestRedirects): NativeSignInOpener {
  // iOS returns grants straight to the private-use scheme; Android's Custom
  // Tab goes through the declared https page, which hands the result back.
  const grantReturnUrl =
    Capacitor.getPlatform() === "android" ? nativeGrantReturnUrl(manifest) : null;
  return {
    returnUrl: READER_NATIVE_RETURN_URL,
    ...(grantReturnUrl ? { grantReturnUrl } : {}),
    open: (url) => Browser.open({ url }),
    close: () => Browser.close().catch(() => undefined),
  };
}

/** Hands a grant callback URL to the SDK flow waiting for it
 * (`deliverAppGrantCallback` from `@mdbase-dev/sdk/app-grant`). */
export type DeliverGrant = (url: string) => void | Promise<void>;

/**
 * Follow returns from the system browser, warm (`appUrlOpen`) and cold (the
 * launch URL). Sign-in codes are never exchanged here: a grant result goes to
 * the SDK flow waiting for it, which checks its state and holds the only PKCE
 * verifier. Returns a stop function.
 */
export function followNativeSignInReturn(
  manifest: ReaderManifestRedirects,
  foreground: () => void,
  deliverGrant: DeliverGrant,
): () => void {
  const { grantReturnUrl } = nativeSignInOpener(manifest);
  let active = true;
  // Read through a call: a stop may land while a grant is being delivered.
  const stopped = (): boolean => !active;
  const returned = async (url: string): Promise<void> => {
    if (stopped()) {
      return;
    }
    const grant =
      (grantReturnUrl ? grantCallbackFromHandoff(url, grantReturnUrl) : null) ??
      grantResultOnReturn(url);
    if (grant) {
      await Promise.resolve()
        .then(() => deliverGrant(grant))
        .catch(() => undefined);
    } else if (!isNativeSignInReturn(url)) {
      return;
    }
    if (stopped()) {
      return;
    }
    void Browser.close().catch(() => undefined);
    foreground();
  };
  const listener = App.addListener("appUrlOpen", ({ url }) => {
    void returned(url);
  });
  void App.getLaunchUrl()
    .then((launch) => (launch ? returned(launch.url) : undefined))
    .catch(() => undefined);
  return () => {
    active = false;
    void listener.then((handle) => handle.remove()).catch(() => undefined);
  };
}
