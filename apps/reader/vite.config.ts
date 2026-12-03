import { lingui } from "@lingui/vite-plugin";
import { mdbaseOpeningPage } from "@mdbase-dev/ui/opening-page";
import react from "@vitejs/plugin-react";
import { loadEnv } from "vite";
import { defineConfig, type UserConfig, type Plugin } from "vite";

import { bundleReport } from "./scripts/bundle-report.js";
import { readerAppUrls } from "./scripts/deployment-environment.mjs";
import { readerSdkTarget, verifiedReaderSdk } from "./scripts/reader-sdk.mjs";
import { readerThemeColors } from "./src/reader-theme-color.js";

import type * as SdkOfflineShell from "@mdbase-dev/sdk/offline-shell/build";

const buildId = (process.env["MDBASE_READER_BUILD_ID"] ?? "local").replaceAll(
  /[^a-zA-Z0-9_-]/g,
  "-",
);

const buildOutput = {
  entryFileNames: `assets/[name]-[hash]-${buildId}.js`,
  chunkFileNames: `assets/[name]-[hash]-${buildId}.js`,
  assetFileNames: `assets/[name]-[hash]-${buildId}.[ext]`,
};

export default defineConfig(async ({ mode }): Promise<UserConfig> => {
  const environment = { ...loadEnv(mode, import.meta.dirname, ""), ...process.env };
  const target = readerSdkTarget(environment);
  const appUrls = readerAppUrls(target);
  const sdk = await verifiedReaderSdk(target);
  const { offlineShellPlugin } = (await import(sdk.offlineShellUrl)) as typeof SdkOfflineShell;
  return {
    define: Object.fromEntries(
      Object.entries(appUrls).map(([app, url]) => [
        `import.meta.env.VITE_MDBASE_${app.toUpperCase()}_URL`,
        JSON.stringify(url),
      ]),
    ),
    plugins: [
      react(),
      lingui({ macroTransform: true }),
      mdbaseOpeningPage({
        app: "reader",
        title: "Opening your library",
        themeColor: readerThemeColors,
      }),
      {
        name: "reader-workspace-preload-url",
        apply: "build",
        transformIndexHtml(_html, { bundle }) {
          return Object.values(bundle ?? {}).flatMap((chunk) =>
            chunk.type === "chunk" &&
            /\/(NativeScopeView|ReaderWorkspace)\.tsx$/.test(chunk.facadeModuleId ?? "")
              ? [
                  {
                    tag: "meta",
                    attrs: { name: "reader-workspace-module", content: `/${chunk.fileName}` },
                  },
                ]
              : [],
          );
        },
      },
      deploymentRevision(buildId),
      {
        name: "mdbase-reader-sdk-receipt",
        generateBundle() {
          this.emitFile({
            type: "asset",
            fileName: ".well-known/mdbase-reader-sdk.json",
            source: `${JSON.stringify(sdk.receipt)}\n`,
          });
        },
      },
      bundleReport(mode === "bundle-report" || process.env["READER_BUNDLE_REPORT"] === "1"),
      offlineShellPlugin(),
    ],
    resolve: {
      alias: sdk.aliases,
      dedupe: [
        "react",
        "react-dom",
        // The SDK/protocol and Reader exports must share one YAML runtime.
        "yaml",
        "@codemirror/autocomplete",
        "@codemirror/commands",
        "@codemirror/language",
        "@codemirror/lint",
        "@codemirror/search",
        "@codemirror/state",
        "@codemirror/view",
      ],
    },
    ...{
      test: {
        setupFiles: [new URL("../../scripts/test-i18n.mjs", import.meta.url).pathname],
        // happy-dom 21 leaves iframes without documents unless page loading is enabled.
        environmentOptions: { happyDOM: { settings: { enableIframePageLoading: true } } },
      },
    },
    // The SDK starts its own module Worker from a module-relative URL; keep it out of
    // dev pre-bundling so that URL still names the SDK's files, and emit ES workers.
    optimizeDeps: { exclude: ["@mdbase-dev/sdk"] },
    // Workers share the build-tagged names, so the SDK's native assets are emitted once.
    worker: { format: "es", rolldownOptions: { output: buildOutput } },
    build: {
      sourcemap: true,
      target: "es2022",
      rolldownOptions: {
        output: buildOutput,
      },
    },
  };
});

function deploymentRevision(revision: string): Plugin {
  return {
    name: "mdbase-reader-deployment-revision",
    generateBundle() {
      this.emitFile({
        type: "asset",
        fileName: ".well-known/mdbase-reader-build.json",
        source: `${JSON.stringify({ revision })}\n`,
      });
    },
  };
}
