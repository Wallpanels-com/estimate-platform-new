# Private manual presentation total

Dmitry requested this trial on 9 December 2026 for Anton Owner Test (the
$43,770 Pre-estimate last updated on 2 December). The allowlist uses the exact
account and estimate IDs in `manual_total_trial.py`, plus the existing active
owner/portal permission check. Other accounts, estimates, copies and Final
branches cannot activate it.

The pencil edits the total inline. Enter or the checkmark saves; Escape or the
cross cancels. A failed save keeps the entered value. The existing revision
check rejects missing/stale writes. Clearing the amount restores normal output.

A dedicated PATCH stores only `pdf_layout.manual_total_owner_trial`; it does not
change line prices, subtotal, final_total, discounts, taxes or the service
agreement. Generic layout updates preserve this reserved key and duplication
removes it. The server advertises the editor only to the allowed account and
estimate. The trial starts inactive, so the existing $43,770 calculation stays
in place until Dmitry saves a manual amount.

For that owner only, the Pre PDF uses an immutable presentation view with item
and zone prices hidden and one exact total in the final Investment Summary.
The entered amount is the all-in PDF total: no markup, discount, tax or automatic
range is applied. Both brands, preview and download use the same renderer.
Original visibility/tax settings return after reset. XLSX, the shared estimate
register and service agreement retain their original amounts during this trial.

Validation: five backend tests cover allowlisting, portal restrictions, input
validation, zero/maximum totals, immutable prices, SQLite save/reload/reset,
428/409 revision checks, protected layout settings and both-brand PDF output.
Browser fixtures cover inline save/reload/reset, cancelled and failed edits,
account isolation and widths 320–1440. The editor fits all tested widths;
the existing page header overflows at 320 px, also without the trial editor.
The real estimate was rendered locally and its five scope pages and summary
visually inspected: only the exact total contains a currency amount.

Frontend build, i18n and PDF-source checks pass. The broader PDF suite has four
pre-existing assertion failures in three tests in test_proposal_display and
test_pre_estimate_versions; the same failures were reproduced from clean HEAD
before this change. One optional legacy test is skipped.
