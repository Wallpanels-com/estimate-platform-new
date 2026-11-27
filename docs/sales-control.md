# Sales Control

`/sales-control` is a private owner pilot in the existing Estimator. The frontend
uses `/auth/me.sales_control_enabled`; all `/api/v1/sales/*` requests independently
require the configured active owner's immutable UUID. Employee page grants and
admin roles cannot grant access. Embedded sessions additionally require the portal
owner claim and the estimating module. No user accounts or grants are modified.

## Data and boundaries

The existing PostgreSQL database stores four new `sales_*` tables: CRM snapshots,
resumable synchronization state, jobs, and AI reviews. Migration 0016 is additive.
Supabase is not required. Keys are server environment variables, never Vite variables
or frontend payloads. Responses are authenticated and `Cache-Control: no-store`.

The GHL client has an allowlist of GET read endpoints and exactly one fixed POST:
`/opportunities/search` with the `opportunities.readonly` scope. This is GHL's
[documented read-only advanced search](https://marketplace.gohighlevel.com/docs/ghl/opportunities/search-opportunities-advanced/),
not a create/update operation. Its body is constructed internally from sync dates
and pagination cursors. No CRM mutation, message sending, mark-as-read, number
assignment, AI-agent update, account update, or deletion is implemented. Groq receives
conversation text for analysis, as authorized, but has no tools or CRM credentials.

## Synchronization

Five independent worker loops run under one Postgres advisory lock: resource
polling, background hydration, urgent opened-client hydration, AI reviews and audio transcription. Durable cursors and jobs survive
restarts. Requests retry with backoff and surface permission/provider errors.

- All opportunities import with stable cursors beyond 10,000 records, then repeat
  a full reconciliation after five minutes. Reports explicitly flag initial partial
  imports. Removed records are marked inactive only after a complete successful scan.
- Changed opportunities use a separate read-only search about every five seconds,
  with a five-minute overlap for indexing delays. Full scans reconcile deletions.
- Phone numbers, users, recent conversations and Voice AI calls poll about every
  5–15 seconds; UI refreshes its cache every five seconds. This is eventual consistency,
  not a live audio stream or a guarantee of instantaneous CRM changes.
- Pipelines/users refresh every 15 seconds; custom fields and agents every ten minutes.
- Conversation/message history is loaded for the configured 90-day window, most
  recent first. Opening a client prioritizes missing data and refreshes cached
  messages after five seconds, contact notes/tasks after 15 seconds. Up to 500
  cached messages are shown per client. Older opportunities remain searchable.
- Notes are also read during complete opportunity scans. Internal comments are
  `TYPE_INTERNAL_COMMENT` messages; both preserve original text, author and time.
- Voice AI call logs contain transcripts; regular phone transcripts are read when
  available from GHL. For new/opened calls with no GHL transcript, existing audio
  is uploaded to Groq whisper-large-v3-turbo (25 MB maximum). Timestamps are retained,
  speakers are not inferred. Absent audio, silence and provider limits have distinct
  UI states. Old unopened calls do not trigger automatic audio transcription.
  Audio is served through an authenticated backend proxy on demand.

## Features and interpretation

Activity cards, searchable/filterable opportunities, client history, calls and
transcripts, evidence-linked Groq reviews, lost/abandoned lead review, current
pipeline/stage/owner reports, CSV/XLSX exports, and phone routing inventory.
A live attention banner links to reviews with concerns. There are no external
email, Slack or desktop notifications. A missing direct phone owner is not enough
to call a number free: ring groups, forwarding and Voice AI routing are displayed.

Lead review initially means CRM statuses `lost` / `abandoned`. The latest employee
note is shown verbatim; it is not automatically treated as the loss reason or proof
of lead quality. The final business definition can be supplied later.

Reports are current snapshots. Date filters refer to opportunity creation time.
There is no invented historical conversion or manager ranking. Detected stage,
status and assignment changes are stored from integration activation onward.

Groq runs after available calls and after two minutes of message inactivity.
Input is bounded to 60 messages / 45,000 characters; unchanged sources are not
reanalyzed. Daily local caps default to zero (disabled), independently for analysis
and ASR. Provider quotas still apply. `SALES_AI_ARCHIVE_AUTOMATIC=false` means
only recent conversations and explicitly opened clients are automatically reviewed;
low-priority archive jobs remain dormant, without consuming requests. A rejected
HTTP 413 reduces the excerpt for retry; HTTP 429 pauses the respective worker.
Neither blocks CRM synchronization. Each accepted finding must contain an exact
quote from an included source. Strengths, issues and optional improvements are
separate. Empty findings are valid. Reviews remain AI suggestions, not verified
employee violations. No approved Sales Ops policy was supplied, so the prompt
forbids inventing pricing, territory, delivery or company-policy rules.
Provider rate limits pause the whole AI queue according to `Retry-After`, without
blocking CRM synchronization or spending the daily budget on rejected retries.

## Operation

Configure `SALES_GHL_LOCATION_ID`, `SALES_GHL_TOKEN`, `SALES_GROQ_API_KEY` and
`SALES_SYNC_ENABLED=true` in the app service. Owner identity reuses the existing
`ACCESS_MANAGER_USER_ID` / `AGENTATION_USER_ID`; do not change employee grants.
The connection-status panel displays each resource's last successful read, queue,
errors and daily AI limit. Set `SALES_SYNC_ENABLED=false` and restart to pause the
mirror without changing CRM data. Existing cached data stays owner-only.

Validation: unit tests cover immutable owner identity, portal module boundary,
GET-only portal endpoints, fixed upstream read/search operations, exact quote
validation, cursor overlap, incomplete-list protection, credential scrubbing and
timezones. Local/production QA additionally checks real GHL/Groq results, exports,
responsive UI and employee denial.

## Conversation UI and dates

Recent conversations are sorted by their latest CRM event, not lead creation or
proof that a live call is in progress. Activity date filters select that latest
event; deal/report dates select creation time. Browser IANA timezone boundaries
are converted to UTC, including DST. Messenger history combines messages and notes
chronologically: client left, company right, yellow internal notes, blue calls,
purple opportunity events. Unknown stage details are never inferred from generic
GHL event text. Header links open GHL contact, conversation and opportunity records.
Custom selects and calendar controls support keyboard navigation.

Polling is near-real-time, not instant: provider indexing/quotas, backlog and
network delays add latency. Opportunity deletions require a full successful scan.
Messages within the imported date window, contact notes/tasks, numbers and users
are retired locally only after successful complete reconciliation. No webhook or
CRM setting is changed by the portal.

## Shared AI pre-estimates — released 2026-11-27

`SALES_PREESTIMATE_ENABLED=true` enables automatic CRM-note drafts for the team.
New CRM drafts use the normal shared register and existing `estimates` page grants.
Migration 0018 releases existing original CRM drafts only when their stored source
and fingerprint match a ready import receipt. It leaves owner test-form fixtures,
unrelated private previews and unmatched provenance untouched. It changes neither
prices nor authors. The Sales Control management/analytics page and test/retry
controls remain owner-only; sales staff write notes in CRM and review the resulting
drafts in their ordinary estimate register. No employee grants are broadened.

New/updated internal comments and contact notes dated on or after the explicit
UTC `SALES_PREESTIMATE_START_AT` enter a separate durable queue. Startup does not
convert the archive. Under a yellow note the owner can explicitly import older
notes. **Sales Control → AI pre-estimates** lists imports and includes a test-note
form; the same list is available within a client. CRM access remains read-only.
Only the three narrow local POST actions (test, source, retry) are permitted.

`SALES_PREESTIMATE_GROQ_API_KEY` is a server secret, independent of review/ASR keys.
`SALES_PREESTIMATE_MODEL` defaults to `openai/gpt-oss-20b`. Groq structured output
uses an explicit schema plus server validation of complete source-fragment coverage
and numeric/material evidence. Multiple items may share a single line. Each item
quotes an exact, non-overlapping original fragment, so a sales person does not need
a note template. Original fragments remain visible in the saved positions. English
and Russian written numbers (including common decimals and halves) are normalized
locally for evidence checks; invented values are rejected. Arithmetic uses Decimal on the server.
Numbers are never filled from a price book when absent. Missing units are flagged;
question-mark prices and conflicting totals are TBD and excluded from the confirmed
subtotal. Source text and review notes remain available. The client name comes
from CRM records, never model inference; test submissions have an explicit test name.
`Prepared by` and the register's creator label come from the source note's CRM
`userId`, resolved against the synchronized CRM user directory. They are independent
of `user_id` and `private_preview_owner`, which determine storage ownership independently of the displayed author. Only test-form drafts retain the private marker.
Authorship is never inferred from note text, contact assignment or the viewer.
The author is displayed in the estimate register, not in the proposal presentation.
Unknown authors remain blank with a review warning. Test-form drafts use the
owner account that submitted the test. Author ID/name/source are saved in import
provenance. Re-importing an already-ready source repairs legacy owner-labelled
pilot drafts only when provenance and the private-owner marker match and attribution
has not been changed; positions, prices, photos and access remain intact.

Provider limits pause this queue only. Failed extraction retries with backoff,
then remains visible for manual retry; it never silently produces a partial draft.

Migration 0017 adds import receipts only. Each `(location, source kind, source ID,
note text)` has one deterministic fingerprint. Concurrent submits and worker
restarts cannot create duplicate estimates. An edited note gets a new receipt and
new draft; already reviewed/manual edits are never overwritten. Removed or changed
source revisions still waiting in the queue are skipped. Deleting a draft does not
regenerate it; restore it from Trash.

The full library snapshot contains **3,508 photos across 116 folders** from
owner-provided Drive folder `10mF-lWYNMzv179vFdScvznnN-dizEBFB`, recursively
paginated through every nested folder. All 3,508 images were successfully downloaded
and decoded during the import on 2026-11-26; four video files are excluded.
`app/data/sales_photos/library.json` records Drive IDs, original URLs, full folder
paths, modification dates, thumbnail hashes and offline CLIP visual scores.
`concepts.json` describes the visual search vocabulary. Existing pilot JPEGs remain
as a small bundled cache; the full library does not add thousands of photos to Git.

Scope extraction and photo selection are separate. Each zone searches **every
indexed photo**, using subject/finish visual scores and folder/name evidence.
Identical copies are deduplicated within candidate lists. Up to four available
candidates per zone are visually inspected by Groq
`SALES_PREESTIMATE_PHOTO_MODEL` (default `qwen/qwen3.8-27b`), in labelled contact
sheets. The model may select exactly one image or decline an unsuitable match.
The server validates all selections against that zone's actual candidate list.
Rate limits retry the import; they do not silently attach an unverified reference.

Selected references are fetched from Drive by allowlisted catalogue ID with
restricted HTTPS redirects, download/pixel limits, decoding and JPEG normalization.
A bounded persistent cache avoids repeated downloads. The selected photo is copied
into the estimate's private persistent image folder, so later Drive changes do not
break already-created estimates. Unavailable or unsuitable images are flagged for
manual selection. References are illustrative, never exact customer designs.

This is a complete **dated snapshot**, not an ongoing Drive synchronization service.
New files added to Drive after indexing require refreshing the recursively paginated
manifest and rebuilding the index. Repeatable offline builder:
`python scripts/index_sales_photos.py MANIFEST THUMBNAILS OUTPUT` (optional local
`open_clip_torch` dependency; no Torch dependency in the deployed server).
The builder refuses incomplete inventories or missing thumbnails. No Drive sharing
or source files are changed. The API exposes photo/folder counts and `indexed_at`.

AI line items use the same stored estimate/zone/line-item entities as manually
entered positions. LF and SF quantities use their normal calculation types; other
positions use manual totals. The UI button itself is not automated. Prices and
materials come only from the sales note; no automatic price-book substitution occurs.

Operational validation includes real Groq parsing, PostgreSQL duplicate-submit
and automatic-hook checks, 9-position kitchen/bar example, employee denial for
register/detail/image/PDF access, and responsive browser checks. The test fixture
is an owner-private draft; no CRM test notes or employee accounts are created.

### AI consumption

Successful verified extractions are cached by location, source text, model and prompt.
Verified per-zone photo decisions are cached by scope/material, model and library
revision. Cache replay still validates numeric evidence and loads the chosen image;
it makes no AI request. Partial photo progress survives retries. Cache files are
private to server storage, expire after 30 days and are limited to 1,000 entries.
These are result caches, not learning from human edits or model fine-tuning.

`SALES_PREESTIMATE_DAILY_TOKEN_LIMIT` defaults to 50,000 tokens for this feature only
(0 explicitly disables the budget). A persistent UTC-day ledger reserves a conservative
input/image/output allowance before each provider request, then records actual
provider token usage. Unknown/timeout usage keeps the conservative charge; provider
429 responses cost zero. A process crash conservatively retains its reservation
until the daily reset. Budget exhaustion pauses the durable queue without creating
partial estimates; cached complete work can still proceed. The owner-only import
API returns `ai_usage` (tokens, reservations, requests, cache hits, daily limit).
Invalid parsing and other non-rate failures stop after two automated attempts.
There is no automatic paid fallback model, price-book substitution or global rollout.


### Zone photo picker

All users with existing estimate access can use Add/Replace photo: upload a file,
paste an actual clipboard image, or select a reference from the indexed Drive library.
The dialog searches the current zone label and line items, optionally refining by
finish/description, with eight thumbnails per page and at most 48 relevant candidates.
It does not browse all 3,508 images at once and makes no Groq calls. Unknown scopes
show an empty state instead of arbitrary pictures. Index relevance is approximate;
photos remain illustrative references for human selection.

Zone-scoped authenticated endpoints reuse estimate page/private-preview checks.
Thumbnails use a read-only check without holding the editing lock during downloads.
Only catalogue IDs are accepted; image type/size and redirect hosts are validated.
Selecting copies the cached original through the normal persistent upload, revision,
branch and audit path. A failed download preserves the current slot. Local upload
and clipboard also replace the selected slot; the old reference is not deleted before
successful saving. Modal requests are bounded, images cached, and user selection
requires a successfully loaded thumbnail. No source Drive files/sharing are modified.
