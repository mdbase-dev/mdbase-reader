import { i18n } from "@lingui/core";
import { t } from "@lingui/core/macro";

import { findPdfScroller, findPdfViewport } from "./pdf-touch-selection-view.js";

import type { PdfDocumentObject, PdfEngine } from "@embedpdf/models";
import type { EmbedPdfContainer } from "@embedpdf/react-pdf-viewer";
import type { Unsubscribe } from "@mdbase-reader/reading-surface";

const transcriptBatchSize = 32;

export function installPdfAccessibility(
  container: EmbedPdfContainer,
  engine: PdfEngine,
  document: PdfDocumentObject,
  onViewportReady: () => void,
): Unsubscribe {
  const root = container.shadowRoot;
  if (!root) {
    throw new Error(t`The PDF reading surface is unavailable.`);
  }
  const text = root.ownerDocument.createElement("article");
  text.className = "reader-pdf-text";
  text.setAttribute("aria-label", t`PDF page text`);
  const lifetime = new AbortController();
  const isActive = (): boolean => !lifetime.signal.aborted;
  let allPagesHaveText = true;
  let complete = false;
  let viewportReady = false;
  let scroller: HTMLElement | null = null;
  let viewport: HTMLElement | null = null;
  const updateSheet = pdfSheetAccessibility(root);
  const markMedia = (node: ShadowRoot | Element): void => {
    const imageLabel = complete && allPagesHaveText ? "" : t`PDF page image`;
    if (node instanceof HTMLImageElement) {
      node.alt = imageLabel;
    }
    for (const image of node.querySelectorAll("img")) {
      image.alt = imageLabel;
    }
    if (node instanceof Element && node.matches(pdfButtonIcon)) {
      hideIcon(node);
    }
    for (const icon of node.querySelectorAll(pdfButtonIcon)) {
      hideIcon(icon);
    }
  };
  const keydown = (event: Event): void => pdfNavigationKey(root, event as KeyboardEvent);
  const stopLocale = i18n.on("change", () => {
    update();
    markMedia(root);
  });
  root.addEventListener("keydown", keydown, true);
  const update = (): void => {
    updateSheet();
    // Page tiles and the touch overlay also mutate this tree. The scroller
    // and its viewport usually survive those updates.
    if (!scroller || !root.contains(scroller)) {
      scroller = findPdfScroller(root);
      viewport = null;
    }
    if (scroller && !viewport?.contains(scroller)) {
      viewport = findPdfViewport(scroller);
    }
    if (scroller && !scroller.contains(text)) {
      scroller.prepend(text);
    }
    if (viewport) {
      viewport.tabIndex = 0;
      viewport.setAttribute("role", "region");
      viewport.setAttribute("aria-label", t`PDF pages`);
      viewport.setAttribute("data-reader-pdf-viewport", "");
      if (!viewportReady) {
        viewportReady = true;
        onViewportReady();
      }
    }
    root
      .querySelector('[data-epdf-i="reader-page-controls"] input')
      ?.setAttribute("aria-label", t`Page`);
  };
  const observer = new MutationObserver((records) => {
    // The accessible transcript adds one section per page. Those additions don't
    // change the viewer controls or images that this observer annotates.
    if (records.some(({ target }) => !text.contains(target))) {
      update();
      for (const record of records) {
        for (const node of record.addedNodes) {
          if (node instanceof Element && root.contains(node) && !text.contains(node)) {
            markMedia(node);
          }
        }
      }
    }
  });
  observer.observe(root, { childList: true, subtree: true });
  update();
  markMedia(root);
  void (async () => {
    for (let start = 0; start < document.pageCount && isActive();) {
      // Expose the first page promptly, then amortize worker messages for the rest.
      const size = start === 0 ? 1 : Math.min(transcriptBatchSize, document.pageCount - start);
      const indexes = Array.from({ length: size }, (_, offset) => start + offset);
      const batch = size > 1 ? await extractTranscriptBatch(engine, document, indexes) : undefined;
      const fragment = root.ownerDocument.createDocumentFragment();
      for (const [offset, index] of indexes.entries()) {
        if (!isActive()) {
          return;
        }
        // A batch may fail or contain embedded separators. Read those pages
        // individually to preserve their boundaries and report page-specific errors.
        const content = batch
          ? batch[offset]
          : await extractTranscriptPage(engine, document, index);
        if (!isActive()) {
          return;
        }
        const trimmed = content?.trim();
        allPagesHaveText &&= Boolean(trimmed);
        fragment.append(createTranscriptSection(root.ownerDocument, index + 1, trimmed));
      }
      text.append(fragment);
      start += size;
      if (start === 1 && document.pageCount > transcriptBatchSize) {
        // Give the viewer's first bitmap priority over worker batches. A reader
        // can still begin with page one while the visible pages are prepared.
        await waitForPdfPageImage(root, lifetime.signal);
      }
    }
    if (isActive()) {
      complete = true;
      markMedia(root);
    }
  })();
  return () => {
    lifetime.abort();
    stopLocale();
    observer.disconnect();
    root.removeEventListener("keydown", keydown, true);
    text.remove();
  };
}

