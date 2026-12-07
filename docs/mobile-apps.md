# Mobile apps

`apps/capacitor` wraps the production Reader build in Android and iOS apps
(Capacitor 8, app ID `dev.mdbase.reader`, display name "mdbase Reader"). The
apps run the same web code as reader.mdbase.dev; what differs is listed below.

## Build and run

```sh
pnpm install
pnpm --filter @mdbase-reader/app build:production   # VITE_MDBASE_ENV=production
cd apps/capacitor
pnpm web                 # copy apps/reader/dist to www/, without the offline-shell worker
pnpm exec cap sync       # copy www/ and plugins into android/ and ios/
```

Android, with JDK 21 and the Android SDK:

```sh
cd android && ./gradlew assembleDebug    # app/build/outputs/apk/debug/app-debug.apk
```

iOS needs macOS and Xcode. The `Mobile apps` workflow builds both on every pull
request: a debug APK and a simulator `App.app`, uploaded as workflow artifacts.

```sh
xcodebuild -project ios/App/App.xcodeproj -scheme App -configuration Debug \
  -destination 'generic/platform=iOS Simulator' CODE_SIGNING_ALLOWED=NO build
```

`android/` and `ios/` are committed. `cap sync` rewrites only ignored copies of
the web build and the plugin lists, so CI fails if a plugin change was not
synced and committed. `pnpm icons` re-renders the icon and splash sources in
`assets/` from Reader's mark and regenerates the platform images.

`MDBASE_READER_NATIVE_ENV=lab` (with a `build:lab` Reader build) points a shell
at the LAB Pages host instead of production.

## How the apps differ from the web app

**Origin and sign-in.** Android serves the bundled pages from
`https://reader.mdbase.dev` itself, the web app's declared installation origin.
iOS serves them from `capacitor://reader.mdbase.dev`, declared in the manifest
as a `mobile` installation origin. Sign-in opens Connect in the system browser
(Custom Tab / SFSafariViewController) and returns through the private-use scheme
`dev.mdbase.reader://auth/mdbase/callback`, which the manifest declares as a
redirect URI. A Private collection grant approved on Android returns to
`https://reader.mdbase.dev/?via=app`; that web page hands `state` and `code` back
to the app as `dev.mdbase.reader://auth/mdbase/grant?…`, and the app passes the
rebuilt https callback to the SDK flow holding the PKCE verifier. This follows
TaskNotes' native sign-in. Code: `apps/capacitor/src/sign-in.ts`,
`grant-return.ts`, `apps/reader/src/native-shell.ts`.

**Web capture.** `/api/capture` is a Pages Function, which the bundled app
cannot reach by a relative URL (Android answers its own host from the bundle;
iOS pages run on `capacitor://`). The apps send capture requests to
reader.mdbase.dev through Capacitor's native HTTP client, with the same-origin
headers a page there sends (`native-http.ts`).

**EPUBs.** The web app serves an open EPUB's resources through the
`reader-epub-sw.js` service worker. iOS runs no service worker for a
`capacitor://` page, so the apps hold those resources in page memory instead
(`holdEpubResourcesInMemory`, `epub-memory-resources.ts`). Readium reads every
resource through the renderer's fetch and shows content documents from blob
URLs, so nothing else changes.

**Exports** are written to the app's cache directory and offered through the
system share sheet, since a WebView has no downloads folder. Links to other
sites open in the system browser.

**Not in the apps:** the offline-shell worker (the stores deliver updates; its
registration script is replaced by a no-op), the "install this app" prompt and
the deployment-update notice.

## Verified so far

On an Android 16 emulator (debug build of the production bundle): the app
starts; sign-in registers with production Connect and opens its sign-in page in
a Custom Tab with the native return URL; the return link brings the app back and
closes the tab; the interface preview lays out at phone width and renders the
sample PDF; a capture request reaches the capture service and is accepted; an
export opens the share sheet.

Not yet verified: a completed sign-in and an opened collection, a Private
collection grant on Android, EPUB reading on a device, and anything on iOS
beyond the CI simulator build.

## Store release

Google Play releases are automated (below). iOS releases are not yet; that
pipeline should follow TaskNotes (`docs/ios-release.md` and
`docs/mobile-store-automation.md` there).

### Automated Google Play release

Ops App CD owns the `google-play` store target for Reader. It dispatches
`.github/workflows/publish-reader-play.yml` on main with `target: google-play`
and `source_sha` (an exact green main commit), and reads back the run's
`reader-store-google-play-<run_id>` receipt. The workflow runs only on main at
its first attempt, one run at a time, and follows the Chrome extension target
(`publish-reader-extension.yml`, see [extension releases](extension-releases.md))
with the same `reader/store-cd/1` receipt and outcomes. Its code is
`scripts/play-store.mjs`, using the shared store policy in
`scripts/extension-store-policy.mjs`.

1. **prepare** (environment `reader-play-production`) checks ops enrolment, the
   app line, main ancestry and the source's required CI, reads the Play track
   in a throwaway edit, and records `already-live` if an earlier successful run
   already put this source's version on the track. Otherwise it picks the
   version and records `building`.
