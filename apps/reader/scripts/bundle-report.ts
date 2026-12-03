import { brotliCompressSync, gzipSync } from "node:zlib";

import type { Plugin } from "vite";

/** Opt-in build analysis; dot-directory output is not part of the offline shell. */
export function bundleReport(emitReport: boolean): Plugin {
  return {
    name: "reader-bundle-report",
    generateBundle(_options, bundle) {
      // The SDK entry and collection gate load immediately on the ordinary web route.
      // Count their transitive static imports once, including shared chunks.
      const seen = new Set<string>();
      let bytes = 0;
      function visit(file: string): void {
        const chunk = bundle[file];
        if (chunk?.type !== "chunk" || seen.has(file)) {
          return;
        }
        seen.add(file);
        bytes += Buffer.byteLength(chunk.code);
        chunk.imports.forEach(visit);
      }
      for (const chunk of Object.values(bundle)) {
        if (
          chunk.type === "chunk" &&
          (chunk.isEntry ||
            Object.keys(chunk.modules).some((id) =>
              /\/src\/(?:SdkReaderRoot\.tsx|sdk-application\.ts)$/.test(id),
            ))
        ) {
          visit(chunk.fileName);
        }
      }
      if (bytes > 1_300_000) {
        this.error(`Reader connection route: ${String(bytes)} JS bytes (budget 1300000)`);
      }
      if (!emitReport) {
        return;
      }
      const chunks = Object.values(bundle).flatMap((output) =>
        output.type === "chunk"
          ? [
              {
                file: output.fileName,
                entry: output.isEntry,
                imports: output.imports,
                dynamicImports: output.dynamicImports,
                raw: Buffer.byteLength(output.code),
                gzip: gzipSync(output.code).byteLength,
                brotli: brotliCompressSync(output.code).byteLength,
                modules: Object.entries(output.modules).map(([id, module]) => ({
                  id: id.replaceAll(process.cwd(), "."),
                  rendered: module.renderedLength,
                })),
              },
            ]
          : [],
      );
      this.emitFile({
        type: "asset",
        fileName: ".vite/reader-bundle.json",
        source: JSON.stringify(chunks, null, 2),
      });
    },
  };
}
