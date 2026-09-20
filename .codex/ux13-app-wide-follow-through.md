# UX13 — App-wide follow-through

## Read first

Read `AGENTS.md`, `PLAN.md`, `docs/agents/spec-authoring.md`, and the verification playbooks.
Baseline is pushed, clean `main` at `24e84017cecccb6e56bf7a396e00e6fe5d83830d`.
The owner approved all accepted packets from the 2026-09-19 app audit. Twenty source-review
lanes and five independent validation assignments informed the scope. Root visually inspected
Start, the layered sample editor and empty Ask at 1280 × 720. These observations are discovery
evidence, not new runtime qualification.

## Goal and invariants

Preserve user work through editing and navigation, make status and outcomes truthful, expose
valid actions that list limits hide, and simplify Ask and the default Pro workspace. Preserve
pixels, Undo/Redo, document identity, recovery bytes, provider recipients, exact grants, Stop,
and account-bound Cloud consent. No new general execution or external authority is introduced.

The uncertain-output dead-end allegation was rejected: production View Output closes the settled
workspace and reveals the retained output; reopening starts a fresh intake. ADR 0087 quarantine
and retry restrictions remain. History snapshots are runtime timeline bookmarks, not pixel
archives. Layer filters retain a correctly named active target; their fix is clarity, not disabling
safe edits. Print at 72 DPI is documented behavior; onboarding changes must state physical intent.

## Ownership and accepted work

One writer per isolated checkout under `/private/tmp/pe-ux13-<lane>`, on corresponding
`codex/ux13-<lane>-20260919` branches, with private copy-on-write dependencies. Integration is
root-owned at `/private/tmp/pe-ux13-integration`. Shared source owners apply sibling wiring
requests; independent branches do not grant permission to overlap source ownership.

| Lane | Exclusive source boundary | Accepted outcomes |
| --- | --- | --- |
| Canvas | CanvasView, useCanvasInteraction, overlay/geometry satellites, toolHints/toolStatus | Explicit inline text settlement on every departure including context menus/IME; visible clamped controls; Gradient target feedback; truthful numeric crop ratio; assessed transform touch review |
| IO | useDocumentIO, recovery helpers, close/recovery presentation satellites | Observable failed checkpoint deletion and retry; exact inactive-tab save route; inspectable recovery identities |
| Tools | ToolOptionsBar and its copy | Source setup first for Clone/Heal; named gradient stop actions/focus; no invisible affine Angle edits on quad layers |
| Commands | CommandPalette and ranking/copy/reason helpers | Full ranked category corpus before display caps; reachable categories/results; correct Replace Contents preconditions through MenuBar owner |
| Export | ExportDialog, lib/export helpers, MenuBar | Encoded preview or honest source label; modified preset identity; frozen remaining-batch recovery; coordinated palette/menu entry paths |
| Hub | ProjectHub, ProjectsSection, ProjectCard, browserModel, hubSearch, Start/setup | Search kind access; truthful local size ordering; useful color organization and failure feedback; deletion focus; Print intent |
| Projects | ProjectDetail, ContinueStrip, hubModel, linkage/copy | Exact edit-count identity; named Add Current and Current tab; deletion result contract; color write feedback |
| Layers | LayersPanel, groupCollapse/tree helpers, empty-group editorStore logic | Filtered active target clarity; Solo/Show All announcements; empty groups are leaves without inert History |
| Inspector | PropertiesPanel/properties including BlendIf/VectorSection | Style/parameter identity; coarse action targets; exact accessible Blend If; semantic vector-anchor navigation |
| History | HistoryPanel, copy and historyBookmarks | Stable action/deletion focus; bounded runtime fallback after storage failure; coarse snapshot controls |
| Color | ColorPanel, savedColors, workspaceSlice/state interfaces | Final color publication in Recent; truthful palette replacement/reversal; accessible axes; shell view-preference wiring |
| Ask | Ask presentation, context, Activity/host and reference presentation | Stable simple first request; protected project drafts; distinct and partial saved Activity with inert refresh; named example actions/focus |
| Autopilot | AutopilotPanel, AgentRunWorkspace, Steps UI/contracts | V3 settlement-aware admission/replacement; legacy reviewed execution retained; guarded Stop focus |
| Mission | AdaptiveBatchWorkspace, ProjectAutomationWorkspace, FullProjectRequestWorkspace | Synchronous approval pending fence; protected planning/review work on every close route |
| Jobs | JobsDialog/view model/current run/metadata helpers | Access beyond 50 artifact metadata rows; truthful settled/processed/skipped progress |
| Studio | CreativeStudioRoot and local satellites | Visible preview/approval retirement decision; useful prerequisite navigation; exact handle release |
| Shell | AppShell, PanelDock/layout prefs, Preferences, NotificationCenter | Responsive focus handoff; useful new/reset Pro layout preserving custom layouts; persisted ruler/grid preferences; diagnostic outcome feedback |
| Cloud | Sync engine/archive, Library types/db/sidecars/store projection, hosted controller and sync UI | Account-bound retained-copy management with upload disabled; finite bootstrap retry; typed visible oversize diagnosis; independently reviewed explicit exclusion if contract-compatible |
| Cull | CullMode, cullKeys and copy | Native key activation/modal isolation; named current item; explicit end-of-set feedback without accidental verdict replacement |

