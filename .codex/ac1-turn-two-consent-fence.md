# AC1 — Authoring stops before turn-two consent: the fence cannot tell its own commit from an external edit

Status: ✅ implemented on `codex/ac1` on 2026-09-10; required targeted acceptance is green.
Claude planned and retains the full-suite/integration gate. Planning baseline: `main` at
`5c5ece16`; implementation checkout: clean `codex/ac1` at `8e0bb4da`.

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

## Verification and handoff — 2026-09-10

**Turn two still requires explicit consent.** The repaired browser case requires a
visible unchecked consent checkbox, disabled Review & Continue, and exactly one
provider request after the first commit. Every original first-step document/history/
layer assertion remains. The look tail uses a separately consented run on an explicitly
selected pixel raster, for the fixture reasons recorded above.

The authoring executor now calls `onCheckedDocumentSuccessor` synchronously after its
existing exact native document/history/command proof (`agentLayerAuthoringExecution.ts:39–46`).
The dispatcher passes that callback into the executor instead of sampling the store
after `await` (`agentLocalToolExecution.ts:475`). The workspace captures the exact
reference, scalar revision, and accepted-ledger identity (`AgentRunWorkspace.tsx:3851–3881`),
checks them against settlement (`3911–3923`), and checks the ledger append (`4043–4063`).
The bounded recorder's existing overflow semantics remain export-only. The document
identity effect (`3083`), continuation guard, and pre-dispatch exact-object/preview
authority guard remain intact. There is no workspace refactor.

All browser/test runs polled `ps aux | grep -E 'vitest|playwright|chrom|vite'` first;
peer workers were allowed to finish. Local receipts are under
`.artifacts/test-results/ac1/` (ignored, retained for the orchestrator).

| Check | Observed result | Receipt |
| --- | --- | --- |
| Authoring case, `-g "authors an adjustment layer, applies clarity-pop" --repeat-each=3 --workers=1` | **3 passed**, 19.9s | `authoring.log` |
| External case, `-g "stops for an external edit during an action after accepting its own authoring commit" --repeat-each=3 --workers=1` | **3 passed**, 14.0s, after byte-identical restoration | `external.log` |
| Required unit folders plus local-executor/authoring siblings | **224 files / 2,768 tests passed**, 83.80s | `unit-final.log` |
| `npm run typecheck` | exit 0 | `typecheck.log` |
| `npm run lint` | exit 0 | `lint.log` |
| `npm run -s docs:check` | exit 0 | `docs.log` |
| `git diff --check` | clean | terminal receipt |

The unit command was:

```sh
npx vitest run --no-file-parallelism src/ui/automation/agentRun src/lib/automation/agent/run src/lib/automation/agent/local/agentLocalToolExecution.test.ts src/lib/automation/agent/layer/agentLayerAuthoring.test.ts
```

The new external case (`tests/e2e/agent-run.browser.spec.ts:6230`) holds the second
provider response after explicit consent, performs a real native `setLayerOpacity`
edit, and proves a different document object, revision +1, Undo +1, unchanged Redo,
the exact `document-changed-during-action` receipt, stopped state, and hidden consent.
The response remains held until after that assertion, so a later response-validation
guard cannot substitute for the document fence.

### Mutation receipt

Only the identity effect's rejection branch was neutralised: its call to
`clearRunForDocumentChange()` was temporarily replaced by
`runDocumentRef.current = currentDocument`. This is the forbidden adoption of
whatever the store holds, bypassing checked publication rather than altering the test.
The new external case **failed** (exit 1, 21.9s) at the exact document-change receipt
assertion after its native object/revision/Undo checks passed. The missing receipt
was the intended failure, not fixture setup. The temporary edit was restored in
`finally`, byte-identically; the browser test itself was unchanged.

| SHA-256 evidence | Value |
| --- | --- |
| `AgentRunWorkspace.tsx`, original and restored | `590947085e47ef6b060188baeaecbb7ee3765fb948e59569ae51b0a6632b4cc7` |
| `AgentRunWorkspace.tsx`, unsafe mutant | `11871a222b77e97bf1d0fae171f55d73265a8dfcb0abd5ddfec3ca14309858ef` |
| `agent-run.browser.spec.ts`, before and after audit | `823185878600318a68c950ae1d1fe920c7dd2a8670518df9506af8510f0eb85d` |

Receipts: `mutation-receipt.json`, `external-mutant.log`,
`external-mutant-context.md`, and `external-mutant-trace.zip` in the receipt directory.

### Reentrant and adjacent safety proof

- `agentLocalToolExecution.test.ts:286`: one wrapped authoring action invokes two
  real native commands. Revision 4 becomes 6 with two Undo entries; the dispatcher
  returns exact `attention-required` / `reentrant-revision-change`, and no checked
  successor is offered for that two-edit action.
- `AgentRunWorkspace.test.tsx:1492`: the typed reentrant result emits
  `reentrant-mutation-needs-attention`, stops, sends no second provider request,
  prepares local-only recovery evidence, and submits a terminal receipt with all
  four mutation-authority units consumed.
- Local dispatcher tests cover both authoring forms against a later same-ID/revision
  object replacement. The workspace also rejects a same-object revision rewrite
  after checked publication. These checks passed in the unit command above.

ADR 0004 has a dated AC1 clarification; ADR 0061 consent and ADR 0068 deliberate
workspace size remain unchanged. No receipt or user-visible copy changed, so no
CHANGELOG entry was made. No package lock, PLAN, or `.codex/README.md` changed.

Changed files: this spec; `docs/adr/0004-agent-runs.md`;
`src/lib/automation/agent/layer/agentLayerAuthoringExecution.ts`;
`src/lib/automation/agent/local/agentLocalToolExecution.ts` and its co-located test;
`src/ui/automation/agentRun/AgentRunWorkspace.tsx` and its co-located test;
`tests/e2e/agent-run.browser.spec.ts`.

Commits: `3fe91118` (ADR/spec clarification before implementation), `b60544b9`
(verified implementation and tests). This handoff is a separate documentation commit.
Full Agent Run, full Vitest, `npm run verify`, build and publication remain the
orchestrator's gates; none were run or claimed by this lane. Local Node was v26.3.0.
