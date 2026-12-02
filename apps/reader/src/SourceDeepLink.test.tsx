// @vitest-environment happy-dom
/* eslint-disable @typescript-eslint/require-await -- async act flushes React's queued work */
import { sourceId, type Annotation, type SourceSummary } from "@mdbase-reader/core";
import { act } from "react";
import { expect, it, vi } from "vitest";

import { requestedAnnotation, requestedSource, SourceDeepLink } from "./SourceDeepLink.js";
import { createRoot } from "./testing/i18n.js";

it("only resolves the source parameter for the requested collection", () => {
  const url = "https://reader.example/?collection=c1&source=s1";
  expect(requestedSource(url, "c1")).toBe("s1");
  expect(requestedSource(url, "c2")).toBeNull();
  expect(requestedSource("https://reader.example/?source=s1", "c1")).toBeNull();
});
it("only resolves the annotation parameter alongside a source, for the requested collection", () => {
  const url = "https://reader.example/?collection=c1&source=s1&annotation=notes%2Fa.md";
  expect(requestedAnnotation(url, "c1")).toBe("notes/a.md");
  expect(requestedAnnotation(url, "c2")).toBeNull();
  expect(
    requestedAnnotation("https://reader.example/?collection=c1&annotation=a", "c1"),
  ).toBeNull();
});
it.each(["s1", "sources/Original title.md"])(
  "opens the streamed source linked by %s exactly once",
  async (source) => {
    vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
    const host = document.createElement("div");
    const root = createRoot(host);
    const open = vi.fn();
    const url = new URL("https://reader.example/?collection=c1");
    url.searchParams.set("source", source);
    const sourceRef = requestedSource(url.href, "c1");
    const library = {
      collectionName: "[test] Library",
      connectionState: "connected" as const,
      sources: [] as SourceSummary[],
      sourceIndex: { complete: false, loaded: 0 },
    };
    try {
      await act(async () => {
        root.render(<SourceDeepLink sourceRef={sourceRef} library={library} open={open} />);
      });
      expect(open).not.toHaveBeenCalled();
      expect(host.textContent).toBe("");
      library.sources.push({
        id: sourceId("s1"),
        path: "sources/Original title.md",
        title: "Revised title",
      } as SourceSummary);
      await act(async () => {
        root.render(<SourceDeepLink sourceRef={sourceRef} library={{ ...library }} open={open} />);
      });
      await act(async () => {
        root.render(<SourceDeepLink sourceRef={sourceRef} library={{ ...library }} open={open} />);
      });
      expect(open).toHaveBeenCalledExactlyOnceWith("s1");
      await act(async () => {
        root.render(
          <SourceDeepLink
            sourceRef="missing"
            library={{ ...library, sourceIndex: { complete: true, loaded: 1 } }}
            open={open}
          />,
        );
      });
      expect(host.querySelector('[role="alert"]')?.textContent).toContain("not available");
    } finally {
      await act(async () => root.unmount());
      vi.unstubAllGlobals();
    }
  },
);
it("reveals the linked annotation once its source is active and its annotations have loaded", async () => {
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  const host = document.createElement("div");
  const root = createRoot(host);
  const open = vi.fn();
  const openAnnotation = vi.fn();
  const url =
    "https://reader.example/?collection=c1&source=sources%2FOriginal+title.md&annotation=notes%2Fa.md";
  const library = {
    collectionName: "[test] Library",
    connectionState: "connected" as const,
    sources: [
      {
        id: sourceId("s1"),
        path: "sources/Original title.md",
        title: "Revised title",
      } as SourceSummary,
    ],
    sourceIndex: { complete: true, loaded: 1 },
  };
  const annotation = { id: "a1", path: "notes/a.md", sourceId: "s1" } as unknown as Annotation;
  const render = (props: Partial<Parameters<typeof SourceDeepLink>[0]>): Promise<void> =>
    act(async () => {
      root.render(
        <SourceDeepLink
          sourceRef={requestedSource(url, "c1")}
          annotation={requestedAnnotation(url, "c1")}
          library={library}
          open={open}
          openAnnotation={openAnnotation}
          {...props}
        />,
      );
    });
  try {
    await render({});
    expect(open).toHaveBeenCalledExactlyOnceWith("s1");
    await render({ activeSourceId: sourceId("s1"), annotations: { status: "loading" } });
    expect(openAnnotation).not.toHaveBeenCalled();
    const ready = { status: "ready" as const, value: [annotation] };
    await render({ activeSourceId: sourceId("s1"), annotations: ready });
    await render({ activeSourceId: sourceId("s1"), annotations: { ...ready } });
    expect(openAnnotation).toHaveBeenCalledExactlyOnceWith(annotation);
    expect(host.textContent).toBe("");
    await render({ annotation: "gone.md", activeSourceId: sourceId("s1"), annotations: ready });
    expect(host.querySelector('[role="alert"]')?.textContent).toContain("not in this source");
  } finally {
    await act(async () => root.unmount());
    vi.unstubAllGlobals();
  }
});
