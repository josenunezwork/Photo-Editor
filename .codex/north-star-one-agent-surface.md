# North star — One Agent Surface (OAS): the ladder moves into the grant

**Status:** program opened 2026-09-16 by root (Fable) from a seven-reader, three-architect, one-synthesizer
Opus design round (evidence: `/private/tmp/photo-shape2-evidence-20260916/convergence/`; the synthesis
is the source of every number below unless marked root-verified). **Owner instruction (verbatim):**
"i think rung 1-3 aren't as good as 4 and 4 can replace them but inherit some qualities. they can be
more cohesive and work with each other better not needing its own workspace. work on that."
**Decision record:** [ADR 0088](../docs/adr/0088-one-agent-surface.md).

## Read first

`docs/adr/0088-one-agent-surface.md` (the decision, closed grammar, invariants, receipts);
ADR 0087 (Autopilot — the spine), ADR 0008 (the ladder and Mask Authority), ADR 0005–0007 (procedures);
`.codex/autopilot1-one-prompt-mode.md`; ADR 0068 §2 AgentRunWorkspace (the SHAPE2 price table:
every existing seam 39–52 ports) and §4.6 (the satellite rule) with `scripts/measure-closure-ports.ts`;
`docs/agents/moving-files.md` (three source-as-text scanners pin the region code); `AGENTS.md`
§ Session hygiene, § Guardrails, § Comment conventions.

## What the code says the rungs are (root-verified 2026-09-16)

| Rung | Where it actually lives | Size |
| --- | --- | --- |
| 1 Local Region Cleanup | a full-screen early return inside AI Treatment's workspace (`AiTreatmentWorkspace.tsx`, `if (localRegionCleanupOpen) return <LocalRegionCleanupWorkspace …>`), reached by four "Mark Regions Locally" buttons; no route, command id or menu entry | UI 3,705 lines (`LocalRegionCleanupWorkspace.tsx` 2,573) over `lib/automation/spatial` 4,176 |
| 2 Reviewed Procedures V2 / V3 | a tab panel inside the Agent Run workspace (`agentRun/reviewed/ReviewedProcedureWorkspaceMount.tsx`, 52 lines, gated on `workspaceMode === 'procedure' && authorityProfile === 'procedure-m'`) | UI 5,940 over `lib/automation/procedure` 6,357 |
| 3 Agent Run Ask / Watch / Decide | the workspace itself (`AgentRunWorkspace.tsx`, 13,000 lines after SHAPE2) | UI 58,944 over `lib/automation/agent` 64,828; 47 browser specs |
| 4 Autopilot | a posture, `agentRunPosture: 'reviewed' \| 'autopilot'` (`src/lib/shell/agentWorkspaceLayout.ts:162`), one ternary in the workspace, `autopilot/AutopilotPanel.tsx` 251 lines | borrows everything else from rung 3 |

A spatial goal typed into Autopilot ends the run `unsupported` at three sites
(`agentGoalRequiresLocalRegionReview` in `AgentRunWorkspace.tsx`) because ADR 0087 refuses
model-requested spatial autonomy. That refusal stays.

## Thesis

**One prompt box, one "Make It", one run.** The ladder becomes a declared `proofRule` on the ADR 0087
task grant — `task`, `each-mutation`, `marked-region`, `checked-local` — derived from what the person
put beside the prompt: nothing, a slower pace, a marked region, or a step list. A run **pauses in
place** into a reviewed moment (mark or accept a region, bind a role, approve a span); the pause mints
its own existing one-use capability beside the grant and never widens it. Reversal (checkpoints,
rollback, newest-first Keep / Undo) renders on every run, the one-prompt one included.

Not a fifth workspace. Not a wider tool domain. Not a merge of the two procedure runners (measured
~1.9 % overlap). Not a format break.

## What is inherited, and how it appears

