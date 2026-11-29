## Fixed

- The library's Annotations view loads much faster in a collection with many annotations. Reader used to read each annotation with a request of its own, four at a time, after listing them; it now reads them a page of 200 at a time with the listing itself. A book's chapters load their annotations the same way.
