# AC1 — Authoring stops before turn-two consent: the fence cannot tell its own commit from an external edit

Status: ⬜ handed to Codex (`gpt-6-astra`) on 2026-09-10 at the owner's direction. Baseline: `main`
at `5c5ece16`. Claude planned and will gate.

> **Owner instruction, 2026-09-10.** The orchestrator surfaced that a green Agent Run suite conceals
> a live product defect behind an authored `test.fail`. The owner asked for it fixed rather than
> recorded as a deliberate carry.

## Read first

`AGENTS.md` (§ Guardrails, § Session hygiene), `PLAN.md`, `docs/agents/spec-authoring.md`,
`docs/agents/e2e-discipline.md`, `docs/AUTOMATION.md`, `docs/agents/automation-contracts.md`,
`docs/CAPABILITY_MATRIX.md`, ADR 0026 (run identity) and any ADR that owns the run's document fence
and consent contract — find it rather than assuming. **ADR 0068 declares
`AgentRunWorkspace.tsx`'s size deliberate: do not refactor the file.**

## The defect

`tests/e2e/agent-run.browser.spec.ts` — *"authors an adjustment layer, applies clarity-pop, and
renders a closed refusal"* — gives a two-step goal: add a brightness-contrast adjustment layer,
**then** apply the clarity-pop look. The correct behaviour is that turn one commits the layer and the
runtime then **requests turn-two consent**. What actually happens is the run stops with
`document-changed-during-action`, and the case carries an authored escape at `:6218`:

```
test.fail(true, 'Known defect: authoring stops before the required turn-two consent.');
```

Playwright counts an expected failure as a pass, so this defect has been riding inside a green
suite. The test already anticipates the repair — it asserts the identical first-step document
contract on both paths and comments that "a repaired runtime keeps the original strict authoring
tail".

## Suspected mechanism — confirm or falsify before building on it

The fences compare **document object identity**:

- `src/ui/automation/agentRun/AgentRunWorkspace.tsx` ~`:4272`
  `if (continuingRun && runDocumentRef.current !== reviewedPreview.document)` → stop
- ~`:4511`
  `runDocumentRef.current !== reviewedPreview.document || useEditorStore.getState().document !== reviewedPreview.document || !previewAuthorityMatches(...)` → stop
- ~`:3045` is the document-switch reset, a different path; establish whether it participates.

The editor store is immutable and adjustments are non-destructive GEGL-style nodes, so **committing
turn one's mutation necessarily produces a new `document` object**. `runDocumentRef.current` still
holds the pre-mutation reference, so on the continuation the identity comparison fails and the run
stops. In other words the fence cannot distinguish *"I committed this"* from *"someone else edited
the document under me"*, and it currently treats its own success as a hostile change.

Confirm this from the code and from a captured run before changing anything. If the real cause is
different — a stale `previewAuthorityMatches`, a checkpoint epoch, an ordering issue between commit
and continuation — record the correction as a dated DEVIATION and fix what is actually broken.

## Goal

A two-step authoring goal commits turn one and then **requests turn-two consent**, with the
document contract the test already pins unchanged, and with genuine external-change detection
**provably intact**.

## Constraints (numbered; each is a way to "fix" this and make the product worse)

1. **Turn two must still require consent.** The repair is that consent is *requested*, never that it
   is skipped, inferred, or pre-granted. Any change that lets a second mutation proceed without an
   explicit consent interaction is a failure, not a fix.
2. **External-change detection must survive, and you must prove it.** Re-baselining the fence to
   "whatever the store holds now" would silently delete the protection this fence exists for. The
   fence must adopt **only the exact document its own accepted mutation produced** — identified by
   something stronger than "it is different from before", e.g. the committed document reference and
   revision recorded at commit time, cross-checked against the accepted-mutation ledger
   (`acceptedMutationLedgerRef`).
3. **Add a test that fails without the fix's guard.** A concurrent *external* edit during an action
   must still stop the run with `document-changed-during-action`. Mutation-audit it: neutralise your
   re-baselining condition and confirm this new test goes red, then restore byte-identically and
   report the sha256. Without this test the repair is indistinguishable from removing the fence.
4. **Remove the `test.fail` and tighten the case**, so the turn-two-consent path is *required*
   rather than tolerated. Keep every existing assertion on the first-step contract: same
   `documentId`, `revision + 1`, `undo + 1`, unchanged `redo`, retained layers identical, exactly one
   added `brightness-contrast` adjustment layer named `Brightness-Contrast`, and no `clarity` or
   `vibrance` on the added layer. Do not weaken the closed-refusal tail that follows.
5. **Do not refactor `AgentRunWorkspace.tsx`** (ADR 0068). Minimal, local change at the fence.
6. **Check the other fence sites and the reentrant guard.** `reentrant-mutation-needs-attention`
   exists for "the document changed more than once during a single action"; make sure your change
   does not blunt it, and say how you verified that.
7. **Authority, checkpoint and budget semantics unchanged**: preview authority invalidation, the
   checkpoint epoch, turn and mutation counters, the edit budget, and every receipt code keep their
   current meanings. If a receipt's copy must change, treat it as a user-visible change and record
   it in `CHANGELOG.md`.
