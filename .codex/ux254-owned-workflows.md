# UX254 — Owned Workflows Across the Editor

## Read first and status

Read AGENTS.md, PLAN.md, docs/agents/spec-authoring.md, UX251–253 and relevant subsystem records.
Baseline: clean `394afe733bcc1f2e12b08854fce776a6a82d6581` in the attached agent-engine-ux checkout,
branch `codex/agent-engine-ux`. Main remains clean `b2ddd3c18cad99ff3353c9f11f2af382e8aff411`.
2026-10-03: eight independent source discovery/design lanes; product grants follow concrete contracts.

The owner requests substantial, tasteful improvements across many app portions using Astra/Sol
Fast agents. Configuration confirms priority service and Fast mode; this is not per-request telemetry.
All tests, quick/type/lint/docs/whitespace checks, scanners, builds, browsers, smoke work, installs,
new test material and landing gates remain deferred until the owner authorizes the end. No fetch,
main integration, push or deployment. Every Git mutation disables hooks. Source review cannot qualify
runtime behavior or emitted costs. All UX244–253 and earlier reader/qualification debt remains open.

## Coordination

Root owns specifications, records, documentation, Git and serial integration. Independent discovery
covers saved-selection data safety; FX/Type presets; Layers; Hub/Library; export; History; durable jobs;
and Ask context/series. Reuse seven clean isolated checkouts on codex/ux254-* branches, retaining
their UX253 branches. Add an isolated checkout only when another independent package warrants it.
One writer owns each entire checkout and returns it explicitly. Reviewers may read frozen source.
Give writers complete packages; consolidate risk-based review and corrections. One combined source
review follows serial integration; there are no repeated approval rounds for unchanged contracts.

Preserve exact algorithms, pixel/Undo/resource accounting and fixed limits; native admission,
consent and Stop revocation; provider and Cloud boundaries; lazy residency, accessibility and copy.
No generic execution, implicit retry, background polling or budget increases. New optional byte
costs and broad captures must be recorded before import, including ADR0068 prices where applicable.

## Deferred acceptance

When authorized, repair existing readers while preserving their assertions, freeze the combined
tree, and run the repository's one shared npm run gate and relevant native acceptance. No command
or test described here has run. Retain separate evidence for typing, tests, native focus/speech/IME,
persistence/failure/reentry, exact source and publication correspondence, resource retention,
formal closure counts and fixed emitted budgets. Current main remains the last qualified base.

## Package contracts

Each accepted package records its observed source evidence, exact ownership, behavior and native
boundaries, capture/retention price, reader obligations and manuals before the implementation grant.
Source discoveries may refine the contract; record material deviations rather than preserving a
disproved premise. Existing implemented behavior is not counted again as new work.

### E — Explicit Export Source Review

Evidence: Document.setDocumentActiveLayer changes object identity without revision. ExportDialog's
snapshot cache and recovery fingerprint use ID/revision/scope, while its label and each native
target use the current layer. Equal-size layer changes and same-ID/revision replacements can
therefore reuse old preview pixels or Remaining eligibility for a new source. UX250 documents
per-target capture; UX252/253 do not repair this cache-hit correspondence path.

Writer: agent-export-workflow, codex/ux254-export. Own ExportDialog.tsx, new useExportSourceReview.ts
and exportSourceReviewCopy.ts, exportWorkspaceModel.ts, ExportRunManifest.tsx, exportWorkspaceCopy.ts,
exportBatchCopy.ts as needed, MenuBar.tsx, CanvasActionsContext.tsx, hooks/useCompositeExport.ts,
and new lib/export/exportSource.ts. No useDocumentIO/store/History/compositor/region/encoder change.

Capture one immutable source summary and a weak exact Document witness plus replacement epoch;
one scoped synchronous observer permanently retires departure/replacement, including away-and-back.
Show the captured name and layer; retire old preview/cache/URL/scoped dimensions when stale. Preserve
settings and factual prior manifest. Use Current Source is an explicit refresh, not export. Source
generation and exact correspondence gate cache hits, snapshot capture, await settlement and preview
publication. Keep existing debounce/size/deep-format/provenance behavior and resource cleanup.

Carry admitted settings and source through Dialog→MenuBar, avoiding ambient render settings. Extend
only human InteractiveExportRequest with optional exact document/epoch expectation. Native export
checks it immediately before 8-bit/deep capture; known mismatch refuses before readback/encode/
download. Use a small typed source-refusal distinction. Do not extend automation ExportRequest,
provider grammar or authority. Callers omitting expectation keep existing behavior. Once a file
captures, existing encoding/download completes normally; Stop stays at file boundaries.

Each target checks the same reviewed source. Source drift stops the next target: acknowledged prefix
remains Download requested; the known uncaptured target and suffix are Not requested. Other throws
remain conservatively unconfirmed. Remaining requires the same valid source; refresh needs a new
review/export and leaves old requested filenames visible. Exact synchronous visit/run ownership
gates submit/progress/completion. No strong document graph in paused UI recovery state.

Cost: one metadata/weak witness/generation record and scoped subscription, existing eight-target
manifest; no second preview buffer, batch snapshot, Blob registry, schema or timer. Price actual
ExportDialog/MenuBar captures in ADR0068. Shared native vocabulary imports no UI. Existing export
command IDs remain manual-only/external with current consent. Deferred readers: ExportDialog exact
document/epoch fixtures and old QR1 seed debt, cache/Remaining same-revision cases, MenuBar submission
arguments, native zero-work refusal, existing Stop/format/uncertainty assertions. Native focus,
timing, failure/reentry, cleanup and emitted costs remain unrun. Root updates saving-and-export,
architecture, Unreleased and a historical UX250 cross-reference without rewriting its receipt.

