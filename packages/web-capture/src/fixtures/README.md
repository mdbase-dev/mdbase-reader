# Capture fixtures

These small, original HTML pages reproduce structures observed in the public-page
comparison; they do not copy the articles' text. The full fetched corpus stays in
`.scratch/corpus` (gitignored).

- `academic.html`: structures reduced from [Llama 3](https://arxiv.org/html/2407.21783v1)
  and [DeepSeekMath](https://arxiv.org/html/2402.03300v2): short summary paragraphs,
  MathML, table figures, captions, hidden footnotes, and conflicting
  publisher/JSON-LD metadata.
- `code-guide.html`: structures reduced from the
  [Rust Book ownership chapter](https://doc.rust-lang.org/book/ch04-01-what-is-ownership.html):
  code inside figures, diagram captions, and ordinary preformatted code.
- `encyclopedia.html`: structures reduced from
  [CRISPR gene editing](https://en.wikipedia.org/wiki/CRISPR_gene_editing):
  Wikipedia-style sections, a data table, and original-format citation anchors.

The byte-for-byte fixture `rfc2606.html.raw` comes from
[RFC 2606](https://www.rfc-editor.org/rfc/rfc2606.html). The response opens with
`<pre>` and omits the document wrapper. Its original copyright statement is included.

Tests exercise the final sanitized reading copy, not just raw extractor output.

## Citation replay corpus

`citation-corpus/` contains 36 reduced reproductions observed on public pages on
2026-10-23. The original 21 cover the nine site families in
[`citation-claims.md`](../../../../docs/architecture/citation-claims.md), an
additional Guardian agency byline, six scholarly/DOI pages, a personal blog,
an intergovernmental report (IPCC), a Stack Overflow question, a YouTube video,
and an Open Library book edition. The [15-case expansion](citation-corpus/README.md)
adds preprints with and without an external publication DOI, a working paper,
Substack and metadata-free blogs, a dataset, government statistics, legislation,
a podcast, conference papers, an ebook, an RFC, a patent and a French article.
There are ten recorded DOI lookups; all 36 cases have recorded Citoid responses.

Each directory contains:

- `page.html`: a small **original reproduction**, not a saved article. Retain the
  observed title, citation-related meta tags (including order and duplicates),
  canonical link, HTML language, citation-related JSON-LD structure/values, and
  relevant headline/byline/date wrappers. Omit prose, abstracts/descriptions,
  images, references, styles, SVG, tracking, and executable scripts. Do not fix
  contradictory tags to agree with the expected result. Keep HTML below 20 KB.
- `citoid.json`: the recorded `{ status, body }` response, including errors.
- `doi.json`: the same envelope for DOI content negotiation, when applicable.
  These are raw provider dialects, not pre-converted CSL: some DOI registries
  return Crossref's `journal-article` spelling despite the CSL Accept header.
  Long `abstract`/`abstractNote` values are truncated to their first sentence;
  other response fields are retained. No provider lookup runs during tests.
- `meta.json`: the requested `url`, ISO `retrievedAt`, and `notes` explaining
  capture failures, cataloguing decisions, corroborating sources, and the
  pre-claims extractor's wrong/missing fields at `d0c7061`.
- `expected.json`: hand-reviewed CSL fields, without an id. These describe the
  cited work, **not** whichever source happens to win today. Missing fields
  mean no assertion; they are not a requirement to delete additional fields.

The full fetched HTML, unabridged provider responses, RSS discovery feeds, and
verification API responses stay in gitignored `.scratch/corpus/`. Helpers live
outside those untrusted directories, in `.scratch/tools/`; Python helpers run
with `python3 -I`. Downloads are parsed as data, never executed. Use a
browser-like User-Agent; fetch sequentially and leave at least 1 second between
Wikimedia requests. Citoid requests use `Api-User-Agent: mdbase-reader-corpus`;
DOI requests use `Accept: application/vnd.citationstyles.csl+json`.

A blocked capture must stay a blocked capture. NYT and Stack Overflow returned
403, PeerJ returned a Cloudflare 403 with Citoid 404, and Open Library returned a
200 verification redirect. Their expected records were independently checked
against publisher RSS, the Stack Exchange API, DOI metadata, or Open Library's
edition JSON as detailed in their notes. Do not fabricate successful article
tags for them. An invalid initial Springer URL was excluded and replaced with
a fetchable ImageNet article. These cases test remote recovery, not the ability
to extract unseen page metadata.

The Node-only loader is `src/test/citation-corpus.ts`, relative to this package;
import `loadCitationCorpus()` from there in tests. It resolves fixtures relative
to its module (not the working directory), is deliberately outside the package
exports, and must not be imported by production code. The `test/` location also
makes its `node:fs` dependency explicitly test-only to architecture checks.
`citation-corpus.test.ts` validates all cases. The original cases' notes record how
the pre-claims `extractScholarlyMetadata` (d0c7061) scored against them; expansion
notes record claims/resolver replay at 9128f24 instead.
`citation-corpus-replay.test.ts` replays every case through page claims, the
recorded doi.org and Citoid responses, and the resolver, and pins the fields each
still gets wrong. Case and whitespace are normalized; date precision, author
structure and revision URLs are not. When a change fixes a field, remove it from
that table; never weaken the hand-reviewed expected records to make a case pass.

### Ordinary-page extraction conventions

`page-conventions.ts` contains small, independently tested platform translators:
GitHub root repository URLs corroborated by their Open Graph title identify
software and its repository name; MDN reference pages identify Mozilla as
publisher and credit a same-document contributors link. MDN's visible revision
date is an issued-date fallback for the mutable reference, not an override of an
explicit publication date. A successful generic Citoid record for a Stack
Exchange question permalink can identify a discussion post, but supplies no
unseen author or creation date. Separately, the generic HTML fallback recognizes
an opening, standalone English month-name dateline, preserving month precision.
It never scans the rest of the article for a date.

The Graham, GitHub, MDN and Stack Overflow expectations were reviewed against
their capture notes without changes. Remaining gaps intentionally need more
evidence: a personal-site hostname does not prove authorship or a blog title; a
repository namespace (including a fork's owner) does not establish its author;
and the blocked Stack Overflow capture cannot reveal its original author/date.
Do not fill these with fixture-specific identity mappings.
