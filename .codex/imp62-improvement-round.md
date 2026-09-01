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
