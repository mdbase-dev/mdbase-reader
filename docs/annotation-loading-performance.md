# Annotation loading

How Reader reads annotations from a collection, and what each read costs in requests. The
counts below come from the code and its tests. They are not latency measurements.

## Every annotation in the collection

The library's Annotations view (`useCollectionAnnotations`, through the gateway's
`allAnnotations`) and a book's chapters (`annotationsForSources`) call
`ConnectAnnotationRepository.listAll`.

- One paged query lists the `reader-annotation` records with their frontmatter and body, 200 to
  a page (`annotationSourcePages` with `body`). An annotation is mapped from the record its page
  carries, so no record is read by itself. The replica ends a page early when it would pass its
  1 MiB budget and continues it by cursor.
- The query follows no link: a link-following query refuses once the collection holds over
  1000 records. Each page's `source` links go to the replica's link resolver instead, one
  request per folder of annotations. Link targets and source IDs are kept for the rest of the
  listing, so later pages ask only about links and sources they have not seen.
- A source's ID is still read one record at a time, four at once, the first time a page links
  to it. In a collection with many annotated sources this is now the larger part of the work.
- Each page is published as progress as soon as it is mapped, so the list shows its first 200
  annotations after one page. A progress snapshot copies the whole list, so after the first
  page a snapshot waits until the list has grown by a quarter. The last page is always
  published.
- `sourceIds` keeps only those owners' annotations from the same listing: one listing, not a
  query per source.
- A record that lacks the fields an annotation requires is left out.

For 5,000 annotations of 300 sources in one folder that is 25 listing pages, one link
resolution and 300 source reads. Before the listing carried bodies it was 10 listing pages, 10
link resolutions, 300 source reads and 5,000 annotation reads.

The list shows what it has while it loads, and its cards are virtualised
([list at scale](annotation-list-scale.md)). Search, the Filter menu and its counts, ordering
and Copy as Markdown all work in the browser over the loaded list, which is why the view loads
every annotation rather than a window of them.

The view loads again when an annotation changes elsewhere, such as a highlight made in a
document, and keeps showing the list it has until the new one arrives. An edit or deletion made
from the list shows at once. A complete listing also fills the gateway's per-source lists, so
opening one of those sources needs no further annotation read; a listing limited by `paths`
never does.

## One source's annotations

`listForSource` reads the records whose `source` link resolves to the source from the replica's
link index, whole, a page of up to 1000 at a time, and adds older annotations that name the
source by bare ID from a text-filtered query. Neither is bounded by the size of the collection.

## Counts

`annotationCountsBySource` and `sourceIdsWithAnnotations` use the same listing without bodies,
500 to a page.

## Verification

`packages/connect/src/annotation-loading.test.ts`, `annotation-listing.test.ts`,
`annotation-budget.test.ts` and `annotation-family.test.ts` cover: no per-annotation read, the
listing query's shape, progress before the next page, bounded snapshot copying, cancellation
between pages, scoped and empty selections, owner filtering, and collections past the query
budget. `native/annotation-links.test.ts` runs the listing over the SDK's in-memory replica.