Root owns PLAN, CHANGELOG, manuals, this spec/index, final wiring reconciliation and serial
integration. No worker edits global docs, scripts, dependency versions, gate budgets or unrelated
source. New features in ADR 0068 large files require a satellite or a recorded seam price.

## Evidence behind the changes

- Inline commit refuses stale document identity, but the pointer handler continues and context
  menus clear a draft directly: `CanvasView.commitInlineTextEdit`, `useCanvasInteraction` pointer
  and context-menu paths. An independent review confirmed both and the IME queued variant.
- Adaptive approval awaits submission sealing before busy publication; Back/Close can unmount
  the surface before its closure queues the approved job. One-use binding prevents duplicate
  success but does not prevent this hidden in-flight enqueue.
- `clearRecoverySession` returns false when bytes remain; save/close/restore discard that outcome.
- Cloud Keep rotates consent off while losing the retained-copy presentation fact. Matching
  local project IDs suppress remote cards. Initialization catches keep authority unknown without
  distinguishing terminal failure from loading.
- Command results cap at 60 before group filtering; Hub search caps at 20 after category-tier
  sorting. Valid lower-ranked matches can become unreachable.
- Export encodes lossy data only for byte measurement and displays the original PNG snapshot.
- Recent color publication occurs on every live drag update; saved palette merges truncate at
  24, with only partial tooltip disclosure and no exact replacement outcome.
- Crop W/H ignore the selected ratio; quad layers render quad geometry while Angle edits an
  affine field that rendering supersedes.
- Project edit counts infer identity from title/dimensions despite an existing exact linkage.
- V1/V2 Steps admission is conflated with V3 checked-local settlement capability. Their lack of
  V3 proof is intentional; task admission and replacement are the faulty boundary.

## Verification and integration

Use Node 24.20.0. Each coherent implementation runs focused meaningful regressions and
`npm run verify:quick` before commit. Root schedules heavier quick checks in bounded slots;
workers do not run full corpus or browser suites concurrently. Browser scenarios use the actual
project/config names and semantic readiness from `docs/agents/e2e-discipline.md`.

Each lane hands off immutable commits, changed files, exact outcomes, deviations and remaining
risks. Independent reviewers inspect final commits. Root integrates serially, completes cross-lane
ports, runs the frozen `npm run gate` (verify, full unit corpus, editor browser, Agent Run browser,
five-viewport UI census and unchanged bundle limits), and inspects rendered changes. Hosted
server/schema verification is required only if that boundary changes; live providers and real
hosted accounts are outside this work. Native VoiceOver/OS IME and actual browser zoom are
separate evidence, never inferred from unit or DOM assertions.

## Status and deviations

The approved implementation is complete and the nineteen lanes have independent source
clearance. The unchanged combined gate is green on source revision
`5476efc185baf477f9434ebb13b98384255e523e`. This is local qualification, not a remote publication
or live-provider claim. Persistent Cloud snapshot exclusions remain outside the approved scope.

### Bounded seam costs and retained limits

- `ExportDialog` retains its existing state/encoding lifecycle and now has an accurate seven-part
  ADR 0068 section map. New preview provenance copy is a separate `exportPreviewCopy` satellite;
  no unrelated dialog extraction was mixed into the behavior change.
- Inspector and Canvas share `vectorAnchorNudge` for source/document projection. The three
  document replacement/publication paths clear `vectorSelection` atomically, including tabs
  whose documents reuse a persisted layer ID. This small editorStore seam prevents a navigator
  selection from silently targeting an anchor in another document.
