import { i18n } from "@lingui/core";
import { msg } from "@lingui/core/macro";
import { expect, it, vi } from "vitest";

import { CaptureApp } from "./CaptureApp.js";
import { renderWithI18n as renderToStaticMarkup } from "./testing/i18n.js";

import type { ExtensionCaptureController } from "./capture-controller.js";
import type { PanelTab } from "./PanelTabs.js";

it("shows a feed picker with the viewport post preselected, without offering to save a feed", () => {
  const html = markup({
    postPicker: {
      open: true,
      preselected: "second",
      items: [
        {
          platform: "x",
          id: "first",
          url: "https://x.com/i/status/100",
          author: "First author",
          snippet: "First post",
          top: 0,
          bottom: 200,
        },
        {
          platform: "x",
          id: "second",
          url: "https://x.com/i/status/101",
          author: "Second author",
          snippet: "Second post",
          published: "2026-01-01T10:00:00Z",
          top: 300,
          bottom: 500,
        },
      ],
      show: vi.fn(),
      close: vi.fn(),
      save: vi.fn(),
    },
  });
  expect(html.match(/Choose posts to save/gu)).toHaveLength(1);
  expect(html).toContain("Feeds are never saved");
  expect(html).toContain("Second author");
  expect(html).toContain("Save 1 selected");
  expect(html.match(/checked=""/gu)).toHaveLength(1);
});
it("offers one enabled way into the post picker on a feed, which needs no title", () => {
  const html = markup({
    capture: {
      kind: "html",
      pageTitle: "",
      canonicalUrl: "https://x.com/home",
      selection: null,
    } as unknown as ExtensionCaptureController["capture"],
    draft: { title: "" } as ExtensionCaptureController["draft"],
    postPicker: {
      open: false,
      preselected: null,
      items: [],
      show: vi.fn(),
      close: vi.fn(),
      save: vi.fn(),
    },
  });
  expect(html).toContain("<h1>Posts</h1>");
  expect(html.match(/Choose posts/gu)).toHaveLength(1);
  expect(html).toMatch(/<button class="primary" type="button"[^>]*>Choose posts to save</u);
  expect(html).not.toContain("disabled");
  expect(html).not.toContain("Give the source a title");
});

const ready = {
  status: "ready",
  collectionId: "c1",
  collections: [{ collectionId: "c1", displayName: "[test] Papers" }],
} as unknown as ExtensionCaptureController["snapshot"];
const signedOut = {
  status: "signed_out",
  collections: [],
} as unknown as ExtensionCaptureController["snapshot"];

