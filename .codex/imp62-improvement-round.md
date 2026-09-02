# IMP62 — the improvement round, drawn from the re-screened sweep

Status: ✅ **shipped 2026-09-01** — every wave landed: A1/A2/B3, then A3 + both sidecar halves +
B2, then B1, then waves 4a and 4b. Wave 4's remaining tail (Track A ranks 5–15, the text/typography
and library-reclaim items, the export-queue single spec) is still unscheduled and still
opportunistic. **The wave numbering below does not match PLAN.md's entry titles** — PLAN groups by
landing order, this spec by original plan; key any status question to PLAN.md § "IMP62 …" entries.

## What the re-screen found

The 2026-08-24 sweep ranked 141 proposals but stayed unpushed until 2026-09-01, so everything in
it predates AX0–AX33, IMP31/RC, QR1, and ADR 0068. A 30-agent re-screen (every SHIPPED/SUPERSEDED
call and every M/L still-open call adversarially verified) returned:

- **60 STILL-OPEN**, 1 SUPERSEDED, 4 verdicts overturned by the verifier.
- The high open rate is real, not sloppy screening — AX raised what the agent *can do*; most of
  this sweep is about what the app and the agent *tell the truth about*, which AX did not touch.
- **The verifier's overturns are the important part**, and they cut both ways:
  - `Track B #13` (interrupted batch forward path) — screener said still-open; **it shipped
    `ae99727c`, before the sweep was even written**, under vocabulary the sweep never grepped for
    ("remaining targets", item ledger, `nextOrdinal`, `beginItem`). Dropped.
  - `Track B #3` (provider-derived status copy) — screener said shipped (AX8/AX12 did ship
    `BYO_KEY_STATUS_COPY`); the verifier found the proposal's **first commit — the
    recipient-falsehood tier at `copy.ts:178` and the `:535` branch — did not**. Kept, narrowed.
  - `Track B #10` (BYO-key failure legibility) — narrowed to **arm 3 of 3**: arms 1–2 are closed;
    `AgentRunIntakeRegion.tsx:425-429` still discards `forgetProviderKey`'s boolean and reports
    success on an IndexedDB write failure.
  - `Addendum/Recipes #1` — the producer half shipped (`962c6b54`); the remainder did not.
  - **Lesson to carry:** a partial implementation reads as "shipped" to a screener and as lost work
    to a verifier. Verify both directions on every re-screen.

## Wave 1 — the three the sweep itself ranked first, re-verified against today's tree

All three re-confirmed still-open. Independent; parallelisable one worktree per lane.

- **A1 — Stop the two places the app instructs users to destroy their own data.** (M) Irreversible
  loss of uniquely-held data outranks everything else here. Decouple dismissal from destruction and
  rewrite one tooltip. **Re-verify the cited lines first** (`CanvasView.tsx:7447`,
  `autosaveStatus.ts:196-200`) — QR1d refactored that file after the sweep was written.
- **A2 — Correct the "intentionally absent" system instruction.** (S) `agentProviderTurn.ts:125`
  tells every provider run that effect parameters, names, text content and paths "are intentionally
  absent" while `agentDocumentGraph.ts:65,:344,:439-457` ships `effectParams` and `transform` on
  every layer. Cheapest high-value item in the document, and **the instruction most likely inducing
  the inspect-first turn that LIVE1 traced**. The pin must be written, not extended
  (`agentProviderTurn.test.ts` has no such assertion today) and must assert **both** directions: a
  wire key missing from the teaching, and a wire key named as absent.
- **A3 — `pointerPressure()` per-device normalisation.** (S) Every mouse and non-pressure-touch user
  paints at half the configured brush size and half the flow, against a cursor ring drawn at full
  size and a manual that promises the opposite.

## Wave 2 — the sidecar cross-cut (ordered; the only real dependency in the sweep)

The sweep's one genuine ordering constraint, so it gets its own wave:

1. **Human half** (S) — widen the gesture refusal at `useCanvasInteraction.ts:215-224` to layers
   carrying `text`/`vector`, reusing the Smart Object toast shape. **Re-locate those lines** — QR1d
   restructured this file.
2. **A2 must land before the agent half** (its widened wire-key contract test is what forces the new
   field to be *taught* rather than silently added).
3. **Agent half** (M) — the `agentRecipeActionExecution.ts:79` guard plus the read-side
   `contentKind` field — and **before** any stored-run-row work, since widening the graph changes
   `graphDigest`.

## Wave 3 — the agent-truthfulness cluster (highest-value Track B remainder)

- **B1 — Make the stored run row readable and complete.** (M, and **wider than the sweep measured**)
  `agentRunComparison.ts:659-670` decodes with 7 `required` and **no** `optional`, while the store
  has grown to `optional: ['rewind','outcome','restorePoint','planBoard']`. `exactData.ts:29-31` is
  fail-closed on membership, so any row carrying `rewind` (written in production at
  `AgentRunWorkspace.tsx:7558`) or `restorePoint` (AX21, `AgentRunRestorePoint.tsx:105`) decodes as
  `undecodable-entry`. **Compare Runs therefore fails on exactly the runs worth comparing**, and it
  breaks Insights and the delegation track record too — three readers, not one. `agentOutcomeRecordV1`
  has **zero non-test callers**, so the outcome badge documented in the manual can never appear.
  Fix must introduce a **shared optional-names constant with a parity test that makes a fifth reader
  a compile error, not a silent refusal**. Ordering from the sweep still binds: read side first —
  writing `outcome` first widens the defect from most rows to all rows.
- **B2 — Provider status copy, recipient-falsehood tier only** (S, narrowed by the verifier).
- **B3 — BYO-key failure legibility, arm 3 only** (S, narrowed by the verifier).
- **B4 — Stop calling a give-up "Repaired"; show attempt-over-attempt movement.** (S)

## Wave 4 — opportunistic, attach to feature lanes rather than scheduling

The long tail (Track A ranks 5–15, the gap round's text/typography, colour/tone and library-storage
lanes, the remaining Track B addendum items). Two hard constraints recorded by the sweep and still
true:

- **The three export proposals must be ONE spec** — they all rewrite `ExportDialog.tsx` queue state
  and will collide on merge otherwise.
- Anything touching the seven big files obeys **ADR 0068 §4**; nothing here may be justified by line count.

## Method (binding on every lane)

One worktree per lane, `cp -Rc` cloned `node_modules`, **explicit file-ownership stated both
positively and negatively**. Concurrent lanes run file-scoped vitest + lint/typecheck/docs only —
**no lane runs the full suite or Playwright**; the orchestrator runs those serially at merge. Pin
before edit; every behavioural change mutation-proven. Lint is now a **binary 0/0 gate** — a new
warning is a build break.

## What this round is not

Not a decomposition round (ADR 0068). Not a re-run of the sweep — the ranked menu already exists;
this is its execution plan. Proposals not listed above were screened and are recorded in the sweep's
own appendix; nothing was dropped without a cited reason.

> **DEVIATION (implementation, 2026-09-01):** A2's two named examples were not used as a
> two-literal pin, because that would let the rest of the provider graph drift silently. The new
> `agentProviderTurn.test.ts` case builds a real graph through `buildAgentDocumentGraphV1`, sends it
> through the provider serializer, and set-compares the teaching with all four emitted key scopes:
> graph, document, layer, and transform. It separately proves that the serialized layer owns
> `effectParams` before rejecting any privacy sentence that calls effect parameters absent. The
> production teaching therefore names the complete current wire and explains the real compatibility
> nuance: builders emit `effectParams`, while the strict parser still admits older graphs that omit
> the optional additive key. Both directions were mutation-proven independently (remove the emitted
> `transform` field from the teaching; re-add “effect parameters” to the absence list); each mutant
> failed the new test, and `agentProviderTurn.ts` was restored byte-identically at SHA-256
> `d677a8f3ebc88104789a4be229d46d32d2427be17f9aedbf5cbf4fc8accd1cd8`. No file outside A2's
> ownership set was edited.
> **DEVIATION (implementation, 2026-09-01):** A1's dated citations were re-located by behaviour.
> The recovery prompt is currently `CanvasView.tsx:7446-7475`: dismissal is wired at `:7448-7451`,
> the explicit Discard action at `:7463-7468`, and its IndexedDB-deleting callback at `:3713-3717`.
> The quota branch remains `autosaveStatus.ts:194-200`, with its tooltip at `:198`. Dismissal now
> drops only the in-memory prompt state; the explicit Discard action still deletes the stored
> checkpoints. No CanvasView code was moved or extracted, so ADR 0068 §4's reader-relocation and
> scanner-rewrite steps were not triggered; the change makes no line-count claim. The new
> `recoverySessionDismissal.test.ts` is a class-C source reader intentionally pinned to the parent
> because the local Dialog-to-callback wiring is the behaviour it protects.