- Custom Blend If thumb drags own one pointer, start from the pressed value, clamp the named
  stop, and settle one coalesced edit. Two coarse pair lanes provide 44 × 44 hit regions; coincident
  same-pair targets can overlap, so the labeled coarse numeric controls remain the exact path for
  each of the four stops. Native device touch/assistive-technology proof is not inferred.
- Recovery cleanup deletes/retries only a persisted checkpoint ID under an atomic comparison.
  Generationless legacy archives and tiled records remain stored with a truthful warning and no
  unsafe Retry. A fresh absence read releases only the cleared tiled record's bookkeeping; a
  newer checkpoint keeps its status and owner. Automatic review rejected the proposed ambiguous
  legacy deletion, and this byte-preserving alternative replaced it.
- Persistent per-snapshot Cloud exclusions remain outside the integrated changes. Automatic
  approval review required explicit user approval for that storage-policy mutation; the exact
  behavior was presented and remains pending. The isolated parser/type draft is preserved only
  in the Cloud lane. Core Cloud management, finite initialization retry and visible oversized
  diagnosis are independently reviewed and integrated without that policy.
- Persistent touch transform review remains deferred: release-to-apply and native Undo remain
  the existing contract. No new execution grant, provider transfer, Cloud consent, schema or RPC
  is introduced by this round.

### Preflight evidence

- Root inspected the actual Pro layout and revised Ask first screen at 1280 × 720. Layers and
  Inspector retain the main dock space; Ask keeps the draft/Keep primer, example and composer
  visible while full capability prose is under Advanced Details.
- The second new editor/Library/Studio browser pass passed 10 of 11 scenarios. Its sole failure
  was a fixture reader that incorrectly required persisted Blend If data for the implicit default;
  the reader now uses the same default contract as the widget. The first pass also caught stale
  HEX accessible-name selection, missing Library navigation, and a Studio assertion targeting
  canvas instead of its explicit Window opener. Corrected scenarios passed without changing
  product behavior or weakening the behavioral assertions.
- The corrected Blend If scenario passed with viewport scrolling, hit-target acquisition,
  legal named-stop movement and an off-center no-jump gesture. All eleven new editor, Library
  and Studio scenarios now have passing targeted runs.
- Both new Agent browser scenarios passed (13.3 seconds, clean teardown). The Steps case
  distinguishes retained legacy review from V3 checked-local admission. The Ask case keeps
  composer focus through optional pacing disclosure and mocks companion readiness with zero
  provider turns. A missing readiness mock previously let server teardown race the first SSR
  planning-module load; this is recorded as a fixture boundary, not a qualified app regression.
- The first frozen gate passed verify (58 seconds), then stopped on three unit files: the
  new stored-palette Undo action lacked its external/manual-only catalog classification; its
  eighth icon overflowed the 246 px row budget; and the menu tree still expected expanded Pro
  History/Color defaults. The authority mapping and pins are exact, and Undo now has a named
  full-width action with a focusable unavailable explanation. The five focused suites passed
  all 89 cases before the final accessibility refinement.
- Root's rendered palette inspection also found a saved swatch shrinking to its 2 px border
  inside a grid-cell wrapper. A local `w-full` fills that wrapper without changing other swatch
  callers. The subsequent frozen gate owns final qualification of these repairs. A quick-check
  attempt inside the shell sandbox failed only on localhost listener permissions; the rerun
  uses the same local-server permission required by the full gate.
- Final palette `verify:quick` passed: 511 files, 7,580 tests. Rendered inspection measured the
  repaired saved swatch at 27.125 px, matching its grid-cell width; the Undo action measured
  245 × 28 px with `aria-disabled` and no native disabled attribute when unavailable.
- The second gate on `d6d2273a` passed verify (59 seconds) and all 1,533 unit files
  (19,394 passed, 32 existing skips; 3 minutes 27 seconds). Default browser stopped with
  190 passing and five failing scenarios. Four assertions still expected the superseded Jobs
  progress/outcome copy; the fifth did not answer the new protected planning-work discard.
  The same five original journeys passed on `24e84017` in 22.0 seconds. The revised journeys
  passed on the candidate in 22.2 seconds with the same configuration/port band and two active
  file workers. Exact counts, terminal status, download evidence and provider-post limits remain
  asserted, using the shared copy formatter for the changed sentences.
