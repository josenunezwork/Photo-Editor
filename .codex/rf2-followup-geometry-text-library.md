# RF2 — Whole-document geometry, styled text and custom Library transactions

> **Status clarification (2026-09-12):** RF1's separate Cancel-attribution and VoiceOver checks were reported passed by the owner on 2026-09-10. RF2's native OS IME limitation remains separate. The historical scope and handoff notes below retain the state when they were written.
> See [the archived outcome](../docs/plan/15-september-08-10-quality-and-performance.md).

## Read first

Read `AGENTS.md`, `PLAN.md`, ADR 0068 and the verification, bundle, e2e and
spec-authoring playbooks in `docs/agents/`. RF1's bounded implementation is
published at `fb400a86b810352b5b83571d984cd790fa0e21f1`; its final automated
qualification is recorded in [RF1](rf1-audit-implementation.md).

## Purpose and baseline

The owner requested the immediate RF1 status-documentation correction, then
the audit's broader whole-document geometry, styled-text splice, custom Library
transaction and worthwhile small selector/clone follow-ups. RF2 starts from
freshly fetched `origin/main` at `fb400a86`. The original planning checkout started
on `codex/creative-partner-plan` at `3e291cfe`; RF2 uses a separate integration
checkout. At the initial local handoff, the original checkout and remote `main`
were at `fb400a86`. The owner subsequently authorized committing and pushing
the completed RF2 round directly to `origin/main`.

At the RF1 baseline, source supplied concrete reasons for the work: Scale Image clears the
selection and updates dimensions without transforming editable sidecars;
whole-document flips and quarter-turns omit selection and quad handling;
whole-string text edits do not preserve exact styled-range input intent; and
three custom Library transaction wrappers remain outside RF1's configured
transaction envelope. These are behavior and lifecycle boundaries, not targets
for line-count reduction.

Archive-result Cancel attribution and manual Chrome plus VoiceOver at 200% stay
outside this round. Their open RF1 status remains explicit. Large Agent
selection Clear, new provider or upload authority, remote database migration,
and deployment are not part of RF2.

## Ownership and sequence

Each writer works in a separate `codex/rf2-*` checkout with copied dependencies.
Root owns integration, this spec, PLAN, CHANGELOG and final qualification. Domain
helpers are implemented independently; CanvasView, editorStore and the canvas
interaction coordinator have one host integration owner. Commits merge serially.

1. Correct RF1 current status using the actual publication and final receipts.
2. Define and falsify geometry representation, text input and transaction
   contracts before the affected implementation.
3. Implement pure selection/geometry and text-splice helpers, exact UI input
   capture, custom Library lifecycle changes, and the small display selector.
4. Integrate host behavior, persistence and resources; run independent reviews
   and the affected real browser/GPU/transaction cases.
5. Freeze the integrated source and run shared acceptance; record limitations
   and publish state accurately.

## Contract decisions

- Geometry planning is revision-neutral and separates metadata/cost planning
  from selection and GPU allocation. Admission precedes allocation. Invalid
  candidate geometry refuses the entire operation before resource work.
- Selections follow document geometry: exact Float32 rearrangement for flips
  and quarter-turns, translation/clipping for canvas resize and crop, and an
  explicit sampling rule for scaling. History retains and bills exact before
  and after data. No pointer witness replaces byte evidence.
- History accepts the exact successor published by each Redo. Resource-free
  geometry uses the same completed-command replay gate with synchronous no-op
  resource callbacks, so later Undo does not reuse a released isolation token
  and no empty resource bundle is allocated. Native Crop retires its active
  interaction synchronously before entering geometry preflight.
- Perspective corners preserve source-corner correspondence. Editable text and
  vectors must keep their transformed appearance after a subsequent edit,
  rerasterization and project round-trip; a temporary texture transform alone
  is insufficient. Existing affine placement and quads provide the representation;
  no orientation field or native-project version is added. Physically flipped
  plain raster sources keep affine placement where exact.
- Text splices use explicit UTF-16 ranges at grapheme boundaries. Ordinary
  typing uses upstream style; paragraph-start typing uses downstream style;
  replacement inherits the first replaced character's style. Paragraph joins
  retain the left style and splits copy it. Capacity overflow refuses atomically
  rather than truncating surviving style data.
