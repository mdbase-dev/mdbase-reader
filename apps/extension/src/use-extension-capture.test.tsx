// @vitest-environment happy-dom
/* eslint-disable @typescript-eslint/require-await -- async act flushes React's queued work */
import { act, useEffect } from "react";
import { afterEach, beforeEach, expect, it, vi, type Mock } from "vitest";

import { usePanelConnection } from "./panel-connection.js";
import { fakeChrome } from "./testing/fake-chrome.js";
import { createRoot, withI18n } from "./testing/i18n.js";
import { useExtensionCapture } from "./use-extension-capture.js";

import type { CitationPreview } from "./capture-citation.js";
import type { ExtensionCaptureController } from "./capture-controller.js";
import type * as CaptureModel from "./capture-model.js";
import type { Root } from "react-dom/client";

const mocks = vi.hoisted(() => ({
  start: vi.fn(),
  createSession: vi.fn(),
  save: vi.fn(),
  updateComment: vi.fn(),
  planDeletion: vi.fn(),
  reveal: vi.fn(),
  deleteAnnotation: vi.fn(),
  render: vi.fn(),
  select: vi.fn(),
  list: vi.fn(),
  sourceForUrl: vi.fn(),
  captureTab: vi.fn(),
  readSelection: vi.fn(),
  clearPageSelection: vi.fn(),
  prepareCitation: vi.fn(),
  rememberCollection: vi.fn(),
  signIn: vi.fn(),
  approve: vi.fn(),
  listeners: new Set<() => void>(),
}));
let current: Record<string, unknown> = {};
/** The SDK's public application snapshot with `selected` READY. */
function readySnapshot(selected: string): Record<string, unknown> {
  return {
    status: "ready",
    signIn: { state: "paired", accountEmail: "test@example.com" },
    collections: [
      { collectionId: "test", displayName: "[test] Library" },
      { collectionId: "other", displayName: "[test] Other" },
    ],
    selectedCollectionId: selected,
    selection: { state: "selected" },
    readiness: { checking: false, problem: null, assessment: { status: "ready", problem: null } },
  };
}
function publish(snapshot: Record<string, unknown>): void {
  current = snapshot;
  for (const listener of mocks.listeners) {
    listener();
  }
}
const application = {
  start: mocks.start,
  select: mocks.select,
  signIn: mocks.signIn,
  approve: mocks.approve,
  getSnapshot: (): Record<string, unknown> => current,
  subscribe: (listener: () => void): (() => void) => {
    mocks.listeners.add(listener);
    return () => mocks.listeners.delete(listener);
  },
};
// Like the real session: one adapter per READY connection.
const ready: {
  collectionId: string;
  annotations: { listForSource: typeof mocks.list };
  settings?: { highlightColors: () => Promise<unknown> };
} = { collectionId: "test", annotations: { listForSource: mocks.list } };
const extension = {
  application,
  connectedCollection: () => (current["status"] === "ready" ? ready : null),
  journalStorage: {},
  dispose: vi.fn(),
};
vi.mock("@mdbase-reader/connect", () => ({
  connectProblemMessage: (outcome: { problem?: { message: string } }) =>
    outcome.problem?.message ?? null,
}));
vi.mock("./connect-session.js", () => ({
  createExtensionSession: mocks.createSession,
  rememberCollection: mocks.rememberCollection,
}));
vi.mock("./capture-model.js", async (importOriginal) => {
  const { PlainError, plainMessage } = await importOriginal<typeof CaptureModel>();
  return {
    PlainError,
    plainMessage,
    problemMessage: (reason: Error) => reason.message,
    sourceForUrl: mocks.sourceForUrl,
  };
});
vi.mock("./capture-citation.js", () => ({ prepareCitation: mocks.prepareCitation }));
vi.mock("./save-capture.js", () => ({
  CaptureWriter: class {
    save = mocks.save;
    updateComment = mocks.updateComment;
    planDeletion = mocks.planDeletion;
    delete = mocks.deleteAnnotation;
  },
}));
vi.mock("./page-capture.js", () => ({
  captureTab: mocks.captureTab,
  readSelection: mocks.readSelection,
  clearPageSelection: mocks.clearPageSelection,
  watchTabSelection: () => Promise.resolve(),
  unwatchTabSelection: () => undefined,
  followPageKeys: () => () => undefined,
  fetchPdf: vi.fn(),
  renderAnnotations: mocks.render,
  revealAnnotation: mocks.reveal,
}));