> **DEVIATION (implementation, 2026-09-01):** The lane brief's “all six e2e specs” claim was an
> undercount. Static inspection found seven specs and eight call sites, all driving the explicit
> Discard button: `agent-run.browser.spec.ts:264,:1689`, `reviewed-procedure-v3.browser.spec.ts:217`,
> `mcp-inbox.agent-run.browser.spec.ts:175`, `ghost-agent-run.browser.spec.ts:37`,
> `automation-execution-gate.spec.ts:905`, `touch-agent-run.browser.spec.ts:167`, and
> `agent-run-evidence-ladder.browser.spec.ts:50`. Per lane discipline these were inspected, not run.

> **DEVIATION (implementation, 2026-09-01):** The unsafe quota guidance is also duplicated in
> `docs/manual/performance-and-privacy.md:341,:565-566`, and AGENTS.md normally requires a changelog
> entry for this user-visible correction. Both documentation files are outside this lane's absolute
> ownership and were left untouched for orchestrator-owned follow-up rather than corrupting a sibling
> merge.
## IMP62 B3 DEVIATION records — imp62-b3-byokey-legible (2026-09-01)

> **DEVIATION (implementation, 2026-09-01): the failure notice is intake-owned, not a run or
> checkpoint status.** `STATUS_COPY` is protocol-keyed and the shared checkpoint channel may already
> hold a recovery or revert warning; clearing either after a later successful Forget would erase an
> unrelated truth. `AgentRunIntakeRegion.tsx:178-179,427-470` therefore owns only the failed provider
> source and renders the copy-module sentence as an alert beside the provider-key control. A false
> store result preserves the armed indicator and stored-source presentation by returning before both
> disarm and refresh; a confirmed retry, or a successful replacement save for the same source,
> retires only this local alert.

> **DEVIATION (recovery guidance, 2026-09-01): the survey's proposed account-erase fallback is not
> reachable from the artifact that owns BYO keys.** `.codex/north-star-ux-agent-improvements.md:419`
> proposed pointing at `clearProviderKeys`, but `vite.config.ts:47-58` makes `agentic` and `hosted`
> mutually exclusive, while the only product caller of the all-key clear is the hosted local-workspace
> erase at `src/lib/hosted/localPrivacy.ts:84-88`. Adding a destructive all-provider-key control would
> require an out-of-ownership consent surface. The owned alert instead gives two available, safe
> actions: retry Forget, then revoke the key with the provider before using or sharing the browser.
> No `providerKeyStore.ts` or out-of-bounds UI edit was needed.

> **DEVIATION (mutation audit, 2026-09-01): the false and recovery directions are both pinned.** The
> new `AgentRunIntakeRegion.test.tsx:136-185` first failed against the shipped handler because the
> `false` result still called `setBrowserProviderArmed(false)`. After implementation, inverting
> `if (!forgotten)` made the same armed-state assertion red; separately replacing the successful
> retry's source-matched alert clear with an identity update left the alert mounted and made the
> recovery assertion red. Restoration returned the intake source, test, and copy module to SHA-256
> `665050daef0d13eb6bafbe4b3f0970771ad26827b990cff553327222d4c71753`,
> `0a536d47a198777d1b5fc742272e3a57ccd1c03fa5138bed3e84a66a66177976`, and
> `889f99499bd6f629a28fda5623d31c8a3961ee995e7aa62196b92353f7ad68d6` respectively before the
> file-scoped test returned green.

> **DEVIATION (verification, 2026-09-01): suite discipline and binary lint were preserved.** The
> permitted final Vitest matrix covered the new intake behavior, intake membership, and all five
> copy policy files: 7 files / 43 tests passed. `npm run lint` completed with 0 warnings and 0
> errors, `npm run typecheck` passed, and `npm run docs:check` passed over 105 Markdown files. No
> full Vitest suite, Playwright suite, live provider run, build, or dev server was started in this
> concurrent lane.

> **DEVIATION (changelog ownership, 2026-09-01): the user-visible failure message normally requires
> an `[Unreleased]` entry, but `CHANGELOG.md` is outside B3's absolute file-ownership list and five
> sibling lanes are merging concurrently.** The lane did not make that out-of-bounds edit; the
> orchestrator should add the round-level changelog entry when it serially integrates the Wave 3
> branches.
> **DEVIATION (implementation, 2026-09-01, B4 repair truth):** The current UI does not derive
> “Repaired” from a successful repair outcome. `RepairAccountingNotice` and the stored-run row
> derive it solely from `receipt.counts.attemptsReverted > 0`, so every terminal status can inherit
> that claim after a proven revert — including the five repair give-ups (`non-converging`,
> `retry-budget-exhausted`, `refund-cap-reached`, `revert-failed`, and `not-retry-eligible`), budget
> stops, failures, and future status codes. The repair/outcome state machine itself already keeps
> those outcomes distinct and requires proven revert journal evidence, so B4 needs no edit under
> `src/lib/automation/agent/`. The presentation will explicitly whitelist repaired completion,
> give each closed repair give-up status its own wording, and use neutral reverted-attempt wording
> for every other or future status.

> **DEVIATION (implementation, 2026-09-01, B4 movement evidence):** Attempt movement is measured
> transiently as `distanceBp` versus `previousDistanceBp` and is already shown by the live
> `AgentRepairOfferCard`. Those values are not recorded in `AgentRunReceiptV1` or
> `AgentRunHistoryEntryV1`; the durable journal records proven revert rows and revision movement,
> but not per-attempt distance or an attempt grouping from which it can be reconstructed. Compare
> Runs is run-over-run evidence and explicitly carries no document identity, so it cannot be
> relabeled as attempt-over-attempt repair movement. B4 therefore ships only the honest terminal
> wording, as its brief requires when movement data is not already recorded. Persisting a bounded
> per-attempt movement record would require producer/schema files outside this lane's absolute
> ownership and is left for a separately owned follow-up.

> **DEVIATION (implementation, 2026-09-01, B4 changelog ownership):** This is a user-visible copy
> correction, but `CHANGELOG.md` is outside B4's absolute ownership while sibling lanes are active.
> The lane will not corrupt the merge boundary to add it; the orchestrator must add the Unreleased
> entry when integrating the wave.

> **DEVIATION (implementation, 2026-09-01, B4 pin evidence):** Desired-behavior pins were added
> before either surface changed; the scoped run failed 6 assertions while 30 neighboring assertions
> stayed green. After implementation, changing only `repair-non-converging` from `gave-up` to
> `repaired` made the exhaustive mapping pin fail (`expected 'repaired' to be 'gave-up'`). Restoring
> it returned `repairLedgerCopy.ts` to the exact pre-mutation SHA-256
> `d2e01d75ab8e8ce85e8aa95956e7bfd1ed9d54b603f081d0973b061f5ab40bbd`; the four owned/consumer
> test files then passed 49/49.

> **DEVIATION (implementation review, 2026-09-01, B4 success evidence):** A generic
> `agent-completed` status is not repair-success evidence, and the durable `result-kept` status is
> also ambiguous: it can follow either a repair that matched its declared outcome or an operator
> choosing to keep a result after declining an unsuccessful repair offer. The transient
> `repair-repaired` terminal is explicit; a stored completed/kept row is presented as repaired only
> when its persisted outcome verdict is `pass`. Completed/kept rows with no outcome, a failed
> outcome, or an unverifiable outcome retain neutral reverted-attempt accounting. Explicit closed
> repair failure terminals still take precedence over any sibling outcome field.

> **DEVIATION (integration follow-up, 2026-09-01, B4 shared consumers):** The exact history-row
> badge and detail card are inside this lane and now use the repair terminal projection. The broader
> row heading/tone still comes from `agentRunInsights.ts`, whose shared classifier is outside B4's
> absolute ownership, so a stopped `repair-*` row can still lead with the generic “Run Update”
> heading until an integration-owned follow-up changes that single source of truth. Likewise,
> `RunReceiptTail.tsx` is outside the ownership list and currently passes counts without terminal
> or outcome evidence; it deliberately receives neutral reverted-attempt copy rather than guessing
> success. Threading richer evidence into that fresh-run consumer belongs to its owning lane or the
> orchestrator.

> **DEVIATION (implementation review, 2026-09-01, B4 final mutation evidence):** After the review
> hardening, changing only the completed/kept success guard from `outcomeVerdict === 'pass'` to the
> weaker `outcomeVerdict !== undefined` made the focused copy pin fail on a failed stored outcome
> (`expected 'repaired' to be 'recorded'`; 4 neighboring assertions stayed green). Restoring the
> guard returned `repairLedgerCopy.ts` to its exact pre-mutation SHA-256
> `59864b0363c0754c4847fa9cfd7efd5acba24c8e5ef931ea379cd5e17bdf2f6d`.

> **DEVIATION (integration follow-up, 2026-09-01, B4 outcome producer):** In this lane's checkout,
> `AgentRunWorkspace` does not yet persist the locally evaluated outcome beside its history entry.
> That producer is outside B4's absolute ownership and is part of the concurrent stored-row work.
> Until that sibling change is integrated, real completed/kept rows fail closed to neutral
> reverted-attempt accounting even when a live repair succeeded; they never guess success from the
> terminal alone. The orchestrator must verify that the merged producer supplies the final `pass`
> verdict and that local-planner completion is covered before calling the integrated success path
> reachable.