### D — Duplicate Project Review and Result

Evidence: ProjectCard.handleDuplicate starts native duplication directly, has no synchronous pending
latch, silently accepts null, and identifies a created project only by a transient toast/nonunique
copy name. Native duplicateProjectWithTileIntegrity already atomically reads source and inserts a
fresh project with shared source references and omitted sync metadata; preserve it unchanged.

Writer: agent-reference-lifecycle, codex/ux254-library. Own hub/ProjectsSection.tsx,
projects/ProjectCard.tsx, projectCardCopy.ts, new useProjectDuplicateWorkflow.ts and
ProjectDuplicateDialog.tsx. No store/DB/ingest/Cloud/codec/selection/version/shared Dialog changes.

The card's existing Duplicate Project action opens a parent-owned review. Show captured source
title and factual semantics: local-only copy, metadata/references copied, stored snapshot pixels
and linked files shared; native uses available project data when it runs. No immutable-content,
unique-name or independent-byte-backup promise. Cancel initially focused; Create Copy primary.
Capture stable overflow opener before menu unmount, with existing restoration yielding to new focus.

One exact foreground visit/request reserves before await; call duplicateProject once per visit.
Returned record supplies retained actual created ID/name/count only, then release full project.
Null means source unavailable and no copy from this request. Rejection is unconfirmed and may
follow creation; detail at most1,024 characters. Pending disables Close/confirmation and promises
no cancellation. Created offers Open Copy/Close; uncertainty offers View Projects/Close, no same-
visit retry. A later explicit new visit is a new request.

Open Copy verifies matching foreground and exact returned ID in current cache, then retires and
selects existing Hub detail by ID. No name lookup, pixel open, permission request, filter/chosen-ID
clear, or Cloud enablement. Missing cached copy retains historical result with explanation. A
navigation publication throw cannot revive retired feedback or duplicate again. Own lifecycle in
ProjectsSection so card filtering/sorting/removal preserves pending/result. One scoped Library
navigation observer retires leaving grid, selecting project or entering Cull/automation, sticky
across away/back; admitted native work may still finish. No late reopen/toast/navigation.

No Detail document-work reservation is needed for this atomic metadata/reference operation; retain
ingest ownership/Stop and do not imply inclusion of unfinished imports. Costs: small state/owner/
lifetime refs, one cleanup/navigation lifecycle and subscription, Cancel/opener refs; no full-project
clone, pixels/File/handle retention, timer, persistence or schema. Record actual captures. Existing
ProjectCard/ProjectsSection direct mounts and old toast/browser-menu expectations need deferred
migration; keep progress/Stop/color/selector, native shared-tile deletion and local-only assertions.
Root updates project-hub and Unreleased. Native focus/speech/departure/publication/fit/typing and
emitted qualification remain unrun.

### G — Reliable Jobs Control Outcomes

Evidence: JobRow owns Pause/Start Now/Pin pending and feedback, but native queued Pause publishes a
paused job into another keyed section before resolving, unmounting its owner. Start Now removes its
own control. Store/provider notification can throw after persistence, while current row copy says
the change could not be saved. Existing health copy correctly treats that outcome as unconfirmed.

Writer: agent-intake-clarity, codex/ux254-jobs. Own AutomationJobsDialog.tsx and new siblings
useAutomationJobControlOutcomes.ts, automationJobControlOutcomes.ts, AutomationJobControlOutcome.tsx,
automationJobControlOutcomeCopy.ts. Native database, coordinator, provider, bridge and store stay.

Parent-owned operation identities capture exact open visit/job/kind/requested scalar. Retain
per-job pending across row moves; old completion cannot clear a successor. Different jobs may act
independently. Closing retires presentation while admitted writes finish. Keep native calls and
admission/leases/scheduling. Resume, Cancel and Acknowledge keep their existing paths; Cancel must
remain independently available. Every new gesture retires older queued focus/presentation intent.

Use native returned records for factual historical acknowledgements: pause saved vs requested at
safe checkpoint, cancellation already owning control, start floor removed rather than job started,
and returned pin value. Preserve typed refusal/missing/corrupt. Rejection is unconfirmed, never
proof of failed persistence. Check Saved State explicitly performs the existing single-job read,
gated by visit/job/check request; show captured saved state, pending control, pin and start floor.
It neither retries a mutation nor proves causation, erases prior uncertainty or clears global health.

A stable dialog result area retains the latest explicit outcome when its row moves/disappears or is
filtered. Rows can show their current outcome; announce once through the existing polite channel,
without automatic focus transfer. Bound completed outcome retention (suggest at most32 scalar
per-job entries plus one latest summary); preserve active request identity until settlement. No
polling, auto reads, durable receipts, resources, downloads or new authority. Record actual bound
and captures. Existing UX125/126/164/166/169 focus contracts remain. Deferred Jobs focus/control/
cancel/e2e readers must retain native assertions. Root updates Jobs manual and Unreleased. Native
reentry, fast claim/section moves, saved-state reads, speech, fit and emitted acceptance remain unrun.
