# AX22 — Numeric verification: discharge the verify fence with a measurement, and grade every step

**Written 2026-08-27 by the planning session (Claude), for implementation by Codex.**

Agent Run already measures its own work. After every committed mutation it captures a whole-image
numeric inspection before and after, computes a checkpoint-diff raster with a changed-pixel count and
a maximum per-channel delta, and — when the model authored an expectation — grades the result against
a closed basis-point vocabulary and hands the operator a verdict. All of that is local, free, and
already shipping. And then, when the model proposes its next edit, the harness refuses it and demands
a *picture*, because the only thing the inspect → act → verify fence has ever accepted as evidence is
a successful visual observation.

That refusal costs a whole turn, a fresh raster capture, and — outside Plan Mode — a human consent
click that puts image bytes on the wire. The fence exists so a mutation is never made blind. It does
not exist to force an image through the wire. Where the harness has *already* measured the edit
against a prediction the model itself committed to, and measured it well enough to say the prediction
held, the fence is being paid in pixels for evidence it already has in numbers.

The second half of this lane is the north star's own §2 row 1: **grading fires only on asserted
steps.** `AgentRunWorkspace.tsx:4754` reads `if (expectationForEvaluation && committedDocument)`, and
`expectationForEvaluation` is null whenever the model shipped no `expectation`. An unasserted mutation
is therefore never graded at all — not even to notice it changed nothing. The delta is expectation
*authoring*. It is also the subtler half, because an expectation the model did not write cannot be
used to judge what the model meant. It can only be used to measure what the edit did. This lane says
which of those two it claims, in code and in copy, and never blurs them.

## Binding lane rules (these override anything below them)

1. **READ FIRST**, in this order: `AGENTS.md`; `.codex/north-star-agent-experience.md` §2, §3, §5,
   §7 **in full**; `.codex/imp61b-plan-observation-budget.md` (including the falsification blockquote
   at its head) and `PLAN.md:10007-10026`; `.codex/ax3-bundle-runway.md` §3.5 (the per-lane byte
   contract); `docs/adr/0020-agent-mutation-economics.md`, `0009-legible-agent-runs.md`,
   `0026-repair-attempts-refund-on-proven-revert.md`, `0031-model-facing-outcome-and-policy-feedback.md`;
   `docs/agents/spec-authoring.md`. Where this spec and `AGENTS.md` disagree, `AGENTS.md` wins, you
   stop, and you say so in your report.
2. **Do NOT edit `PLAN.md`.** The orchestrator writes every `PLAN.md` entry. Hand back the paragraph
   you would have written, in the `## Agent-experience AX22 — <title> (<date>) <emoji>` heading form.
3. **Do not touch any file outside §4.** In particular **you do not own `AgentRunWorkspace.tsx` or
   anything under `src/ui/automation/runWorkspace/`.** North star §5 marks **AX23** as Round 5's
   single workspace lane. This lane ships a substrate and a *specified handoff*; taking the workspace
   is the one way to make this round serial.
4. **Rebase.** AX0 (`.codex/imp61d-workspace-decomposition-scanner-first.md`) and AX2
   (`.codex/ax2-region-seam.md`) merge in Round 0, before this lane starts. Rebase onto post-AX2
   `main`. Every `AgentRunWorkspace.tsx` line number below **will have moved** — re-derive by `grep`,
   never by line number.
5. **Spec-then-falsify.** Every `file:line` below was read against the working tree at `main` @
   `102fb644` on 2026-08-27 and is still a hypothesis. When one dies on contact, record it *in this
   file* as a dated blockquote — `> **DEVIATION (implementation, 2026-08-27): …**` — with the true
   `file:line` and what you built instead. Do not silently build the specced design anyway; do not
   silently substitute your own.
6. **Never weaken a fail-closed test to make it pass.** This lane's entire subject is a fail-closed
   evidence gate. Every guard must end this lane stricter or identical.
7. **Never delete an `eslint-disable` comment.**
8. **Add no provider tool declaration.** `MAX_AGENT_PROVIDER_TOOL_DECLARATIONS_V1 = 20`
   (`agentProviderTurn.ts:502`); 18 in use; headroom 2; **Frontier M6 owns the raise**. This lane
   needs none — it adds one *instruction sentence*, which is not a declaration. If you conclude
   otherwise, STOP and escalate (§2).
9. **Do not widen `AGENT_OUTCOME_METRICS`.** `agentOutcomeAssertion.ts:90-93` excludes histogram
   bins, clip shares, and chroma percentiles *on purpose*. That exclusion is an ADR amendment, not a
   lane. It is named out of scope at §5.1 and you may not touch it.
10. **Do not change any budget number.** Not `MAX_AGENT_VISUAL_OBSERVATIONS`, not
    `AGENT_RUN_DEFAULT_BUDGET_V1`, not `deriveAgentRunPlanBudgetV1`. §1D explains why, and IMP61B is
    the cautionary record. The observation counter is untouched by this lane.

---

## 1. Evidence

### 1A — The fence, exactly as it is written

`src/ui/automation/AgentRunWorkspace.tsx:2350-2364`, verbatim:

```tsx
      // A receipt-confirmed edit is not evidence that its visual result is
      // suitable for another edit. A provider can still repeat a proposal, so
      // enforce the inspect → act → verify checkpoint at the local authority
      // boundary before the next mutation reaches an executor.
      if (
        proposalConsumesMutationV1(proposal) &&
        !agentJournalHasPostMutationVisualEvidenceV1(
          combinedRawJournal(
            cumulativeRawJournalRef.current,
            journalRef.current,
          ),
        )
      ) {
        return requireVisualReview(proposal.tool);
      }
```

> The orchestrator brief cited "~:2196-2233" for this. **Falsified.** `:2197-2276` is the
> *definition* of `requireVisualReview`; the fence itself is `:2354-2364`. Two sibling guards using
> the same predicate sit above it at `:2308` (finish) and `:2329` (capability-gap).

**What counts as evidence today**, `agentJournalHasPostMutationVisualEvidenceV1` at
`agentRunProtocol.ts:949-960` — a linear scan whose whole body is two index assignments and a
comparison:

```ts
    if (entry.sideEffect === 'mutation' && entry.outcome !== 'skipped') lastMutation = index;
    if (entry.sideEffect === 'visual-observation' && entry.outcome === 'ok') lastVisual = index;
  }
  return lastMutation < 0 || lastVisual > lastMutation;
```

One thing and one thing only: a journal row with `sideEffect === 'visual-observation'` and
`outcome === 'ok'`, positioned after the last non-skipped mutation row. Pinned four ways at
`agentRunProtocol.test.ts:331-334` and again at `:168` inside the poisoned-prototype test. The
predicate has five callers in the workspace (`:2308`, `:2329`, `:2357`, `:3251`, `:4146`, plus a
non-fence read at `:5126`) and one in `agentLocalPlanner.ts:1022`.

