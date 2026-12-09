# Zone-only price presentations

All active accounts with Estimates access can choose Detailed estimate or Zones
and prices only in a Pre or Final builder. Existing estimate/privacy grants apply.
The editor shows only the zone selected in the project sidebar; photos and price
refer to the same zone. The full-project total stays visible on one line, fitting
its type size to the available sidebar width.
Each zone has either one explicit amount or a lower/upper range; range upper must
exceed lower. Zero is valid. Amounts accept decimal commas/dots and display grouped
thousands. Save persists; Escape/Cancel discards the draft. Failed/conflicting
saves retain the entry and prevent export until resolved.

The total sums lower bounds and upper bounds independently with Decimal cents;
a single amount contributes to both. With any missing zone price, the UI and PDF
say the total is pending. Newly added zones start without a price. Deleting a zone
removes its contribution. Duplicate zones and estimates copy/remap their prices.
New Final branches inherit the mode and remapped zone prices as independent
presentation settings. Subsequent zone additions require an explicit price.

Storage uses the reserved pdf_layout.zone_price_presentation key, written through
revision-protected dedicated routes. Generic layout updates cannot overwrite it.
Detailed-mode items, discounts, taxes and manual total are retained. Returning to
detailed mode restores those settings; returning to zones-only restores zone prices.
The register shows the explicit presentation total for this mode, while stored
financial totals and XLSX remain unchanged. Range filtering/sorting uses its lower
bound. No schema migration is required.

The PDF uses existing brand covers, zone photos/layout and corporate appendix.
Only zone names and explicit prices appear in client scope and Investment Summary;
no line-item prices, automatic range, markup, discount or added tax. The zone-only
mode takes precedence over an enabled Service Agreement in presentation export;
its saved contract is retained and resumes in detailed mode. Service Agreement
editing is disabled while the zone-only mode is active.

Verification covers mixed bounds (104000–129000), cents, missing prices, access,
revision conflicts, persistence, mode roundtrip, duplication, Pre/Final and both
brands, PDF glyph bounds, original data immutability, browser widths from 320 to
1440px and grouped inputs, save errors, reload, cancellation and mode transitions.
