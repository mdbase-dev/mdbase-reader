import { Trans } from "@lingui/react/macro";

import { nativeShellPlatform } from "./native-shell.js";

import type { JSX } from "react";

import "./browser-extension.css";

/** The Google Group whose members may join the Android closed test. */
export const androidTestersGroupUrl = "https://groups.google.com/g/mdbase-reader-android-testers";
/** Google Play's opt-in page for the Android closed test. */
export const androidTestOptInUrl = "https://play.google.com/apps/testing/dev.mdbase.reader";

/**
 * How to join the Android app's closed test on Google Play. Hidden inside the
 * native apps, which are already installed.
 */
export function AndroidAppTesting({
  headingId,
}: {
  readonly headingId: string;
}): JSX.Element | null {
  if (nativeShellPlatform()) {
    return null;
  }
  return (
    <section className="settings-section" aria-labelledby={headingId}>
      <h2 id={headingId}>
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