> **DEVIATION (implementation review, 2026-09-01, B4 settled mutation evidence):** The final
> review added three fail-closed pins: `local-agent-completed` joins the pass-evidence completion
> set; a contradictory `repair-repaired` plus failed/unverifiable outcome becomes neutral; and a
> partial legacy receipt reports an unavailable allowance count instead of printing `undefined`.
> Removing the local completion, bypassing the contradiction guard, and bypassing the missing-count
> branch made exactly those three focused tests fail while 5 neighboring copy tests stayed green.
> Restoring all three returned `repairLedgerCopy.ts` byte-identically to SHA-256
> `d1ed07b4d324e73e952aa2436eb94531b43b0710774305b390cdca875e603174`; the four scoped files then
> passed 56/56.

## IMP62 A3 + sidecar DEVIATION records — imp62-a3-pressure-sidecar (2026-09-01)

> **DEVIATION (implementation, pressure inventory and rule):** The brief's six-site count was
> stale after QR1d's raster-session-machine fold. The current hook had nine live
> `event.pressure || 1` constructions: the shared smoothed-session continuation; Clone's initial
> stroke and smoother samples; Convolve and Smudge starts; regular paint start/continue; and Quick
> Mask start/continue. All nine now use one `pointerPressure` rule. Mouse always yields `1`; touch
> `0` and `0.5` use `1` because those are the Pointer Events no-pressure sentinels, while any other
> touch reading passes through; pen preserves every nonzero reading, including a genuine `0.5`, and
> retains the shipped zero-to-one fallback. The helper stays module-scope in
> `useCanvasInteraction.ts`: translating a React pointer event is UI-boundary work and every caller
> is already in this hook, so moving it into paint math would create an event dependency below the
> UI boundary. No file under `src/tools/paint/` changed.

> **DEVIATION (implementation, live-content gesture refusal):** The Smart Object tool set was
> already the complete raster-mutating set, so it was not widened or renamed. Its pointer-down seam
> now inspects the same drawable once and, only for `kind === 'layer'`, refuses a layer carrying
> either `text` or `vector`. Quick Mask still routes first, layer masks remain paintable, and
> `getDrawableTarget` remains unchanged so refusal cannot become silent. A separate memoized toast
> follows the shipped Smart Object one-shot shape, names the layer, explains that its pixels are
> re-rendered from live text or geometry, and mirrors Replace Contents with “Rasterize the text or
> shape layer before painting on it.” The copy template remains in the owned hook rather than
> creating an out-of-ownership shared module. Its one-toast-per-hook lifetime and “text or shape”
> vocabulary deliberately match the two named idioms in the lane brief; changing their lifecycle
> or splitting the recovery copy by content kind would be a separate UX policy change.

> **DEVIATION (ADR 0068 and source readers):** This lane made an in-place predicate extension and
> replaced pressure expressions without moving or extracting any source region, changing hook-call
> order, or disturbing QR1d's shared session lifecycle. ADR 0068 §4's reader-relocation and
> class-B/C scanner-rewrite steps therefore did not trigger. The five existing direct source
> readers of `useCanvasInteraction.ts` were nevertheless included in the focused verification
> matrix alongside the two new pins.

> **DEVIATION (pin and mutation evidence):** Both desired-behavior pins landed before production
> edits. Against baseline, the pressure file failed all 3 tests (missing helper plus nine legacy
> fallbacks), and the protected-layer file failed all 3 tests (missing copy, sidecar predicate, and
> memoized refusal). After implementation, four independent mutants were proven red: passing mouse
> `0.5` through, coercing pen `0.5` to `1`, dropping the vector arm, and dropping the text arm.
> Those four restorations returned `useCanvasInteraction.ts` byte-identically to the pre-review
> SHA-256 `4da2d72533e47c6ec927e931a10086c6fbbb3717352ede8c2609d943df7ee702`.
> Adversarial review then found that emptying the shared refusal-tool set would survive the wiring
> scan. A desired-behavior pin was added first (2 of its 4 tests failed against the missing pure
> predicate); the runtime now calls that same predicate, whose test covers all 12 raster-mutating
> tools and all 14 non-mutating tools. Emptying the set made that pin red, and restoration returned
> the final hook byte-identically to SHA-256
> `77fa676e761e9302e6de346d4cda389f2e8412b415e1df35c3a70e2295c5db61`.

> **DEVIATION (verification and suite discipline):** The permitted focused matrix passed 7 files /
> 49 tests, including all five known hook source scanners. `npm run typecheck` passed;
> `npm run lint` completed with 0 warnings and 0 errors; and `npm run docs:check` passed over 105
> Markdown files. No full Vitest suite, Playwright suite, billed provider run, build, or dev server
> was started in this concurrent lane.

> **DEVIATION (changelog ownership):** These are user-visible paint corrections and normally need
> an `[Unreleased]` entry, but `CHANGELOG.md` is outside this lane's absolute ownership while sibling
> worktrees are active. The orchestrator should add the round-level changelog entry during serial
> integration; this lane made no out-of-bounds edit and did not touch `PLAN.md`.
## IMP62 Wave 2 agent-half DEVIATION records — imp62-sidecar-agent (2026-09-01)

> **DEVIATION (implementation, content-kind compatibility):** Current graph builders now emit the
> closed `contentKind: 'pixels' | 'text' | 'vector'` classification for every layer and therefore
> intentionally change `graphDigest`; no sidecar content, glyph, path, name, or local identifier is
> disclosed. The V1 parser still admits legacy graphs that omit this additive field, preserves the
> omission instead of guessing `pixels`, and rejects unknown values, dual text/vector local
> sidecars, and impossible group/text or adjustment/vector wire combinations. The provider teaching
> names the new key, its complete enum, the legacy omission, and the rule that
> `apply_portable_look` requires an explicit `pixels` value.

> **DEVIATION (implementation, action-specific refusal):** The shared active-target resolver remains
> permissive for operations that need only a raster-family insertion context. Pixel-targeting
> `apply_portable_look` opts into the new live-sidecar refusal and returns `target-incompatible`
> before document/history mutation for either text or vector content. This preserves two deliberate
> compatibilities: `add_text_layer` may still insert a sibling while live text/vector is selected,
> and Smart Objects still accept the non-destructive effect-stack portable look. Focused positive
> pins protect both edges.

> **DEVIATION (mutation audit):** Desired-behavior pins landed before production edits. The first
> scoped run showed portable looks committing on both live sidecars, no emitted graph classification,
> and no provider teaching; after correcting the pin's iteration over the deliberately null-prototype
> layer array, the graph assertion failed on three `undefined` values as intended. Post-implementation
> mutants independently made the pins red when the action opt-in was removed (2 cases), all emitted
> kinds were forced to `pixels`, the wire enum was widened, legacy omission was refused, dual
> sidecars were admitted, impossible type/kind pairs were admitted, the teaching dropped either the
> field name or its enum semantics, Smart Objects were treated as sidecars (1 case), and pixel-only
> targeting became the shared resolver default (2 add-text cases). Restoration returned the three
> production files byte-identically to SHA-256
> `428028e4512ebfee4ba712fe3b4b5a86163c181943256e0ed949a115a4eebc68`,
> `b49740fabc18c2f3adb5d01e24e65365982953a4e8c631317c217e8d90b00d76`, and
> `92ff6c8db3239348d3328f70b47e2a30fa4a882c52bb1e78d923953448ad3046` for action execution,
> document graph, and provider teaching respectively.

> **DEVIATION (independent review):** Adversarial review found one fail-closed hole in the first
> implementation: the strict wire parser admitted `type: 'group', contentKind: 'text'`. The parser
> now rejects text/vector kinds on every non-raster type, with group/text and adjustment/vector pins.
> The follow-up reviewer reported no remaining correctness blocker and independently confirmed the
> Smart Object and add-text compatibility cases.

> **DEVIATION (absolute ownership follow-up):** The originating sweep requires the provider-boundary
> enumeration in `docs/adr/0004-agent-runs.md` and `docs/manual/performance-and-privacy.md` to name
> `contentKind`, and the behavior-altering refusal normally receives an Unreleased changelog entry.
> Those two documents and `CHANGELOG.md` are outside this lane's absolute ownership, so they were not
> edited; the orchestrator must update them while integrating Wave 2. `PLAN.md` was not edited.

> **DEVIATION (ADR 0068 and verification scope):** No ADR 0068 large file, source-text scanner, or
> code location was moved, and no line-count claim is made. Final lane verification used only the
> permitted file-scoped Vitest files: 4 files / 112 tests passed. `npm run lint` completed with 0
> warnings and 0 errors, `npm run typecheck` passed, and `npm run docs:check` passed over 105 Markdown
> files. No full suite, Playwright, build, dev server, generated-artifact command, or billed/live
> provider run was started.

## IMP62 Wave 4a adjustment-histogram DEVIATION records — imp62-adjustment-histogram (2026-09-01)

> **DEVIATION (semantic choice, explicit refusal):** This lane chose brief option (b). An
> adjustment layer has no owned texture: its visible result is the current document, parent-group,
> or clipping backdrop after scope-specific compositing. `captureLayerHistogram(layer)` receives
> only a layer and therefore cannot identify that source truthfully. It still returns `null` for
> non-raster layers, now with the contract documented at the method. The lane did not substitute a
> raw layer, unrelated backdrop, or other plausible-looking but false histogram.