const page = {
  kind: "html",
  pageTitle: "[test] Article",
  canonicalUrl: "https://example.com/",
  submittedUrl: "https://example.com/",
  selection: { exact: "quotation" },
};
let root: Root;
let controller: ExtensionCaptureController;
let chromeFake: ReturnType<typeof fakeChrome>;
function Harness(): null {
  // As in the side panel: one Connect session, with the capture for the shown tab.
  const current = useExtensionCapture(1, usePanelConnection());
  useEffect(() => {
    controller = current;
  }, [current]);
  return null;
}
async function mount(): Promise<void> {
  const host = document.createElement("div");
  document.body.append(host);
  root = createRoot(host);
  await act(async () => {
    root.render(withI18n(<Harness />));
  });
  await act(async () => {
    await new Promise((resolve) => setTimeout(resolve, 0));
  });
}
beforeEach(() => {
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  chromeFake = fakeChrome();
  vi.stubGlobal("chrome", chromeFake.chrome);
  current = readySnapshot("test");
  mocks.createSession.mockImplementation(() => Promise.resolve(extension));
  mocks.start.mockResolvedValue(undefined);
  mocks.signIn.mockResolvedValue(undefined);
  mocks.approve.mockResolvedValue(undefined);
  mocks.select.mockImplementation((id: string) => {
    publish(readySnapshot(id));
    return Promise.resolve();
  });
  mocks.sourceForUrl.mockResolvedValue(null);
  mocks.list.mockResolvedValue([]);
  mocks.captureTab.mockResolvedValue(page);
  mocks.readSelection.mockResolvedValue(null);
  mocks.clearPageSelection.mockResolvedValue(undefined);
  mocks.prepareCitation.mockResolvedValue(null);
  mocks.render.mockImplementation((_tab: number, quotes: readonly unknown[]) =>
    Promise.resolve({
      report: { total: quotes.length, shown: quotes.length, missing: 0, ambiguous: 0 },
      outcomes: quotes.map(() => "shown"),
    }),
  );
});
afterEach(async () => {
  await act(async () => root.unmount());
  document.body.innerHTML = "";
  vi.clearAllMocks();
  vi.unstubAllGlobals();
});

it("follows same-document navigation rather than leaving the old post in the panel", async () => {
  await mount();
  mocks.captureTab.mockResolvedValueOnce({
    ...page,
    canonicalUrl: "https://example.com/new",
    submittedUrl: "https://example.com/new",
  });
  await act(async () => chromeFake.emit("updated", 1, { url: "https://example.com/new" }));
  expect(controller.capture?.canonicalUrl).toBe("https://example.com/new");
  expect(controller.navigated).toBe(false);
});

it("never discovers a feed snapshot and ignores a slow, superseded selection capture", async () => {
  const feed = {
    ...page,
    canonicalUrl: "https://x.com/home",
    submittedUrl: "https://x.com/home",
    selection: null,
    social: { mode: "multiple", items: [], nearest: null },
  };
  mocks.captureTab.mockResolvedValue(feed);
  await mount();
  expect(mocks.sourceForUrl).not.toHaveBeenCalled();
  const first = {
    ...feed,
    canonicalUrl: "https://x.com/i/status/100",
    selection: { exact: "First passage" },
    selectionPostId: "100",
  };
  const latest = {
    ...first,
    canonicalUrl: "https://x.com/i/status/101",
    selection: { exact: "Latest passage" },
    selectionPostId: "101",
  };
  let finish!: (value: typeof first) => void;
  mocks.captureTab
    .mockImplementationOnce(
      () =>
        new Promise<typeof first>((resolve) => {
          finish = resolve;
        }),
    )
    .mockResolvedValueOnce(latest);
  await act(async () =>
    chromeFake.emit("message", { type: "mdbase-reader/selection" }, { tab: { id: 1 } }),
  );
  await act(async () =>
    chromeFake.emit("message", { type: "mdbase-reader/selection" }, { tab: { id: 1 } }),
  );
  expect(controller.capture?.canonicalUrl).toBe(latest.canonicalUrl);
  await act(async () => finish(first));
  expect(controller.capture?.canonicalUrl).toBe(latest.canonicalUrl);
  expect(controller.capture?.selection?.exact).toBe("Latest passage");
});

it("does not auto-save on opening or changing the destination, and remembers the choice", async () => {
  await mount();
  expect(controller.capture?.selection?.exact).toBe("quotation");
  expect(controller.draft.highlight).toBe(true);
  expect(mocks.save).not.toHaveBeenCalled();
  await act(async () => {
    controller.select("other");
  });
  expect(mocks.select).toHaveBeenCalledWith("other", expect.anything());
  expect(mocks.rememberCollection).toHaveBeenCalledWith("other");
  expect(mocks.save).not.toHaveBeenCalled();
});
it("offers sign-in again from a refused sign-in, even while the first is still authorizing", async () => {
  await mount();
  // The first sign-in is still running, so the panel's action lock is held.
  let finish = (): void => undefined;
  mocks.approve.mockReturnValueOnce(new Promise<void>((resolve) => (finish = resolve)));
  let first: Promise<void> = Promise.resolve();
  await act(async () => {
    first = controller.connect();
  });
  expect(controller.busy).toBe(true);
  await act(async () => {
    publish({
      ...readySnapshot("test"),
      status: "blocked",
      signIn: null,
      problem: { code: "refused" },
    });
  });
  expect(controller.snapshot.problem?.action).toBe("sign_in");
  expect(JSON.stringify(controller.snapshot)).not.toContain("refused");
  await act(async () => {
    await controller.retry();
  });
  expect(mocks.approve).toHaveBeenCalledTimes(2);
  expect(mocks.signIn).not.toHaveBeenCalled();
  await act(async () => {
    finish();
    await first;
  });
});
it("restores the last edit when the capture panel closes immediately after typing", async () => {
  await mount();
  await act(async () => controller.setDraft((draft) => ({ ...draft, note: "Last edit" })));
  await act(async () => root.unmount());
  await mount();
  expect(controller.draft.note).toBe("Last edit");
});