const pdfButtonIcon = "button svg, [role=button] svg";

function hideIcon(icon: Element): void {
  icon.setAttribute("aria-hidden", "true");
  icon.removeAttribute("role");
}

function createTranscriptSection(
  ownerDocument: Document,
  number: number,
  content?: string,
): HTMLElement {
  const page = ownerDocument.createElement("section");
  const heading = ownerDocument.createElement("h2");
  heading.textContent = t`Page ${number}`;
  const paragraph = ownerDocument.createElement("p");
  paragraph.textContent =
    content === ""
      ? t`No extractable text on this page.`
      : (content ?? t`Page text could not be loaded.`);
  page.append(heading, paragraph);
  return page;
}

async function waitForPdfPageImage(root: ShadowRoot, signal: AbortSignal): Promise<void> {
  const scroller = findPdfScroller(root);
  const images = scroller?.querySelectorAll("img") ?? [];
  if (
    signal.aborted ||
    Array.from(images).some((image) => image.complete && image.naturalWidth > 0)
  ) {
    return;
  }
  await new Promise<void>((resolve) => {
    // Hidden or unrenderable pages must still receive a transcript.
    const timeout = window.setTimeout(finish, 500);
    root.addEventListener("load", onLoad, true);
    signal.addEventListener("abort", finish, { once: true });
    function finish(): void {
      window.clearTimeout(timeout);
      root.removeEventListener("load", onLoad, true);
      signal.removeEventListener("abort", finish);
      resolve();
    }
    function onLoad(event: Event): void {
      const image = event.target;
      if (
        image instanceof HTMLImageElement &&
        image.naturalWidth > 0 &&
        (scroller ?? findPdfScroller(root))?.contains(image)
      ) {
        finish();
      }
    }
  });
}

async function extractTranscriptBatch(
  engine: PdfEngine,
  document: PdfDocumentObject,
  indexes: number[],
): Promise<string[] | undefined> {
  try {
    // EmbedPDF joins page strings with two newlines. Each boundary contributes
    // one separator, so any additional paragraph breaks require individual reads.
    const pages = (await engine.extractText(document, indexes).toPromise()).split("\n\n");
    return pages.length === indexes.length ? pages : undefined;
  } catch {
    return undefined;
  }
}

async function extractTranscriptPage(
  engine: PdfEngine,
  document: PdfDocumentObject,
  index: number,
): Promise<string | undefined> {
  try {
    return await engine.extractText(document, [index]).toPromise();
  } catch {
    return undefined;
  }
}

function namePdfNavigation(root: ShadowRoot): void {
  const sidebar = root.querySelector<HTMLElement>('[data-sidebar-id="sidebar-panel"]');
  if (sidebar) {
    const tabs = Array.from(sidebar.querySelectorAll<HTMLElement>('[role="tab"]'));
    tabs[0]?.setAttribute("aria-label", t`Thumbnails`);
    tabs[1]?.setAttribute("aria-label", t`Outline`);
    tabs[0]?.parentElement?.setAttribute("role", "tablist");
    tabs[0]?.parentElement?.setAttribute("aria-label", t`PDF navigation`);
    const active = tabs.find((tab) => tab.getAttribute("aria-selected") === "true") ?? tabs[0];
    const panel = sidebar.querySelector<HTMLElement>(
      '[style*="overflow-y: auto"], .overflow-y-auto',
    );
    tabs.forEach((tab, index) => {
      tab.id = `reader-pdf-nav-${String(index)}`;
      tab.tabIndex = tab === active ? 0 : -1;
      tab.setAttribute("aria-controls", "reader-pdf-navigation-panel");
    });
    if (panel && active) {
      panel.id = "reader-pdf-navigation-panel";
      panel.tabIndex = 0;
      panel.setAttribute("role", "tabpanel");
      panel.setAttribute("aria-labelledby", active.id);
      namePdfThumbnails(panel);
    }
  }
}