| From | Quality | In the one surface |
| --- | --- | --- |
| 1 | one ordered disabled-reason sentence (`localRegionTreatmentPreviewBlocker`) | the single line under **Make It**, replacing Autopilot's five flat unavailability strings |
| 1 | marking clamped to the image, ≤ 8 rects, ≤ 50 % coverage; three named honest treatments; byte-exact outside-the-mask verification; receipts that say what they are not; segmentation that degrades to rectangles | the **region pause** and its settlement receipt |
| 2 | a document you can read, keep, diff and re-run; hand-bound symbolic roles; an exact preview mints permission; human-approved spans; provenance diffed against the user's policy; a lifecycle fence that survives unmount | **Open a Procedure** at intake, the **role pause** before the first mutation, **Save This Run as a Procedure** at settlement (the recorder already emits `recorded-run.agent-procedure-v3.json`) |
| 3 | the canvas on stage with the reply on it; two honest reversal surfaces; newest-first Keep / Undo; local spatial routing before any provider dispatch; 22 named focus targets | the surface's frame; reversal on every run; a spatial goal pauses in place instead of ending the run |
| 4 | one gesture is the whole consent; unforgeable memory-only grant with one minting site; the original is never the execution target; counters spent before their async boundary; seven terminal outcomes none dressable as success | the spine |

## The consent ladder inside the one surface

| Rung | Gesture | `proofRule` | Ceilings | Mandatory witness |
| --- | --- | --- | --- | --- |
| A task | type a sentence, press Make It | `task` | 24 turns / 2 requests per turn / 8 mutation attempts / 12 observations / 6 min | per-call exact-call proof |
| B watch | move the pace dial off "don't stop" | `each-mutation` | `interactive-s` | one revision proved by executor and fresh observation |
| C region | draw or accept a region | `marked-region` | ≤ 8 rects, ≤ 50 %, the blur source bound | one-use mask capability + outside-the-mask compare |
| D steps | paste or load a procedure | `checked-local` | `procedure-m`: 16 mutations, spans ≤ 4 | one-use activation minted by an exact local preview |

Invariants that collapse into one: the posture, the workspace mode and the AI Treatment takeover;
the two execution leases; the two recovery notices; the close-cost confirm; the preview-consent
tempo; the four receipt exporters behind one additive envelope. Invariants that stay distinct, each
fail-closed with its own test: the mask capability, the procedure activation, the exact-call proof's
refusal under C and D, the never-refunded counters, the single minting site, tighten-only trust,
closed version dispatch, the profile budgets verbatim. ADR 0088 lists them.

## Root's decisions on the open questions

1. **The ladder lives on the grant**, not the trust dial: authority must be testable at the mint.
2. **ADR 0087's carve-out is amended deliberately**, not incidentally: the model still cannot reach
   C or D; only where a person reaches them changes.
3. **The one door reuses `editor.window.agent-run`.** No command id is added or removed; no parity
   tier moves.
4. **No feature flag.** Milestones land additively then remove: the pauses exist beside the old
   tab, posture and takeover until M4 removes them, so every existing spec stays green until the
   milestone that re-paths it. One frozen-tree gate per milestone.
5. **Rung 1's four entry sites in AI Treatment and Full Project Request are in scope** (entry sites
   only; those workspaces are otherwise untouched).
6. **Fences are measured, never absorbed.** The fold moves bytes from the non-Agent fence into the
   Agent on-demand fence (630.22 / 642 at the last gate) and frees almost nothing (neither removed
   surface is its own chunk). If M2's satellite measures over the fence, the lane writes the reprice
   argument in the constant's form and root takes it to the owner, exactly as the 356 kB reprice
   was taken today.

## Milestones (one lane each unless stated; every one under ADR 0068 §4.6 and the moving-files playbook)

**M1 — The grant declares its proof rule (lib only, no UI).** Owns `src/lib/automation/agent/trust/agentAutopilotTaskGrant.ts`,
`trust/agentAuthorityProfile.ts`, `run/agentAutopilotLimits.ts`, `trust/agentAutopilotCallDomain.ts`
and their tests. Adds the declared, non-widening `proofRule` and its per-rung ceilings; a grant
minted `marked-region` or `checked-local` refuses `deriveAgentAutopilotCallProofV1` entirely.
Proof: `agentAutopilotTaskGrant.authority.test.ts` still finds exactly one production caller;
`agentExecutionPolicy.autopilot.test.ts` unchanged; mutation receipt on the refusal branch;
the selection-active refusals in `agentExecutionPolicy.ts` untouched. Risk: authority drift.

