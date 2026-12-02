import { describe, expect, it } from "vitest";

import { responseBytes } from "./native-http.js";

const decode = (bytes: Uint8Array): string => new TextDecoder().decode(bytes);

describe("native HTTP response bodies", () => {
  it("decodes base64 bodies, including binary ones", () => {
    expect(decode(responseBytes(btoa("%PDF-1.7")))).toBe("%PDF-1.7");
    expect([...responseBytes(btoa(String.fromCharCode(0, 255, 128)))]).toEqual([0, 255, 128]);
  });

  it("re-serialises JSON bodies the bridge has already parsed", () => {
    expect(JSON.parse(decode(responseBytes({ html: "<p>", ok: true })))).toEqual({
      html: "<p>",
      ok: true,
    });
    expect(decode(responseBytes(null))).toBe("");
  });

  it("keeps text bodies as text", () => {
    expect(decode(responseBytes("Service unavailable", true))).toBe("Service unavailable");
  });
});
