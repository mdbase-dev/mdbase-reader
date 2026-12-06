## Changed

- The library table gives its width to titles. The Title column takes whatever room the other columns leave until you resize it, the other columns are sized to what they show, and the empty space before each title is kept only in views where a book shows its parts.
- A source's second line now reads people, year and format. Published is no longer a default column; it can still be added, and the year then moves out of the title's line.
- Continue reading is a compact ruled strip instead of raised cards. Each entry shows the title, people and year and where you stopped, over a rule that fills with your progress.
- Reading status is a coloured mark beside a plain word, and the percentage sits at the end of the cell where it lines up down the column.
- The Annotations column is clear for a source with no annotations and while counts load, instead of showing "—" or "…".
- The library's sort menu is named Sort instead of Display, and Add source… is a labelled button.
- Library rows no longer show a "Double-click or press Enter to open" tooltip.

## Fixed

- A failed request for annotation counts is tried again, so the Annotations column no longer stays unknown until the library reloads.
