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

## Store release (partly set up)

The release pipeline should follow TaskNotes (`docs/ios-release.md`,
`docs/android-release.md` and `docs/mobile-store-automation.md` there). It needs,
from the account holder:

- **Apple:** an explicit App ID `dev.mdbase.reader`, an App Store Connect record,
  an App Store distribution provisioning profile for it, and the team's
  distribution certificate and App Store Connect API key as repository secrets.
- **Google Play:** the Play Console app "mdbase Reader" (`dev.mdbase.reader`,
  default language en-GB) exists on the personal developer account, with its
  store listing, category (Productivity), contact details, content rating and
  the privacy, ads, government, financial, health and advertising-ID
  declarations. Still open: sign-in details for reviewers (a sign-in with a
  sample collection), then target audience and data safety (a draft mirroring
  TaskNotes without device IDs is saved), the app-level trader status, Play App
  Signing with a new upload keystore kept in a private backup, and a closed test
  with at least 12 opted-in testers for 14 days before production access. The
  listing text, graphics and screenshots are in `apps/capacitor/store/`;
  `pnpm icons` renders the graphics. `android/app/build.gradle` already signs release builds when
  `ANDROID_KEYSTORE_PATH`, `ANDROID_KEYSTORE_PASSWORD`, `ANDROID_KEY_ALIAS` and
  `ANDROID_KEY_PASSWORD` are set, and takes `READER_ANDROID_VERSION_CODE` and
  `READER_ANDROID_VERSION_NAME`.
- **Web:** the `?via=app` hand-off page and the updated manifest ship with the
  next Reader web deployment. Android grants need that deployment.