**What the fence costs.** `requireVisualReview` (`:2197-2276`) calls `prepareExactPreview()`
(`:1987`), which at `:2102-2107` sets `previewPendingRef.current = true`, `setConsented(autoConsented)`
where `autoConsented = !localOnly && planPreviewConsentIsLive()`, and increments the observation
counter. It then returns `'pause'` — the run stops and waits. So outside an ADR 0023 plan-scoped
grant, **every verify is a human consent click plus a raster on the wire**, on a turn whose only
product is that raster.

### 1B — The numbers the harness already has and throws away

The result-review path computes a checkpoint-diff *image* at `AgentRunWorkspace.tsx:4703-4712`
(`actions.checkpointDiffImage({ … mode: 'diff' })`), whose result type
(`agentCheckpointDiffImage.ts:59-72`) carries `totalPixelCount`, `changedPixelCount`,
`changedPixelCoverageBp` (0..10,000), and `maxChannelDelta` (0..255, alpha included) beside the
rasters — and the workspace consumes **only** `heatmapPngDataUrl`, `width`, `height` (`:4717-4721`). The three
numeric fields are discarded on every mutation. This is the single most useful finding in the lane:
the collateral-damage evidence AX22 needs is already computed, already bounded, already free, and
already thrown away. Its baseline capture is at `:4544-4566` (`mode: 'capture'`, guarded on
`proposalConsumesMutationV1`), described in its own comment as "display-only — it can never gate,
authorize, or fail the mutation itself."

**That comment is a constraint AX22 must confront head-on, not step around** (§2, §3.3).

The *other* diff — `actions.checkpointDiff` at `:3505-3515` — is the provider-wire receipt, captured
at `:3605-3614` and gated on `observation.preview?.sha256`. It is one-use:
`agentCheckpointDiff.ts:239-243` deletes the capability on consumption
(`#consumeCapabilityBaseline`), and `docs/AUTOMATION.md:766` records the consequence in product
terms: *"Expectations that reference only diff metrics read **Not verifiable** on the immediate
result card, because result review deliberately does not consume the one-use checkpoint-diff
capability that feeds the provider wire."* Confirmed in code: `:2722` clears
`checkpointDiffResultsRef.current` immediately after a mutation commits, so the
`checkpointDiffResultsRef.current[0]?.result ?? null` passed to the evaluator at `:4776` is `null` on
the result path. **AX22 must not take that capability**, and must not source its diff numbers from
it (§3.3).

### 1C — Grading fires only on asserted steps

`AgentRunWorkspace.tsx:4511-4516`:

```tsx
        const expectationForEvaluation =
          !proposalWasSwapped &&
          responseExpectation?.ok === true &&
          proposalConsumesMutationV1(approvedProposal)
            ? responseExpectation.expectation
            : null;
```

and `:4754`, `if (expectationForEvaluation && committedDocument) {`. Confirmed: **an unasserted
mutation is never graded**, and `outcomeFeedbackForNextTurnRef` at `:4818-4820` therefore stays
empty, so the model is told nothing about what its unasserted edit did. The north star's cited range
`:4749-4779` is right to a line: the ADR 0009 comment opens at `:4748` and the block closes at
`:4779`.

The evaluator's vocabulary is `AGENT_OUTCOME_METRICS` (`agentOutcomeAssertion.ts:71-100`): 13
inspection scalars, 3 base diff scalars, and ADR 0031's five additions (three zone means, two
white-balance ratios, `diff-mean-delta-e`). The exclusion note at `:90-93` is verbatim: *"Histogram
bins, clip shares, and chroma percentiles stay out on purpose: they are diagnosis surfaces, not
outcome targets."* Verdict precedence, `:399-421`: any unmeasurable assertion ⇒ `'unverifiable'`;
else any failure ⇒ `'fail'`; else `'pass'`.

### 1D — The observation budget is NOT the constraint. Do not say that it is.

The brief asked for honest arithmetic. Here it is, and it does **not** support the framing the
program's ideation reached for.

| constant | value | site |
| --- | --- | --- |
| `MAX_AGENT_TURNS` / `MAX_AGENT_MUTATIONS` / `MAX_AGENT_VISUAL_OBSERVATIONS` | 32 / 8 / **24** | `agentRunLimits.ts:17,18,21` |
| `AGENT_RUN_DEFAULT_BUDGET_V1` | `{ maxTurns: 20, maxMutations: 4, maxVisualObservations: 12 }` | `agentRunProtocol.ts:126-130` |
| plan-derived | `maxVisualObservations = min(maxMutations + 1, 9)` | `agentRunPlan.ts:462-473`, `:476` |

- The 24 is a **wire ceiling**, not a grant. `agentRunLimits.ts:19-20` says so: *"Visual observations
  are provider-cost capacity, not document authority. Their ceiling intentionally does not track the
  mutation ceiling (ADR 0025)."*
- **An 8-mutation run is not reachable under the default grant at all** — the default grants 4.
  Against 4 mutations the default grants 12 observations; four post-mutation verifies plus the
  pre-approval preview is 5. Roughly 7 spare. The budget is not binding.
- Under a plan-derived budget with M = 8 the grant is exactly 9, the operator's pre-approval preview
  spends one, and eight verifies spend the rest: **zero spare**. That is IMP61B's arithmetic — and
  **IMP61B proved that fixing it buys nothing.** `PLAN.md:10009-10014`: `agentRunProtocol.ts:959-966`
  gross-counts mutation rows, so a failed mutation *and its proven revert* count `M + 1` against a
  grant of `M`, and `parseAgentTurnRequestV1` returns `null`, killing the run before provider
  dispatch. That lane built the budget change, proved the pin bound in both directions, and **backed
  it out.**

**Therefore AX22 claims no budget relief and changes no budget number.** What it relieves is a
*turn*, a *consent gesture*, and a *pixel payload* — the friction the operator actually feels. Say
exactly that in the report, and if your implementation finds itself editing a budget constant, stop:
you have drifted into IMP61B's grave.

AX19's warning applies to the constants regardless: the budget modules are re-exported to a large
importer set (`agentRunProtocol.ts` re-exports every `agentRunLimits.ts` constant — see that file's
header at `:11-15`), so a "small" edit there is never small.

### 1E — The written position this lane must argue with, not around

`agentOutcomeAssertion.ts:22-27`, invariant 2, verbatim:

> **Zero authority.** A verdict is a legibility artifact for the Agent Run UI. It can never approve,
> keep, undo, or revert a change, and it never consumes or grants budget by itself. Consent, budget,
> witness, and checkpoint enforcement live entirely in the existing execution layers; **nothing in
> this module is accepted by them as an authority token.**

Repeated for the persisted form at `agentOutcomeRecord.ts:24-26`. And `agentCheckpointDiffImage`'s
capture site carries its own: "display-only — it can never gate, authorize, or fail the mutation
itself" (`AgentRunWorkspace.tsx:4542-4543`).

