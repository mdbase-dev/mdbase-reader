// @vitest-environment happy-dom

import { afterEach, describe, expect, it, vi } from "vitest";

import {
  deleteMemoryPublicationResource,
  memoryPublicationResponse,
  publicationFetch,
  putMemoryPublicationResource,
} from "./epub-memory-resources.js";

const base = new URL("/__mdbase-reader/epub/session/", location.href).href;

afterEach(() => {
  deleteMemoryPublicationResource(`${base}OEBPS/chapter.xhtml`);
  vi.restoreAllMocks();
});

describe("EPUB resources held in page memory", () => {
  it("answers a held resource without the network, ignoring query and fragment", async () => {
    const network = vi.spyOn(globalThis, "fetch");
    putMemoryPublicationResource(
      `${base}OEBPS/chapter.xhtml`,
      new Blob(["<html/>"]),
      "application/xhtml+xml",
    );
    const response = await publicationFetch(`${base}OEBPS/chapter.xhtml?x=1#part`);
    expect(network).not.toHaveBeenCalled();
    expect(response.headers.get("content-type")).toBe("application/xhtml+xml");
    expect(response.headers.get("x-content-type-options")).toBe("nosniff");
    expect(await response.text()).toBe("<html/>");
  });

  it("answers HEAD without a body and forgets deleted resources", async () => {
    putMemoryPublicationResource(`${base}OEBPS/chapter.xhtml`, new Blob(["abc"]), "text/css");
    const head = memoryPublicationResponse(`${base}OEBPS/chapter.xhtml`, "HEAD");
    expect(head?.headers.get("content-length")).toBe("3");
    expect(await head?.text()).toBe("");
    deleteMemoryPublicationResource(`${base}OEBPS/chapter.xhtml`);
    expect(memoryPublicationResponse(`${base}OEBPS/chapter.xhtml`)).toBeNull();
  });

  it("passes other requests to fetch", async () => {
    const network = vi
      .spyOn(globalThis, "fetch")
      .mockResolvedValue(new Response("network", { status: 200 }));
    const response = await publicationFetch(`${base}missing.css`);
    expect(network).toHaveBeenCalledOnce();
    expect(await response.text()).toBe("network");
  });
});