function markup(changes: Partial<ExtensionCaptureController> = {}, tab?: PanelTab): string {
  const controller = {
    snapshot: ready,
    capture: {
      kind: "html",
      pageTitle: "[test] Article",
      canonicalUrl: "https://example.com/",
      selection: null,
    },
    draft: {
      title: "[test] Article",
      tags: "",
      note: "",
      comment: "",
      highlight: false,
      color: "yellow",
      highlightTags: "",
    },
    source: null,
    problem: null,
    busy: false,
    annotations: [],
    setDraft: vi.fn(),
    highlight: { colors: ["yellow", "green", "blue", "pink", "purple"], meanings: {} },
    knownTags: [],
    note: { status: "idle", session: null, problem: null, load: vi.fn() },
    ...changes,
  } as unknown as ExtensionCaptureController;
  return renderToStaticMarkup(
    <CaptureApp controller={controller} {...(tab ? { initialTab: tab } : {})} />,
  );
}
it("asks a new user only to connect, with no forms that cannot save yet", () => {
  const html = markup({ snapshot: signedOut }, "note");
  expect(html).toContain("Connect a collection");
  expect(html).toContain("Connect to mdbase LAB");
  expect(html).not.toContain("Connect another collection");
  expect(html).not.toContain("Choose a collection");
  expect(html).toContain(
    "Connect a collection above to give this page a title, tags and a literature note.",
  );
  expect(html).not.toContain('id="title"');
  expect(html).not.toContain('id="note"');
  expect(html).not.toContain("Save page");
  expect(html).not.toContain("disabled");
  expect(html).not.toContain("Not saved yet.");
});
it("offers the new source's title, tags and note once connected", () => {
  const html = markup({}, "note");
  expect(html).toContain('id="title"');
  expect(html).toContain('id="tags"');
  expect(html).toContain('id="note"');
  expect(html).toContain("Save page");
});
it("picks among connected collections with Reader's select", () => {
  const html = markup({
    snapshot: {
      status: "choosing",
      collections: [{ collectionId: "c1", displayName: "[test] Papers" }],
    } as unknown as ExtensionCaptureController["snapshot"],
  });
  expect(html).toContain("Save to collection");
  expect(html).toContain('role="combobox"');
  expect(html).toContain("Choose a collection");
  expect(html).toContain("Connect another collection");
  expect(html).not.toContain("Connect to mdbase");
});
it("links the brand to the Reader library on the selected collection", () => {
  const html = markup({
    snapshot: {
      status: "ready",
      collectionId: "c1",
      collections: [{ collectionId: "c1", displayName: "[test] Papers" }],
    } as unknown as ExtensionCaptureController["snapshot"],
  });
  expect(html).toMatch(
    /class="brand" href="https:\/\/lab\.mdbase-reader\.pages\.dev\/\?collection=c1"/u,
  );
});
it("offers recovery even when initial registration fails", () => {
  const html = markup({ problem: "The request origin is not allowed." });
  expect(html).toContain("We couldn’t reach your collection");
  expect(html).toContain("Try again in a moment.");
  expect(html).toContain(">Try again<");
  expect(html).toContain("Review access");
  // The underlying message waits behind a disclosure.
  expect(html).toMatch(
    /<details class="technical"><summary>Technical details<\/summary><p>The request origin is not allowed.<\/p>/u,
  );
  expect(html).toContain("will not bypass the origin check");
});
it("says plainly that an unknown write may have saved, with jargon behind a disclosure", () => {
  const html = markup({ problem: "Outcome unknown", problemKind: "save", saveAttempted: true });
  expect(html).toContain("We couldn’t confirm this saved");
  expect(html).toContain("It may have saved. Check again: nothing is saved twice.");
  expect(html).toContain(">Check again<");
  expect(html).not.toMatch(/<strong>[^<]*Outcome unknown/u);
  expect(html).toMatch(/Technical details<\/summary><p>Outcome unknown<\/p>/u);
  expect(html).not.toContain("Save not confirmed");
  expect(html).not.toContain("Retry connection");
});
it("shows a problem the panel worded itself as it is", () => {
  const plain = "Sign in to mdbase before saving.";
  const html = markup({
    problem: plain,
    problemSummary: plain,
    problemKind: "save",
    saveAttempted: true,
  });
  expect(html).toContain(`<p>${plain}</p>`);
  expect(html).not.toContain("Technical details");
});
it("does not offer Connect recovery when the page itself cannot be read", () => {
  const html = markup({ problem: "Cannot access this page", problemKind: "page" });
  expect(html).toContain("Reader can’t read this page");
  expect(html).toContain("Reload the page");
  expect(html).not.toContain("Try again");
  expect(html).not.toContain("Review access");
});
const savedSource = {
  id: "s1",
  collectionId: "c1",
  title: "[test] Saved",
  tags: [],
} as unknown as ExtensionCaptureController["source"];
function highlight(id: string, exact: string, body = `> ${exact}`): unknown {
  return { id, body, tags: [], color: "green", target: { quote: { exact } } };
}
it("lists saved highlights and says which ones the page could not show", () => {
  const html = markup({
    source: savedSource,
    annotations: [
      highlight("a1", "shown passage", "> shown passage\n\nMy comment"),
      highlight("a2", "missing passage"),
      highlight("a3", "repeated passage"),
      { id: "n1", body: "A note without a quote", tags: [] },
    ] as unknown as ExtensionCaptureController["annotations"],
    projection: {
      report: { total: 3, shown: 1, missing: 1, ambiguous: 1 },
      outcomes: new Map([
        ["a1", "shown"],
        ["a2", "missing"],
        ["a3", "ambiguous"],
      ]),
    } as unknown as ExtensionCaptureController["projection"],
  });
  expect(html).toContain(">Saved highlights</h2>");
  expect(html).toMatch(/Highlights<\/span><span class="panel-tab-count">3<\/span>/u);
  expect(html).toContain("shown passage");
  expect(html).toContain("My comment");
  expect(html).toContain("Edit comment");
  expect(html).toContain("Add comment");
  expect(html).toContain("Not found on this page");
  expect(html).toContain("Matches several places on this page");
  expect(html).toContain("2 not shown on this page");
  expect(html).toContain("still in the saved copy");
  expect(html).not.toContain("A note without a quote");
  expect(html).toContain("collection=c1&amp;source=s1");
  // Each highlight opens Reader at its own passage.
  expect(html).toMatch(
    /href="[^"]*collection=c1&amp;source=s1&amp;annotation=a2"[^>]*>Open in Reader/u,
  );
  expect(html).toMatch(
    /role="status"[^>]*><span>In your collection<\/span> · <a[^>]*>Open in Reader/u,
  );
  // The passage is tinted in its colour; there is no hint while saved highlights show.
  expect(html).toMatch(/swatch-green"><button[^>]*><span class="highlight-mark">shown passage/u);
  expect(html).not.toContain("Select text on the page");
});
it("names the connected collection in the header, with its controls behind it", () => {
  const html = markup({
    snapshot: {
      status: "ready",
      collectionId: "c1",
      collections: [{ collectionId: "c1", displayName: "[test] Papers" }],
    } as unknown as ExtensionCaptureController["snapshot"],
  });
  expect(html).toMatch(
    /class="header-collection" aria-expanded="false"[^>]*aria-label="Saving to \[test\] Papers\. Change collection"[^>]*>/u,
  );
  expect(html).toContain('aria-label="Settings and shortcuts"');
  expect(html).not.toContain('role="combobox"');
  expect(html).not.toContain("Connect another collection");
});
it("keeps connection diagnostics out of the panel unless enabled in Settings", () => {
  expect(markup()).not.toContain("Connection diagnostics");
});
it("shows one status line at a time, with problems taking precedence", () => {
  const restored = markup({ draftRestored: true, notice: "Highlight saved." });
  expect(restored).toContain("Highlight saved.");
  expect(restored).not.toContain("Restored your unsaved note");
  const failing = markup({ notice: "Highlight saved.", problem: "offline", problemKind: "save" });
  expect(failing).toContain("offline");
  expect(failing).not.toContain("Highlight saved.");
});
it("offers the SDK's recovery, not reapproval, when the collection has a problem", () => {
  const html = markup({
    snapshot: {
      status: "problem",
      collectionId: "c1",
      collections: [{ collectionId: "c1", displayName: "Papers" }],
      problem: {
        title: "Can't reach mdbase",
        message: "Check your connection.",
        action: "retry",
        actionLabel: "Try again",
      },
    } as unknown as ExtensionCaptureController["snapshot"],
    problem: "Request timed out",
    problemKind: "save",
    saveAttempted: true,
  });
  expect(html).toContain("Try again");
  expect(html).not.toContain("Review access");
});
it("does not display stale write progress after a successful save", () => {
  const html = markup({
    status: "saved",
    source: savedSource,
    annotations: [
      highlight("a1", "a passage"),
    ] as unknown as ExtensionCaptureController["annotations"],
    busy: false,
    refreshing: true,
    progress: { phase: "creating", completedBytes: 1, totalBytes: 1, fileIndex: 1, fileCount: 1 },
  });
  expect(html).toMatch(/<span>Saved<\/span> · <a[^>]*>Open in Reader/u);
  // Highlights are read again on return to the panel; there is no Refresh to press.
  expect(html).not.toContain("Refresh");
  expect(html).not.toContain("Saving source record");
});
it("names the saved state in the reader's language", () => {
  const saved = msg({ message: "Saved", context: "Reader save status" });
  i18n.load("de", { [saved.id]: "Gespeichert" });
  i18n.activate("de");
  try {
    expect(markup({ status: "saved", source: savedSource })).toContain("<span>Gespeichert</span>");
  } finally {
    i18n.activate("en");
  }
});
it("says a highlight saved once, in the status line with its way back", () => {
  const html = markup({
    status: "saved",
    source: savedSource,
    notice: "Highlight saved.",
    undoable: { id: "a1" } as unknown as ExtensionCaptureController["undoable"],
  });
  expect(html).toMatch(
    /<p class="page-status" role="status"[^>]*><span>Highlight saved.<\/span> · <a[^>]*>Open in Reader<\/a> · <button[^>]*>Undo<\/button><\/p>/u,
  );
  expect(html.match(/Open in Reader/gu)).toHaveLength(1);
  expect(html).not.toContain("Saved to your collection");
  // No count on the tab before there is anything to count.
  expect(html).not.toContain("panel-tab-count");
});
it("labels recovery scans separately from duplicate checks", () => {
  const html = markup({
    busy: true,
    progress: { phase: "recovering", completedBytes: 0, totalBytes: 1, fileIndex: 0, fileCount: 1 },
  });
  expect(html).toContain("Checking what the last attempt saved");
  expect(html).not.toContain("already saved…");
});
it("labels a non-production build and links to settings", () => {
  const html = markup();
  expect(html).toContain(">LAB<");
  expect(html).toContain('title="Settings and shortcuts"');
  expect(html).toContain("Select text on the page to highlight it.");
});
const selected = {
  capture: {
    kind: "html",
    pageTitle: "[test] Article",
    canonicalUrl: "https://example.com/",
    selection: { exact: "a chosen passage" },
  } as ExtensionCaptureController["capture"],
  draft: {
    title: "[test] Article",
    tags: "",
    note: "",
    comment: "",
    highlight: true,
    color: "blue",
    highlightTags: "",
  },
} satisfies Partial<ExtensionCaptureController>;
it("saves a live selection with one Highlight action, its colour chosen beside it", () => {
  const html = markup(selected);
  expect(html).toContain("a chosen passage");
  // One primary action, in the device's colour; the colours only choose.
  expect(html).toMatch(
    /<button type="button" class="primary highlight-button swatch-blue"[^>]*title="Highlight in blue \(Ctrl\+Enter\)"[^>]*>Highlight</u,
  );
  expect(html).toContain('role="radiogroup" aria-label="Highlight colour"');
  expect(html).toMatch(
    /role="radio" data-color="blue" class="color-dot swatch-blue" aria-checked="true" aria-label="blue" aria-keyshortcuts="3" tabindex="0"/u,
  );
  expect(html).toMatch(/data-color="yellow"[^>]*aria-checked="false"[^>]*tabindex="-1"/u);
  expect(html).toContain("Blue · Saves the page too");
  expect(html).toContain('aria-keyshortcuts="Escape"');
  // Comment and tags wait behind one link, above the action.
  expect(html).not.toContain('id="highlight-tags"');
  expect(html.indexOf("Add a comment or tags")).toBeLessThan(html.indexOf("highlight-button"));
  // Saving only the page stays available, but not as the main action.
  expect(html).toMatch(/<button class="secondary" type="button"[^>]*>Save page</u);
  expect(html).not.toContain("Save page and highlight");
});
it("offers only the collection's colours, in its order, with their meanings", () => {
  const html = markup({
    ...selected,
    draft: { ...selected.draft, color: "yellow" },
    highlight: { colors: ["pink", "blue"], meanings: { pink: "Question" } },
  });
  expect(html).not.toContain('data-color="yellow"');
  expect(html).not.toContain('data-color="green"');
  // Yellow, the device's colour, is hidden: the first offered colour is chosen instead.
  expect(html).toMatch(
    /data-color="pink" class="color-dot swatch-pink" aria-checked="true" aria-label="pink, Question" aria-keyshortcuts="1"/u,
  );
  expect(html).toMatch(
    /data-color="blue" class="color-dot swatch-blue" aria-checked="false"[^>]*aria-keyshortcuts="2"/u,
  );
  expect(html.indexOf('data-color="pink"')).toBeLessThan(html.indexOf('data-color="blue"'));
  expect(html).toContain("Pink · Question");
});
it("shows where a new source's citation comes from", () => {
  const html = markup(
    {
      citation: {
        citation: {
          type: "article-journal",
          title: "Molecular structure of nucleic acids",
          author: [{ family: "Watson" }, { family: "Crick" }],
          issued: { "date-parts": [[1953]] },
          "container-title": "Nature",
        },
        origin: "doi",
        doi: "10.1038/171737a0",
        provenance: {},
        outcomes: [],
      },
    },
    "citation",
  );
  expect(html).toContain("Watson, Crick");
  expect(html).toContain("Nature, 1953");
  expect(html).toContain("10.1038/171737a0");
  expect(html).toContain("From the DOI registry");
});
it("keeps the page preview visible while a quiet status reports the pending lookup", () => {
  const html = markup(
    {
      citationPending: true,
      citation: {
        citation: { type: "webpage", title: "Page title" },
        origin: "page",
        provenance: {},
        outcomes: [],
      },
    },
    "citation",
  );
  expect(html).toContain("Page title");
  expect(html).toContain('role="status"');
  expect(html).toContain("Still looking for citation details… You can save now.");
  expect(html).toContain("From the page’s metadata.");
});