it("retains a failed draft and releases the action lock for an explicit retry", async () => {
  await mount();
  mocks.save.mockRejectedValueOnce(new Error("offline"));
  await act(async () => {
    controller.setDraft((draft) => ({ ...draft, comment: "My unsaved note" }));
  });
  await act(async () => {
    await controller.save();
  });
  expect(controller.problem).toBe("offline");
  expect(controller.draft.comment).toBe("My unsaved note");
  expect(controller.busy).toBe(false);
  expect(controller.status).toBe("ready");
  expect(controller.source).toBeNull();
});
it("blocks double submits while a save is in flight", async () => {
  await mount();
  let reject!: (reason: Error) => void;
  mocks.save.mockImplementationOnce(
    () =>
      new Promise((_resolve, rejectPromise) => {
        reject = rejectPromise;
      }),
  );
  let pending!: Promise<void>;
  await act(async () => {
    pending = controller.save();
  });
  await act(async () => {
    await controller.save();
  });
  expect(mocks.save).toHaveBeenCalledTimes(1);
  await act(async () => {
    reject(new Error("offline"));
    await pending;
  });
  expect(controller.busy).toBe(false);
});
it("reports a source as saved even if refreshing its annotations fails", async () => {
  await mount();
  // A source found only while saving has highlights the panel has not loaded yet.
  const source = { id: "source", collectionId: "test", title: "[test] Saved" };
  mocks.save.mockImplementationOnce(
    ({ onSource }: { onSource: (value: unknown, existing: boolean) => void }) => {
      onSource(source, true);
      return Promise.resolve({ source, annotation: null, existing: true, notices: [] });
    },
  );
  mocks.list.mockRejectedValueOnce(new Error("refresh unavailable"));
  await act(async () => {
    await controller.save();
  });
  expect(controller.source?.title).toBe("[test] Saved");
  expect(controller.status).toBe("existing");
  expect(controller.problem).toBeNull();
  expect(controller.notice).toContain("there is no need to save again");
});
it("releases Save and clears write progress before a slow refresh finishes", async () => {
  await mount();
  const source = { id: "source", collectionId: "test", title: "Saved" };
  let finish!: (value: never[]) => void;
  mocks.list.mockImplementationOnce(
    () =>
      new Promise<never[]>((resolve) => {
        finish = resolve;
      }),
  );
  mocks.save.mockImplementationOnce(
    ({
      onSource,
      onProgress,
    }: {
      onSource: (value: unknown, existing: boolean) => void;
      onProgress: (value: unknown) => void;
    }) => {
      onProgress({ phase: "creating" });
      onSource(source, true);
      return Promise.resolve({ source, annotation: null, existing: true, notices: [] });
    },
  );
  await act(async () => {
    await controller.save();
  });
  expect(controller.busy).toBe(false);
  expect(controller.status).toBe("existing");
  expect(controller.progress).toBeNull();
  expect(controller.refreshing).toBe(true);
  await act(async () => {
    finish([]);
  });
  expect(controller.refreshing).toBe(false);
  const writes = mocks.save.mock.calls.length;
  const reads = mocks.list.mock.calls.length;
  // Coming back to the panel a while later reads the highlights again, and only reads.
  const later = Date.now() + 6000;
  vi.spyOn(Date, "now").mockReturnValue(later);
  await act(async () => {
    window.dispatchEvent(new Event("focus"));
    document.dispatchEvent(new Event("visibilitychange"));
  });
  expect(mocks.list).toHaveBeenCalledTimes(reads + 1);
  expect(mocks.save).toHaveBeenCalledTimes(writes);
  vi.restoreAllMocks();
});
it("follows new selections from its own tab without re-reading the page", async () => {
  await mount();
  mocks.readSelection.mockResolvedValue({ exact: "a newer passage" });
  await act(async () => {
    chromeFake.emit("message", { type: "mdbase-reader/selection" }, { tab: { id: 2 } });
    chromeFake.emit("message", { type: "mdbase-reader/selection" }, { tab: { id: 1 } });
  });
  expect(mocks.readSelection).toHaveBeenCalledTimes(1);
  expect(controller.capture?.selection?.exact).toBe("a newer passage");
  expect(mocks.captureTab).toHaveBeenCalledTimes(1);
});
it("restores an unsaved comment kept for this tab and page", async () => {
  chromeFake.session.set("draft:1:https://example.com", {
    draft: { title: "Kept title", tags: "", note: "", comment: "Earlier thought", highlight: true },
    selection: { exact: "quotation" },
  });
  await mount();
  expect(controller.draft.comment).toBe("Earlier thought");
  expect(controller.draftRestored).toBe(true);
});
it("replaces the untouched page title with the citation title", async () => {
  mocks.prepareCitation.mockResolvedValue({
    citation: { type: "article-journal", title: "Molecular structure of nucleic acids" },
    origin: "doi",
  });
  await mount();
  expect(controller.draft.title).toBe("Molecular structure of nucleic acids");
  expect(controller.citation?.origin).toBe("doi");
});
const initialCitation: CitationPreview = {
  citation: { type: "webpage", title: "Page title", author: [{ family: "Page" }] },
  origin: "page",
  provenance: { title: { value: "Page title", source: "page:html" } },
  outcomes: [],
};
const upgradedCitation: CitationPreview = {
  citation: {
    type: "entry-encyclopedia",
    title: "Encyclopedia title",
    author: [{ literal: "Contributors" }],
    "container-title": "Encyclopedia",
  },
  origin: "citoid",
  provenance: {
    title: { value: "Encyclopedia title", source: "site-adapter:citoid/encyclopediaArticle" },
    type: { value: "entry-encyclopedia", source: "site-adapter:citoid/encyclopediaArticle" },
  },
  outcomes: [{ provider: "citoid", result: "ok", elapsedMs: 10 }],
};