> **DEVIATION (user-visible behavior):** The Properties histogram disclosure now names the
> adjustment-layer limitation in both its collapsed summary and an accessible `role="status"`
> explanation instead of rendering an unexplained empty chart. Auto Levels, Auto Color, Auto
> Contrast, and Auto White Balance all turn an unavailable or zero-sample histogram into exact,
> action-specific refusal copy, then return without changing the document, effect stack, or
> history. A valid raster histogram still appends the same editable Levels or Channel Mixer node.
> All new sentences and summaries live in `src/lib/autoEnhanceCopy.ts`.

> **DEVIATION (toast seam):** Within this lane's absolute ownership, the already-rendered
> one-shot refused-mutation payload is `documentByteAdmissionWarning`; `CanvasView` projects that
> payload as an error toast and dismisses it after presentation. The auto-enhance refusal reuses
> only its monotonic id/message delivery seam and does not invoke or alter byte-admission policy.
> Introducing and mounting a newly named notification channel would require out-of-ownership
> `CanvasView` work. That reuse leaves the `DocumentByteAdmissionWarning` type name and its
> interface comment narrower than the payloads it now carries; the orchestrator should either
> generalize that channel or mount a dedicated refused-command channel during serial integration.
> The existing projection remains pinned by `documentByteAdmissionWiring.test.ts`.

> **DEVIATION (pin and mutation evidence):** Desired-behavior pins were red before production
> edits: the four adjustment-layer commands silently returned and the panel had no explanatory
> status, producing 5 failures while 14 neighboring assertions passed. Post-implementation,
> deleting only the warning publication made all 5 refusal cases red while 13 store cases,
> including all four positive raster paths, stayed green. Returning `null` only for the
> adjustment copy branch made the single panel availability pin red while its 5 neighboring panel
> cases stayed green. Restoration returned `editorStore.ts` and `autoEnhanceCopy.ts`
> byte-identically to SHA-256
> `6eef1d9379b7e7a71d34e28bbbf7a7546d0a8a70a95f4e0245c3d110ad0eb3e3` and
> `0b83e45755f48b54063b9bd95e0bd59025a5f5727232177953ec4f223cc08dc4` respectively.

> **DEVIATION (ADR 0068 empirical readers):** Before editing either deliberately large file,
> every candidate was run separately with its source mode set to `000`, then the mode was restored
> to `0644`. `PropertiesPanel.tsx` produced fail-closed `EACCES` in 11 of 15 candidates: its three
> render suites, `lutImportBoundary.test.ts`, `check-ui-contract.test.ts`,
> `gemini-model-literal.test.ts`, `toolRegistry.contract.test.ts`, `agentRunRollback.test.ts`,
> `agentProjectFanOutBoundary.test.ts`, `localSegmentationAcceptedStore.test.ts`, and
> `providerRecipientCopy.test.ts`; four PanelDock/bundle candidates stayed green as controls.
> `editorStore.ts` produced `EACCES` in 10 of 11 candidates: `editorStore.test.ts`,
> `selectionMemoryBilling.contract.test.ts`, `creativeStudioCanvasPublication.test.ts`, and the
> same seven recursive readers; `check-bundle-budget.test.ts` stayed green as the control. No code
> was extracted, no hook was moved, and no source scanner was retargeted or weakened.

> **DEVIATION (verification and suite discipline):** The final explicitly named, file-scoped
> matrix passed 23 files / 533 tests, including both changed test files, every empirical reader,
> the Compositor reader, tone-widget and auto-enhance math coverage, and the warning-to-error-toast
> contract. Typecheck initially caught use of ES2022-only `Array.prototype.at` in a new test; the
> assertion was rewritten for the repository's target, its file passed 18/18, and the final
> `npm run typecheck` passed. `npm run lint` completed with 0 warnings and 0 errors, and
> `npm run docs:check` passed over 105 Markdown files. No full Vitest suite, Playwright, build, dev
> server, billed/live provider run, or generated-artifact command was started.

> **DEVIATION (absolute ownership and changelog follow-up):** This user-visible correction
> normally receives an `[Unreleased]` changelog entry, but `CHANGELOG.md` is outside this lane's
> absolute ownership while sibling worktrees are active. The orchestrator should add the
> round-level entry during serial integration. This lane did not edit `PLAN.md`, `scopes.ts`,
> `ScopesPanel.tsx`, Library code, or any sibling-owned surface.

## IMP62 B2 DEVIATION records — imp62-b2-recipient-copy (2026-09-01)

> **DEVIATION (implementation, 2026-09-01, B2 recipient-falsehood tier):** The originating
> proposal distinguishes its broader provider-attribution copy debt from exactly two false
> data-recipient claims: historical `copy.ts:178` is today's `stop-requested` status, and the old
> `:535` branch is today's `agent-needs-user-input` terminal. Both now use recipient factories in
> the existing `BYO_KEY_STATUS_COPY`; its already-shipped browser-source guard and
> `agentRunProviderRecipientLabelV1` dispatch supply `OpenAI` or `Google Gemini`. The legacy
> companion, source-less, and local-planner fallthroughs remain byte-identical. No producer,
> renderer, run authority, provider transport, or stream-stage behavior changed.

> **DEVIATION (scanner and ADR 0068, 2026-09-01, B2):** The proposal's request to widen
> `providerRecipientCopy.test.ts` past `.tsx` had already shipped: its recursive reader admits
> both `.ts` and `.tsx` production sources. B2 therefore did not rewrite that class-B scanner.
> No code moved out of a deliberately large file and no reader target changed, so ADR 0068 §4's
> empirical reader-discovery and scanner-retargeting steps were not triggered. The desired-behavior
> pin lives in `copy.byoKey.policy.test.ts` and exercises the public status dispatch directly.

> **DEVIATION (mutation audit, 2026-09-01, B2):** The recipient pin landed before production
> edits and made 4 cases fail while 15 neighboring BYO/status/stage assertions stayed green: both
> falsehood codes under both browser providers. After implementation, renaming only the
> `stop-requested` override made its two provider cases fail while 17 assertions stayed green;
> separately fixing the needs-input sentence to `OpenAI` made the Gemini-browser case fail while
> 18 stayed green. Restoring both mutants returned `copy.ts` byte-identically to SHA-256
> `62233746c2727fcaeb6a4be0989089009b020bdca0eaf7dc757c5297c5e04adf`.

> **DEVIATION (bounded scope and changelog ownership, 2026-09-01, B2):** Actor-attribution
> strings such as `agent-completed`, `agent-budget-exhausted`, and `agent-no-safe-action` are part
> of the originating proposal's broader provider-derived-copy work, not its verifier-narrowed
> recipient-falsehood first commit, and remain unchanged. This user-visible correction normally
> receives an `[Unreleased]` entry, but `CHANGELOG.md` is outside B2's absolute ownership while
> sibling lanes are active; the orchestrator should add the round-level entry during serial
> integration.

## IMP62 B1 DEVIATION records — imp62-b1-stored-run-row (2026-09-01)

> **DEVIATION (read-side implementation, shared exact-key grammar):** The store, Compare,
> Insights, and the delegation track record now consume one exported
> `AGENT_RUN_HISTORY_ENTRY_OPTIONAL_NAMES` constant. `exactData.ts` remains unchanged and therefore
> fail-closed on both count and membership. The constant's private name set is compile-exhaustive
> over the optional properties of `AgentRunHistoryEntryV1`; adding an optional
> `futureParityProbe` property made `npm run typecheck` fail because the set did not name it.

> **DEVIATION (read-side pin and mutation evidence):** The desired-behavior pin landed before
> production edits. The history store already round-tripped a row carrying both `rewind` and
> `restorePoint`, while Compare refused it as `not-comparable` and Insights plus the delegation
> record each analyzed only 1 of 2 rows. The source-AST pin independently found the exact four
> entry readers and reported their divergent optional initializers. After implementation, replacing
> Compare's shared constant with an empty list made both the behavioral comparison and structural
> reader-parity assertions fail. Restoration returned the six read-side files byte-identically to
> SHA-256 `91d804d42bcfb5a44e9364ed73a7527a927348c00f346b34cf6a32f240bc4636`,
> `d91282f67c44fd8e5886d78f586b36ceb1112d41078bed7f789a813ae9150280`,
> `4430d820fc679b1e5ef58ffde3a1500a184c8ba98db7484d9ddf351fb06acf7c`,
> `37432f7e28137937ea242ed7a55593d2abcaafe99853c50e61f82d8d37612637`,
> `be423635768ec069aa82db09dba951ffed8fd58b57e71599a429bcf074c742cb`, and
> `f3634032fa51b0ad48a8c9919225de5d53f82c3b1aea0e582172ab10b2802952` for the shared-name module,
> parity pin, store, comparison, Insights, and delegation reader respectively.

> **DEVIATION (read-side verification):** The focused read-side matrix passed 5 files / 170 tests.
> `npm run lint` completed with 0 warnings and 0 errors, `npm run typecheck` passed, and
> `npm run docs:check` passed over 105 Markdown files. This is the deliberately isolated first
> commit; no outcome writer or `AgentRunWorkspace.tsx` edit is included in it.

