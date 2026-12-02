# Case search regression checks

Run `BROWSER_EXECUTABLE=/path/to/chromium node tests/case-search/run.cjs` with the project dependencies and Playwright installed.

The fixture renders the actual page against an isolated in-memory repository and blocks external requests. No production data is read or written. Checks cover all case statuses, filtered counts, historical staff name aliases, Taipei date ranges, inclusive custom dates, reset during a pending search, grouping/sorting, receipt details, planned versus completed pickup dates, edit persistence/failure, administrator-only deletion, and mobile/long-name layout. Screenshots are written to `/tmp/arc-case-query-desktop.png` and `/tmp/arc-case-query-mobile.png`.