**M2 — The region pause (rung 1's capability without rung 1's host).** Owns a new satellite
`src/ui/automation/agentRun/autopilot/regions/` (the re-hosted `LocalRegionCleanupWorkspace.tsx`,
`LocalRegionSuggestionPanel.tsx`, `LocalSegmentationMaskPanel.tsx`, model files and tests),
`src/ui/automation/localRegion/**` (moved with `git mv`), the wiring hook the workspace calls
(≤ 12 ports, measured), the three `unsupported` sites in `AgentRunWorkspace.tsx` (they pause in
place), the four entry sites in `AiTreatmentWorkspace.tsx` and the state prop in
`ProjectAutomationWorkspace.tsx` (they open the pause), and the three source-as-text readers that
pin the moved code (`regionalGaussianBlurBoundary.test.ts`, `approvedMaskAuthorityBoundary.test.ts`,
`qr1ExhaustiveDeps.behavior.test.ts`) rewritten first with two-direction receipts.
`src/lib/automation/spatial/**` untouched. Proof: `docs:source-pins` clean; the 21 spatial lib
suites unchanged; `local-region-cleanup.home-library.spec.ts` (16 tests) re-pathed with every
assertion intact; `check-segmentation-lazy-boundary.ts` green; the ports measurement; the
per-root bundle line. Risk: rung-5/6 collateral (26 in-source dependents) — retired by
`ai-treatment.home-library`, `project-analysis.home-library` and the 17 `cp-*` specs green.

**M3 — Steps as input and output, not a tab.** Owns `agentRun/reviewed/**`, `src/ui/automation/reviewedProcedure/**`,
`run/AgentRunPreRunChrome.tsx`, `workspace/types.ts` (`AgentWorkspaceMode` collapses; `'procedure-m'`
stays a wire value), `reviewedProcedureV3RunCoordinator.ts`, `procedureSkillHandoff.ts`,
`agentRunProcedureRecorder.ts`'s settlement control, the role-binding and milestone pauses as
satellites. Proof: the four-format fixture-replay test; 174 procedure unit cases untouched; the two
reviewed-procedure specs (20 tests) re-pathed with assertions intact; evidence-ladder rung R3
(`procedure-m`) green; the three exclusive-owner walkers grepped for their needles. Risk: a format
regression on files users hold — retired by the fixture-replay test.

**M4 — One door; reversal on every run.** Owns `src/lib/shell/agentWorkspaceLayout.ts` (the posture
goes), `workspace/AgentWorkspaceShell.tsx` (the toggle and the ledger-hiding predicate go),
`autopilot/AutopilotPanel.tsx` and `autopilotCopy.ts` (the intake region; the five flat strings
become the one blocker line), the Ask-side door in `CreativePartnerWorkspaceHost.tsx`, the
"Continue in Local Region Review" affordance and its four copy strings, `panelDock.ts`'s posture
reset, and the three reversal components mounted for every run. Proof: `expectNoReviewedControls`
in `autopilot.agent-run.browser.spec.ts` inverted into an exhaustive per-rung presence list; all 37
specs in `playwright.agent.config.ts` green; `agentAutopilotLimits.ts` unchanged; `ui:census` PASS.

**M5 — Fences, artifacts, docs, closeout.** Owns `scripts/chunk-policy.ts`, `check-bundle-budget.ts`
(per-root report naming the satellites; a reprice only with the argument on the constant),
`vite.config.chunk-policy.test.ts`, `check-segmentation-lazy-boundary.ts`, the three manual chapters
(`agent-run.md` § Autopilot, `reviewed-procedures.md`, `ai-and-automation.md` § Mark Regions Locally),
`docs/CAPABILITY_MATRIX.md` (twelve sections), `docs/AUTOMATION.md`, `docs/GLOSSARY.md` (one word per
idea: Mark, Steps, Keep / Undo), CHANGELOG, PLAN, ADR 0068 §2 addenda. Proof: `automation:artifacts:check`
byte-identical (no tool added), the full gate.

## ADR schedule

