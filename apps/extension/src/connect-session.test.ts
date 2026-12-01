import { expect, it } from "vitest";

import { version } from "../package.json";

import { extensionDeclaration } from "./sdk-declaration.js";

it("declares the extension's own origin, which its manifest lists for LAB", () => {
  const declaration = extensionDeclaration("kimdfjefhbfgfecconmaiaaindjccidp");
  expect(declaration).toMatchObject({
    origin: "chrome-extension://kimdfjefhbfgfecconmaiaaindjccidp",
    environment: "lab",
    version,
    installationKind: "app-runtime",
  });
  const { manifest } = declaration;
  expect(manifest).not.toHaveProperty("distribution", "portable");
  expect(manifest).toMatchObject({
    installation_origins: { lab: { "app-runtime": [declaration.origin] } },
  });
});
