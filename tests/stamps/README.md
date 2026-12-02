# Stamp workflow regression checks

Run `BROWSER_EXECUTABLE=/path/to/chromium node tests/stamps/run.cjs` with the project's dependencies installed.

The browser fixture renders the actual navigation and stamp page against an in-memory repository. It blocks external requests and never writes production data. It verifies navigation order and role visibility, single and pasted entry, selection-scoped printing and LINE text, draft totals, saving edits before batch creation, validation and failure recovery, historical editing/reprints, and narrow-screen layout. Screenshots are written to `/tmp/arc-stamps-desktop.png` and `/tmp/arc-stamps-mobile.png`.