function pendingCitation(): {
  update: (preview: CitationPreview) => void;
  finish: (preview: CitationPreview | null) => void;
  signal: () => AbortSignal;
} {
  let update!: (preview: CitationPreview) => void;
  let finish!: (preview: CitationPreview | null) => void;
  let signal!: AbortSignal;
  mocks.prepareCitation.mockImplementationOnce(
    (_capture: unknown, abort: AbortSignal, onUpdate: typeof update) => {
      signal = abort;
      update = onUpdate;
      onUpdate(initialCitation);
      return new Promise<CitationPreview | null>((resolve) => {
        finish = resolve;
      });
    },
  );
  return {
    update: (preview) => update(preview),
    finish: (preview) => finish(preview),
    signal: () => signal,
  };
}

it("upgrades an untouched visible citation and title without resetting the rest of the draft", async () => {
  const lookup = pendingCitation();
  await mount();
  expect(controller.citationPending).toBe(true);
  expect(controller.draft.title).toBe("Page title");
  await act(async () =>
    controller.setDraft((draft) => ({
      ...draft,
      tags: "mine",
      note: "My note",
      comment: "My comment",
      color: "green",
    })),
  );
  await act(async () => lookup.update(upgradedCitation));
  expect(controller.draft).toMatchObject({
    title: "Encyclopedia title",
    tags: "mine",
    note: "My note",
    comment: "My comment",
    color: "green",
  });
  expect(controller.citation).toEqual(upgradedCitation);
  await act(async () => lookup.finish(upgradedCitation));
  expect(controller.citationPending).toBe(false);
});

it.each(["My title", "Page title", "Encyclopedia title"])(
  "keeps an edited title (%s) while upgrading other untouched citation fields",
  async (title) => {
    const lookup = pendingCitation();
    await mount();
    await act(async () => controller.setDraft((draft) => ({ ...draft, title: "An edit" })));
    await act(async () => controller.setDraft((draft) => ({ ...draft, title })));
    await act(async () => lookup.update(upgradedCitation));
    await act(async () => lookup.finish(upgradedCitation));
    expect(controller.draft.title).toBe(title);
    expect(controller.citation?.citation).toEqual({ ...upgradedCitation.citation, title });
    expect(controller.citation?.provenance).not.toHaveProperty("title");
    expect(controller.citation?.provenance["type"]).toEqual(upgradedCitation.provenance["type"]);
    mocks.save.mockResolvedValueOnce({
      source: existing,
      annotation: null,
      existing: false,
      notices: [],
    });
    await act(async () => controller.save({ highlight: false }));
    expect(mocks.save).toHaveBeenCalledWith(
      expect.objectContaining({
        citation: expect.objectContaining({
          citation: { ...upgradedCitation.citation, title },
          provenance: { type: upgradedCitation.provenance["type"] },
        }),
      }),
    );
  },
);

it.each(["", "   "])(
  "keeps the resolved citation title when the draft title is cleared (%j)",
  async (title) => {
    const lookup = pendingCitation();
    await mount();
    await act(async () => controller.setDraft((draft) => ({ ...draft, title })));
    await act(async () => lookup.update(upgradedCitation));
    await act(async () => lookup.finish(upgradedCitation));
    expect(controller.draft.title).toBe(title);
    expect(controller.citation).toEqual(upgradedCitation);
  },
);

it("drops captured title evidence for a draft edit supplied with the save itself", async () => {
  const lookup = pendingCitation();
  await mount();
  await act(async () => lookup.finish(initialCitation));
  mocks.save.mockResolvedValueOnce({
    source: existing,
    annotation: null,
    existing: false,
    notices: [],
  });
  await act(async () => controller.save({ title: "Edited while saving", highlight: false }));
  expect(mocks.save).toHaveBeenCalledWith(
    expect.objectContaining({
      draft: expect.objectContaining({ title: "Edited while saving" }),
      citation: expect.objectContaining({
        citation: { ...initialCitation.citation, title: "Edited while saving" },
        provenance: {},
      }),
    }),
  );
});

it("keeps a restored title while later evidence upgrades the remaining citation", async () => {
  chromeFake.session.set("draft:1:https://example.com", {
    draft: {
      title: "Earlier title",
      tags: "",
      note: "Earlier note",
      comment: "",
      highlight: false,
    },
    selection: null,
  });
  const lookup = pendingCitation();
  await mount();
  await act(async () => lookup.update(upgradedCitation));
  await act(async () => lookup.finish(upgradedCitation));
  expect(controller.draft.title).toBe("Earlier title");
  expect(controller.draft.note).toBe("Earlier note");
  expect(controller.citation?.citation).toEqual({
    ...upgradedCitation.citation,
    title: "Earlier title",
  });
});

it("continues upgrading a restored automatically titled draft with captured provenance", async () => {
  chromeFake.session.set("draft:1:https://example.com", {
    draft: {
      title: "Earlier automatic title",
      automaticTitle: "Earlier automatic title",
      tags: "",
      note: "Kept note",
      comment: "",
      highlight: false,
    },
    selection: null,
  });
  const lookup = pendingCitation();
  await mount();
  await act(async () => lookup.update(upgradedCitation));
  await act(async () => lookup.finish(upgradedCitation));
  expect(controller.draft.title).toBe("Encyclopedia title");
  expect(controller.draft.automaticTitle).toBe("Encyclopedia title");
  expect(controller.draft.note).toBe("Kept note");
  expect(controller.citation?.provenance["title"]).toEqual(upgradedCitation.provenance["title"]);
  await vi.waitFor(() =>
    expect(chromeFake.session.get("draft:1:https://example.com")).toMatchObject({
      draft: {
        title: "Encyclopedia title",
        automaticTitle: "Encyclopedia title",
        titleEdited: false,
      },
    }),
  );
});

