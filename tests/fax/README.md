# Fax entry regression tests

These tests use only synthetic cases. No production account, credentials, or records are used.

```sh
npm install --no-save --package-lock=false playwright @electric-sql/pglite
npx playwright install chromium
node tests/fax/database.cjs
node tests/fax/run.cjs
node tests/fax/multi-pickup.cjs
node tests/fax/record-creation.cjs
node tests/fax/handler-filter.cjs
node tests/fax/category-sort.cjs
```

For an existing Chromium binary, set `BROWSER_EXECUTABLE=/path/to/chromium`. For an externally installed PGlite, set `PGLITE_MODULE=/path/to/@electric-sql/pglite`.

`category-sort.cjs` verifies general/mid-level/bilingual groups in ready and planned lists, date/receipt/foreign-number ordering, group counts, search and handler filters, hidden empty groups, all print modes, normalized handler signatures and unchanged receipt orders. Fixtures and printed HTML are synthetic; no production records are written.

`handler-filter.cjs` checks real full-name and alias filtering, search/date-aware counts, unassigned/former handlers, clearing and draft preservation, resetting selections, group and batch pickup scoping, plan creation, all three print routes, and desktop/mobile layouts. Network traffic outside the local fixture is blocked.

`multi-pickup.cjs` covers same-day selections creating one batch, mixed dates, unchecked/search-hidden cases, permissions, duplicate clicks and recoverable failures. It exercises the real signature renderer with intercepted print windows to verify same-day multi-batch printing, frozen snapshots (including deleted cases), copy totals, newest-snapshot deduplication and mobile layout. `record-creation.cjs` (Node.js 22.13+) tests the actual repository function against a synthetic transport, verifying complete fresh-plan reads and rejecting invalid batches before writes. No production database is used.

`database.cjs` executes the actual migration in a local PostgreSQL-compatible PGlite database. It covers partial/complete drafts, per-date distinct case counts, legacy snapshot backfill and immutability, changed-date reassignment, existing history, manual edits/conflicts, idempotent audits, invalid fields, workflow guards and role permissions. The migration serializes allocation with a per-date transaction advisory lock; the existing active-plan unique constraint remains in place, and conflicts are reported instead of silently renumbered.

`run.cjs` renders the actual React page in Chromium with repository/printing modules replaced before evaluation. External browser requests are blocked. It checks saved-field hydration, automatic assignment, manual edits, search and reload stability, dates, failed saves/retry, late responses, filtered batch actions, duplicate clicks, all print actions, records, single pickup, explicit completion, removal and partial batch retries. Screenshots are written to `/tmp/arc-fax-desktop.png` and `/tmp/arc-fax-mobile.png`.

Daily numbering starts at the count of distinct cases for that pickup date + 1, skipping occupied numbers (including historical snapshots); copy counts do not advance case sequence numbers. Changing a pickup date discards the previous day's number. The browser suite also verifies daily expandable records, dates older than the previous five-record cutoff, multiple batches on one date, frozen history, missing source cases and mobile overflow.

Clearing either identifying field (or leaving fewer than five foreign characters) clears the draft order immediately and persists NULL. Tests cover complete manual edits, clear/refill, refresh persistence, delayed allocation responses, and cleanup that excludes pending plans and historical snapshots.


