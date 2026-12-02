#!/usr/bin/env node
// Renders the source images `@capacitor/assets` turns into the Android and iOS
// app icons and splash screens, from the same mark and grid as Reader's web-app
// icons (apps/reader/scripts/write-pwa-icons.mjs).
//
// Needs `rsvg-convert` (librsvg). Run `pnpm icons` in apps/capacitor after
// changing the mark; it writes assets/ and then the platform images. Commit both.
import { execFileSync } from "node:child_process";
import { mkdir, mkdtemp, rm, writeFile } from "node:fs/promises";
import { join, resolve } from "node:path";

const bars = "#a4467f";
const line = "#131921";
const darkBars = "#e08cc0";
const darkLine = "#e1e5ea";
const iconBackground = "#fcfcfd";
const canvas = "#f7f4f0";
const darkCanvas = "#100e0c";

const barRects = [
  [1, 1, 4],
  [6, 1, 4],
  [11, 1, 4],
  [1, 5, 2],
  [1, 9, 5],
  [7, 9, 8],
  [1, 13, 4],
  [6, 13, 4],
  [11, 13, 4],
];
const lineRect = [4, 5, 11];

const rect = ([x, y, width], fill) =>
  `<rect x="${x}" y="${y}" width="${width}" height="2" fill="${fill}"/>`;

/** The mark spanning `fraction` of a `size` canvas, centred. */
function mark(size, fraction, colours = { bars, line }) {
  const unit = (size * fraction) / 14;
  const offset = (size - 14 * unit) / 2 - unit;
  return [
    `<g transform="translate(${offset} ${offset}) scale(${unit})">`,
    ...barRects.map((b) => rect(b, colours.bars)),
    rect(lineRect, colours.line),
    "</g>",
  ];
}

function svg(size, body) {
  return [
    `<svg xmlns="http://www.w3.org/2000/svg" width="${size}" height="${size}" viewBox="0 0 ${size} ${size}">`,
    ...body,
    "</svg>",
    "",
  ].join("\n");
}

const fill = (size, colour) => `<rect width="${size}" height="${size}" fill="${colour}"/>`;

const images = {
  // iOS and legacy Android icons: full bleed; the platforms round the corners.
  "icon-only.png": [1024, svg(1024, [fill(1024, iconBackground), ...mark(1024, 0.55)])],
  // Android adaptive icons: launchers crop to the inner 66%, so the mark sits well inside.
  "icon-foreground.png": [1024, svg(1024, mark(1024, 0.4))],
  "icon-background.png": [1024, svg(1024, [fill(1024, iconBackground)])],
  // Splash screens on Reader's reading canvas, light and dark.
  "splash.png": [2732, svg(2732, [fill(2732, canvas), ...mark(2732, 0.12)])],
  "splash-dark.png": [
    2732,
    svg(2732, [fill(2732, darkCanvas), ...mark(2732, 0.12, { bars: darkBars, line: darkLine })]),
  ],
};

const root = resolve(import.meta.dirname, "..");
const output = resolve(root, "assets");
await mkdir(output, { recursive: true });
const work = await mkdtemp(join(root, ".icons-"));
try {
  for (const [name, [size, source]] of Object.entries(images)) {
    const path = join(work, `${name}.svg`);
    await writeFile(path, source);
    execFileSync("rsvg-convert", [
      "--width",
      `${size}`,
      "--height",
      `${size}`,
      "--output",
      resolve(output, name),
      path,
    ]);
  }
} finally {
  await rm(work, { recursive: true, force: true });
}
console.log(`Wrote native icon sources to ${output}`);
