import { Trans } from "@lingui/react/macro";
import { useEffect, useRef } from "react";

import { nativeShellPlatform } from "./native-shell.js";

import type { JSX } from "react";

import "./browser-extension.css";

/** The Google Group whose members may join the Android closed test. */
export const androidTestersGroupUrl = "https://groups.google.com/g/mdbase-reader-android-testers";
/** Google Play's opt-in page for the Android closed test. */
export const androidTestOptInUrl = "https://play.google.com/apps/testing/dev.mdbase.reader";

/**
 * How to join the Android app's closed test on Google Play. Hidden inside the
 * native apps, which are already installed. When `focused`, the section is
 * scrolled into view and its heading takes focus once the page has opened.
 */
export function AndroidAppTesting({
  headingId,
  focused = false,
}: {
  readonly headingId: string;
  readonly focused?: boolean;
}): JSX.Element | null {
  const heading = useRef<HTMLHeadingElement>(null);
  useEffect(() => {
    if (!focused) {
      return;
    }
    // After the dialog has focused its own heading.
    const frame = requestAnimationFrame(() => {
      heading.current?.scrollIntoView({ block: "start" });
      heading.current?.focus({ preventScroll: true });
    });
    return () => cancelAnimationFrame(frame);
  }, [focused]);
  if (nativeShellPlatform()) {
    return null;
  }
  return (
    <section className="settings-section" aria-labelledby={headingId}>
      <h2 id={headingId} ref={heading} tabIndex={-1}>
        <Trans>Android app</Trans>
      </h2>
      <p className="settings-section-intro">
        <Trans>Reader for Android is in testing on Google Play.</Trans>
      </p>
      <ol className="reader-extension-setup">
        <li>
          <Trans>
            <a
              className="reader-extension-link"
              href={androidTestersGroupUrl}
              target="_blank"
              rel="noopener noreferrer"
            >
              Join the testers group
            </a>{" "}
            with the Google account you use for Google Play.
          </Trans>
        </li>
        <li>
          <Trans>
            With the same account,{" "}
            <a
              className="reader-extension-link"
              href={androidTestOptInUrl}
              target="_blank"
              rel="noopener noreferrer"
            >
              become a tester
            </a>
            , then install Reader from Google Play.
          </Trans>
        </li>
      </ol>
    </section>
  );
}