- Artifact paging exposed the irregular plural `entrys`; the formatter now explicitly supplies
  `entries`. Its browser scenario retains literal singular/plural assertions and reaches artifact
  51 on page two. Its stale heading-based parent locator now uses the exact seeded job ID plus
  an explicit visibility assertion before checking absent controls. The two built-artifact Jobs
  progress assertions were aligned with the same settled/processed/skipped label grammar.
- The third gate on `413d8288` passed verify (58 seconds), the same complete unit corpus
  (19,394 passed, 32 existing skips; 3 minutes 27 seconds), and all 195 editor browser cases
  (3 minutes 39 seconds). Root interrupted the Agent browser stage after repeated stale
  control locators, so this run has no completed Agent, census, bundle or green-gate claim.
  Saved-example actions now include their identity, optional pacing lives inside its disclosure,
  and saved series use the Activity card title. The original thirteen affected journeys passed
  on `24e84017` in 57.6 seconds; the revised journeys passed in 58.1 seconds. Exact document,
  history, provider-wire, deletion/blob and explicit Keep assertions remain in place.
- The five-viewport census found the longer Transform status hint truncated in five Ask
  surfaces. The compact hint retains scale/rotate gestures and the release/Undo contract.
  Its 28 focused unit cases passed, and the repeated census passed with no differences from
  the unchanged baseline. Root also inspected the desktop Ask screenshot and confirmed the
  complete hint is visible. Evidence: `/private/tmp/ux13-census-preflight-final.log`.
- Packaged-artifact checks passed: the standalone batch Jobs journey in 25.4 seconds and
  the agentic Ask/Jobs pair in 27.3 seconds. Ask initially compared its viewport before and
  after opening the narrower column; the unchanged baseline reproduced the exact fit change.
  Its fixture now waits for the reported viewport to center in the actual canvas box, proves
  every other imported status field unchanged, then retains all complete status comparisons
  through review and explicit Keep. An independent source review cleared this signal-based
  repair. These requests use intercepted provider replies, not live-provider qualification.
  Logs: `/private/tmp/ux13-shipped-artifact-final.log`,
  `/private/tmp/ux13-agentic-ask-baseline.log`, and
  `/private/tmp/ux13-agentic-artifact-repair-final.log`.

> **DEVIATION (implementation, 2026-09-19):** The Commands writer initially applied its five-file
> patch in main despite its assigned worktree. Root saved the exact binary diff, applied it to
> the isolated Commands checkout, then reversed only that patch from main. Main is clean.
> Early main-check output is not lane qualification; all final checks run in the owned checkout.

## Final qualification

The frozen Node 24.20.0 gate on `5476efc185baf477f9434ebb13b98384255e523e` exited zero and
printed `GATE_RESULT=GREEN` in 18 minutes 58 seconds. The complete log is
`/private/tmp/ux13-gate-final-4.log`; no source, runner, census baseline or budget changed during
the run. The final pre-commit quick check also passed all 262 selected tests across 22 files.

| Gate stage | Final evidence | Time |
| --- | --- | --- |
| Verify | App/scripts types, lint/imports, documentation, UI/automation/hosted contracts, build and comments passed | 58 seconds |
| Complete unit corpus | 1,533 files passed; 19,394 tests passed; 32 existing skips | 3 minutes 28 seconds |
| Editor browser | All 195 cases passed | 3 minutes 41 seconds |
| Agent Run browser | All 264 cases passed | 8 minutes 15 seconds |
| UI census | All five viewports passed; no differences from the unchanged baseline | 2 minutes 34 seconds |
| Bundle | All gzip, residency, WASM and install-precache guards passed | 1 second |

Final gzip measurements and unchanged limits are entry 211.79/340.00 kB, boot 548.07/700.00 kB,
install-precached 1124.76/1126.00 kB, on-demand Agent Run 633.82/642.00 kB, and non-Agent
on-demand 348.69/356.00 kB. Install-precache headroom remains narrow at 1.24 kB; future source
changes need the same runtime and guard, not a budget increase.

The three separately targeted packaged-artifact journeys and root's rendered palette/Ask
inspections are recorded above. Native VoiceOver/OS IME, physical touch devices, actual browser
zoom, live providers and hosted-account/server behavior remain separate qualification. No new
schema/RPC or per-snapshot Cloud exclusion policy is included. Documentation-only closeout
follows the qualified source revision; remote publication is not part of this round.
