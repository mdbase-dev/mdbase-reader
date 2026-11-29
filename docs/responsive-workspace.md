# Responsive workspace

How the [panel workspace](architecture/source-workspace.md) adapts to the window. There is
one arrangement; what changes is how much of it is shown.

## Behaviour

- The side regions (Sources on the left and the Notes panels on the right, by default) sit at the
  edges at a fixed width. Splitting or closing reading panes does not change their widths.
- When the reading area would become too narrow for both regions, the one the reader
  asked for last stays and the other makes way; with no such request, Notes goes first,
  then Sources. They return when there is room again; this does not change whether the
  reader has them switched on.
- Below 681px the workspace shows **one pane at a time**, at full width. Sources, a
  document and each Notes panel are separate screens, reached from the mobile navigation. Tab
  dragging and splitters are not offered.
- The desktop arrangement is not rewritten for the phone. Tabs opened or closed at phone
  width are part of the same arrangement, so returning to a wide window shows the panes as
  they were, with those changes. A side region opened only as a phone screen is hidden
  again on the way back.
- Panel content stays mounted across the change: editors keep their state and document
  frames are not reloaded.
- Maximizing a reading pane hides the side regions; leaving it restores them. Asking for
  a side panel leaves it. Writing a comment does not: the Annotations panel sits beside the
  document, alone, until the comment is done, and the document fills the window again.

## Persistence

Each side region's width, and whether the reader wants it, is part of the saved
arrangement. What is drawn at a given width is never saved, nor is the phone
presentation, so a workspace last used on a phone opens on a desktop with its desktop
arrangement.

## Verification

```sh
pnpm --filter @mdbase-reader/app exec vite --host 127.0.0.1 --port 5193 --strictPort
READER_AUDIT_WORKSPACE_ONLY=1 pnpm --filter @mdbase-reader/app test:browser
```

The workspace audit visits phone width, checks that one pane shows and that Sources opens
as its own screen, then returns to desktop and checks that every pane and its document
frame are still there. These are isolated Chromium fixture tests, not physical-phone or
screen-reader verification.
