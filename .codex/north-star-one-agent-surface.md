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
7. **One prompt box = the reviewed goal field** (written for M4, 2026-09-16). The GoalComposer goal
   field — its label, char cap, preflight badge and continuation seed — is the one prompt; the
   Autopilot panel's own textarea goes, and the panel's disclosure, Make It, Stop and terminal block
   survive as the intake's second half. Exactly one primary action at intake, labelled Make It.
8. **Pace is an intake control, not a trust mode.** A session-only `pace: 'dont-stop' | 'review'`
   beside the prompt; never written to the durable trust memory (ADR 0065 tighten-only), never a
   fourth `AgentTrustModeV1`. `review` means the existing dial's mode governs, verbatim.
9. **The derivation is one pure function and the dispatch follows it.** `checked-local` if a
   procedure was opened, else `marked-region` if a region was marked at intake, else `each-mutation`
   if the pace is `review`, else `task`. `task` → the editable copy with no clicks (ADR 0087);
   `each-mutation` → the reviewed run on the open document (ADR 0004/0024 verbatim — the original is
   the target because a person witnesses every mutation; ADR 0087's copy is a `task` invariant);
   `checked-local` → M3's route; `marked-region` → the pre-run Mark through M2's pause. Every rung
   mints through the one site with the derived rule; every autopilot-only branch keys on
   `proofRule === 'task'`, never on the grant's presence.
10. **The exact-call proof is refused under `each-mutation` too** (ADR 0088 § Closed grammar amended
    the same day): the per-mutation preview consent is the witness, so rung 3's goal-language policy
    applies unchanged.
11. **The steps rung's files move home** (written for M5, 2026-09-16). `src/ui/automation/reviewedProcedure/**`
    and what M4 leaves of `agentRun/reviewed/**` move with `git mv` to `agentRun/autopilot/steps/`
    beside M3's host, the shape M2 gave `regions/`; bodies byte-identical in the move commit.
12. **The rectangle bound gets its lib home.** `LOCAL_REGION_CLEANUP_MAX_REGIONS` is declared under
    `src/lib/automation/spatial/` beside the coverage cap and re-exported for its UI readers; the
    `marked-region` ceiling imports it by reference and M1's "no module under lib/" note goes.
13. **The bundle report names the satellites.** One additive sub-line per Agent root attributes
    gzip bytes to `autopilot/regions/` and `autopilot/steps/` from the sourcemap sources the
    script already reads — measurement only, no budget, no constant.
14. **Docs say what is true in the one vocabulary.** The three manuals, the capability matrix
    (which never carried Autopilot), the automation doc (likewise), the glossary (no rung rows
    today), PLAN and the `.codex` index describe one surface with four consent rungs, using M4's
    shipped words: Make It, Pace, Mark, Steps, Keep / Undo, pause, grant, proof rule.
15. **ADR 0089 is declined.** M2 and M3 changed no file under `src/lib/automation/spatial/`; the
    four receipt writers are unchanged, so no envelope decision is needed (recorded in § ADR schedule).
16. **One seat; the label follows the rung** (M4's lane stopped on this, rightly, 2026-09-16 —
    amends decision 7). Exactly one intake element carries the primary-action attribute. Under
    `each-mutation` it is today's "Prepare Exact Preview" → Run tempo verbatim, because ADR
    0004/0023's preview consent is unamended; under `task`, `marked-region` and `checked-local` the
    same seat reads Make It and is the whole gesture. The default pace stays `dont-stop`; the
    reviewed browser specs reach rung B by setting the pace inside their shared opener.
17. **A grant is minted only where something consumes it** (found by M4's lane, 2026-09-16 —
    narrows decision 9's "every rung mints"). Under `each-mutation` the reviewed run's own consent
    governs and nothing reads a grant, so none is minted; `task`, `marked-region` and
    `checked-local` mint through the one site. ADR 0088 § Decision says so.
18. **One pace with three positions** (root's browser review of the shipped surface, 2026-09-16
    21:10 — for M6). The intake asks about tempo once: Review each edit (rung B verbatim), Review
    the plan, then run (Plan Mode, ADR 0013, verbatim — a position, not a checkbox), Don't stop
    (Make It: the task rung with a model and a copy; today's Instant — ≤ 4 local edits on the open
    document behind a Library restore point — when the route is local and no model is configured;
    the Output line says which before the press). The apply-edits radio goes and `instant` is
    derived. Consent per mechanism is unchanged; only the control that reaches it is one. The
    review also found the prompt below two policy cards, two blockers in two places, rung-B copy
    under the task pace and two things called Ask — all M6's.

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

**M4 — One intake, one door, reversal on every run** (decisions 7–10). Owns
`src/lib/shell/agentWorkspaceLayout.ts` (the posture goes), `panelDock.ts`'s reset,
`workspace/AgentWorkspaceShell.tsx` (the two-button seat and the ledger-hiding predicate go),
`autopilot/AutopilotPanel.tsx` and `autopilotCopy.ts` (the textarea goes; the five flat strings
become one ordered blocker line), a new pure `autopilot/agentIntakeProofRule.ts` (the derivation and
the pace), the pace control and Make It seat in `GoalComposer.tsx`, the dispatcher in
`AgentRunWorkspace.tsx`, the `each-mutation` refusal in `trust/agentAutopilotCallDomain.ts`, the
Ask-side door, the "Continue in Local Region Review" affordance and its four strings, M3's leftovers
(the Procedure tab, profile radio, `selectWorkspaceTab`, `AgentWorkspaceMode`, the mount), the
pre-run Mark, and the three reversal components mounted for every run. Proof:
`expectNoReviewedControls` inverted into an exhaustive per-rung presence list; the real-run browser
case for the region pause's counters (M2's carry-forward); a test per rung that the dispatcher mints
through the one site with the right rule; the 18 Autopilot browser tests unedited except the
inversion; the four re-pathed specs with every assertion intact; `agentAutopilotLimits.ts` and
`agentTrustPolicy.ts` unchanged; `ui:census` PASS on a lowered baseline.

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
| OAS-B | 0089 | **declined 2026-09-16** (decision 15): M2 and M3 changed no file under `src/lib/automation/spatial/`; the four receipt writers (`spatialCleanupReceiptExport.ts`, `spatialTreatmentReceiptExport.ts`, `…V3.ts`, `…V4.ts`) are unchanged, so no envelope decision beyond 0008 § Mask Authority is needed. The number stays reserved. |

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

**M3 — landed 2026-09-16 at `ab294d89`** after two passes (audits: accept-with-notes → accept).
No source moved: the thesis needed a new host, not a new path, so the satellite
`autopilot/steps/StepsPauseWorkspace.tsx` renders the unchanged import/admission shell where it
stands (six chunk-pin dependents, no boundary or sha pins; M4 removes the tab, M5 may re-path). The
intake route sits beside the Autopilot prompt in the workspace's own autopilot arm
(`AutopilotPanel.tsx` untouched); the shell gained one observation-only prop (`onAdmissionChange`,
derived from its three admission holders — no branch of the fence, unwrap or dispatch changed) and
the single minting site's `proofRule` argument became the declaration: `checked-local` when a step
list is admitted, `task` otherwise. `agentRunStepsDispatchSuppressionV1` fences the one site where
a task becomes a provider turn, so the intake never reaches a model turn; `useStepsPause` measured
at **9 ports** (the settlement control 5; union 13, priced in ADR 0068 §2). The role candidate
session and schedule approval render as a pause in place because both hosts mount one module
(`StepsPauseWorkspace.identity.test.ts`; the activation mint still has its two existing callers,
scanned code-only). The counter proof drives a run whose settle latches the epoch, revokes the grant
and appends a receipt; byte-identical across open → cancel. Save This Run as a Procedure was gated
by the posture ternary (the decision region, its only renderer, was the ELSE arm) and now renders
on the one-prompt run's terminal from the same lazy module. The four-format replay pins verdict
digests captured in a detached worktree at `e6b29ee8`; one-byte mutation red. Second pass (M3b,
root-required): the pause settled `created` from a manual "Finish Steps" button regardless of the
runner's state — dressing a stop as success; it now settles only on the V3 runner's observed
terminal proof under the skill-memory predicate, forwarded by one more observation-only prop on the
shell, and the host's only control is Close Steps. Carried to M4: the positional intake fence (a
structural guard at the provider-turn reservation) and the structural route identity (a driven
four-format replay through the one route). Bundle at the gate: Agent Run on-demand 632.61 / 642, non-Agent 346.71 / 356. The 17-test v3
browser file green, unmodified.