2. **build** (no environment, secrets or Google token) checks out the
   candidate, authenticates the vendored SDK originals, installs without
   scripts, builds the production Reader bundle, syncs it into the Android
   project and runs `./gradlew bundleRelease`. With no keystore variables set,
   Gradle leaves the bundle unsigned. The bundle, its binding and its digest
   are uploaded as an immutable artifact.
3. **publish** (environment `reader-play-production`) runs no candidate code.
   It verifies the artifact's custody and digest, re-qualifies the source and
   the SDK's production compatibility, signs the bundle with `jarsigner` from
   the runner's JDK 21 using the upload key, and requires the signer
   certificate's SHA-256 to equal `ANDROID_UPLOAD_CERT_SHA256`. The keystore is
   written to a private directory under `$RUNNER_TEMP` and deleted straight
   after signing. In one Play edit it uploads the bundle, makes it the
   `PLAY_TRACK` track's `completed` release with a short en-GB note, and
   commits with `changesInReviewBehavior=ERROR_IF_IN_REVIEW`. If earlier changes
   are still in review, the edit is discarded and the outcome is
   `pending-review`; ops dispatches again later.
4. **outcome** collects the receipt, and records a stop for a failed job.

**Versions.** versionCode is `READER_ANDROID_VERSION_CODE_BASE` (100) plus the
workflow's run number, so every run is higher than the last. versionName is
the major and minor version of `apps/capacitor/package.json` with the version
code as its patch: 0.1.0 at run 7 becomes 0.1.107. The release is named after
its versionName, and the receipt records both as `version` and
`version_code`.

**Environment `reader-play-production`** (main only) holds the variables
`PLAY_WORKLOAD_IDENTITY_PROVIDER`, `PLAY_SERVICE_ACCOUNT` (Google Workload
Identity, `androidpublisher` scope, accepted only for this workflow on main),
`PLAY_PACKAGE_NAME`, `PLAY_TRACK` (`alpha`), `READER_ANDROID_VERSION_CODE_BASE`,
`ANDROID_UPLOAD_KEY_ALIAS`, `ANDROID_UPLOAD_CERT_SHA256` and
`READER_TRUST_ASSET_SHA256` (the same value as the other Reader environments),
and the secrets `ANDROID_UPLOAD_KEYSTORE_BASE64` (PKCS12) and
`ANDROID_UPLOAD_KEYSTORE_PASSWORD`.

### Play Console setup

**Google Play.** The Play Console app "mdbase Reader" (`dev.mdbase.reader`,
default language en-GB) is on the personal developer account. Its store
listing, content rating and every App content declaration are complete:

- Privacy policy: https://mdbase.dev/apps/reader/privacy/ (source in the
  mdbase.dev repository).
- Sign-in details: a dedicated mdbase review account whose collection "Reader
  review library" holds a PDF with a highlight, a saved web page and an EPUB.
  Its login is in the Play Console declaration and in Callum's private
  `mdbase-reader-play-review-private` folder. Keep that library in place, since
  every review uses it.
- Target audience 13 and over, as TaskNotes. Data safety declares name, email
  address and user IDs, files and docs, other user-generated content, and
  optional diagnostics from the feedback form; nothing is shared.
- Trader status: the developer account's trader status applies to the app; no
  terms-of-service link.

Release builds are signed with a Reader upload key (alias `upload`, certificate
SHA-256 `D7:BD:0E:78:94:E9:94:10:46:B5:22:B8:18:D6:1D:86:B9:90:CD:27:5F:DF:00:B8:4C:CC:27:CF:A9:5F:F5:4C`),
kept outside the repository in Callum's private
`mdbase-reader-android-signing-private` folder. Play App Signing holds the app
signing key. `android/app/build.gradle` signs release builds when
`ANDROID_KEYSTORE_PATH`, `ANDROID_KEYSTORE_PASSWORD`, `ANDROID_KEY_ALIAS` and
`ANDROID_KEY_PASSWORD` are set, and takes `READER_ANDROID_VERSION_CODE` and
`READER_ANDROID_VERSION_NAME`. To build one by hand:

```sh
pnpm --filter @mdbase-reader/app build:production
cd apps/capacitor && pnpm web && pnpm exec cap sync android
cd android && ./gradlew bundleRelease   # app/build/outputs/bundle/release/app-release.aab
```

The closed testing track (Alpha) is open in all countries. Its testers are
the Google Group `mdbase-reader-android-testers@googlegroups.com`, which anyone
can join, and feedback goes to support@mdbase.dev. Settings links to the group
and to the Play opt-in page (`AndroidAppTesting.tsx`). Each new upload needs a higher version code. A personal
developer account gets production access only after a closed test with at
least 12 opted-in testers for 14 days in a row. Automated releases go to the
same closed test track.

The listing text, graphics and screenshots are in `apps/capacitor/store/`;
`pnpm icons` renders the graphics.

### Apple

Apple needs an explicit App ID `dev.mdbase.reader`, an App Store Connect
record, an App Store distribution provisioning profile for it, and the team's
distribution certificate and App Store Connect API key as repository secrets.