> **DEVIATION (write-side implementation, real append path):** The terminal-history effect now
> converts its existing locally evaluated `resultVerdict` with `agentOutcomeRecordV1` and includes
> the resulting bounded record in the sole production `historyStore.append` entry. The optional
> own key is omitted when no measurable verdict exists; it is never written as `undefined`. The
> already-shipped `AgentRunHistoryPanel` badge path therefore becomes reachable without changing
> B4's presentation work. A repository search still finds no production `planBoard` producer, so
> B1 deliberately did not invent one.

> **DEVIATION (write-side pins and mutation evidence):** The provider-backed terminal append pin
> was red before the production edit because `entry.outcome` was `undefined`; it now proves the
> exact persisted pass record derived from a luminance-p50 increase. A separate local-planner
> integration pin drives observe, checked adjustment, review, and local completion, then proves the
> exact persisted pass record; the neighboring property-only completion pin proves conditional
> omission when there is no declared measurable expectation. Removing only the outcome spread from
> the append entry made both integration paths red. Restoration returned the workspace and its two
> pins byte-identically to SHA-256
> `4be80d69689c807ecefe8059cda3badbf39a429f0ce4b8d2f950e4e74ae0f869`,
> `c2b23807552f80c747586b907c88f184bc4433b9bd8a89874211f6f1f0c9d5f0`, and
> `b91d54b9187984ef39bae18ebacde2268f9ed854b9ed8bce6fb865e367eb4eb4` respectively.

> **DEVIATION (ADR 0068 empirical readers and hooks):** Before editing the deliberately large
> workspace, the chmod-000 probe found eight fail-closed source readers, each independently
> producing `EACCES`: `AgentRunWorkspace.regions.test.ts`,
> `runWorkspace/providerRecipientCopy.test.ts`, `runWorkspace/copy.checkpoint.policy.test.ts`,
> `agentRunRollback.test.ts`, `creativeStudioReviewFence.test.ts`,
> `localSegmentationAcceptedStore.test.ts`, `scripts/check-ui-contract.test.ts`, and
> `toolRegistry.contract.test.ts`. File mode was restored to 0644 immediately after every probe.
> The workspace had 268 hook calls before the edit and still has the identical ordered sequence,
> SHA-256 `3f272634f9144ff370cdf1dfa51552b8921ee24610fa325cf1146817e265b57a`,
> afterward. No hook moved, no hook was added or removed, and no code was extracted.

> **DEVIATION (absolute ownership follow-up):** Making the documented outcome badge reachable is
> user-visible and normally receives an `[Unreleased]` changelog entry. `CHANGELOG.md` is outside
> B1's absolute ownership, so the orchestrator must add the round-level entry during serial
> integration. This lane did not edit `PLAN.md`, `exactData.ts`, the B4 presentation files, or any
> other out-of-ownership path.

> **DEVIATION (full-suite scanner follow-up):** The single permitted full Vitest invocation ran
> 987 files / 12,515 tests: 985 files and 12,513 tests passed, one file and one test were skipped,
> and the sole failure was the existing human-gesture isolation scanner classifying the new parity
> test's direct rewind-ledger builder import as an unexpected rollback consumer. The production
> boundary and every behavioral pin were green. B1 removed that unnecessary module dependency and
> expressed the same valid ledger as exact fixture data; it did not widen the scanner allowlist.
> The scanner plus parity pin then passed file-scoped, 2 files / 44 tests. The scanner-safe parity
> test is SHA-256 `7978fd398f7abc3ef1705afb0b328840fb5ea72350cb225ccfe62f329320741e`
> and was amended into the read-side commit so the two-commit semantic ordering remains intact.
> Per the explicit one-full-suite cap, the full command was not run a second time.

> **DEVIATION (final verification scope):** The focused read-side matrix passed 5 files / 170 tests;
> the provider-backed and local-planner append paths passed with their exact stored-outcome pins;
> the full invocation independently passed both edited workspace test files, every other workspace
> suite, the parity suite, and all eight ADR 0068 empirical source readers before the lexical
> interaction above was corrected. Final lint completed with 0 warnings and 0 errors, typecheck and
> docs:check passed, and the production build completed successfully. No Playwright, dev server,
> generated-artifact command, hosted/live check, or billed provider path was run.

## IMP62 scopes DEVIATION records — imp62-scopes-alpha (2026-09-01)

> **DEVIATION (transparent and partial-alpha semantics):** All three scopes now treat alpha as
> continuous coverage. Straight sRGB chooses the waveform row, parade row, or vectorscope locus;
> alpha divided by 255 weights only the accumulated density. Alpha zero is skipped before any RGB
> read can plot hidden colour. This avoids inventing a black matte while keeping feathered,
> antialiased, and opacity-reduced content visible in proportion to its coverage. Skipping every
> non-opaque pixel was rejected because it would erase that real partial-coverage signal; counting
> every nonzero alpha as one was rejected because 1/255 coverage would look fully opaque.

> **DEVIATION (vectorscope weighted colour):** The colorized vectorscope weights its RGB totals by
> the same alpha coverage as density, then divides those totals by the weighted density already used
> for trace intensity. This keeps the straight-RGB tint unbiased and applies coverage exactly once;
> weighting density alone would make a partial-alpha colorized point as bright as an opaque one.
> The source contract comment now states that input is straight/unassociated sRGB RGBA8, matching
> the compositor readback path.

> **DEVIATION (pin-first and mutation evidence):** The existing scope test was green at 9/9 before
> the desired-behavior pin. Before any production edit, the strengthened transparency suite failed
> all three new cases while the 9 existing tests stayed green: alpha-zero black produced
> `[136, 136, 136]` instead of the background-only `[8, 8, 8]`, and alpha 128 was indistinguishable
> from opaque. After implementation, four isolated mutants were proven red. Replacing only the
> waveform weight with one produced `[136, 8, 8]`; the parade mutant produced `[8, 136, 8]`; the
> vectorscope-density mutant produced `[8, 8, 136]`; and removing alpha from only the vectorscope
> RGB totals failed the color-average ratio while its density pins stayed green. Restoration returned
> `scopes.ts` and `scopes.test.ts` byte-identically to SHA-256
> `012d34789e9d0448647935100e7e5a6f75baabfc72e6d406a5b01008b80b34a9` and
> `32a812b1070bd21e3b54e96c59381843e56c3722d00b1de9fa4ba1ba72ef6f16` respectively.

> **DEVIATION (review hardening):** Independent review found that the first parade probe sampled
> only its red panel and that the first colorized-vector fixture could not distinguish green or blue
> weighting. The pin now probes the dominant channel in all three parade panels and uses an
> unequal-alpha mixed-RGB cell with a nonblack alpha-zero pixel for the vectorscope's exact weighted
> average. A channel-selective parade mutant left red correct but produced
> `[8, 8, 136, 136, 8]` for transparent black and failed. Removing only green weighting produced
> `[104, 104, 40]` instead of `[104, 48, 40]`; removing only blue weighting produced
> `[104, 48, 136]`. Each mutant failed the intended focused pin, and restoration returned both files
> to the final hashes above.

> **DEVIATION (ownership and ADR 0068):** Repository search found no additional scope
> accumulators. `ScopesPanel.tsx` only captures and dispatches the RGBA sample, so neither it nor its
> hard-coded `WAVEFORM_WIDTH` required an edit. No ADR 0068 deliberately large file, source-text
> scanner, `PLAN.md`, sibling-owned path, or out-of-ownership product file was changed.

> **DEVIATION (changelog ownership):** Correct scope readings are a user-visible behavioral fix and
> normally receive an `[Unreleased]` entry. `CHANGELOG.md` is outside this lane's absolute ownership
> while sibling lanes run concurrently, so the orchestrator must add the round-level entry during
> serial integration.

> **DEVIATION (verification scope):** The permitted final Vitest matrix passed 2 files / 15 tests,
> covering the pure builders and the panel's opaque-sample render digests. `npm run lint` completed
> with 0 warnings and 0 errors, `npm run typecheck` passed, and `npm run docs:check` passed over 105
> Markdown files. No full Vitest suite, Playwright suite, build, dev server, hosted/live check, or
> billed provider path was run.
## IMP62 Library storage truth DEVIATION records — imp62-library-storage-truth (2026-09-01)

> **DEVIATION (implementation, archived-version residency):** `snapshotBytesForRefs` now delegates
> tile-id discovery to `collectDocumentTileIds`, the existing integrity-accounting source of truth.
> It therefore counts each snapshot head and every retained `versions[]` tile exactly once while
> preserving the prior zero contribution for handle/placeholder refs and the prior unknown-storage
> result. Both Project Detail's “Size here” and automation project analytics already consume this
> helper, so no out-of-ownership UI or automation edit was required.

> **DEVIATION (pin and multiplier evidence, archived-version residency):** The desired-behavior
> pin was added and run before production code changed. A real head plus the maximum five retained
> versions produced six distinct tile records of 1,764 bytes each; the untouched implementation
> returned 1,764 instead of 10,584, proving the stated 6× worst-case undercount. After the
> source-of-truth substitution, the complete file-scoped snapshot suite passed 31/31 tests.

