/**
 * Sign-in and Private collection grants that return to the native app.
 *
 * Sign-in runs in the system browser (SFSafariViewController or a Custom Tab)
 * and returns through Reader's private-use scheme (RFC 8252), which the SDK
 * accepts because it is derived from the manifest ID `dev.mdbase.reader`.
 *
 * A grant approved from the Android app also runs in the system browser, so
 * Connect's https redirect opens Reader's web page there, not in the app. For a
 * grant the app asked for (the redirect carries `via=app`) that page hands
 * `state` and `code` to the app through the private-use scheme. The app rebuilds
 * the declared https redirect and passes it to the SDK, which checks `state` and
 * exchanges the code with the PKCE verifier only it holds: the code alone grants
 * nothing (RFC 8252 §8.1).
 */

export const READER_NATIVE_SCHEME = "dev.mdbase.reader:";
export const READER_NATIVE_RETURN_URL = "dev.mdbase.reader://auth/mdbase/callback";
export const READER_NATIVE_GRANT_HANDOFF_URL = "dev.mdbase.reader://auth/mdbase/grant";

const VIA = "via";
const APP = "app";

/** The manifest's grant redirect for the app, when this build declares one. */
export function nativeGrantReturnUrl(manifest: {
  readonly homepage: string;
  readonly redirect_uris: readonly string[];
}): string | null {
  const expected = new URL(`?${VIA}=${APP}`, manifest.homepage).href;
  return manifest.redirect_uris.includes(expected) ? expected : null;
}

function grantResult(params: URLSearchParams): URLSearchParams | null {
  const state = params.get("state");
  if (!state || (!params.has("code") && !params.has("error"))) {
    return null;
  }
  const result = new URLSearchParams();
  for (const [key, value] of params) {
    if (key !== VIA) {
      result.append(key, value);
    }
  }
  return result;
}

/** On the web page: where to send a grant result the app is waiting for. */
export function nativeGrantHandoff(url: URL): string | null {
  if (url.searchParams.get(VIA) !== APP) {
    return null;
  }
  const result = grantResult(url.searchParams);
  return result ? `${READER_NATIVE_GRANT_HANDOFF_URL}?${result.toString()}` : null;
}

function nativeUrl(value: string, pathname: string): URL | null {
  let url: URL;
  try {
    url = new URL(value);
  } catch {
    return null;
  }
  return url.protocol === READER_NATIVE_SCHEME &&
    url.host === "auth" &&
    url.pathname === pathname &&
    !url.username &&
    !url.password &&
    !url.hash
    ? url
    : null;
}

/** In the app: the https redirect the SDK is waiting for, or null when the
 * opened URL is not a grant hand-off. */
export function grantCallbackFromHandoff(value: string, grantReturnUrl: string): string | null {
  const url = nativeUrl(value, "/mdbase/grant");
  const result = url ? grantResult(url.searchParams) : null;
  if (!result) {
    return null;
  }
  const callback = new URL(grantReturnUrl);
  for (const [key, value] of result) {
    callback.searchParams.append(key, value);
  }
  return callback.href;
}

/** True for the sign-in return URL, with or without a grant result. */
export function isNativeSignInReturn(value: string): boolean {
  return nativeUrl(value, "/mdbase/callback") !== null;
}

/** A grant result carried directly on the sign-in return URL (iOS). */
export function grantResultOnReturn(value: string): string | null {
  const url = nativeUrl(value, "/mdbase/callback");
  return url && grantResult(url.searchParams) ? url.href : null;
}