**A design in which the evaluation's verdict is read by the fence violates that sentence.** There is
no reading of "accepted as an authority token" under which "this verdict is what lets the next
mutation execute" is not one. This is the lane's central authority question and §2 does not pretend
otherwise.

ADR 0020 is the other side of it. `0020:103` lists, among the conditions for revisiting the mutation
economics, that a proposal must "retain post-mutation visual evidence"; `:113` names
"post-mutation visual-evidence requirement" as protocol-pinned; `:57-59` calls the guarantee "the
after-every-mutation review guarantee". Changing what discharges it is movement on a written safety
guarantee.

### 1F — Bundle

Per AX3 §3.5 rule 3: everything this lane emits is reached only after the Agent Run workspace is open
and is internal to the run loop, so it belongs in **`agent-lazy/`**, not in one of AX3's four
reserved family roots and never in `assets/`. Two small pure modules of bounded integer arithmetic
should measure well under AX3's ~0.65 kB per-lane share; **> 2 kB stops and escalates.**

---

## 2. Authority

**This lane needs an ADR for its first half, and the north star's §4 table does not contain a number
for it. STOP AND ESCALATE before writing an ADR file.**

§4 assigns 0058-0065 to eight named questions — the Assignment, cost disclosure, per-document review,
segment consent, pre-authorized repair, region briefs, goal composition, trust graduation. **None of
them is "what discharges the post-mutation evidence fence."** `0047-0053` are RESERVED for Frontier
M2-M7. Highest in use is 0057. The natural next number is 0066, but the north star says AX takes
"0058 upward" and stops its table at 0065; **minting 0066 unilaterally is exactly the double-booking
the north star §4 forbids.** Ask the orchestrator for a number, restate the assignment in the ADR's
`## Status` section (precedent `0056:5-7`, `0057:5-9`), and use the IMP61-era template.

**Does accepting numeric-only evidence weaken any consent?** Argued honestly, in both directions:

**It does not weaken operator consent, and here is why.** The fence at `:2354` gates *the next
mutation reaching an executor*. It is not the operator's approval gate — that is
`awaitProposalReview`, which still runs for every proposal under the default posture, and it is not
the operator's Keep/Undo gate — that is the result-review card, which still renders. **AX22 removes
no human decision point.** What it removes is a *provider round trip whose only product is a
preview*. And that round trip's consent is a consent *to transmit image bytes*: declining it today
does not protect the document, it stops the run. Replacing it with a local measurement is a strict
**reduction** in what crosses the wire, in the same direction ADR 0031 already moved (harness-computed
numeric feedback replacing narration).

**It does move authority, and pretending otherwise would be the dishonest version.** Three specific
movements the ADR must decide, numbered:

1. **That a numeric verification record may discharge the inspect → act → verify fence**, amending
   ADR 0020's "retain post-mutation visual evidence" clause (`0020:99-107`) by naming the exact,
   closed conditions under which numbers substitute for pixels — and stating that where any condition
   is unmet the fence falls through to the visual path unchanged, never open.
2. **That the discharge rests on a harness-recorded measurement, not on the evaluation's verdict** —
   and therefore that `agentOutcomeAssertion.ts`'s invariant 2 stands **unamended**: the verdict is
   still not an authority token; a bound, harness-written verification record is a new local fact of
   the same kind as a visual-observation journal row. If the ADR cannot hold that line honestly, it
   must instead amend invariant 2 in writing, in the module header, and say so. **Pick one and write
   it down. Do not leave it ambiguous.**
3. **That a harness-authored expectation may never discharge the fence, drive a repair, or be
   presented to the operator as the model's prediction.** This is the half of the lane that does not
   need an ADR (below) but does need the boundary written into the one that governs the other half.

**The second half of this lane is in charter and needs no ADR.** A harness-authored default
expectation that (a) is computed from local receipts, (b) is never a `repairTargetKey`, (c) never
discharges the fence, and (d) is labeled in every surface as measuring the *edit's effect* rather
than the model's intent, moves no authority in any direction: it grants nothing, gates nothing, and
transmits nothing new that ADR 0031's closed numeric channel does not already carry. It is legibility
work under ADR 0009. Land it whether or not the ADR for half one is granted — see §3.6.

---

## 3. The decision

### 3.1 What this lane is, structurally: a substrate plus a specified handoff

North star §5 marks **AX23** as Round 5's single `AgentRunWorkspace.tsx` owner. The four wiring hunks
this feature needs are all in that file. **AX22 therefore lands the whole substrate — pure modules,
their tests, the protocol-side predicate composition, the provider instruction, the docs — plus a
byte-exact handoff patch specification for AX23, and proves the substrate is inert until wired.**

That is not a consolation prize; it is the honest decomposition — the measurement logic, its
fail-closed conditions, and its mutation proofs are essentially all of the risk, and the wiring is
four expressions. If the orchestrator would rather AX22 own the workspace, that is a round-scheduling
decision made **before** the lane starts, not one this lane may take. Say so in the report either way.

### 3.2 The numeric verification record (new pure module)

`src/lib/automation/agent/agentNumericVerification.ts`. Pure, dependency-light, no DOM, no I/O, no
pixels — the same discipline as `agentOutcomeAssertion.ts`. It exports a frozen
`AgentNumericVerificationV1` record carrying `version: 'agent-numeric-verification-v1'`; a
`verdict` of `'verified' | 'near-band' | 'unverifiable'`; `authored: 'model' | 'harness'` (who wrote
the expectation it rests on — only `'model'` can ever verify); the binding triple `turn`,
`actionId`, `revisionAfter`; and a closed enum `reasonCode` (never prose) for any non-`'verified'`
verdict.

`buildAgentNumericVerificationV1(input)` returns `'verified'` **only** when every one of these holds;
any failure yields `'near-band'` or `'unverifiable'` with a closed `reasonCode`:

1. **Model-authored.** The expectation came from `responseExpectation.ok === true` on a non-swapped
   proposal — `authored: 'model'`. A harness default is *always* `'unverifiable'` for fence purposes
   (`reasonCode: 'harness-authored'`), even when its assertions pass.