> **DEVIATION (verification and scope, archived-version residency):** `npm run lint` completed with
> 0 warnings and 0 errors, `npm run typecheck` passed, and `npm run docs:check` passed over 105
> Markdown files. No full Vitest suite, Playwright, build, dev server, generated-artifact command,
> hosted/live check, or billed run was started. No ADR 0068 large file or source-text reader target
> moved, no line-count claim is made, and `PLAN.md` was not edited.

> **DEVIATION (implementation, same-session project reclamation):** Explicit project deletion now
> enters the snapshot mutation queue before changing metadata. At that queue turn, the project row
> deletion and fenced `deleting` leases for every newly unreferenced head/version tile commit in one
> integrity transaction; shared tile ids cancel maintenance instead. The queue supplies an unqueued
> physical delete for that owned slot, so the eager path cannot deadlock itself. Before each physical
> delete, every remaining claim is reference-checked and renewed only when phase, fence, and owner
> still match. This drops `aggregateSnapshotBytes` in the deleting session while keeping the existing
> hydration reconciliation and its general `claimTileDeletion` worker unchanged.

> **DEVIATION (failure and compatibility semantics, same-session project reclamation):** A metadata
> failure before the delete commits still rejects. After the project row commits, tile-store,
> renewal, acknowledgement, or follow-up metadata failures no longer resurrect a UI project: a
> physical failure returns the matching fence to an immediately retryable candidate with capped
> backoff, while any later metadata failure leaves a finite lease that reconciliation can reclaim.
> If the dynamically loaded snapshot module is unavailable or an existing full-module test double
> omits the new queue helper, deletion falls back to the same atomic metadata delete plus immediately
> due `project-delete` candidates. This preserves crash recovery and compatibility without widening
> `claimTileDeletion` or draining unrelated due work.

> **DEVIATION (pins and mutation evidence, same-session project reclamation):** The desired-behavior
> pin was red before the eager path existed: deleting a real project containing one 1,764-byte head
> and one 1,764-byte archived version left all 3,528 bytes in the aggregate gate until reconciliation;
> it now reports zero immediately and both physical records are absent. Separate pins protect shared
> references, targeted rather than global maintenance drain, post-commit tile-store failure, and the
> claim race that initially allowed a competing worker to lease the just-deleted tile. Bypassing the
> snapshot queue made the queue-delay pin observe live deletion maintenance before its turn. Freezing
> the renewal clock made the three-tile pin fail when a competitor stole the second and third claims;
> restoring current-time renewal returned `libraryDb.ts` and `projectDocuments.test.ts`
> byte-identically to SHA-256 `324d8d9c262cc0939be76eaa466251f9973a0119adc567980cfa32da4d523a2b`
> and `28c374d46e3b2341c37b1583820fb5bc504b50b8c26c5da373121ef4a4f690cb`.

> **DEVIATION (verification and scope, same-session project reclamation):** The final owned-file
> Vitest matrix passed 2 files / 96 tests (`projectDocuments.test.ts` 39 and `libraryDb.test.ts` 57).
> `npm run lint` completed with 0 warnings and 0 errors, `npm run typecheck` passed, and
> `npm run docs:check` passed over 105 Markdown files. A read-only reviewer additionally ran the
> existing file-scoped `libraryStore.test.ts` compatibility surface, 57/57 green, because it uses a
> full snapshot-module mock without the new queue export. No full Vitest suite, Playwright, build,
> dev server, hosted/live check, generated-artifact command, or billed run was started. No ADR 0068
> large file or source-text reader target moved, no line-count claim is made, and `PLAN.md` was not
> edited.

> **DEVIATION (changelog ownership, same-session project reclamation):** Immediate storage
> reclamation is a user-visible behavior fix and normally receives an `[Unreleased]` entry, but
> `CHANGELOG.md` is outside this lane's absolute ownership while sibling lanes are concurrent. The
> orchestrator should add the round-level entry during serial integration; this lane made no
> out-of-ownership UI, automation, or changelog edit.

## IMP62 keyboard accessibility DEVIATION records — imp62-keyboard-a11y (2026-09-01)

> **DEVIATION (Curves keyboard creation and announcement):** The existing point buttons already
> supported keyboard selection, arrow-key movement, and Delete/Backspace removal, so the missing
> contract was creation rather than removal. Curves now exposes a native Add point button that
> inserts a selected point at the midpoint of the largest input gap and evaluates the current curve
> there, preserving the visible result until the user edits it. The existing point-count display is
> now a polite atomic status, so the controlled update announces the new count without adding a
> second, competing sentence. The button stops at the persisted 64-point grammar limit, and pointer
> double-click creation reuses the same guarded path.

> **DEVIATION (Curves pin-first and mutation evidence):** Before production code changed, the new
> file-scoped pin failed because no accessible Add point button existed while the five neighboring
> tone-widget tests stayed green. The pin activates the native button with Enter, proves the
> identity curve becomes three points at `(0.5, 0.5)`, rerenders the controlled value, then proves
> both the polite count and selected numeric editor. Removing only the button's `onClick` made this
> test fail with zero `onSet` calls while the other five tests stayed green. Restoration returned
> `ToneWidgets.tsx` and `ToneWidgets.test.tsx` byte-identically to SHA-256
> `ce0ae79d1e2d2fd2c3ec4c5d30a36e0a0e835f1fe505f671381817e4e4e057e9` and
> `21f45e4e20089385b29633cd22267202fefb871d42b67c9042940daff580cf4c`;
> the file then passed 6/6 tests.

> **DEVIATION (Layers treegrid keyboard contract):** The row handler now follows the existing
> top-down visible order and roving-focus activation model for Home, End, Left, and Right. Home and
> End activate and focus the first or last visible row. Left collapses an expanded group, otherwise
> activates its visible parent; Right expands a collapsed group, otherwise activates its first
> visible child. Filtered results remain force-expanded so keyboard navigation cannot hide the
> ancestor path that makes a match discoverable, but those forced ancestors omit `aria-expanded`
> and their collapse button rather than advertising a mutation whose result the filter would hide.
> A filtered endpoint that is already the roving fallback now becomes active when Home/End reaches
> it. The existing direct-row target guard, Control/Command+Space membership toggle, and
> ArrowUp/ArrowDown behavior are unchanged; Shift range extension remains limited to the vertical
> and endpoint keys, while Left/Right remain hierarchy navigation.

> **DEVIATION (Layers pin-first and mutation evidence):** Before the row handler changed, two new
> tests failed while 29 neighboring panel tests stayed green: Home left Hero Glow active, and Left
> left Retouch Group expanded. The final pins traverse both ends and the complete group sequence
> `collapse → expand → first child → parent`, asserting store activation and DOM focus. Four isolated
> key mutants were red: disabling Home or End failed its corresponding endpoint assertion; disabling
> Left failed collapse; disabling Right failed expansion. Review hardening added three more
> red-first contracts: Shift+Right selected both parent and child, a filtered group falsely exposed
> `aria-expanded=true` plus Collapse group, and Home left a sole filtered fallback inactive. The
> fixes keep hierarchy movement single-select, make forced expansion non-mutating and honest to
> assistive technology, and synchronize the fallback with the store. Restoration returned
> `LayersPanel.tsx` and `LayersPanel.test.tsx` byte-identically to SHA-256
> `7457881ef79b1efc2ca2d89afd30fd5fd791bb591e45854ca4c2f13b83f9722d` and
> `9747dd660e5ace586180baf5583e81ea10ad5ca8079c078bb4457d4a08300978`;
> the full file-scoped panel test then passed 33/33.

> **DEVIATION (History timeline semantics and activation):** The timeline is now a vertically
> oriented listbox whose rows are options, with exactly one roving tab stop. The current state is
> the initial tab stop when visible; otherwise the first filtered entry is used, and the most
> recently focused visible entry remains roving. ArrowUp/ArrowDown move one visible entry while
> Home/End move to the visible endpoints. Those focus moves only update focus: they do not schedule
> a thumbnail or show the full-canvas preview. Pointer hover retains its scrub preview, while Enter
> or Space is the explicit keyboard action that requests the thumbnail, previews the state, and
> jumps to it; key release clears that preview even when the jump targets the already-current row.
> The roving target uses document plus command identity rather than a mutable numeric index, and a
> surviving focused option retains DOM focus when the 120-command cap shifts its index without
> stealing focus after the user moves to Search. Focus-restoration intent is cleared when the
> option genuinely blurs outside the timeline, while a structural row remount at the cap retains
> that intent. When filtering produces no options, the listbox semantics are removed so the nested
> Clear search action is not falsely exposed as part of the composite widget; clearing the search
> restores the timeline listbox.

