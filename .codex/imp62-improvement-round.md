# IMP62 — the improvement round, drawn from the re-screened sweep

Status: ⬜ drafted 2026-09-01, awaiting owner go. Wave-structured; each wave independently
shippable, stop after any wave with full value banked.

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