2. **Fully measured.** `evaluation.verdict === 'pass'` and **no** `perAssertion` entry has
   `unverifiable === true`. (Redundant with the evaluator's precedence at `:416-419`; assert it
   anyway — a defence that depends on another module's precedence is not a defence.)
3. **Not marginal.** The aggregate distance is outside a near-band margin of the assertion
   boundaries. *Suggested:* reuse `agentOutcomeDistanceBpV1` (already imported by the workspace at
   `:4806`) and require it to be at or below a named constant — `AGENT_NUMERIC_VERIFICATION_NEAR_BAND_BP`,
   *suggested* 250 bp (2.5% of full scale). A `pass` inside the margin returns `'near-band'` and the
   fence falls through to the visual path. **Pick the number, pin it in a test, and justify it in the
   ADR** — do not leave it as a magic literal.
4. **Collateral guard.** The discarded `checkpointDiffImage` numbers of §1B are supplied and sane:
   `changedPixelCoverageBp >= 1` (the edit did *something*; a zero-coverage "pass" is a no-op wearing
   a verdict) and `maxChannelDelta <= AGENT_NUMERIC_VERIFICATION_MAX_CHANNEL_DELTA` (*suggested* 250
   of 255 — a saturated per-channel delta means somewhere in the frame a pixel was destroyed, and a
   whole-image scalar expectation cannot see that). Numbers absent ⇒ `'unverifiable'`.
   **This is the honest core of the design**: a whole-image scalar assertion proves the *intended*
   axis moved; it proves nothing about the rest of the frame. The collateral guard is the part that
   makes "numbers instead of pixels" defensible, and it must be a hard condition, not advisory.
5. **Non-destructive class.** The operation class is allowlistable —
   `isAllowlistableOperationClassV1` (`agentOperationAllowlist.ts:89`), the same closed
   non-destructive vocabulary the repair driver uses at `AgentRunWorkspace.tsx:4823`. Destructive
   pixel work, exports, and cross-document copies **always** take the visual path.
6. **Bound.** `turn`, `actionId`, and `revisionAfter` all identify the exact latest non-skipped
   mutation row.

And the fence-side predicate, also in this module —
`agentNumericVerificationDischargesFenceV1(record: AgentNumericVerificationV1 | null, journal: readonly AgentJournalEntryV1[]): boolean`
— returning `true` only for `record.verdict === 'verified'` **and** `record.authored === 'model'`
**and** the record's `turn`/`actionId`/`revisionAfter` matching the journal's last non-skipped
mutation row. A stale record from an earlier mutation can never discharge a later one. Empty journal,
null record, or any mismatch ⇒ `false`.

**Deliberately NOT done:** the record is never serialized, never persisted, never sent. It carries no
version negotiation, no durable schema, and no place in `AgentRunReceiptV1` or
`interactiveRunCheckpoint.ts`. It is a live-run local fact, exactly like `checkpointDiffResultsRef`.

### 3.3 What the design deliberately does NOT do, and why each

- **It does not touch `agentJournalHasPostMutationVisualEvidenceV1`.** The obvious design — widen the
  predicate, or add a `numeric-verified` journal summary code — is wrong. `JOURNAL_SUMMARY_CODES`
  (`agentRunProtocol.ts:287`) is mirrored by hand in at least five other modules
  (`agentRunReplay.ts:97`, `agentRunInsights.ts:214`, `agentRunComparison.ts:121`,
  `agentRunReceipt.ts:124`, `agentRunContinuation.ts:16`) and by the durable
  `interactiveRunCheckpoint.ts:165`. Adding a code is a seven-file wire-and-storage change for a fact
  that never needs to leave the tab. The fence becomes a **conjunction at the call site** instead:
  `!visualEvidence && !numericDischarge`. The existing predicate, its four pins at
  `agentRunProtocol.test.ts:331-334`, and the wire vocabulary all stay byte-identical.
- **It does not consume the one-use checkpoint-diff capability.** §1B: `docs/AUTOMATION.md:766`
  records that the result path deliberately does not take it, and `:2722` has already cleared the
  ref. The collateral numbers come from `checkpointDiffImage`'s *own* capture (`:4544-4566`), which
  the result path already takes and already pays for.
- **It does not make the diff numbers "gating" in the sense that comment at `:4542-4543` forbids.**
  That comment says the visual checkpoint baseline "can never gate, authorize, or fail the mutation
  itself" — and it still cannot: a missing or failed capture yields `'unverifiable'`, which takes the
  *visual* path, which is today's behaviour. Nothing about the mutation's own execution, checkpoint,
  or witness changes. **State this distinction in the ADR; do not assume a reader will find it.**
- **It does not widen `AGENT_OUTCOME_METRICS`** (rule 9).
- **It does not touch a budget number** (rule 10, §1D).

### 3.4 Half two — a harness-authored default expectation

`src/lib/automation/agent/agentDefaultExpectation.ts`, exporting
`defaultAgentOutcomeExpectationV1(proposal: AgentProposalV1): AgentOutcomeExpectationV1 | null`,
which returns a bounded expectation **only for step classes that can honestly carry one**, and `null`
otherwise. *Suggested* start, deliberately minimal — one assertion, the one claim that is true of
every mutating edit regardless of intent:

```ts
{ version: 'agent-outcome-expectation-v1', scope: 'whole-image',
  assertions: [{ metric: 'diff-changed-pixel-coverage', comparator: 'increase', rangeBp: [1, 10000] }] }
```

*"This edit changed at least one pixel."* That is not a guess about intent; it is the definition of a
mutation having happened. **Return `null` for every non-mutating proposal, for `revert_last_agent_change`
(a revert's coverage claim is about the previous edit, not this one), and for any tool whose effect
can be legitimately zero-coverage** — the implementer must enumerate that set against
`agentToolSurfaceV1`, and where a class is genuinely ambiguous, return `null`. **A default that is
wrong is worse than no default**, because a spurious `fail` on an unasserted step will be read by an
operator as a real miss.

**What this feature claims, said once and enforced everywhere:** a harness-authored expectation
measures **the edit's effect**, never **the model's intent**. Concretely, and each of these is an
acceptance criterion:

- `authored: 'harness'` ⇒ never discharges the fence (§3.2 condition 1).
- Never produces a `repairTargetKey` and never reaches `decideRepair`. Repair converges toward an
  *intent*; there is no intent to converge toward. `AgentRunWorkspace.tsx:4796-4798` already gates
  `repairTargetKey` on `expectationForEvaluation`, so the handoff (§3.5) must keep the harness default
  **out of that variable** and pass it on a separate one.
- Every user-facing string for it is distinct from the model-authored badge copy. "Matched
  expectation" must not appear over an expectation the model never wrote. *Suggested* copy for the
  only failure this default can produce: **"This step changed nothing measurable."** That is a
  statement about the edit. The copy itself is AX23's file (`runWorkspace/copy.ts`), so this lane
  **specifies** it and does not write it.
- *Suggested, and easy to decline:* let a harness-authored evaluation feed `outcomeFeedback` to the
  next turn. It is honest (a measurement, on ADR 0031's existing closed harness-computed channel) and
  useful (the model learns its edit was a no-op). But it is new information flow on turns that
  previously carried none. If you take it, the ADR must name it; if the ADR is declined, **do not
  take it** and say so.

### 3.5 The handoff to AX23 — write it as a reviewable patch specification

Deliver, in your report and as a fenced block in this spec file, the exact hunks AX23 applies. Four
of them, all in `AgentRunWorkspace.tsx` (re-derive locations by `grep`, post-AX0/AX2):

- **H1** — one `useRef<AgentNumericVerificationV1 | null>(null)` beside `checkpointDiffResultsRef`
  (`:1013`), cleared at every point that ref is cleared (`grep -n "checkpointDiffResultsRef.current = Object.freeze(\[\])"`
  finds them; there were **11** on the pre-AX0 tree).
- **H2** — in the grading block (`:4753-4779`), retain `visualDiff`'s `changedPixelCoverageBp` /
  `maxChannelDelta` (today discarded at `:4717-4721`), call `buildAgentNumericVerificationV1`, and
  store the result in H1's ref.
- **H3** — the fence at `:2354-2364` becomes
  `… && !agentNumericVerificationDischargesFenceV1(numericVerificationRef.current, combinedRawJournal(…))`.
  **Only this one call site.** The finish guard (`:2308`) and the capability-gap guard (`:2329`) keep
  the visual requirement: a run that *ends* still owes the operator a picture, and that is not
  negotiable in this lane.
- **H4** — half two: compute `defaultAgentOutcomeExpectationV1(approvedProposal)` when
  `expectationForEvaluation` is null, on a **separate** variable, evaluate it in the same block, and
  route its verdict to display and (optionally, §3.4) `outcomeFeedback` — never to `repairTargetKey`.

Ship also a **fail-closed inertness test** (§6.7) proving that with H1-H4 unapplied, the substrate
changes nothing. That test is what makes it safe for this lane to land ahead of its wiring.

### 3.6 Landing order if the ADR is declined or delayed

Half two (`agentDefaultExpectation.ts` + tests + docs + the H4 handoff) is in charter and lands
unconditionally. Half one (`agentNumericVerification.ts` + tests + the H1-H3 handoff + the provider
instruction sentence) lands **only** with a granted ADR number. If the number is not granted, commit
half two, leave half one unbuilt, and report the block. Do not build half one "ready to enable" — an
unauthorised fence-discharge path sitting in the tree is exactly the shape a later lane wires up
without reading the ADR that was never written.

---

## 4. Scope — file ownership

An implementer lane may create or edit **only** these:

- `src/lib/automation/agent/agentNumericVerification.ts` *(new)*
- `src/lib/automation/agent/agentNumericVerification.test.ts` *(new)*
- `src/lib/automation/agent/agentDefaultExpectation.ts` *(new)*
- `src/lib/automation/agent/agentDefaultExpectation.test.ts` *(new)*
- `src/lib/automation/agent/agentProviderTurn.ts` — **one instruction sentence only**, in the
  `AGENT_PROVIDER_SYSTEM_INSTRUCTIONS` array (`:108-`). No declaration, no schema, no `:502` region.
- `src/lib/automation/agent/agentProviderTurn.test.ts` — the assertion pinning that sentence.
- `docs/AUTOMATION.md` — the verification/expectation paragraphs at `:766-778`.
- `docs/adr/00XX-numeric-verification-evidence.md` *(new; **only** with an orchestrator-granted
  number — §2)*
- `.codex/ax22-numeric-verification.md` — this file, for `> **DEVIATION …**` blockquotes and the
  §3.5 handoff block.

Explicitly **out of bounds**, non-exhaustively: `src/ui/automation/AgentRunWorkspace.tsx` and every
`AgentRunWorkspace.*.test.tsx`; everything under `src/ui/automation/runWorkspace/`;
`agentOutcomeAssertion.ts`, `agentOutcomeRecord.ts`, `agentCheckpointDiff.ts`,
`agentCheckpointDiffImage.ts`, `agentColorDifference.ts`, `agentRunLimits.ts`, `agentRunBudget.ts`,
`agentRunPlan.ts`, `agentRunProtocol.ts`, `agentRunReceipt.ts`, `interactiveRunCheckpoint.ts`;
`PLAN.md`; `AGENTS.md`; `scripts/check-bundle-budget.ts`; `vite.config.ts`; anything under `tests/e2e/`.

> Note on `agentRunProtocol.ts`: §3.3 is the reason it is out of bounds. If you find yourself needing
> to edit it, you have chosen the journal-vocabulary design this spec rejected — stop, re-read §3.3,
> and if you still believe it, record the deviation and escalate before touching it.

---

## 5. Out of scope — with reasons

1. **Widening `AGENT_OUTCOME_METRICS`.** `agentOutcomeAssertion.ts:90-93` excludes histogram bins,
   clip shares, and chroma percentiles with a written rationale. North star §2 classes widening as an
   ADR amendment, not a lane. If the collateral guard of §3.2.4 feels underpowered without a chroma
   percentile — and it may — that is a finding to **report**, not to build.
2. **Any budget change.** §1D. IMP61B is the record of what happens to a lane that claims budget
   relief it cannot demonstrate.
3. **Multi-rect / per-region verification.** North star §2 names `channel-means` rect probing as
   shipped (`agentToolSurface.ts:102-105`) with "multi-rect batching only" remaining. Region-scoped
   verification would make the collateral guard far stronger and is the obvious follow-up; it is also
   a new observation shape and belongs with AX14's region work, not here.
4. **Making the numeric verdict discharge the *finish* or *capability-gap* guards** (`:2308`,
   `:2329`). A terminating run owes the operator a picture. Out of scope by decision, not oversight.
5. **Persisting the verification record** into receipts, history, or the interactive-run checkpoint.
   `agentOutcomeRecord.ts:16-23` explains why an evaluation is a *sibling* of the receipt and not part
   of it; a second durable schema for a live-only fact buys nothing and costs a migration.
6. **Repair driving from a harness-authored expectation.** §3.4. This is the lane's sharpest line and
   it stays uncrossed.
7. **Provider tool declarations.** Rule 8. Headroom is 2 and Frontier M6 owns it.
8. **Any UI copy, badge, or region mount.** AX23 owns `runWorkspace/`; `AgentRunWorkspace.regions.test.ts:41-68`
   pins an exact owner list over 18 marker strings and a module that merely *quotes* one in a comment
   turns it red. **Do not quote a region marker string anywhere in your new files, including comments.**

---

## 6. Acceptance criteria

1. `buildAgentNumericVerificationV1` returns `'verified'` only when all six conditions of §3.2 hold,
   and a closed `reasonCode` otherwise.
   *Check:* `npx vitest run src/lib/automation/agent/agentNumericVerification.test.ts` — one case per
   condition, each flipping exactly one input from a shared `'verified'` fixture.
2. A harness-authored expectation never yields `'verified'`, even when every assertion passes and the
   collateral numbers are ideal.
   *Check:* same suite; a case asserting `authored: 'harness'` ⇒ `verdict !== 'verified'` and
   `reasonCode === 'harness-authored'`.
3. `agentNumericVerificationDischargesFenceV1` is false for a null record, an empty journal, a record
   bound to an earlier mutation, and any `turn`/`actionId`/`revisionAfter` mismatch.
   *Check:* same suite; four negative cases plus one positive.
4. Zero-coverage and saturated-delta edits never verify.
   *Check:* `changedPixelCoverageBp: 0` ⇒ `'unverifiable'`; `maxChannelDelta: 255` ⇒ `'unverifiable'`.
5. `defaultAgentOutcomeExpectationV1` returns a parseable expectation for mutating proposals in the
   honest set and `null` for every non-mutating proposal, for `revert_last_agent_change`, and for
   every class the implementer enumerated as ambiguous.
   *Check:* `npx vitest run src/lib/automation/agent/agentDefaultExpectation.test.ts` — iterate
   `AGENT_TOOL_NAMES` and assert an exhaustive expected map, in the style of
   `agentRunProtocol.test.ts:206-215` ("declares a side effect for every tool"). A new tool must not
   land unclassified.
6. Every expectation the default emits round-trips `parseAgentOutcomeExpectationV1` with `ok === true`
   and is ≤ `MAX_AGENT_OUTCOME_EXPECTATION_BYTES` with ≤ `MAX_AGENT_OUTCOME_ASSERTIONS`.
   *Check:* same suite, asserted over the whole emitted set.
7. **Inertness.** With the §3.5 hunks unapplied, no shipped behaviour changes.
   *Check:* `npx vitest run --no-file-parallelism` matches the 871-file / ~11,158-test / 1-skip
   baseline with **zero** modified expectations in any pre-existing test file; `git diff --stat` shows
   no pre-existing test file edited except `agentProviderTurn.test.ts` (one added assertion).
8. The provider instruction sentence exists, names the discharge condition in the model's own terms,
   and is pinned.
   *Check:* `npx vitest run src/lib/automation/agent/agentProviderTurn.test.ts`; the pin is a
   `toContain` on the new sentence, added beside the existing `:408` `'inspect, act, verify, adapt loop'`
   assertion, which stays.
9. Gate sweep green, in order: `npm run lint` (**0 errors, ≤ 33 warnings — the count must not grow**)
   · `npm run typecheck` · `npm run build` · `npx vitest run --no-file-parallelism` ·
   `npx vite-node scripts/check-bundle-budget.ts` · `npm run docs:check` · `npm run automation:check`
   · `npm run automation:artifacts:check` · `npm run agent:parity:check` · `npm run ui:contract:check`
   · `npm run test:e2e:agent-run`. **Never run `test:e2e:agent-run:live` — it is billed.**
   *Check:* paste each command's final line into the report.
10. Bundle: measure before your first edit and after your last, per AX3 §3.5 rule 1; report all five
    numbers and the delta on each. New bytes land in `agent-lazy/`.
    *Check:* `npm run build && npx vite-node scripts/check-bundle-budget.ts`, twice. **> 2 kB on the
    Agent on-demand axis stops and escalates; you may not raise a fence.**
11. **Agent parity:** this lane adds, removes, and re-keys **no** editor command, so
    `agentCommandParityDecisions.ts` is untouched. *Check:* `npm run agent:parity:check` green and
    `git diff --stat` shows no parity file.

---

## 7. Verification — the mutation script

For each: apply the exact edit, run the exact command, require the exact red, then restore
**byte-identically** and re-run to green. Record the `sha256` of each restored file. A mutation that
does not go red is a finding, not a formality — report it.

- **M1 — the model-authored gate is real.** In `agentNumericVerification.ts`, delete the
  `record.authored === 'model'` conjunct from `agentNumericVerificationDischargesFenceV1`.
  *Expect:* acceptance-criterion-2's case fails, asserting a harness-authored record discharged the
  fence. Restore.
- **M2 — the binding is real.** Delete the `revisionAfter` comparison from the same function.
  *Expect:* the stale-record case in AC3 fails. Then repeat separately for `actionId` and for `turn`;
  **all three must go red independently.** If removing one survives, the other two are covering it —
  that is an equivalent-mutant cluster over layered guards, and you must neutralise all three at once
  to establish which are load-bearing. Record what you find. Restore each byte-identically.
- **M3 — the collateral guard is load-bearing.** Change `changedPixelCoverageBp >= 1` to `>= 0`.
  *Expect:* AC4's zero-coverage case fails. Then separately raise
  `AGENT_NUMERIC_VERIFICATION_MAX_CHANNEL_DELTA` to `255`; *expect* AC4's saturated case fails.
  Restore both.
- **M4 — the near-band margin is pinned in both directions.** Change
  `AGENT_NUMERIC_VERIFICATION_NEAR_BAND_BP` to `0`, then to `10_000`. *Expect:* a red in the
  near-band suite **each time** — a margin pinned only from above is a magic number wearing a test.
  Restore.
- **M5 — the unverifiable-assertion gate is not merely inherited.** Change the "no `perAssertion`
  entry is `unverifiable`" check to always-true. *Expect:* red. If it survives, the evaluator's own
  precedence (`agentOutcomeAssertion.ts:416-419`) is covering it — say so explicitly, and keep the
  redundant check anyway with a comment naming the mutant. **Do not delete a guard because a sibling
  module currently makes it unreachable.**
- **M6 — the destructive-class exclusion is real.** Replace `isAllowlistableOperationClassV1(...)`
  with `true`. *Expect:* red on the destructive-class case. Restore.
- **M7 — the default-expectation classification is exhaustive.** Add a fake entry to the expected map
  in `agentDefaultExpectation.test.ts` for a tool that does not exist. *Expect:* red. Then remove one
  real tool from the map. *Expect:* red. Restore both.
- **M8 — the no-op default actually detects a no-op.** Change the default assertion's `rangeBp` from
  `[1, 10000]` to `[0, 10000]`. *Expect:* the AC5/AC6 case asserting a zero-coverage edit grades
  `fail` now grades `pass` → red. Restore.
- **M9 — inertness is proven, not assumed.** With everything restored, `grep -rn "agentNumericVerification\|agentDefaultExpectation" src/ui/`
  must return **zero** matches. *Expect:* zero. A non-zero result means you wired the workspace and
  left the lane.
- **M10 — the instruction pin binds.** Delete the new sentence from
  `AGENT_PROVIDER_SYSTEM_INSTRUCTIONS`. *Expect:* red in `agentProviderTurn.test.ts`. Restore.

### What this proof does NOT establish

- **It does not prove the feature works.** Nothing here exercises the fence, because the fence lives
  in a file this lane does not own. The substrate is proven; the behaviour is AX23's to prove, with
  an `AgentRunWorkspace` suite case and an `agent-run` e2e leg. **Say this plainly in the report; do
  not let a green substrate suite be read as a working feature.**
- **It does not prove the near-band margin or the max-channel-delta ceiling are the right numbers.**
  M3 and M4 prove they are load-bearing and pinned. Whether 250 bp and 250/255 are correct is a
  judgement this lane cannot measure without a corpus, and it should be named as an open question in
  the ADR with a revisit condition.
- **It does not prove a whole-image scalar expectation is sufficient evidence that an edit was
  good.** It cannot. The collateral guard narrows the failure mode; it does not close it. That
  residual is the honest cost of the trade and belongs in the ADR's Consequences section in exactly
  those words.
- **It does not measure any reduction in observations, consent clicks, or turns.** §1D forbids the
  budget claim; the turn/consent claim is real but unmeasured until AX23 wires it and someone runs a
  real multi-mutation run. **Report the claim as a design intent, never as a result.**

---

## 8. Risks / known failure modes

1. **The verdict-as-authority-token line (§1E) is the one that can sink this lane.** If the
   orchestrator or the owner reads the design as "the outcome verdict now gates execution", the
   right answer is to amend `agentOutcomeAssertion.ts`'s invariant 2 in writing under the ADR — not
   to argue the distinction in a commit message. Surface this in the escalation of §2, before you
   build.
2. **A wrong default expectation is worse than none.** A spurious `fail` on an unasserted step reads
   to an operator as a real miss and will erode trust in the badge that half one depends on. When a
   tool class is ambiguous, return `null`. §3.4.
3. **Equivalent mutants over the binding triple.** M2 is written to catch exactly this: `turn`,
   `actionId`, and `revisionAfter` are correlated in every realistic fixture, so a single-field
   deletion may survive. Neutralise all three before concluding any of them is unprotected.
4. **`agentProviderTurn.ts` is a hot file with a declaration cap two away from full.** Your edit is
   one array element in an instruction list. If your diff touches `:469-513` or the tool schema
   snapshot, you have made a mistake; revert and re-read rule 8.
5. **Round-5 sibling contention.** AX25 (informed repair) works next door in repair/expectation
   territory and AX23 owns the workspace. Rebase before your gate sweep, and if `git` reports a
   conflict in any file outside §4, stop and escalate rather than resolving it.
6. **The `checkpointDiffImage` numbers may not be available as reliably as §1B implies.** Their
   capture at `:4544-4566` is best-effort inside a `try`, and `visualDiff` at `:4703` is gated on
   `committedDocument === useEditorStore.getState().document`. If in practice they are frequently
   absent, most verifications will read `'unverifiable'` and the feature will be inert in the field
   while every test is green. **This is the most likely quiet failure of the whole lane.** It cannot
   be measured from this side of the handoff — state it as an open risk and ask AX23 to instrument it.
7. **Bundle.** Two pure modules should be cheap, but AX3's per-lane share is ~0.65 kB and the Agent
   on-demand headroom is ~19.6 kB for the whole program. Measure; do not assume.

---

## 9. Report

Your closing report must contain, numbered:

1. The corrected `file:line` for every claim in §1 that moved after the AX0/AX2 rebase, and a
   `> **DEVIATION (implementation, 2026-08-27): …**` blockquote **in this file** for every claim that
   died.
2. **The observation arithmetic as you measured it**, stated in the honest form of §1D — including an
   explicit sentence that this lane makes no budget claim and changed no budget constant. If you
   found §1D wrong, say how, and cite `agentRunPlan.ts` / `agentRunProtocol.ts` line by line.
3. Whether an ADR number was granted, its number, and its Status text. If it was not granted: which
   half you landed, and confirmation that half one is **absent from the tree**, not staged.
4. The §3.5 handoff, as a fenced, byte-exact patch specification AX23 can apply, with the
   `grep` expressions that locate each hunk post-rebase (never line numbers).
5. The full mutation table M1-M10: exact edit, exact command, exact red, restored `sha256`. Call out
   any mutant that survived and what you concluded from it — especially M2's cluster and M5.
6. The five bundle numbers before and after, quoted verbatim from the gate's own output, plus the
   per-axis delta and which root your bytes landed in.
7. The gate sweep, one line per command, with the lint warning count and the vitest file/test/skip
   counts against the 871 / ~11,158 / 1 baseline.
8. The list of tool classes for which `defaultAgentOutcomeExpectationV1` returns `null`, each with a
   one-line reason. This is a decision record, not an implementation detail — "the harness cannot
   honestly assert anything here" is a decision that gets written down, never a default.
9. What you deliberately did **not** do, and the open questions you are handing forward — at minimum
   risk 6 (are the collateral numbers actually available at runtime?) and the two magic constants of
   §3.2.3 and §3.2.4.
10. The `## Agent-experience AX22 — <title> (<date>) <emoji>` paragraph for the orchestrator to paste
    into `PLAN.md`, stating plainly that this lane landed a **substrate and a handoff**, not a
    working fence discharge.

---

## Implementation record (2026-08-27, AX22 lane)

Implemented against **ADR 0067** (`docs/adr/0067-numeric-verification-evidence.md`), which the
orchestrator minted and drafted after this lane's §2 escalation; the same amendment released 0063
and 0064 unused. The lane ran **lib-only** under the coordinator's Round-5 byte directive
(6.89 kB Agent on-demand runway, 0.11 kB install-precache headroom, fence repricing pending an
owner decision): the substrate, its tests, the provider instruction sentence, and the docs landed;
no UI mounted, no module imported from a rendered component; H1–H4 below remain unapplied.

> **DEVIATION (implementation, 2026-08-27): every §1 workspace anchor moved after the 13-lane
> merge.** Re-derived by grep at `main` merge state `5e967ffa`: the mutation fence is
> `AgentRunWorkspace.tsx:2394-2404` (comment `:2390-2393`), the finish guard `:2345-2354`, the
> capability-gap guard `:2366-2375`; `expectationForEvaluation` is `:4559-4564`, its gate
> `if (expectationForEvaluation && committedDocument)` `:4802`, the evaluator call `:4821-4826`
> (result-path diff receipt still `null` via `checkpointDiffResultsRef.current[0]?.result ?? null`
> at `:4824`); the diff-image capture is `:4592-4614` ("display-only" comment `:4588-4591`), the
> post-commit diff `:4743-4763`, its display consumption `:4764-4770`; `repairTargetKey`
> `:4844-4847`; `outcomeFeedbackForNextTurnRef` staging `:4866-4868`; the
> `isAllowlistableOperationClassV1(policyOperationClass)` gate `:4869-4871`;
> `checkpointDiffResultsRef` is declared at `:1016` and has **14** empty-freeze clear sites, not 11.
> The predicate `agentJournalHasPostMutationVisualEvidenceV1` is `agentRunProtocol.ts:949`, its
> body's index comparison `:955-957`.

> **DEVIATION (implementation, 2026-08-27): §3.2.3's suggested reuse of `agentOutcomeDistanceBpV1`
> is impossible.** `agentRepairLoop.ts:127-138` returns **0 for every satisfied assertion** (and
> null only for unmeasurable ones), so the aggregate distance of any passing evaluation is always
> 0 and can never express "how close to the boundary the pass was". Built instead:
> `agentOutcomeEvaluationBoundaryMarginBpV1` in `agentNumericVerification.ts` — the distance from
> each passing assertion's governing value to its nearest **violable** bound (low bound of
> `increase`/`decrease` always; `within` low bound only when above 0; `unchanged` low bound never;
> any high bound only when below 10,000), minimized across assertions, null when no bound is
> violable. Pinned in both directions per M4.

> **DEVIATION (implementation, 2026-08-27): §3.4's suggested default-expectation JSON does not
> parse.** It uses `comparator: "increase"` on `diff-changed-pixel-coverage`, and
> `parseAgentOutcomeExpectationV1` rejects any non-`within` comparator on a diff metric with
> `comparator-not-applicable` (`agentOutcomeAssertion.ts:268`, taught to the provider at
> `agentProviderTurn.ts:135`). Built instead: `{ metric: 'diff-changed-pixel-coverage',
> comparator: 'within', rangeBp: [1, 10000] }`, which carries the identical claim.

> **DEVIATION (implementation, 2026-08-27): §3.4's optional harness-default `outcomeFeedback` flow
> was NOT taken.** ADR 0067 decision 3 names default expectations as display legibility only and
> names no provider feedback channel for them, so per §3.4's own rule ("if the ADR is declined, do
> not take it") the harness-default evaluation is display-only in H4.

> **DEVIATION (implementation, 2026-08-27): scope and gates followed the coordinator's Round-5
> brief where it superseded this file.** Baseline is 906 test files / 11,635 tests (not §6.7's
> 871 / ~11,158); AC9's `test:e2e:agent-run` leg was dropped because the lane touched no rendered
> surface (lib-only directive); a `CHANGELOG.md` bullet was added (last in `[Unreleased]`) per the
> lane brief although §4 did not list the file. `evaluateAgentDefaultExpectationV1` was added to
> `agentDefaultExpectation.ts` (not specced) because the result path's diff receipt is always null
> (`docs/AUTOMATION.md` "Not verifiable" clause): it grades the closed default shape from the
> diff-image coverage integer directly, pinned verdict-for-verdict against the shared evaluator,
> rather than forging a wire-shaped `checkpoint-diff-v1` receipt.

### §3.5 handoff to AX23 — the four hunks, re-derivable by grep

All four hunks are in `src/ui/automation/AgentRunWorkspace.tsx`. Locate every anchor by the grep
shown, never by line number. New imports (alias style used throughout that file):

```tsx
import {
  agentNumericVerificationDischargesFenceV1,
  buildAgentNumericVerificationV1,
  type AgentNumericVerificationV1,
} from '@/lib/automation/agent/agentNumericVerification';
import {
  defaultAgentOutcomeExpectationV1,
  evaluateAgentDefaultExpectationV1,
} from '@/lib/automation/agent/agentDefaultExpectation';
```

**H1 — the record ref.** Anchor: `grep -n "const checkpointDiffResultsRef = useRef"`. Beside it add

```tsx
  const numericVerificationRef = useRef<AgentNumericVerificationV1 | null>(null);
```

and at **every** site found by `grep -n "checkpointDiffResultsRef.current = Object.freeze(\[\])"`
(14 at this writing) add, on the adjacent line:

```tsx
      numericVerificationRef.current = null;
```

**H2 — build the record where grading already happens.** Anchor:
`grep -n "outcomeEvaluation = evaluateAgentOutcomeExpectationV1"`. Immediately after that
assignment (inside `if (expectationForEvaluation && committedDocument)`, where `visualDiff`,
`policyOperationClass`, `turn`, `response.actionId`, and `mutation` are all in scope) add:

```tsx
              numericVerificationRef.current = outcomeEvaluation
                ? buildAgentNumericVerificationV1({
                    authored: 'model',
                    evaluation: outcomeEvaluation,
                    operationClass: policyOperationClass,
                    collateral: visualDiff
                      ? {
                          changedPixelCoverageBp: visualDiff.changedPixelCoverageBp,
                          maxChannelDelta: visualDiff.maxChannelDelta,
                        }
                      : null,
                    turn,
                    actionId: response.actionId,
                    revisionAfter: mutation.revisionAfter,
                  })
                : null;
```

The binding triple must equal the journal's executed-mutation row for this commit; AX23 pins that
with a workspace test in which the built record actually discharges the fence on the next
proposal. `visualDiff` is best-effort (spec §8.6): when it is null the record reads
`collateral-missing` and the fence stays visual — instrument how often that happens in the field.

**H3 — the fence, this one call site only.** Anchor:
`grep -n "enforce the inspect → act → verify checkpoint"`. The condition gains one conjunct; the
finish and capability-gap guards (`grep -n "agentJournalHasPostMutationVisualEvidenceV1"` — the
two sites above the fence) are **not** touched: a terminating run still owes the operator a
picture.

```tsx
      if (
        proposalConsumesMutationV1(proposal) &&
        !agentJournalHasPostMutationVisualEvidenceV1(
          combinedRawJournal(
            cumulativeRawJournalRef.current,
            journalRef.current,
          ),
        ) &&
        !agentNumericVerificationDischargesFenceV1(
          numericVerificationRef.current,
          combinedRawJournal(
            cumulativeRawJournalRef.current,
            journalRef.current,
          ),
        )
      ) {
        return requireVisualReview(proposal.tool);
      }
```

**H4 — grade the unasserted step, on a separate variable.** Anchor: the same
`if (expectationForEvaluation && committedDocument)` block; add beside it (never inside
`expectationForEvaluation`):

```tsx
            const harnessDefaultExpectation =
              !expectationForEvaluation &&
              committedDocument &&
              proposalConsumesMutationV1(approvedProposal)
                ? defaultAgentOutcomeExpectationV1(approvedProposal)
                : null;
            const harnessDefaultEvaluation = harnessDefaultExpectation
              ? evaluateAgentDefaultExpectationV1(
                  harnessDefaultExpectation,
                  visualDiff?.changedPixelCoverageBp ?? null,
                )
              : null;
```

`harnessDefaultEvaluation` routes to **display only**: never into `repairTargetKey` (which stays
gated on `expectationForEvaluation`), never into `outcomeFeedbackForNextTurnRef`, never into
`numericVerificationRef`. Its copy lives in `runWorkspace/copy.ts` (AX23's file) and must be
distinct from the model-authored badge set — suggested fail copy: **"This step changed nothing
measurable."** — always effect-language, labelled harness-authored, and "Matched expectation" must
never render over it. AX23 also owns the region wiring, the `REGION_MEMBERSHIP` consequences, and
the workspace + e2e proof that the wired feature works; this lane proved only the substrate.
