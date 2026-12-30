# Receipt PDF import checks

Run with development dependencies available (Playwright and PGlite are test tools, not application dependencies):

```sh
node scripts/prepare-receipt-assets.mjs
BROWSER_EXECUTABLE=/path/to/chromium node tests/receipts/run.cjs
node tests/receipts/database.cjs
```

`run.cjs` exercises real PDF.js extraction with synthetic NIA-style receipts, mismatch blocking, no writes before confirmation, multi-person boundaries, duplicate checks, manual bank selection, payment-to-fax handoff and mobile layout. The API is mocked; it never submits production cases. `RECEIPT_SAMPLE` optionally supplies the authorized 13-page example (11 receipts totalling 17,000); `RECEIPT_SCAN` optionally supplies a rasterized copy of its first receipt to verify local OCR, manual entry of scanned dates and mandatory human review. Set `RECEIPT_SCAN_PAGES=2` with a two-page rasterized copy to verify that Chinese OCR remains enabled after reading each numeric amount cell. These private example PDFs are not committed.

`database.cjs` executes the actual migration in isolated PGlite. It checks whole-request rollback, unchanged accounting/status/amount fields, duplicate full external numbers, multi-case totals, boundaries, stage/role checks, preservation of pickup date/sequence and RPC execute grants. The existing fax-save function is stubbed only for this import contract; the fax workflow suites cover numbering separately.

Native PDF text is read first. Image-only pages use self-hosted Tesseract Chinese/English models, prepared during prebuild/predev from pinned npm packages. PDF contents are processed in the browser; only confirmed structured receipt fields and source filename/page are saved. The original PDF is not retained by the server.