8. **An ADR is likely required**, because this changes what a safety fence means. Either add a dated
   clarification to the ADR that owns run identity and the document fence, or mint a new one if none
   does. Follow the house shape and the gated index.
9. Never change `package-lock.json`. Do not edit `PLAN.md` or `.codex/README.md` — the orchestrator
   owns those.
10. **Peer lanes are live** (BR2 timing the default browser suite, CI2 on the CI trigger). Before any
    browser or test run, poll `ps aux | grep -E 'vitest|playwright|chrom|vite'` and wait for quiet.
    Keep runs targeted — the single spec and its unit siblings. **Do not run the full Agent Run
    suite or the full Vitest corpus; the orchestrator gates those.**

## Acceptance

```
npx playwright test --config=playwright.agent.config.ts tests/e2e/agent-run.browser.spec.ts -g "authors an adjustment layer, applies clarity-pop" --repeat-each=3
npx playwright test --config=playwright.agent.config.ts tests/e2e/agent-run.browser.spec.ts -g "<your new external-change case>" --repeat-each=3
npx vitest run --no-file-parallelism src/ui/automation/agentRun src/lib/automation/agent/run
```

Both cases 3/3, no `test.fail` remaining in the repaired case, and the mutation receipt for
constraint 3. The full Agent Run suite and `npm run verify` are the orchestrator's gate.

## Report

The confirmed mechanism with file and line; what you changed and why it distinguishes an own-commit
from an external edit; the new external-change test and its mutation receipt with sha256s; how you
verified the reentrant guard still bites; the ADR you added or amended; whether any receipt copy
changed and the CHANGELOG entry if so; files changed; commit SHAs. State plainly that turn two still
requires explicit consent.

## Implementation evidence — 2026-09-10

> **DEVIATION (implementation, 2026-09-10):** The suspected immutable-object mismatch is real,
> but the first failing fence is the document-identity effect (`AgentRunWorkspace.tsx`,
> `clearRunForDocumentChange` caller at baseline lines 3078–3083), not the continuation checks.
> `executeAgentLocalToolV1` already accepts synchronous checked successors for other mutation
> families. The layer-authoring branch instead awaits `executeAgentLayerAuthoringV1` and then
> samples the current store document (baseline lines 476–478). React processes the native
> publication before that late notification. A targeted baseline browser run logged, in order,
> `identity reset {runRevision:1,currentRevision:2}` then
> `successor offered {successorRevision:2,aborted:true}`. The original authored expected failure
> was reported as **1 passed (9.8s)** despite the missing consent. Temporary diagnostic logging
> was removed byte-identically before implementation. The repair belongs at the synchronous
> authoring publication boundary, with exact successor/revision and accepted-ledger checks;
> the continuation and document-replacement fences remain intact.
>
> **DEVIATION (implementation, 2026-09-10):** ADR 0026 is repair-refund economics, not run
> identity. ADR 0004 owns the exact document-object fence and fresh-preview consent; its dated
> AC1 clarification records this repair. ADR 0061's explicit, unchecked grant semantics remain
> unchanged. ADR 0068's deliberate workspace size is respected.

Baseline command (after process polling found no peer browser/test workers):
`npx playwright test --config=playwright.agent.config.ts tests/e2e/agent-run.browser.spec.ts
-g "authors an adjustment layer, applies clarity-pop" --workers=1`.
Local receipt: `.artifacts/test-results/ac1/baseline.log` (diagnostic run; no provider calls).

> **DEVIATION (implementation, 2026-09-10):** The repaired consent boundary exposed a second,
> previously unreachable fixture error in the look tail. Native `addAdjustmentLayer` selects
> the new adjustment, while `agentRecipeActionExecution.ts:activeOpaqueTarget` permits portable
> looks only on the active pixel raster. The old case cached the previous active handle
> (the sample's editable headline text, also an incompatible portable-look target); its
> document-wide clarity/vibrance assertion also passed vacuously on the layered sample's
> existing effects. The first repaired run reached turn-two consent but then correctly refused
> that incompatible target, so the third-consent wait timed out. No executor authority was
> widened. The case now consents to turn two and asserts a closed refusal with no further
> mutation, then explicitly selects the existing “Hero glass card” pixel raster through the Layers UI and starts a
> fresh consented look run. Its original closed-refusal tail remains, strengthened with exact
> raster effect additions and revision/Undo proof. Total provider fixtures: four requests
> across the two runs (authoring/refusal, look/refusal); every original first-step assertion
> remains unchanged. The acceptance title/grep remains unchanged.

> **DEVIATION (fixture, 2026-09-10):** The previously unreachable closed-refusal tail
> also expected obsolete English copy and an `unsupported-command` mutation-journal
> entry. The existing capability-gap branch writes a timeline receipt, not a mutation
> entry (`AgentRunWorkspace.tsx`, `proposal.kind === 'capability-gap'`). The repaired
> case binds to `CAPABILITY_GAP_COPY['unsupported-command']`, requires the exact
> `finished` / `capability-gap-unsupported-command` status and exact receipt, and proves
> document facts do not change on refusal. No product copy or receipt semantics changed.
