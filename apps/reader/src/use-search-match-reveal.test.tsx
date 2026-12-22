// @vitest-environment happy-dom
import { sourceId, type Annotation, type SourceId } from "@mdbase-reader/core";
import { act, useEffect } from "react";
import { afterEach, beforeEach, expect, it, vi } from "vitest";

import { createRoot } from "./testing/i18n.js";
import { useSearchMatchReveal } from "./use-search-match-reveal.js";

(globalThis as typeof globalThis & { IS_REACT_ACT_ENVIRONMENT: boolean }).IS_REACT_ACT_ENVIRONMENT =
  true;

const id = sourceId("s1");
const passage = {
  id: "a1",
  path: "annotations/passage.md",
  target: { html: { css: "p" }, quote: { exact: "The marsh" } },
} as unknown as Annotation;
const comment = { id: "a2", path: "annotations/comment.md" } as unknown as Annotation;
const ready = { status: "ready" as const, value: [passage, comment] };
const open = vi.fn();
const select = vi.fn();
let root: ReturnType<typeof createRoot>;
const hook: { reveal?: ReturnType<typeof useSearchMatchReveal> } = {};
const reveal = (source: SourceId, path: string | undefined): void => hook.reveal!(source, path);

function Harness(props: {
  readonly active: SourceId | null;
  readonly surface: boolean;
  readonly annotations: Parameters<typeof useSearchMatchReveal>[2];
}): null {
  const current = useSearchMatchReveal(
    { sourceId: props.active, canOpenAnnotation: props.surface, open, select },
    props.active,
    props.annotations,
  );
  useEffect(() => {
    hook.reveal = current;
  });
  return null;
}
function render(
  active: SourceId | null,
  surface = true,
  annotations: typeof ready | null = ready,
): void {
  act(() =>
    root.render(
      <Harness
        active={active}
        surface={surface}
        annotations={annotations ?? { status: "loading" }}
      />,
    ),
  );
}
beforeEach(() => {
  vi.clearAllMocks();
  root = createRoot(document.createElement("div"));
  render(null);
});
afterEach(() => act(() => root.unmount()));

it("goes to the matched passage once its document and annotations are ready", () => {
  reveal(id, passage.path);
  render(id, false, null);
  render(id, true, null);
  render(id, false);
  expect(open).not.toHaveBeenCalled();
  render(id);
  render(id);
  expect(open).toHaveBeenCalledExactlyOnceWith(passage);
});

it("selects a matched comment that has no passage, without trying to go to one", () => {
  reveal(id, comment.path);
  render(id, false);
  expect(select).toHaveBeenCalledExactlyOnceWith(comment);
  expect(open).not.toHaveBeenCalled();
});

it("forgets a match whose source was left before its document opened", () => {
  reveal(id, passage.path);
  render(id, false);
  render(sourceId("s2"));
  render(id);
  expect(open).not.toHaveBeenCalled();
});

it("shows nothing for a note match, another source or an annotation that has gone", () => {
  reveal(id, passage.path);
  render(sourceId("s2"));
  reveal(id, undefined);
  render(id);
  reveal(id, "annotations/gone.md");
  render(id);
  expect(open).not.toHaveBeenCalled();
  expect(select).not.toHaveBeenCalled();
});