- Output graphemes inherit source style by a monotonic provenance pass, including
  regional-indicator re-pairing beyond the immediate splice seam. Exact styled
  draft frames group composition into one local Undo step and retain selection.
- Exact input capture retains each edit's intent, including repeated text and
  composition. A committed edit creates one reversible document command.
  Absent style fields and explicitly cleared fields remain distinct.
- Library read/modify/write and cross-store mutations stay in their existing
  transaction scope. The configured envelope owns terminal settlement, abort
  and connection closure. Success follows `oncomplete`; failures preserve the
  originating error. Optional modules keep the injected transaction port.
- The Ask display selector consumes document name/presence only; native source
  admission continues reading the current document at invocation time. No
  measured performance improvement is claimed. Selecting an already active layer
  also preserves the document object, preventing a no-op focus change from
  invalidating an exact text draft.
- Text pixels are rendered before checked staging. All fallible revision/cache
  bookkeeping precedes the final source-pointer transfer, and rejected staging
  retains the old source and mask. History retains one document command.

## Acceptance

Each lane records exact commands, outcomes, source revisions and remaining
unknowns under the external program's `reports/` and `evidence/` directories.
Focused tests use independent value oracles and failure injection where useful.
Real browser tests qualify input ordering, multi-tab IDB and resource behavior;
synthetic composition events are not described as human IME qualification.

Shared gates are `npm run verify`, the complete serial Vitest corpus, affected
browser/GPU cases, and three-mode artifact/privacy/budget checks. Node 24.20.0
is used consistently. Sources stay fixed during each gate. After moving manual
geometry planning and inline text projection to first use and separating the
shared geometry codec from optional Agent chunks, calibration at `c49f3022`
measured boot sizes of 528.92 kB standalone and 530.47 kB hosted. The owner's prior authorization
to raise justified size limits is applied as a measured 528 → 531 kB boot calibration; the rationale is recorded in
`scripts/check-bundle-budget.ts`. Other numerical and residency guards remain
binding. The codec is install-cached so manual geometry works offline.

## Status

Implementation and automated qualification are complete. The owner authorized
direct main publication on 2026-09-09; the publication update changes only
documentation after the qualified implementation. The frozen,
clean product revision `c49f30222779ab7f6ef5022fec114534f1568a17` passed:

- Complete serial Vitest: 1,336 files passed and one skipped; 16,824 tests passed
  and 33 skipped, in 481.662 seconds including the gate wrapper.
- Combined Chromium journeys: 12/12 passed in 45.088 seconds: five geometry,
  five styled-text and two native Library lifecycle cases. These include actual
  source-byte and full-canvas witnesses, project save/reopen, subsequent editable
  text/vector mutations, projected caret/selection and CDP composition.
- `npm run verify`: exit 0 in 62.423 seconds.

The corpus includes the eight-case real-WebGL geometry matrix (float16/RGBA8,
allocation failure and context restoration). Library's supporting focused
qualification is 199 tests. Source reviews are accepted. Browser qualification
found and drove fixes for exact Redo successor identity, resource-free Undo and
native Crop retirement; the final combined gate passed after those fixes.

The subsequent budget/spec-only revision `831b4833c8ba158d8e202da217fbc6dd8bb4e932`
passed all three artifact builds, privacy, budget, source-shape and mode-map
checks. Boot gzip was 528.93 kB standalone, 530.45 kB hosted and 528.89 kB agentic,
under the calibrated 531 kB cap. The budget/chunk policy slice also passed 109
tests. Product and browser-test sources are unchanged since `c49f3022`; final
closeout changes after `831b4833` are documentation only.

Exact receipts are preserved in the local delivery directory
`/Users/josenunez/Documents/Photo Editor Refactor Followups 2026-09-09`, alongside
its integration worktree on `codex/refactor-followups-20260909`. The receipt ledger
is `reports/delivery-receipts.md`; `publication-receipt.json` records the
post-push remote SHA. The owner requested direct publication to `origin/main`;
no deployment qualification is claimed. Native operating-system IME remains
manually unqualified; browser
composition evidence does not establish Safari/Firefox behavior. The excluded
RF1 Archive-result Cancel attribution and VoiceOver at 200% checks remain open.