> **DEVIATION (History pin-first and cap evidence):** Before production code changed, the revised
> file-scoped test was red at 4 failed / 3 passed: no option/listbox semantics existed, focus still
> activated previews, and the capped timeline exposed every row as a tab stop. The integration pin
> constructs the real 120-command maximum and proves all 121 states render with only one
> `tabIndex=0`; it then traverses ArrowUp, Home, ArrowDown, End, and ArrowUp without any preview or
> extra thumbnail scheduling before Enter explicitly activates the destination. Direct row pins
> independently protect focus, hover, Enter, and Space. A further red-first pin showed the filtered
> empty-state Clear search button was incorrectly nested in the listbox; it now proves the role is
> absent only while the composite has no options and returns after clearing the search. Review pins
> then reproduced preview persistence after key release, numeric-index reuse across document and
> branch changes, DOM focus loss when a cap trim reindexed a retained command, and unwanted focus
> restoration after a genuine blur to the document. Each pin was red before its corresponding
> lifecycle, stable-key, focus-restoration, or blur-intent edit.

> **DEVIATION (History mutation evidence):** Making every option tabbable failed the 121-state pin
> with 121 tab stops. Restoring focus-triggered activation failed four tests and scheduled seven
> captures across the navigation sequence. Removing explicit-key preview failed three tests;
> Enter-only and Space-only mutants each failed the omitted key's pin. Disabling ArrowUp,
> ArrowDown, Home, or End independently failed the corresponding focus assertion. Restoration
> returned `HistoryPanel.tsx` and `HistoryPanel.test.tsx` byte-identically to SHA-256
> `59d8e9313b23bd1facad035bcc3a15c0e5315e02f64366ecc18cf3842668ca45` and
> `19ace99615504b29546de962a7ba07b5c43001bfadd026aa5daa7ddab9a239ea`;
> the History file and its QR1 hook-firing pin then passed 13/13 tests across two files.

> **DEVIATION (ownership, changelog, and ADR 0068):** These three keyboard changes are
> user-visible and normally receive an `[Unreleased]` changelog entry, but `CHANGELOG.md` is
> outside this lane's absolute ownership while sibling lanes run concurrently; the orchestrator
> must add the round-level entry during serial integration. No `PLAN.md`, bundle-budget constant,
> sibling-owned file, generated artifact, or ADR 0068 deliberately large-file boundary was edited,
> and none of the three owned components was split merely because of size.

> **DEVIATION (keyboard accessibility verification scope):** The permitted final Vitest matrix
> passed 4 files / 52 tests: Curves 6, Layers 33, History 12, and the QR1 History hook-firing pin 1.
> `npm run lint` completed with 0 warnings and 0 errors, `npm run typecheck` passed, and
> `npm run docs:check` passed over 105 Markdown files. No full Vitest suite, Playwright suite,
> build, dev server, hosted/live check, billed provider run, or bundle-budget edit was performed.
## IMP62 trust-dial honesty DEVIATION records — imp62-trust-dial-honesty (2026-09-01)

> **DEVIATION (saved-policy honesty, aggregate fail-closed guard):** The settings surface receives
> only ADR 0014's content-free policy counts, not the tightened class list. It therefore cannot
> truthfully decide that any individual session grant will defer review. When any saved class is
> tightened, or the saved policy is unreadable, settings now passes a host-resolved guard to the
> trust dial. The dial explains the conflict, disables every grant gesture, cancels an armed
> confirmation, and revokes live session grants. Existing operation-policy evaluation remains the
> leading execution gate; this presentation change grants no authority and persists no class data.

> **DEVIATION (saved-policy pin and mutation evidence):** The desired-behavior pins were run before
> the trust-dial and settings implementations changed. The untouched code failed four assertions:
> neither aggregate tightening nor unreadable policy reached the dial, grant buttons remained
> enabled, and an armed confirmation survived tightening. The final focused matrix passes 2 files /
> 17 tests, including live-grant revocation. Two isolated mutants were then proven red: removing the
> dial's disabled-state guard failed the direct gesture pin, and removing settings-to-dial guard
> threading failed both integration pins. Restoration returned `AgentTrustDial.tsx` and
> `AgentRunSettingsDisclosure.tsx` byte-identically to SHA-256
> `a4ee0e5eabcfc7b4e5a5eaa1efdbad340fa2687b5b2f9ee90e83c6b6105fa981` and
> `8d05814f28910e55bc8989c5f0dcf21612a0b30eac6b5ad8fcfb8adad27ac47e` respectively.

> **DEVIATION (saved-policy ownership boundary):** Exact class-by-class resolution would require
> threading the saved operation policy through the sibling-owned run workspace. Absolute lane
> ownership forbids that edit, so this slice deliberately chooses the conservative aggregate guard
> instead of guessing that a grant outranks the saved gate. No panel, canvas, status bar, comparison,
> history-store, provider-turn, ADR 0068 deliberately large file, or source-text reader was changed.

> **DEVIATION (saved-policy verification and changelog ownership):** The focused UI matrix passed
> 2 files / 17 tests. `npm run lint` completed with 0 warnings and 0 errors, `npm run typecheck`
> passed, and `npm run docs:check` passed over 105 Markdown files. No full Vitest suite, Playwright,
> build, dev server, generated-artifact command, hosted/live check, or billed run was started. This
> user-visible honesty fix normally receives an `[Unreleased]` entry, but `CHANGELOG.md` is outside
> absolute lane ownership; the orchestrator should add the round-level entry during serial
> integration. `PLAN.md` and bundle budget constants were not edited.

> **DEVIATION (ADR 0021 dial completion):** The session trust dial now offers all five classes in
> the accepted ADR 0010/0021 library intersection. The three restored rows state the catalog
> boundaries directly: Selection Algebra excludes provider-drawn or provider-named targets, Layer
> Mask Authoring excludes applying or deleting a mask, and Text Creation excludes editing existing
> text. The class copy moved into an enum-keyed UI copy module; the two-click confirmation, scoped
> in-memory expiry, checkpoints, witnesses, and `authorityGranted: false` behavior are unchanged.
> The stale owned allowlist header and failure copy no longer claim that every selection is excluded.

> **DEVIATION (ADR 0021 coverage pin and mutation evidence):** The coverage pin was run before the
> dial implementation changed and observed the exact defect: the library exposed five allowlistable
> classes while only two grant rows rendered. The final focused matrix passes 2 files / 31 tests and
> includes a pure exact-key comparison between the disclosure tuple and the library list, then
> verifies every row's catalog title, boundary copy, and class-specific accessible grant name.
> Removing only the Text Creation copy row produced four buttons instead of five and failed the
> coverage pin; restoration returned `AgentTrustDial.copy.ts` byte-identically to SHA-256
> `0420ae3bf545af6b54a9c3c117bc3f5bf8e694ff096121d9f8f088f3ea7d6e99`.

> **DEVIATION (ADR 0021 adjacent ownership):** The manual and a sibling library docstring still
> contain pre-ADR 0021 two-class or selection-exclusion prose, and ADR 0065 deliberately keeps its
> separate graduation-offer ceiling at two classes. Those files, `PLAN.md`, and `CHANGELOG.md` are
> outside this lane's absolute ownership. This lane did not silently reinterpret graduation as a
> grant or widen any runtime library list; the orchestrator must reconcile the adjacent prose and add
> the round-level changelog entry during serial integration.

> **DEVIATION (ADR 0021 verification):** The permitted focused matrix passed 2 files / 31 tests.
> `npm run lint` completed with 0 warnings and 0 errors, `npm run typecheck` passed, and
> `npm run docs:check` passed over 105 Markdown files. Independent read-only review found no remaining
> material correctness, authority, or accessibility issue after the exact-key and accessible-name
> pins were added. No full Vitest suite, Playwright, build, dev server, generated-artifact command,
> hosted/live check, or billed run was started. Bundle budget constants were not edited.

> **DEVIATION (dead run-end expiry rider):** Repository search found no production caller for the
> `run-ended` expiry reason. Run teardown already replaces the in-memory allowlist when the scoped
> run id disappears or changes, so pretending a separate reason was consumed added vocabulary but
> no evidence. The reason is retired, the remaining closed reasons are exported as a pinned tuple,
> and dependent tests use the live `revoked-all` path. The desired pin first failed because the tuple
> did not exist; re-adding only `run-ended` then failed the exact-vocabulary pin. Restoration returned
> `agentOperationAllowlist.ts` byte-identically to SHA-256
> `2d5a7a533e8e984ad89305e37184cdfc693db1b8243fbb6c4f9713dcb0d731fd`. The focused matrix passes
> 2 files / 27 tests. `npm run lint` completed with 0 warnings and 0 errors, `npm run typecheck`
> passed, and `npm run docs:check` passed over 105 Markdown files. No broader suite was run.

> **DEVIATION (blocked durable review-timing record):** No owned-only implementation can truthfully
> distinguish individual review from milestone deferral. The event-time fact exists only as the run
> workspace's composed `deferredToMilestone` result after the saved operation-policy guard, session
> allowlist timing, and approved-plan timing have all resolved. `agentRunProtocol.ts` only parses the
> journal; `agentOperationAllowlist.ts` sees one of the two deferral sources; and static authority
> profile metadata is not per-mutation audit state. A settle-time allowlist note would therefore
> misreport approved plans and grants changed after a mutation.

