# Registration regression checks

Run from the repository root after installing the application's dependencies:

```sh
npm install --no-save --package-lock=false playwright
npx playwright install chromium
node tests/registration/run.cjs
```

An existing Chromium executable can be selected with `BROWSER_EXECUTABLE=/path/to/chromium`.

The Vite test plugin replaces the repository and Supabase modules before they are evaluated, and the browser blocks non-local requests. Tests never insert production cases. The suite exercises actual React controls for logged-in handler defaults, async data loading, fixed/manual/zero amounts, quantity validation, batch application, per-row overrides, Excel paste, duplicate protection, onsite/supplement routing, settings persistence, and removal of announcements. Desktop and mobile screenshots are written to `/tmp/arc-registration-*.png` for inspection.