it("keeps a restored manual title even when it equals an earlier automatic title", async () => {
  chromeFake.session.set("draft:1:https://example.com", {
    draft: {
      title: "Page title",
      automaticTitle: "Page title",
      titleEdited: true,
      tags: "",
      note: "Kept note",
      comment: "",
      highlight: false,
    },
    selection: null,
  });
  const lookup = pendingCitation();
  await mount();
  await act(async () => lookup.finish(upgradedCitation));
  expect(controller.draft.title).toBe("Page title");
  expect(controller.citation?.provenance).not.toHaveProperty("title");
});

it("retains automatic title identity when navigation restarts a lookup on the same page", async () => {
  const first = pendingCitation();
  await mount();
  await act(async () => first.update(upgradedCitation));
  await act(async () => chromeFake.emit("updated", 1, { status: "loading" }));
  const second = pendingCitation();
  await act(async () =>
    chromeFake.emit("message", { type: "mdbase-reader/invoke", tabId: 1, intent: "capture" }, {}),
  );
  const next = {
    ...upgradedCitation,
    citation: { ...upgradedCitation.citation, title: "Latest automatic title" },
    provenance: {
      title: { value: "Latest automatic title", source: "site-adapter:citoid/encyclopediaArticle" },
    },
  };
  await act(async () => second.finish(next));
  expect(controller.draft.title).toBe("Latest automatic title");
  expect(controller.citation?.provenance["title"]).toEqual(next.provenance.title);
});

it("reads a newly arrived preview when the writer starts importing during a pending save", async () => {
  const lookup = pendingCitation();
  await mount();
  let getCitation!: () => CitationPreview | null;
  let finishSave!: (result: unknown) => void;
  mocks.save.mockImplementationOnce((input: { getCitation: typeof getCitation }) => {
    getCitation = input.getCitation;
    return new Promise((resolve) => {
      finishSave = resolve;
    });
  });
  let saving!: Promise<void>;
  await act(async () => {
    saving = controller.save({ highlight: false });
  });
  await act(async () => lookup.update(upgradedCitation));
  expect(getCitation()).toEqual(upgradedCitation);
  await act(async () => {
    finishSave({ source: existing, annotation: null, existing: false, notices: [] });
    await saving;
  });
  await act(async () => lookup.finish(upgradedCitation));
});

it.each([
  { name: "automatic", title: undefined, saveTitle: undefined, nextEdited: true },
  { name: "manual", title: "My saved-page title", saveTitle: undefined, nextEdited: false },
  { name: "cleared", title: "", saveTitle: undefined, nextEdited: true },
  { name: "save-time", title: undefined, saveTitle: "Title supplied on save", nextEdited: false },
])(
  "keeps a pending save's $name title and evidence when the next page restores its draft",
  async ({ title, saveTitle, nextEdited }) => {
    const lookup = pendingCitation();
    await mount();
    let getCitation!: () => CitationPreview | null;
    let finishSave!: (result: unknown) => void;
    mocks.save.mockImplementationOnce((input: { getCitation: typeof getCitation }) => {
      getCitation = input.getCitation;
      return new Promise((resolve) => {
        finishSave = resolve;
      });
    });
    let saving!: Promise<void>;
    await act(async () => {
      saving = controller.save({ highlight: false, ...(saveTitle ? { title: saveTitle } : {}) });
    });
    if (title !== undefined) {
      await act(async () => controller.setDraft((draft) => ({ ...draft, title })));
    }
    // This newer preview must survive even after the next page has its own preview.
    await act(async () => lookup.update(upgradedCitation));
    const expectedTitle =
      saveTitle ?? (title === "" ? "Encyclopedia title" : (title ?? "Encyclopedia title"));
    const expected = {
      ...upgradedCitation,
      citation: { ...upgradedCitation.citation, title: expectedTitle },
      provenance:
        title || saveTitle
          ? { type: upgradedCitation.provenance["type"] }
          : upgradedCitation.provenance,
    };
    expect(getCitation()).toEqual(expected);

    let updateNext!: (preview: CitationPreview) => void;
    mocks.prepareCitation.mockImplementationOnce(
      (_capture: unknown, _signal: AbortSignal, onUpdate: typeof updateNext) => {
        updateNext = onUpdate;
        return new Promise(() => undefined);
      },
    );
    chromeFake.session.set("draft:1:https://example.com/next", {
      draft: {
        ...controller.draft,
        title: "My next-page title",
        automaticTitle: "My next-page title",
        titleEdited: nextEdited,
      },
      selection: null,
    });
    mocks.captureTab.mockResolvedValue({
      ...page,
      pageTitle: "Next work",
      canonicalUrl: "https://example.com/next",
      submittedUrl: "https://example.com/next",
    });
    await act(async () => chromeFake.emit("updated", 1, { url: "https://example.com/next" }));
    expect(controller.draft.title).toBe("My next-page title");
    expect(getCitation()).toEqual(expected);
    await act(async () => updateNext(initialCitation));
    expect(getCitation()).toEqual(expected);
    await act(async () => lookup.finish(initialCitation));
    expect(getCitation()).toEqual(expected);
    await act(async () => {
      finishSave({ source: existing, annotation: null, existing: false, notices: [] });
      await saving;
    });
  },
);