> **DEVIATION (why the owned protocol subset was not landed):** Adding `executed-deferred` only to
> the owned protocol would create dormant vocabulary with no production writer. The current receipt
> parser would reject it and return no receipt, while checkpoint accounting, replay, comparison,
> insights, delegation, continuation, provider teaching, and the generated hosted provider bundle
> would each reject, omit, or misclassify it. Landing that subset would make the requested audit
> distinction look complete while risking lost run history. The unused settle-time allowlist receipt
> helper also remains untouched until the atomic replacement lands, so this lane does not strand a
> partially migrated contract.

> **DEVIATION (required atomic ownership expansion):** Completion requires a coordinated writer and
> reader change in `AgentRunWorkspace.tsx`, `agentRunReceipt.ts`,
> `project/jobs/interactiveRunCheckpoint.ts`, `agentRunReplay.ts`, `agentRunComparison.ts`,
> `agentRunInsights.ts`, `agentDelegationTrackRecord.ts`, `agentRunContinuation.ts`,
> `agentProviderTurn.ts`, and the generated hosted provider bundle, plus the owned protocol and
> allowlist cleanup. Those paths include files explicitly excluded by this lane and a generated
> artifact command prohibited by its suite discipline. The integration owner must expand ownership
> and serialize against sibling lanes, or assign a dedicated atomic follow-up; this lane makes no
> completion claim for defect 3.

> **DEVIATION (final scoped verification):** The final explicit Vitest matrix passed 5 files / 85
> tests: trust dial, settings disclosure, allowlist, trust policy, and the unchanged protocol
> baseline. `npm run lint` completed with 0 warnings and 0 errors, `npm run typecheck` passed, and
> `npm run docs:check` passed over 105 Markdown files. No full suite, Playwright, build, dev server,
> generated-artifact command, hosted/live check, or billed provider run was started. `PLAN.md` and
> bundle budget constants were not edited.
## IMP62 Wave 4b status-bar + inline-text truth DEVIATION records — imp62-statusbar-text-truth (2026-09-01)

> **DEVIATION (status-bar target truth):** Quick Mask paint is document-wide and deliberately
> bypasses `getDrawableTarget`, so its status metadata takes precedence over both a selected layer
> mask and the no-active-layer case. `StatusBar` now subscribes to the live `quickMaskActive` store
> field and renders `Target: Quick Mask`; the accessible label and tooltip state that the selection
> mask is being edited. The ordinary Pixels, Mask, and Mask off branches are unchanged when Quick
> Mask is inactive.

> **DEVIATION (status-bar pins and mutation evidence):** Desired-behavior pins were added and run
> before production edits. The focused two-file run failed the new metadata and rendered-store cases
> while 27 neighboring assertions passed. After implementation, disabling the Quick Mask precedence
> branch made both new cases red, and forcing the render-site call to pass `false` independently made
> the UI case red while its three neighbors passed. Restoration returned `statusBar.ts` and
> `StatusBar.tsx` byte-identically to SHA-256
> `55891ef84806349b00b201db0617195428d96ada21cc703ab371d1855fffc3d7` and
> `71c4f2be216a89ce7b6b90270a186cec1f29b5e9d3c34bf3e442ff4e2bc6f393`; the final focused run
> passed 2 files / 29 tests.

> **DEVIATION (status-bar verification):** The isolated status-bar commit passed its owned focused
> matrix (2 files / 29 tests), `npm run lint` with 0 warnings and 0 errors,
> `npm run typecheck`, and `npm run docs:check` over 105 Markdown files. No full Vitest suite,
> Playwright suite, build, dev server, billed/live provider run, or bundle-budget edit was started.

> **DEVIATION (inline-text implementation, compositor-only visibility):** The shipped layer model is
> not toggled through `setLayerVisibility`, because that action is an undoable operator command and
> would add false Hide/Show history around a text edit. `documentForInlineTextEdit`
> (`CanvasView.tsx:408`) instead derives a frame-only document whose matching live-text layer has
> `visible: false`, while retaining the canonical document, revision, resources, and every unrelated
> layer by reference. The projection is applied after any existing blend/look/solo preview and before
> both normal and comparison compositing. Dropping the projection on cancel or commit therefore
> reveals the committed raster without a document mutation; abandoning the component through an
> unmount or render failure cannot strand the canonical layer as hidden.

> **DEVIATION (inline-text lifecycle and document-switch fence):** Beginning an edit binds the
> transient target to the exact current document id and layer id, then dirties the compositor. The
> existing `setInlineTextEdit` facade now clears that target and dirties the compositor whenever the
> edit resolves to `null`, covering commit, cancel, layer removal/locking, and every existing caller
> without a second cleanup API. The validity effect also closes the editor when the document id
> changes, even if a replacement document reuses the same layer id. A stale target is independently a
> referential no-op against the replacement document, so the switch is fail-safe before the effect
> runs as well as after it runs.

> **DEVIATION (inline-text pins and mutation evidence):** Desired-behavior pins landed before the
> `CanvasView` edit. The new pure projection and class-C lifecycle files initially failed 5 of 7
> tests: all four projection cases lacked an implementation and the source pin lacked lifecycle
> wiring. Six independent mutants were then proven red: retaining `visible: true` failed 2 of 4
> projection cases; dropping the document-id guard failed 1 of 4; removing transient-target clearing,
> bypassing the compositor projection, and removing document-switch invalidation each failed 1 of 3
> lifecycle cases. An independent review then found that a fresh projection per viewport redraw would
> defeat `Compositor.cachedLayers`; a new identity pin failed 1 of 5 before the cache edit, and
> bypassing the implemented cache made the same pin fail 1 of 5. Restoration returned
> `CanvasView.tsx` byte-identically to SHA-256
> `60670c53b821eeebc2295677891aa06fcaa4f9ce3c38c1caa54601a12b2e4a40`; the two pin files are
> `9b63c558eccdfe4481ea5b3950d1f0162c6b27e75947a3bdee98e08e78bcb3fd` and
> `6da7e5d0aca7a213375059ae47e4995ed8019eed40aacb6159b8bf19ba03651f`.

> **DEVIATION (inline-text projection cache):** The final helper memoizes by immutable source-document
> identity and target layer id in a `WeakMap`. Repeated viewport-only redraws therefore reuse the
> identical projected document and layer array, preserving the compositor's whole-frame cache, while
> any immutable document or preview successor receives a separate entry. The document-id guard runs
> before lookup, and invalid targets are not cached. Follow-up adversarial review found no blocker or
> retention/staleness defect under the document model's existing immutability contract.

> **DEVIATION (ADR 0068 empirical readers):** Before editing `CanvasView.tsx`, every candidate ran
> separately with the source at mode `000`, restored immediately to `0644`. All 20 actual readers
> failed closed with `EACCES`: the three direct importers (`agentRasterTransform.gateway.test.ts`,
> `librarySnapshotIdentity.test.ts`, `placeDocumentCompositeCopy.test.ts`); eight direct source
> scanners (`documentByteAdmissionWiring.test.ts`, `inlineTextEditorBoundary.test.ts`,
> `notificationCenterMount.test.ts`, `optionalSurfaceLoader.test.ts`,
> `pixelProvenanceBoundary.test.ts`, `recoverySessionDismissal.test.ts`,
> `spatialContentAwareFill.test.ts`, `segmentationLazyBoundary.test.ts`); and nine recursive readers
> (`check-ui-contract.test.ts`, `gemini-model-literal.test.ts`, `toolRegistry.contract.test.ts`,
> `localSegmentationAcceptedStore.test.ts`, `providerRecipientCopy.test.ts`,
> `agentRunHistoryEntryParity.test.ts`, `agentRunRollback.test.ts`,
> `agentProjectFanOutBoundary.test.ts`, `agentEditCritic.test.ts`). Six controls stayed green. The new
> `inlineTextVisibility.test.ts` was then independently confirmed as reader 21 with `EACCES` before
> production code changed. No region moved or was extracted. An ordered hook scan changed only from
> 287 to 288 calls: one adjacent `useRef<InlineTextVisibilityTarget | null>` was inserted after the
> existing inline-edit ref; no existing hook changed order.

> **DEVIATION (inline-text verification):** The final allowed file-scoped matrix passed 34 files /
> 342 tests, including the 21 proven `CanvasView.tsx` readers, all six non-reader controls, both
> status-bar pins, the inline editor surface and lifecycle pins, document-transition coverage, and
> Quick Mask store/overlay coverage. `npm run lint` passed with 0 warnings and 0 errors,
> `npm run typecheck` passed, and `npm run docs:check` passed all checks over 105 Markdown files. Per
> lane discipline, no full Vitest suite, Playwright suite, build, dev server, billed/live provider
> run, or generated-artifact command was started.

> **DEVIATION (owned surface, changelog, and bundle):** This lane changed only its absolute-owned
> status-bar, canvas, pin, and deviation-record files; `PLAN.md` was not edited. The two behavior
> fixes are user-visible and need an orchestrator-owned `[Unreleased]` changelog entry when the
> sibling lanes are integrated; `CHANGELOG.md` was outside this lane's absolute ownership. No bundle
> budget constant was edited. Because the lane's suite discipline excludes `npm run build`, bundle
> output and any overage remain an integration-gate responsibility and are not claimed green here.
