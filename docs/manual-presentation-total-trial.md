# Shared manual presentation totals

Dmitry approved the shared rollout on 9 December 2026. Active employees with
Estimates access can edit a manual PDF total in any active Pre or Final estimate.
Portal sessions need the estimating module (or no module) and the Estimates
page grant. Existing private-estimate restrictions still apply. Quick estimates,
inactive accounts and accounts without Estimates access are excluded.

The pencil opens an inline editor with Single amount and Range choices. Range
shows labelled From/To fields; its upper bound must exceed the lower bound.
Both fields are required for a range. Switching back to Single amount clears
the saved upper bound. Thousands are grouped with ordinary
spaces while typing (`43 770.00`); both decimal dots and commas are accepted.
Cursor edits, Backspace/Delete across separators and pasted spaced values retain
the correct amount. Enter/check saves; Escape/cross cancels. The field and actions
share the control height and have 8 px gaps. Range fields stack above the save
and cancel actions so the editor fits narrow screens. Inputs use a focus underline;
Restore calculated total is a full-width secondary button with a reset icon.

A dedicated PATCH stores `pdf_layout.manual_total_owner_trial`; the original key
and capability name remain for compatibility. Trial amounts survive and are now
shared. The optional `upper` value extends the existing amount; old records
without it remain single amounts. No migration changes prices, subtotal,
final_total, discounts or taxes.
Generic layout updates preserve the reserved key. Duplicate estimates and newly
created Final branches start with no manual presentation total; each estimate
has its own setting. Null clears the override. Missing/stale revisions return
428/409, and failed saves retain the user's entry.

Both Pre and Final PDF renderers use an immutable view: item and zone prices are
hidden, and the last Investment Summary shows the exact all-in amount or the
explicitly entered range. No markup,
discount, tax or automatic range is added. Authorized employees see the same
result, including existing trial values. Reset restores the original visibility
and pricing settings. XLSX, the shared estimate register and frozen Service
Agreements keep their existing amounts; this feature edits the presentation.

Validation includes shared employee/portal access, excluded accounts, existing
trial data, SQLite save/reload/reset and revision conflicts, protected settings,
Pre/Final PDFs for both brands, zero/maximum amounts and ranges, invalid bounds,
single/range transitions and unchanged source prices.
The formatter test covers grouping, decimals, intermediate input and invalid
amounts. Browser QA covers 320/390/768/1024/1280/1440 px, matching control bounds,
8 px gaps, keyboard/caret edits, maximum-value clipping, save/reload/reset and
failed-save recovery. The existing page header's 320 px overflow is unchanged;
the amount editor fits. No custom motion was added.
