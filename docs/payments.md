# Payments

`/payments` mirrors the Payments Google Sheets tab in the main navigation. Payments has its own `payments` permission on client and server, managed through Access. A Sales Control grant alone does not grant Payments. Existing accounts receive no new automatic grant; the owner retains access. It is not nested under Sales Control and does not modify the source or CRM.

Source: spreadsheet `1PAUl72TtjNRk1mLhle83K1mNfWTeG7PY9yw0fpsSOE8`, tab `1086902098`. The source currently allows read-only CSV export without credentials. No sharing permissions were changed. If that access stops working, the page reports the failure; it never requests write access.

The server GET `/api/v1/payments` reads only the fixed Google CSV export. It caches successful data for 15 seconds, shares concurrent refreshes and retains the last successful snapshot during upstream failures. The visible page requests refreshes every 20 seconds and on focus/reconnection. Google propagation and network latency can delay updates; this is polling, not a transactional realtime feed. A restart clears the in-memory cache.

All ten labeled columns and all dates are included. Values are preserved, with dates displayed as DD.MM.YYYY. US source dates and dollar amounts also receive typed values for filtering/sorting. Empty template rows (A–E empty) are skipped; partial payments remain visible. Invalid dates/amounts remain as source text and do not pass date/amount range filters. No brand inference, payment-stage renaming or Sales-tab join is applied. Client links select the current source row in Google Sheets.

Checkbox filters use OR within one column and AND across columns. Date and amount boundaries are inclusive. An empty selection means all values; an explicit `(Empty)` selection matches blank cells. Apply commits the draft, Cancel restores applied filters, Reset clears both. Refresh preserves selections, including selected values no longer present in the source. The total reflects visible rows, excluding missing/unparseable amounts with an explicit count.

Checks:
- `.venv/bin/python -m unittest discover -s tests -p 'test_payments.py' -v`
- `npm run test:payments`
- `npm run build`

## Excel download

The Download Excel button posts the current filtered, sorted rows and source-check timestamp to `/api/v1/payments/export`. This authenticated endpoint only renders an in-memory workbook; it does not fetch or change Google Sheets, the CRM or the database. Using the displayed snapshot avoids a background refresh changing the export selection. Unapplied filter edits are ignored, matching the visible table. With no filters, every loaded payment is exported. Empty results produce an empty table with headers.

The single-sheet `Payments.xlsx` has the same ten columns, native dates/amounts, literal source text (no formula injection), client-to-source hyperlinks, borders, frozen headers/client columns and Excel filters. Export permissions require the same independent Payments grant. No new dependency is required: the application uses its existing openpyxl runtime.


## Pagination and access

The table scrolls with the page, with 20, 50 (default), 100 or 200 rows per page. The footer supports previous/next and direct page selection. Applying/resetting filters or changing sort/page size returns to page one; refresh clamps the current page if rows disappear. Excel exports the full filtered/sorted selection, not only the current pagination slice.

Payments appears as an independent checkbox in the existing Access form for both new and existing employees. The owner controls it; no account grants are changed by deployment. It works as an employee's only page permission and covers both the feed and Excel rendering endpoint.
