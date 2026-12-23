import type { ReaderLocator, ReadingSurface } from "@mdbase-reader/reading-surface";

const explicit = new WeakSet<ReadingSurface>();
const restorations = new WeakMap<ReadingSurface, Promise<boolean>>();
/** Where a surface would have resumed, had a requested passage not come first. */
const withheld = new WeakMap<ReadingSurface, ReaderLocator | undefined>();

/** A user-requested passage beats both an in-flight and a later hydrated resume position. */
export function beginExplicitReadingNavigation(surface: ReadingSurface): Promise<unknown> {
  explicit.add(surface);
  return settledReadingLocation(surface);
}

/** Waits for an in-flight resume, so what follows it is not undone. */
export function settledReadingLocation(surface: ReadingSurface): Promise<unknown> {
  return restorations.get(surface)?.catch(() => false) ?? Promise.resolve();
}

export function hasExplicitReadingNavigation(surface: ReadingSurface): boolean {
  return explicit.has(surface);
}

export function restoreReadingLocation(
  surface: ReadingSurface,
  locator: ReaderLocator,
): Promise<boolean> {
  const restoration = surface.goTo(locator);
  restorations.set(surface, restoration);
  return restoration;
}

/** Whether the surface has yet to resume, so its current location is not the reader's place. */
export function awaitsReadingLocation(surface: ReadingSurface): boolean {
  return !explicit.has(surface) && !restorations.has(surface);
}

/** Keeps the first place not resumed; later ones may be the requested passage, saved since. */
export function withholdReadingLocation(
  surface: ReadingSurface,
  locator: ReaderLocator | undefined,
): void {
  if (!withheld.has(surface)) {
    withheld.set(surface, locator);
  }
}

export function withheldReadingLocation(surface: ReadingSurface): ReaderLocator | undefined {
  return withheld.get(surface);
}

/** Resumes reading after all, when the passage that came first could not be shown. */
export async function abandonExplicitReadingNavigation(surface: ReadingSurface): Promise<void> {
  if (!withheld.has(surface)) {
    explicit.delete(surface);
    return;
  }
  const locator = withheld.get(surface);
  if (locator) {
    await restoreReadingLocation(surface, locator);
  }
}
