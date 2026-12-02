# Fax entry regression tests

These tests use only synthetic cases. No production account, credentials, or records are used.

```sh
npm install --no-save --package-lock=false playwright @electric-sql/pglite
npx playwright install chromium
node tests/fax/database.cjs
node tests/fax/run.cjs
```

For an existing Chromium binary, set `BROWSER_EXECUTABLE=/path/to/chromium`. For an externally installed PGlite, set `PGLITE_MODULE=/path/to/@electric-sql/pglite`.

`database.cjs` executes the actual migration in a local PostgreSQL-compatible PGlite database. It covers partial/complete drafts, per-date distinct case counts, legacy snapshot backfill and immutability, changed-date reassignment, existing history, manual edits/conflicts, idempotent audits, invalid fields, workflow guards and role permissions. The migration serializes allocation with a per-date transaction advisory lock; the existing active-plan unique constraint remains in place, and conflicts are reported instead of silently renumbered.

`run.cjs` renders the actual React page in Chromium with repository/printing modules replaced before evaluation. External browser requests are blocked. It checks saved-field hydration, automatic assignment, manual edits, search and reload stability, dates, failed saves/retry, late responses, filtered batch actions, duplicate clicks, all print actions, records, single pickup, explicit completion, removal and partial batch retries. Screenshots are written to `/tmp/arc-fax-desktop.png` and `/tmp/arc-fax-mobile.png`.

Daily numbering starts at the count of distinct cases for that pickup date + 1, skipping occupied numbers (including historical snapshots); copy counts do not advance case sequence numbers. Changing a pickup date discards the previous day's number. The browser suite also verifies daily expandable records, dates older than the previous five-record cutoff, multiple batches on one date, frozen history, missing source cases and mobile overflow.

Clearing either identifying field (or leaving fewer than five foreign characters) clears the draft order immediately and persists NULL. Tests cover complete manual edits, clear/refill, refresh persistence, delayed allocation responses, and cleanup that excludes pending plans and historical snapshots.