it("ignores late citation updates and completion as soon as navigation aborts a capture", async () => {
  const lookup = pendingCitation();
  await mount();
  await act(async () => chromeFake.emit("updated", 1, { status: "loading" }));
  expect(lookup.signal().aborted).toBe(true);
  const before = controller.draft.title;
  await act(async () => lookup.update(upgradedCitation));
  await act(async () => lookup.finish(upgradedCitation));
  expect(controller.draft.title).toBe(before);
  expect(controller.citation?.origin).not.toBe("citoid");
});

it("ignores an old page's completion after another page has loaded", async () => {
  const lookup = pendingCitation();
  await mount();
  mocks.captureTab.mockResolvedValue({
    ...page,
    pageTitle: "Next page",
    canonicalUrl: "https://example.com/next",
    submittedUrl: "https://example.com/next",
  });
  await act(async () => chromeFake.emit("updated", 1, { url: "https://example.com/next" }));
  expect(controller.capture?.canonicalUrl).toBe("https://example.com/next");
  await act(async () => lookup.update(upgradedCitation));
  await act(async () => lookup.finish(upgradedCitation));
  expect(controller.draft.title).toBe("Next page");
  expect(controller.citation).toBeNull();
});

it("asks to be invoked again after the tab navigates, then reads the new page", async () => {
  await mount();
  await act(async () => {
    chromeFake.emit("updated", 1, { status: "loading" });
  });
  expect(controller.navigated).toBe(true);
  mocks.captureTab.mockResolvedValue({ ...page, canonicalUrl: "https://example.com/next" });
  await act(async () => {
    chromeFake.emit("message", { type: "mdbase-reader/invoke", tabId: 1, intent: "capture" }, {});
  });
  expect(controller.navigated).toBe(false);
  expect(controller.capture?.canonicalUrl).toBe("https://example.com/next");
});

