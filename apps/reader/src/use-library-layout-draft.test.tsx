// @vitest-environment happy-dom
import { act, type JSX } from "react";
import { afterEach, expect, it } from "vitest";

import { defaultLibraryView } from "./mdbase-library-views.js";
import { createRoot } from "./testing/i18n.js";
import { useLibraryLayoutDraft, type LibraryLayout } from "./use-library-layout-draft.js";

(globalThis as typeof globalThis & { IS_REACT_ACT_ENVIRONMENT: boolean }).IS_REACT_ACT_ENVIRONMENT =
  true;
const key = "mdbase-reader:library-layout:v1:library:all-sources";
let root: ReturnType<typeof createRoot> | undefined;
afterEach(() => {
  act(() => root?.unmount());
  root = undefined;
  document.body.replaceChildren();
  localStorage.clear();
});

function restored(stored: object): LibraryLayout {
  localStorage.setItem(key, JSON.stringify({ revision: null, ...stored }));
  let layout: LibraryLayout | undefined;
  function Harness(): JSX.Element {
    [layout] = useLibraryLayoutDraft("library", defaultLibraryView);
    return <></>;
  }
  const host = document.createElement("div");
  document.body.append(host);
  root = createRoot(host);
  act(() => root?.render(<Harness />));
  if (!layout) {
    throw new Error("The layout was not restored.");
  }
  return layout;
}

const sorted = { columnWidths: { opened: 180 }, sortField: "opened", sortDirection: "desc" };

it("moves a draft that kept the former default columns onto the view's new ones", () => {
  const layout = restored({
    layout: { ...sorted, columns: ["title", "published", "annotations", "opened", "status"] },
  });
  expect(layout.columns).toEqual(defaultLibraryView.configuration.columns);
  expect(layout.columns).not.toContain("published");
  // What the reader did choose stays.
  expect(layout).toMatchObject(sorted);
});

it("leaves columns the reader arranged, and a Published column added since, alone", () => {
  const arranged = ["title", "status", "published"];
  expect(restored({ layout: { ...sorted, columns: arranged } }).columns).toEqual(arranged);
  act(() => root?.unmount());
  const former = ["title", "published", "annotations", "opened", "status"];
  expect(restored({ format: 2, layout: { ...sorted, columns: former } }).columns).toEqual(former);
});