| Symbol | Number | Subject |
| --- | --- | --- |
| OAS-A | 0088 | One Agent Surface: consent rungs inside a single run (this program's decision) |
| OAS-B | 0089 | reserved — a receipt envelope over the four spatial receipt formats, if M2/M5 need a decision beyond 0008 § Mask Authority; declined and recorded otherwise |

## Numbers the round established (synthesis §9, root-adjusted to today's gate)

Bytes freed by the fold: approximately none (chrome only, under 5 kB gzip). Source removed:
~460 UI lines and 104 test lines across nine sites; preserved: 43 spatial lib files (6,664), 32
procedure lib files (~11,000), both runner components, the region workspace re-hosted. Tests kept
unchanged: ≈ 300 files (all lib suites); rewritten: 5 rung-1 UI suites, 6 rung-2 UI suites, the
tab/posture subset of the agentRun UI suites, 3 scanners, 4 browser specs (3,899 lines, 54 tests);
deleted: 3 files whose subject is the separate mount. Parity: 425 rows, 0 tier changes, 0 ids added.
Fences at the last gate: Agent on-demand 630.22 / 642, non-Agent on-demand 346.36 / 356.

## Integration record

**M1 — landed 2026-09-16 at `08df37a7`** (audited: accept with notes; no authority widened). The
grant carries a required `proofRule` validated at its single minting site (`AgentRunWorkspace.tsx`
passes `'task'` today; the authority scan still finds exactly one production caller). The per-rung
ceilings are one frozen table (`run/agentAutopilotProofRuleCeilings.ts`) that imports every bound
from the constant that enforces it, guarded by a `codeOnly` source scan because `toBe` on a number
cannot tell an import from a re-typed literal — the lane found that with a mutation that stayed
green. `deriveAgentAutopilotCallProofV1` refuses outright under `marked-region` and `checked-local`
(`proof-rule-forbids-model-proof`), with a mutation receipt; `agentExecutionPolicy.ts` is untouched
because it receives a proof, never the grant. Deviations accepted: the ≤ 8-rectangle bound has no
lib-side home yet (it is UI, `LOCAL_REGION_CLEANUP_MAX_REGIONS`, moved by M2) — M5 hoists it; two
grant-minting test files outside the Owns list received the one required argument. Artifacts
byte-identical; parity 0 changes; all 18 Autopilot browser tests green.

**M2 — landed 2026-09-16 at `e6b29ee8`** after three passes (audits: accept-with-notes → accept-with-notes →
accept). Twelve files moved with `git mv` to `agentRun/autopilot/regions/`; the region workspace's
body is byte-identical except its host contract (`onClose` → `onPauseSettled` / `onPauseCancelled` +
`settleLabel`); chunk pins repointed; the segmentation lazy boundary green; `useRegionPause` measured
at **8 ports** (budget 12). Both Autopilot `unsupported` terminals now pause in place: `executeProposal`
returns a distinct `'region-pause'` outcome and one exported rule (`agentRunPauseSettlementV1`)
answers null for it under every run state — no settlement, no epoch latch, no receipt, the grant
alive. AI Treatment's four entries and the staged handoff go through the same hook (five ad-hoc
states collapsed to one). What the audits caught and the passes closed: the second pause site was
still settling the run as `partial` (pass 2); the counter proof compared a literal to itself (pass 2
— replaced with a run whose settle really latches, revokes and appends, byte-identical across
open → settle → open → cancel); a failed opener stranded the run at `paused` (pass 2 — the opener
now answers `opened` only after the project, document and live Library state resolve, else the base
settlement); the handoff's reviewed goal, then its suggested region and query, were dropped on a
later button-opened pause (passes 2 and 3 — `retainedAdvice`, dropped where base's close dropped
it, synced after mount); the resume path was untested (pass 3 — `agentRunDispatchReentryV1`
extracted byte-identically, documented, tested for both outcomes; no stuck-run state exists because
the one non-transient hold is settled `uncertain` by the sibling effect). Root's rulings: the
"Continue in Local Region Review" affordance and its copy stay until M4; the AI Treatment mount is
rewired onto the hook, not deleted, until M4; the counter proof's drive level (a hand-built run,
because no jsdom harness can mint an Autopilot task) is accepted, and the real-run drive is M4's
browser case. Bundle: Agent Run on-demand 630.57 kB (+0.35). The 16-test region e2e re-pathed with
every assertion intact.
