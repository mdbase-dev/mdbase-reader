import { describe, expect, it } from "vitest";

import { nativeAppOrigin, nativeShellPlatform } from "./native-shell.js";

describe("native shell detection", () => {
  it("is the web without a native Capacitor bridge", () => {
    expect(nativeShellPlatform(undefined)).toBeNull();
    expect(
      nativeShellPlatform({ isNativePlatform: () => false, getPlatform: () => "web" }),
    ).toBeNull();
  });

  it("names the native platform the bridge reports", () => {
    expect(nativeShellPlatform({ isNativePlatform: () => true, getPlatform: () => "ios" })).toBe(
      "ios",
    );
    expect(
      nativeShellPlatform({ isNativePlatform: () => true, getPlatform: () => "android" }),
    ).toBe("android");
    expect(
      nativeShellPlatform({ isNativePlatform: () => true, getPlatform: () => "electron" }),
    ).toBeNull();
  });

  it("runs iOS on capacitor:// and Android on the deployment origin", () => {
    expect(nativeAppOrigin("production", "ios")).toBe("capacitor://reader.mdbase.dev");
    expect(nativeAppOrigin("production", "android")).toBe("https://reader.mdbase.dev");
    expect(nativeAppOrigin("lab", "ios")).toBe("capacitor://lab.mdbase-reader.pages.dev");
  });
});