it("labels Citoid evidence without showing provider failures as errors", () => {
  const html = markup(
    {
      citation: {
        citation: { type: "entry-encyclopedia", title: "Australia" },
        origin: "citoid",
        provenance: {},
        outcomes: [],
      },
    },
    "citation",
  );
  expect(html).toContain("Includes details from Wikimedia’s Citoid service.");
  expect(html).not.toContain("did not answer");
  expect(html).not.toContain("DOI record was unavailable");
});

it("saves PDFs without offering in-page highlighting", () => {
  const html = markup({
    capture: {
      kind: "pdf",
      pageTitle: "paper",
      canonicalUrl: "https://example.com/paper.pdf",
      selection: null,
    } as ExtensionCaptureController["capture"],
  });
  expect(html).toContain("example.com · PDF");
  expect(html).toMatch(/<button class="primary"[^>]*>Save PDF</u);
  expect(html).toContain("highlighted in Reader");
  expect(html).not.toContain("swatch");
});
it("makes opening Reader the next step after saving a PDF", () => {
  const html = markup({
    capture: {
      kind: "pdf",
      pageTitle: "paper",
      canonicalUrl: "https://example.com/paper.pdf",
      selection: null,
    } as ExtensionCaptureController["capture"],
    source: savedSource,
  });
  expect(html).toMatch(/class="primary reader-link[^"]*"[^>]*>Open in Reader to highlight/u);
});
it("says quietly how to continue when the tab shows a page Reader cannot read", () => {
  const html = markup({ navigated: true });
  expect(html).toContain('<section class="page-note" role="status">');
  expect(html).not.toContain('role="alert"');
  expect(html).toContain("Press the mdbase Reader toolbar button (Alt+Shift+S)");
  expect(html).toContain("kept for this browser session");
  expect(html).not.toContain("Allow on all sites");
  // Only limited site access stops the panel following tabs; then it offers to restore it.
  expect(markup({ navigated: true, siteAccess: false })).toContain("Allow on all sites");
});
it("treats a tab it could never read as a page to skip, not a failure", () => {
  const html = markup({
    capture: null,
    problem: "Cannot access a chrome:// URL",
    problemKind: "page",
  });
  expect(html).toContain("<h1>Reader cannot read this page</h1>");
  expect(html).toContain("Nothing to save here");
  expect(html).not.toContain('role="alert"');
  // A fresh tab had no earlier page, so there is no unsaved text to mention.
  expect(markup({ capture: null, navigated: true })).not.toContain("kept for this browser session");
});
it("says quietly that it is opening the new page while following the tab", () => {
  const html = markup({
    navigated: true,
    following: true,
    capture: {
      kind: "html",
      pageTitle: "[test] Article",
      canonicalUrl: "https://example.com/",
      selection: { exact: "a chosen passage" },
    } as ExtensionCaptureController["capture"],
  });
  expect(html).not.toContain("page-note");
  expect(html).toContain("Opening the new page…");
  expect(html).toMatch(/<fieldset[^>]*disabled=""/u);
});
it("shows Reader's three source tabs, opening on Highlights", () => {
  const html = markup();
  expect(html).toContain('role="tablist"');
  expect(html).toMatch(/aria-selected="true"[^>]*>.*Highlights/u);
  expect(html).toMatch(/aria-selected="false"[^>]*>.*Literature note/u);
  expect(html).toMatch(/aria-selected="false"[^>]*>.*Citation/u);
  // No count before the page is saved: there is nothing to count yet.
  expect(html).not.toContain("panel-tab-count");
  // The page and its save action sit in the fixed head; the tabs scroll in the body below.
  expect(html).toMatch(
    /<div class="panel-head">.*class="page-card".*Save page.*<\/div><div class="panel-body">.*role="tablist"/u,
  );
  expect(html).not.toContain('id="title"');
  expect(html).toContain('<div class="tab-hint"><p>Select text on the page to highlight it.</p>');
  expect(html).toContain("<kbd>Esc</kbd> clears it");
});
it("asks for a title from the save action when the draft has none", () => {
  const html = markup({
    snapshot: {
      status: "ready",
      collectionId: "c1",
      collections: [{ collectionId: "c1", displayName: "[test] Papers" }],
    } as unknown as ExtensionCaptureController["snapshot"],
    draft: {
      title: " ",
      tags: "",
      note: "",
      comment: "",
      highlight: false,
      color: "yellow",
      highlightTags: "",
    },
  });
  expect(html).toMatch(/<button class="primary" type="button" disabled=""/u);
  expect(html).toContain("Give the source a title under Literature note");
});
it("opens a saved source's title, tags and note together", () => {
  const html = markup(
    {
      source: { ...savedSource, tags: ["ml", "vision"] } as ExtensionCaptureController["source"],
      note: {
        status: "loading",
        session: null,
        problem: null,
        load: vi.fn(),
      },
    },
    "note",
  );
  // They autosave through one session, so none is editable until it opens.
  expect(html).not.toContain('id="saved-title"');
  expect(html).not.toContain("Save title and tags");
  expect(html).toContain("Opening the literature note…");
  expect(html).toContain("Edit in Reader");
});
it("offers to retry when the saved note cannot be opened", () => {
  const html = markup(
    {
      source: savedSource,
      note: {
        status: "failed",
        session: null,
        problem: "Request timed out",
        load: vi.fn(),
      },
    },
    "note",
  );
  expect(html).toContain("We couldn’t open the literature note");
  expect(html).toContain("Request timed out");
  expect(html).toContain("Try again");
});
it("shows a saved source's citation ready to copy", () => {
  const html = markup(
    {
      source: {
        ...savedSource,
        citation: {
          id: "watson1953",
          type: "article-journal",
          title: "Molecular structure of nucleic acids",
          author: [{ family: "Watson" }],
          issued: { "date-parts": [[1953]] },
          DOI: "10.1038/171737a0",
        },
      } as ExtensionCaptureController["source"],
    },
    "citation",
  );
  expect(html).toContain("Molecular structure of nucleic acids");
  expect(html).toContain("<p>Watson</p><p>1953</p>");
  expect(html).toContain("<code>watson1953</code>");
  expect(html).toContain("10.1038/171737a0");
  // The formatted reference follows once citeproc loads; until then its details show.
  expect(html).toContain("Formatting…");
  expect(html).toMatch(/<button[^>]*disabled=""[^>]*>Copy citation<\/button>/u);
  expect(html).toContain("Copy citekey");
  expect(html).toContain("Copy CSL-JSON");
});
it("points to Reader for a saved source without a citation", () => {
  const html = markup({ source: savedSource }, "citation");
  expect(html).toContain("This source has no citation yet.");
  expect(html).toContain("Add a citation in Reader");
});
it("says when a page has no citation details before saving", () => {
  const html = markup({ citation: null, citationPending: false }, "citation");
  expect(html).toContain("No citation details were found on this page.");
});
it("titles the page as it will be saved, not as the tab names it", () => {
  const html = markup({
    capture: {
      kind: "html",
      pageTitle: "[0704.0001] [test] Diphoton production",
      canonicalUrl: "https://example.com/",
      selection: null,
    } as ExtensionCaptureController["capture"],
    draft: {
      title: "[test] Diphoton production",
      tags: "",
      note: "",
      comment: "",
      highlight: false,
      color: "yellow",
      highlightTags: "",
    },
  });
  expect(html).toContain("<h1>[test] Diphoton production</h1>");
});
it("says what a selected passage needs before it can be saved, without a dead form", () => {
  const html = markup({
    snapshot: {
      status: "setup",
      collectionId: "c1",
      collections: [{ collectionId: "c1", displayName: "Papers" }],
    } as unknown as ExtensionCaptureController["snapshot"],
    capture: {
      kind: "html",
      pageTitle: "[test] Article",
      canonicalUrl: "https://example.com/",
      selection: { exact: "a passage" },
    } as ExtensionCaptureController["capture"],
  });
  expect(html).toContain("Set up collection");
  expect(html).toContain("Set up this collection above to highlight the selected passage.");
  expect(html).not.toContain("highlight-button");
  expect(html).not.toContain("Save page");
});
it("says a Reader page is Reader itself, with nothing to save", () => {
  const html = markup({ capture: null, readerPage: true });
  expect(html).toContain("<h1>This is mdbase Reader</h1>");
  expect(html).toContain("Nothing to save here");
  expect(html).not.toContain("Save page");
  expect(html).not.toContain("Reader cannot read this page");
});
