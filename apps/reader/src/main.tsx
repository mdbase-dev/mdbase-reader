import { Trans } from "@lingui/react/macro";
import { nativeGrantHandoff } from "@mdbase-reader/capacitor/grant-return";
import { lazy, StrictMode, Suspense } from "react";
import { createRoot } from "react-dom/client";

import "@mdbase-reader/ui/styles.css";
import "./reader.css";
import "./reader-improvements.css";
import "./annotation-polish.css";
import "./reader-shell.css";
import "./notes-panel.css";
import "@mdbase-dev/ui/feedback.css";
import "./feedback-shell.css";

import { readerBuildEnvironment } from "./build-environment.js";
import { ConfirmProvider } from "./ConfirmProvider.js";
import { EnvironmentBadge } from "./EnvironmentBadge.js";
import { FeedbackRoot } from "./FeedbackRoot.js";
import { forgetRetiredData } from "./forget-retired-data.js";
import { completeAppGrantCallback } from "./grant-callback.js";
import { ReaderI18nProvider } from "./i18n.js";
import { importService } from "./import-navigation.js";
import { keepFocusedFieldInView } from "./keep-focused-field-in-view.js";
import { nativeShellPlatform, startNativeShell } from "./native-shell.js";
import "./environment-badge.css";
import { setupPwaInstall } from "./pwa-install.js";
import { ReaderBoot } from "./ReaderBoot.js";
import { ReaderErrorBoundary } from "./ReaderErrorBoundary.js";

import type { ImportService } from "./ImportPageView.js";
import "./pwa-install.css";
const PreviewReader = lazy(async () => ({ default: (await import("./preview.js")).PreviewReader }));
const NativeImportPage = lazy(async () => ({
  default: (await import("./NativeImportPage.js")).NativeImportPage,
}));

// Every build environment (lab, staging, production) opens collections through
// the public SDK entry; the build names its exact environment or refuses.
const SdkReader = lazy(async () => {
  const nativePlatform = nativeShellPlatform();
  const [{ SdkReaderRoot }, { readerSdk, readerManifest }] = await Promise.all([
    import("./SdkReaderRoot.js"),
    import("./sdk-application.js"),
  ]);
  // A native shell installs its platform services before the workspace opens,
  // and its sign-in returns from the system browser rather than a popup.
  const native = nativePlatform
    ? await startNativeShell(
        readerBuildEnvironment(import.meta.env.VITE_MDBASE_ENV),
        nativePlatform,
        readerManifest,
      )
    : null;
  const sdk = readerSdk(native ?? undefined);
  native?.follow(sdk);
  return {
    default: ({ service }: { service?: ImportService }) =>
      service ? (
        <Suspense fallback={null}>
          <NativeImportPage sdk={sdk} service={service} />
        </Suspense>
      ) : (
        <SdkReaderRoot sdk={sdk} />
      ),
  };
});

// The app stores install the native shells; they offer no web-app installation.
if (!nativeShellPlatform()) {
  const stopPwaInstall = setupPwaInstall("mdbase reader");
  if (import.meta.hot) {
    import.meta.hot.dispose(stopPwaInstall);
  }
}

const root = document.querySelector<HTMLElement>("#root");
if (!root) {
  throw new Error("Reader root element is missing.");
}
forgetRetiredData(globalThis.indexedDB);
keepFocusedFieldInView(window);
const migrationService = importService(location.pathname);
// The in-memory interface preview is the one page that needs no environment.
// Every served build names its exact environment; anything else refuses here
// instead of falling back to another environment or the legacy entry.
const preview = new URL(location.href).searchParams.has("preview");
const buildEnvironment =
  preview && !migrationService ? null : readerBuildEnvironment(import.meta.env.VITE_MDBASE_ENV);
// A grant the Android app asked for returns here in the system browser: hand
// it back to the app, which is waiting for it.
const appHandoff =
  buildEnvironment !== null && !nativeShellPlatform()
    ? nativeGrantHandoff(new URL(location.href))
    : null;
if (appHandoff) {
  location.replace(appHandoff);
}
// The Private collection consent popup returns here. It hands the result to
// the waiting reader tab and closes, without starting a second mdbase entry.
const grantCallback =
  buildEnvironment !== null &&
  appHandoff === null &&
  completeAppGrantCallback(new URL(location.href));
createRoot(root).render(
  <StrictMode>
    <ReaderI18nProvider>
      <ConfirmProvider>
        <FeedbackRoot>
          <EnvironmentBadge />
          <ReaderErrorBoundary>
            {appHandoff ? (
              <p className="reader-grant-callback">
                <a href={appHandoff}>
                  <Trans>Return to the mdbase Reader app</Trans>
                </a>
              </p>
            ) : grantCallback ? (
              <p className="reader-grant-callback">
                <Trans>You can close this window.</Trans>
              </p>
            ) : migrationService ? (
              <Suspense fallback={<ReaderBoot />}>
                <SdkReader service={migrationService} />
              </Suspense>
            ) : preview ? (
              <Suspense fallback={<ReaderBoot />}>
                <PreviewReader />
              </Suspense>
            ) : (
              <Suspense fallback={<ReaderBoot />}>
                <SdkReader />
              </Suspense>
            )}
          </ReaderErrorBoundary>
        </FeedbackRoot>
      </ConfirmProvider>
    </ReaderI18nProvider>
  </StrictMode>,
);
