import { describe, expect, it } from "vitest";

import {
  grantCallbackFromHandoff,
  grantResultOnReturn,
  isNativeSignInReturn,
  nativeGrantHandoff,
  nativeGrantReturnUrl,
} from "./grant-return.js";

const manifest = {
  homepage: "https://reader.mdbase.dev/",
  redirect_uris: [
    "https://reader.mdbase.dev/",
    "https://reader.mdbase.dev/?via=app",
    "dev.mdbase.reader://auth/mdbase/callback",
  ],
};

describe("native grant return", () => {
  it("uses the declared via=app redirect, and none when it is not declared", () => {
    expect(nativeGrantReturnUrl(manifest)).toBe("https://reader.mdbase.dev/?via=app");
    expect(
      nativeGrantReturnUrl({ ...manifest, redirect_uris: ["https://reader.mdbase.dev/"] }),
    ).toBeNull();
  });

  it("hands an app grant from the web page to the app without the via marker", () => {
    expect(nativeGrantHandoff(new URL("https://reader.mdbase.dev/?via=app&state=s1&code=c1"))).toBe(
      "dev.mdbase.reader://auth/mdbase/grant?state=s1&code=c1",
    );
    expect(
      nativeGrantHandoff(new URL("https://reader.mdbase.dev/?via=app&state=s1&error=denied")),
    ).toBe("dev.mdbase.reader://auth/mdbase/grant?state=s1&error=denied");
  });

  it("leaves web popups and incomplete results on the web page", () => {
    expect(nativeGrantHandoff(new URL("https://reader.mdbase.dev/?state=s1&code=c1"))).toBeNull();
    expect(nativeGrantHandoff(new URL("https://reader.mdbase.dev/?via=app&code=c1"))).toBeNull();
    expect(nativeGrantHandoff(new URL("https://reader.mdbase.dev/?via=app&state=s1"))).toBeNull();
  });

  it("rebuilds the declared https redirect from a hand-off in the app", () => {
    expect(
      grantCallbackFromHandoff(
        "dev.mdbase.reader://auth/mdbase/grant?state=s1&code=c1",
        "https://reader.mdbase.dev/?via=app",
      ),
    ).toBe("https://reader.mdbase.dev/?via=app&state=s1&code=c1");
  });

  it("refuses hand-offs on other schemes, hosts, paths or with credentials", () => {
    for (const url of [
      "dev.other.app://auth/mdbase/grant?state=s1&code=c1",
      "dev.mdbase.reader://evil/mdbase/grant?state=s1&code=c1",
      "dev.mdbase.reader://auth/mdbase/callback?state=s1&code=c1",
      "dev.mdbase.reader://user:pass@auth/mdbase/grant?state=s1&code=c1",
      "dev.mdbase.reader://auth/mdbase/grant?state=s1&code=c1#fragment",
      "not a url",
    ]) {
      expect(grantCallbackFromHandoff(url, "https://reader.mdbase.dev/?via=app")).toBeNull();
    }
  });

  it("recognises the sign-in return and a grant result carried on it", () => {
    expect(isNativeSignInReturn("dev.mdbase.reader://auth/mdbase/callback")).toBe(true);
    expect(isNativeSignInReturn("dev.mdbase.reader://auth/mdbase/grant")).toBe(false);
    expect(grantResultOnReturn("dev.mdbase.reader://auth/mdbase/callback")).toBeNull();
    expect(grantResultOnReturn("dev.mdbase.reader://auth/mdbase/callback?state=s&code=c")).toBe(
      "dev.mdbase.reader://auth/mdbase/callback?state=s&code=c",
    );
  });
});