function namePdfThumbnails(panel: HTMLElement): void {
  for (const thumbnail of panel.querySelectorAll<HTMLElement>('div[style*="cursor: pointer"]')) {
    const number = thumbnail.querySelector("span")?.textContent.trim();
    if (thumbnail.querySelector("img") && number && /^\d+$/u.test(number)) {
      thumbnail.tabIndex = 0;
      thumbnail.classList.add("reader-pdf-thumbnail");
      thumbnail.setAttribute("role", "button");
      thumbnail.setAttribute("aria-label", t`Page ${number}`);
    }
  }
}

function pdfSheetAccessibility(root: ShadowRoot): () => void {
  let current: Element | null = null;
  let returnTo: HTMLElement | null = null;
  return () => {
    namePdfNavigation(root);
    const sheet = root.querySelector<HTMLElement>(
      '.bg-bg-overlay + [data-sidebar-id="sidebar-panel"]',
    );
    const backdrop = sheet?.previousElementSibling;
    if (sheet) {
      sheet.setAttribute("role", "dialog");
      sheet.setAttribute("aria-modal", "true");
      sheet.setAttribute("aria-label", t`PDF navigation`);
    }
    if (sheet === current) {
      return;
    }
    current = sheet;
    if (!sheet) {
      returnTo?.focus();
      return;
    }
    returnTo = root.activeElement instanceof HTMLElement ? root.activeElement : null;
    const controls = (): HTMLElement[] =>
      Array.from(
        sheet.querySelectorAll<HTMLElement>(
          'button:not(:disabled):not([tabindex="-1"]), input:not(:disabled), [tabindex="0"]',
        ),
      ).filter((element) => element.getClientRects().length > 0);
    controls()[0]?.focus();
    sheet.addEventListener("keydown", (event) => {
      if (event.key === "Escape") {
        event.preventDefault();
        event.stopPropagation();
        if (backdrop instanceof HTMLElement) {
          backdrop.click();
        }
      } else if (event.key === "Tab") {
        const items = controls();
        const index = items.indexOf(root.activeElement as HTMLElement);
        if ((event.shiftKey && index <= 0) || (!event.shiftKey && index === items.length - 1)) {
          event.preventDefault();
          items[event.shiftKey ? items.length - 1 : 0]?.focus();
        }
      }
    });
  };
}

function pdfNavigationKey(root: ShadowRoot, event: KeyboardEvent): void {
  const target = event.target;
  if (!(target instanceof HTMLElement)) {
    return;
  }
  if (target.matches('[role="tab"]')) {
    const tabs = Array.from(
      target.parentElement?.querySelectorAll<HTMLElement>('[role="tab"]') ?? [],
    );
    const index = tabs.indexOf(target);
    const destination = pdfTabDestination(event.key, index, tabs.length);
    if (destination !== null) {
      event.preventDefault();
      event.stopPropagation();
      tabs[destination]?.click();
      tabs[destination]?.focus();
    }
  } else if (target.matches(".reader-pdf-thumbnail") && root.contains(target)) {
    if (event.key === "Enter" || event.key === " ") {
      event.preventDefault();
      event.stopPropagation();
      target.click();
    }
  }
}

function pdfTabDestination(key: string, index: number, count: number): number | null {
  switch (key) {
    case "ArrowRight":
      return (index + 1) % count;
    case "ArrowLeft":
      return (index - 1 + count) % count;
    case "Home":
      return 0;
    case "End":
      return count - 1;
    default:
      return null;
  }
}