**M4 — landed 2026-09-16 at `b3cf7915`** after two passes (audits: accept-with-notes → accept-with-notes;
the first pass stopped on decision 7 and root ruled decision 16). One prompt — the reviewed goal field —
with one seat whose label follows the rung, a session-only pace beside it, the Autopilot panel's
disclosure, Make It, Stop and terminal block mounted in the intake region, `agentIntakeBlockerV1` as
one ordered line, and a pure four-way derivation (`autopilot/agentIntakeProofRule.ts`) that
dispatches: `task` → the editable copy, `each-mutation` → the reviewed tempo verbatim (no grant,
decision 17), `checked-local` → M3's route, `marked-region` → the pre-run Mark. Every autopilot-only
branch keys on the rule. The provider-turn guard is structural at both reservation sites and a
refused rung settles `unsupported`, not `budget`. The posture, its setter, `openAutopilotWorkspace`,
the header seat, Ask's second door and the ledger-hiding predicate are gone; the three regions and
the ledger render for every run; `expectNoReviewedControls` is inverted into `expectRungControls`;
the reviewed browser specs set the pace inside their two shared openers (zero lines changed in the
fourteen files that import them). The one-intake seam measured 22 ports and is priced in ADR 0068
§2 as invariant 6 allows. Census PASS on an unchanged baseline (a title-only regression caught and
fixed). Left for M4c by two needs-rulings and the audit: the reviewed run's spatial path still
settles with "Continue in Local Region Review" (re-home it onto M2's pause); the Procedure tab,
profile radio, `selectWorkspaceTab`, `AgentWorkspaceMode` and the mount stay because their removal
reaches `AgentRunWorkspaceOverlays.tsx`, `AgentRunSettingsDisclosure.tsx` (the radio is the only
route to `project-l`) and the colocation spec; the Make It seat keeps the primary-action marker
during a live task run; the two real-run browser cases (M2's counters, M3's rung D) are not written.

**M5 — landed 2026-09-16 at `a17d111d` (code) and the docs merge after it** (audits: accept-with-notes
both; the notes were the parallel ordering — the lanes ran beside M4 on the owner's instruction).
Seventeen files moved with `git mv` to `autopilot/steps/` (bodies byte-identical; the mount stays for
M4c), the `agent-learn` pin hoisted ahead of the `agent-run` prefix, the replay digests re-spelled;
`LOCAL_REGION_CLEANUP_MAX_REGIONS` declared in `spatial/localRegionCountBound.ts` and carried by the
ceilings table by import; the bundle report prints one satellite sub-line per Agent root. The three
manuals, the capability matrix and the automation doc (neither had ever named Autopilot), the
glossary (new rows: Make It, Pace, Mark, Steps, Keep / Undo, pause, grant, proof rule), the router,
PLAN and the spec index describe one surface with four rungs; the sweep's survivors are the
trust-dial, run-source and delegation senses of "posture". Root widened one sentence at merge (the
provider sources belong to the task, marked-region and reviewed-run rungs).

**M4c — landed 2026-09-16 at `51671d3a`** (audit: accept-with-notes). Ruling 5b: all four reviewed
spatial sites open M2's pause through one opener (`openRegionPauseForCurrentDocument(host)`, host
`'pre-run' | 'run'`) and return the pause outcome; a retained `select_rect` proposal rides in as
display-only advice; the Continue introduction, the capture controls, their handoff and six strings
are gone; the reviewed run stays paused after the pause settles and the person's own Review &
Continue / Stop decides (root accepts). Ruling 5c: the Procedure tab, `selectWorkspaceTab`,
`AgentWorkspaceMode`, the mount and the mode-tab primitives are gone; the radio offers Interactive S
and Project L; Review Saved Skill, the trust dial's setup and the skill library open the intake's
Steps host, which stays mounted hidden + inert because the admission shell's handoff receiver
claims synchronously at dispatch (the contract the tab mount carried). The marker: Make It carries
`data-agent-run-primary-action` only while no preview is rendered, mirrored from the stream
region's condition; seven cases count one marker per state. Ten further tab hunks in five specs
re-pathed; two perturbations (a tab switch away and back) no longer exist and were dropped with
their reason. Census lowered (lowContrast on 31 surfaces; phone inspector clipped 9→7). Bundle at
merge: Agent Run on-demand 629.39 / 642 with the satellite lines. Still recorded, not scheduled: the
two real-run counter cases are now in `autopilot-pauses.agent-run.browser.spec.ts` (PAUSES).

**M6 — landed 2026-09-17 at `0b24c007`** (audit: accept-with-notes; root ran the Autopilot and pauses
specs on the merged tree as the Playwright receipt). Decision 18 as written: one pace with three
positions (`dont-stop | plan | review`), `instant` derived from the pace and the route, the
apply-edits radio, Run Instantly, the exit button and the Plan Mode checkbox gone; the prompt is the
first thing on the screen with Mark a region and Steps beside it, the pace, the seat, one blocker
line and the disclosure under the seat (no section titled Autopilot — root also renamed its
accessible name), then Look; the two reference disclosures moved below the regions; the blank band
closed. The words follow the pace: the Output line says which of four things happens before the
press, the exact-snapshot sentence renders under the reviewed seat only, the footer names the task
rung's copy and 24 turns or Instant's four edits, the blocker names Make It, and the intake has no
visible heading (its accessible name is Agent Run). ADR 0070 amended (the default position on the
keyless seat is Instant; the gesture is Make It; the exit is the pace). Follow-ups recorded: no
direct 1440 × 900 first-screen measurement (the 390 × 720 pin is stricter); `AgentInstantPostureV1`
survives in lib with no UI reader.

## Closeout (2026-09-17)

The program's thesis holds on main: one door, one prompt, one pace, one seat whose label follows
the rung, pauses in place for a region and for a step list, reversal on every run, the files of the
folded rungs re-homed as satellites, the manuals in one vocabulary. Open after closeout: the
Linux browser canaries (CI7, in flight), a desktop first-screen pin, `AgentInstantPostureV1`'s
removal from lib, and the M2/M3 counter cases now proven in the browser by PAUSES.
