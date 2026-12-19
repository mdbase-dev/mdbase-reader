import { annotationContract, sourceContract } from "@mdbase-reader/connect";
import { createTestApp, memoryConnection } from "@mdbase-reader/connect/testing";
import { ReaderI18nProvider } from "@mdbase-reader/i18n/react";
import { StrictMode } from "react";
import { createRoot } from "react-dom/client";

import "@mdbase-reader/ui/styles.css";
import "../src/reader.css";
import "../src/reader-improvements.css";
import "../src/annotation-polish.css";
import "../src/reader-shell.css";
import "../src/notes-panel.css";

import { ConfirmProvider } from "../src/ConfirmProvider.js";
import { SdkReaderRoot } from "../src/SdkReaderRoot.js";

const { replica, connection } = await memoryConnection({
  // Reader rechecks IDs and references from these queries. The fixture holds one source.
  where: () => true,
  contracts: [
    {
      ...sourceContract,
      type: "reader-source",
      fields: { id: "id", title: "title", documents: "documents" },
    },
    {
      ...annotationContract,
      type: "reader-annotation",
      fields: { id: "id", source: "source", annotation_type: "annotation_type" },
    },
  ],
});
const app = await createTestApp({
  collections: [{ id: connection.id, name: "Annotation conflict fixture" }],
});
app.controls.setConnections([connection]);
const path = "files/fixture.pdf";
const response = await fetch("/__annotation-conflict/fixture.pdf");
if (!response.ok) {
  throw new Error("Missing synthetic PDF fixture");
}
const files = connection.files;
const upload = await files.upload(path, await response.arrayBuffer());
await upload.confirmed;
const file = await files.get(upload.fileId);
replica.seed({
  path: "sources/fixture.md",
  types: ["reader-source"],
  frontmatter: {
    id: "fixture",
    title: "Annotation fixture PDF",
    documents: [
      {
        file: `[[${path}]]`,
        file_id: file.id,
        revision: file.digest,
        media_type: "application/pdf",
        role: "primary",
      },
    ],
  },
  body: "",
});
const annotation = replica.seed({
  path: "annotations/fixture.md",
  types: ["reader-annotation"],
  frontmatter: {
    id: "fixture-note",
    source: "fixture",
    annotation_type: "note",
    created_at: "2026-01-01T00:00:00Z",
  },
  body: "Original annotation",
});
Object.assign(globalThis, {
  editAnnotationElsewhere: (body: string) => replica.editElsewhere(annotation.id, { body }),
});

const root = document.querySelector("#root");
if (!root) {
  throw new Error("Test root missing");
}
createRoot(root).render(
  <StrictMode>
    <ReaderI18nProvider>
      <ConfirmProvider>
        <SdkReaderRoot sdk={app.mdbase} />
      </ConfirmProvider>
    </ReaderI18nProvider>
  </StrictMode>,
);
