# Store listing

Google Play listing sources for mdbase Reader (`dev.mdbase.reader`).

- `listing.en-GB.json`: the default (en-GB) title, short description (80) and
  full description (4000, one entry per line).
- `play-icon.png` (512 px) and `play-feature-graphic.png` (1024×500): rendered
  by `pnpm icons` from the same mark as the app icons.
- `screenshots/`: phone screenshots, 1080×2160, from the Android app's sample
  library. Play allows at most a 2:1 aspect ratio, so they are cropped below the
  status bar and the interface-preview banner and above the gesture bar.

They were entered in Play Console by hand on 2026-12-02. Keep the console and
these files in step until a store publisher applies them on release.
