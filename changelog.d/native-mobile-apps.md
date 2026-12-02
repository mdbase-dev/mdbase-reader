## Added

- Add Android and iOS apps (`apps/capacitor`, app ID `dev.mdbase.reader`) that wrap the production Reader build. Sign-in and collection grants open in the system browser and return to the app through `dev.mdbase.reader://auth/mdbase/…`; on Android a grant returns through `https://reader.mdbase.dev/?via=app`, which hands it back to the app. The apps hold EPUB resources in memory instead of a service worker, reach the capture service over native HTTP, and export through the share sheet. CI builds a debug APK and an iOS simulator app on every pull request.

## Changed

- Reader's app manifest declares the `?via=app` hand-back page and the apps' `dev.mdbase.reader://auth/mdbase/callback` return as redirect URIs, and the iOS app's `capacitor://` origin as a mobile installation origin.