const existing = { id: "source", collectionId: "test", title: "[test] Saved" };
function saved(id: string, exact: string): unknown {
  return {
    id,
    sourceId: "source",
    body: `> ${exact}`,
    tags: [],
    color: "blue",
    target: { quote: { exact } },
  };
}
it("shows a saved page's highlights and marks the toolbar button as soon as it opens", async () => {
  mocks.sourceForUrl.mockResolvedValue(existing);
  mocks.list.mockResolvedValue([saved("a1", "one"), saved("a2", "two")]);
  await mount();
  expect(mocks.render).toHaveBeenCalledWith(
    1,
    [
      { exact: "one", color: "blue" },
      { exact: "two", color: "blue" },
    ],
    "https://example.com/",
    undefined,
  );
  expect(controller.projection?.outcomes.get("a2" as never)).toBe("shown");
  expect(chromeFake.chrome.action.setBadgeText).toHaveBeenCalledWith({ tabId: 1, text: "2" });
  expect(mocks.save).not.toHaveBeenCalled();
});
it("scrolls to one highlight on request", async () => {
  mocks.sourceForUrl.mockResolvedValue(existing);
  mocks.list.mockResolvedValue([saved("a1", "one"), saved("a2", "two")]);
  await mount();
  await act(async () => {
    await controller.revealHighlight("a2" as never);
  });
  // Scrolls to the drawn highlight without drawing the others again.
  const draws = mocks.render.mock.calls.length;
  expect(mocks.reveal).toHaveBeenLastCalledWith(1, expect.any(Array), 1, "https://example.com/");
  expect(mocks.render).toHaveBeenCalledTimes(draws);
});
it("saves in a chosen colour in one step and remembers it for the next highlight", async () => {
  mocks.save.mockResolvedValueOnce({
    source: existing,
    annotation: {},
    existing: true,
    notices: [],
  });
  await mount();
  await act(async () => {
    await controller.save({ highlight: true, color: "green" });
  });
  expect(mocks.save).toHaveBeenCalledWith(
    expect.objectContaining({
      draft: expect.objectContaining({ color: "green", highlight: true }),
    }),
  );
  expect(controller.draft.color).toBe("green");
  expect(chromeFake.local.get("highlight-color")).toBe("green");
  expect(controller.notice).toBe("Highlight saved.");
});
it("offers the collection's colours and saves Ctrl+Enter in the first while the last is hidden", async () => {
  const highlightColors = vi.fn().mockResolvedValue({
    colors: ["pink", "blue"],
    meanings: { pink: "Question" },
    meaningsStored: true,
  });
  ready.settings = { highlightColors };
  mocks.save.mockResolvedValue({ source: existing, annotation: {}, existing: true, notices: [] });
  try {
    await mount();
    expect(highlightColors).toHaveBeenCalled();
    expect(controller.highlight).toEqual({
      colors: ["pink", "blue"],
      meanings: { pink: "Question" },
    });
    // The device's last colour, yellow, is hidden in this collection.
    expect(controller.draft.color).toBe("yellow");
    await act(async () => {
      await controller.save({ highlight: true });
    });
    expect(mocks.save).toHaveBeenCalledWith(
      expect.objectContaining({ draft: expect.objectContaining({ color: "pink" }) }),
    );
    // Coming back to the panel asks again, so an edit made in Reader shows by the next highlight.
    highlightColors.mockResolvedValue({ colors: ["green"], meanings: {}, meaningsStored: false });
    await act(async () => {
      globalThis.dispatchEvent(new Event("focus"));
    });
    await act(async () => {
      await new Promise((resolve) => setTimeout(resolve, 0));
    });
    expect(controller.highlight.colors).toEqual(["green"]);
  } finally {
    delete ready.settings;
  }
});
it("offers all five colours when the host has no settings", async () => {
  await mount();
  expect(controller.highlight.colors).toEqual(["yellow", "green", "blue", "pink", "purple"]);
});
it("saves the highlight at once when invoked with Save highlight", async () => {
  mocks.sourceForUrl.mockResolvedValue(existing);
  mocks.save.mockResolvedValue({ source: existing, annotation: {}, existing: true, notices: [] });
  await mount();
  expect(mocks.save).not.toHaveBeenCalled();
  await act(async () => {
    chromeFake.emit("message", { type: "mdbase-reader/invoke", tabId: 1, intent: "highlight" }, {});
  });
  await act(async () => {
    await new Promise((resolve) => setTimeout(resolve, 0));
  });
  expect(mocks.save).toHaveBeenCalledTimes(1);
  expect(mocks.save).toHaveBeenCalledWith(
    expect.objectContaining({ draft: expect.objectContaining({ highlight: true }) }),
  );
  // Other invocations only open the panel.
  await act(async () => {
    chromeFake.emit("message", { type: "mdbase-reader/invoke", tabId: 1, intent: "note" }, {});
  });
  expect(mocks.save).toHaveBeenCalledTimes(1);
});
it("edits a highlight's comment and deletes a highlight from the list", async () => {
  mocks.sourceForUrl.mockResolvedValue(existing);
  const first = saved("a1", "one") as { id: string };
  mocks.list.mockResolvedValue([first, saved("a2", "two")]);
  await mount();
  const updated = { ...first, body: "> one\n\nNew thought" };
  mocks.updateComment.mockResolvedValueOnce(updated);
  await act(async () => {
    await controller.updateHighlightComment(controller.annotations[0]!, "New thought");
  });
  expect(mocks.updateComment).toHaveBeenCalledWith(
    expect.anything(),
    expect.objectContaining({ id: "a1" }),
    "New thought",
  );
  expect(controller.annotations[0]?.body).toContain("New thought");
  const plan = { annotationId: "a2", brokenLinkPaths: [] };
  mocks.planDeletion.mockResolvedValueOnce(plan);
  const second = controller.annotations[1]!;
  let planned: unknown;
  await act(async () => {
    planned = await controller.planHighlightDeletion(second);
  });
  await act(async () => {
    await controller.deleteHighlight(second, planned as never);
  });
  expect(mocks.deleteAnnotation).toHaveBeenCalledWith(expect.anything(), second, plan);
  expect(controller.annotations.map((annotation) => annotation.id)).toEqual(["a1"]);
  expect(chromeFake.chrome.action.setBadgeText).toHaveBeenLastCalledWith({ tabId: 1, text: "1" });
});
it("follows the tab to a new page by itself", async () => {
  await mount();
  await act(async () => {
    controller.setDraft((draft) => ({ ...draft, tags: "from the first page" }));
  });
  mocks.captureTab.mockResolvedValue({
    ...page,
    pageTitle: "[test] Next",
    canonicalUrl: "https://example.com/next",
    submittedUrl: "https://example.com/next",
  });
  await act(async () => {
    chromeFake.emit("updated", 1, { status: "loading" });
  });
  // Following from the first moment: no request to reopen the extension.
  expect(controller.navigated).toBe(true);
  expect(controller.following).toBe(true);
  await act(async () => {
    chromeFake.emit("updated", 1, { status: "complete" });
  });
  await act(async () => {
    await new Promise((resolve) => setTimeout(resolve, 0));
  });
  expect(controller.navigated).toBe(false);
  expect(controller.following).toBe(false);
  expect(controller.capture?.canonicalUrl).toBe("https://example.com/next");
  expect(controller.draft.title).toBe("[test] Next");
  expect(controller.draft.tags).toBe("");
});
it("reads a page it could not read once the toolbar button grants access", async () => {
  mocks.captureTab.mockRejectedValueOnce(new Error("Cannot access contents of the page."));
  await mount();
  expect(controller.capture).toBeNull();
  expect(controller.problemKind).toBe("page");
  await act(async () => {
    chromeFake.emit("message", { type: "mdbase-reader/invoke", tabId: 1, intent: "capture" }, {});
  });
  expect(controller.capture?.canonicalUrl).toBe(page.canonicalUrl);
  expect(controller.problem).toBeNull();
});
it("asks to be invoked again when following reaches a page it cannot read", async () => {
  await mount();
  mocks.captureTab.mockRejectedValue(new Error("Cannot access a chrome:// URL"));
  await act(async () => {
    chromeFake.emit("updated", 1, { status: "loading" });
  });
  expect(controller.following).toBe(true);
  await act(async () => {
    chromeFake.emit("updated", 1, { status: "complete" });
  });
  await act(async () => {
    await new Promise((resolve) => setTimeout(resolve, 0));
  });
  expect(controller.navigated).toBe(true);
  expect(controller.following).toBe(false);
  expect(controller.problem).toBeNull();
});
it("adds a highlight saved with a new source without reading the list again, and can undo it", async () => {
  await mount();
  const source = { id: "source", collectionId: "test", title: "[test] New" };
  const annotation = {
    id: "a1",
    sourceId: "source",
    color: "yellow",
    tags: [],
    body: "> passage",
    target: { quote: { exact: "passage" } },
  };
  mocks.save.mockImplementationOnce(
    ({ onSource }: { onSource: (value: unknown, existing: boolean) => void }) => {
      onSource(source, false);
      return Promise.resolve({ source, annotation, existing: false, notices: [] });
    },
  );
  const listed = mocks.list.mock.calls.length;
  await act(async () => {
    await controller.save({ highlight: true, color: "yellow" });
  });
  expect(mocks.list).toHaveBeenCalledTimes(listed);
  expect(controller.annotations.map((value) => value.id)).toEqual(["a1"]);
  expect(controller.undoable).toBe(true);

  const plan = { annotationId: "a1", path: "annotations/a1.md", brokenLinkPaths: [] };
  mocks.planDeletion.mockResolvedValueOnce(plan);
  mocks.deleteAnnotation.mockResolvedValueOnce(undefined);
  await act(async () => {
    await controller.undoHighlight();
  });
  expect(mocks.deleteAnnotation).toHaveBeenCalledWith(expect.anything(), annotation, plan);
  expect(controller.annotations).toEqual([]);
  expect(controller.undoable).toBe(false);
  expect(controller.notice).toBe("Highlight removed. The page stays saved.");
});
it("keeps a highlight that other notes link to when undo is pressed", async () => {
  await mount();
  const source = { id: "source", collectionId: "test", title: "[test] New" };
  const annotation = {
    id: "a1",
    sourceId: "source",
    tags: [],
    body: "",
    target: { quote: { exact: "x" } },
  };
  mocks.save.mockImplementationOnce(
    ({ onSource }: { onSource: (value: unknown, existing: boolean) => void }) => {
      onSource(source, false);
      return Promise.resolve({ source, annotation, existing: false, notices: [] });
    },
  );
  await act(async () => {
    await controller.save({ highlight: true });
  });
  mocks.planDeletion.mockResolvedValueOnce({ brokenLinkPaths: ["notes/n.md"] });
  mocks.deleteAnnotation.mockClear();
  await act(async () => {
    await controller.undoHighlight();
  });
  expect(mocks.deleteAnnotation).not.toHaveBeenCalled();
  expect(controller.problem).toContain("Other notes link to this highlight, so it was kept");
  expect(controller.undoable).toBe(false);
});
it("drops the previous page's lookup notice when the tab moves to another page", async () => {
  mocks.sourceForUrl.mockRejectedValueOnce(new Error("lookup unavailable"));
  await mount();
  expect(controller.notice).toContain("We couldn’t check whether this page is already saved");
  mocks.captureTab.mockResolvedValue({
    ...page,
    canonicalUrl: "https://example.com/next",
    submittedUrl: "https://example.com/next",
  });
  await act(async () => {
    chromeFake.emit("updated", 1, { status: "loading" });
  });
  await act(async () => {
    chromeFake.emit("updated", 1, { status: "complete" });
  });
  await act(async () => {
    await new Promise((resolve) => setTimeout(resolve, 0));
  });
  expect(controller.capture?.canonicalUrl).toBe("https://example.com/next");
  expect(controller.notice).toBeNull();
});
it("looks the page up again once the connection settles, clearing the failed lookup's notice", async () => {
  mocks.sourceForUrl.mockRejectedValueOnce(new Error("host restarted"));
  mocks.sourceForUrl.mockResolvedValueOnce(existing);
  await mount();
  expect(controller.notice).toContain("We couldn’t check whether this page is already saved");
  await act(async () => {
    publish(readySnapshot("test"));
  });
  await act(async () => {
    await new Promise((resolve) => setTimeout(resolve, 0));
  });
  expect(mocks.sourceForUrl).toHaveBeenCalledTimes(2);
  expect(controller.notice).toBeNull();
  expect(controller.source).toEqual(existing);
});
it("lets go of a saved selection, even one a slower selection read brings back", async () => {
  mocks.save.mockResolvedValueOnce({
    source: existing,
    annotation: {},
    existing: true,
    notices: [],
  });
  await mount();
  let finish!: (value: unknown) => void;
  mocks.readSelection.mockReturnValueOnce(new Promise((resolve) => (finish = resolve)));
  await act(async () => {
    chromeFake.emit("message", { type: "mdbase-reader/selection" }, { tab: { id: 1 } });
  });
  await act(async () => {
    await controller.save({ highlight: true });
  });
  expect(controller.capture?.selection).toBeNull();
  expect(mocks.clearPageSelection).toHaveBeenCalledWith(1);
  await act(async () => finish({ exact: "quotation" }));
  expect(controller.capture?.selection).toBeNull();
});
it("offers nothing to save on Reader's own pages", async () => {
  mocks.captureTab.mockResolvedValue({
    ...page,
    canonicalUrl: "https://lab.mdbase-reader.pages.dev/?collection=test",
    submittedUrl: "https://lab.mdbase-reader.pages.dev/?collection=test",
  });
  await mount();
  expect(controller.readerPage).toBe(true);
  expect(controller.capture).toBeNull();
  expect(controller.problem).toBeNull();
  expect(mocks.sourceForUrl).not.toHaveBeenCalled();
});
it("recognises the extension's own pages, which cannot be read", async () => {
  mocks.captureTab.mockRejectedValue(new Error("Cannot access a chrome-extension:// URL"));
  (chromeFake.chrome.tabs.get as unknown as Mock).mockResolvedValue({
    url: "chrome-extension://kimdfjefhbfgfecconmaiaaindjccidp/options.html",
  });
  await mount();
  expect(controller.readerPage).toBe(true);
  expect(controller.problem).toBeNull();
});
