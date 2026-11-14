# 0088 — One Agent Surface: Consent Rungs Inside a Single Run

## Status

Superseded 2026-11-13 by [ADR 0101](0101-ask-only-ai-surface.md) for the retired reviewed-run workspace and Autopilot. The text below records the earlier decision.

Accepted for implementation, 2026-09-16, under the owner's direction: "rungs 1–3 aren't as good as
4 and 4 can replace them but inherit some qualities; they can be more cohesive and work with each
other better, not needing their own workspace." Symbol OAS-A is assigned 0088 by the committed
[One Agent Surface program schedule](../../.codex/north-star-one-agent-surface.md#adr-schedule).
Root reconciled the existing programs and reservations before this assignment; siblings may not
reuse it. The decision is recorded before any lane implements it, as AGENTS.md requires for a
change to the consent model.

## Context

The automation surfaces form a ladder of graduated authority (ADR 0008): Local Region Cleanup
(a person marks a region and chooses one of three bounded treatments; mask authority under
ADR 0008 § Mask Authority), Reviewed Procedures (a closed step language reviewed per mutation;
ADR 0005–0007), Agent Run's Ask / Watch / Decide (a planner proposes bounded operations under
consent; ADR 0004, 0024, 0026, 0028, 0034, 0062, 0075), and Autopilot (one prompt to an editable
copy under a memory-only task grant; ADR 0087). Read from the code rather than the manuals, the
rungs are not four places: Reviewed Procedures is a tab panel inside the Agent Run workspace
(then `agentRun/reviewed/ReviewedProcedureWorkspaceMount.tsx`, gated on `workspaceMode === 'procedure'`; removed by M4c — the shell's one host is `agentRun/autopilot/steps/StepsPauseWorkspace.tsx`),
Autopilot is a two-value posture (`agentRunPosture: 'reviewed' | 'autopilot'` in
`src/lib/shell/agentWorkspaceLayout.ts`) rendered by one ternary in the same workspace, and Local
Region Cleanup is a full-screen early return inside AI Treatment's workspace with no route,
command id or menu entry of its own. A user meets five vocabularies, three consent shells and
four ways in. A spatial goal typed into Autopilot ends the run as `unsupported` at three sites in
`AgentRunWorkspace.tsx` because ADR 0087 refuses, in writing, to let manual and reviewed-local
spatial capabilities become autonomous "merely because the model requests them."

That refusal is right and this decision keeps it. What changes is where the ladder lives.

## Decision

**The ladder stops being a set of destinations and becomes a declared field on the task grant.**
One intake (the one prompt) mints one grant — for the rungs that consume one: `task`, `marked-region` and `checked-local`; under `each-mutation` the reviewed run's own preview consent governs and no grant is minted (amended 2026-09-16, decision 17) — carrying
`proofRule ∈ { 'task', 'each-mutation', 'marked-region', 'checked-local' }`, derived from what the
person supplied beside the prompt: nothing, a slower pace, a marked region, or a step list. A run
may **pause in place** into a reviewed moment — mark or accept a region, bind a role, approve a
span — and the pause mints its own *existing* one-use capability beside the grant
(`approvedMaskAuthority` V1/V2 for a region; `mintAgentProcedureReviewActivationV3` for a step
list). **A pause narrows; it never widens.** The run's identity, counters and grant survive the
pause; the pause consumes no turn, no provider request and no mutation attempt.

There is no fifth workspace, no widening of `agentAutopilotCallDomain.ts` (its sixteen tools and
literal id sets govern `task` only), no merge of the two Reviewed Procedure runner components, and
no format break: `agent-procedure-v1`, `-v2`, `-v3` and `procedure-envelope-v1` stay readable with
no upgrade path, and all four spatial receipt formats stay writable and identical.

### Closed grammar

- `task`: `AUTOPILOT_TOOLS_V1` in `agentAutopilotCallDomain.ts`, unchanged; the per-call exact-call
  proof may replace only the literal goal-language or value requirement.
- `each-mutation`: the `interactive-s` profile budget of ADR 0008, unchanged; the exact-call proof
  is refused outright under this rule (amended 2026-09-16 for M4): the per-mutation preview consent
  is the witness, so the reviewed run's goal-language policy applies verbatim.
- `marked-region`: the three named treatments (Content-Aware Fill, Opaque Cover, Regional Blur),
  ≤ 8 rectangles, ≤ 50 % coverage, the Regional Blur source bound; the exact-call proof is refused
  outright under this rule and while any selection is active.
- `checked-local`: the Procedure V3 compiler's closed grammar and the `procedure-m` profile
  (16 mutations, spans ≤ 4); the exact-call proof is refused outright under this rule.

Catalog growth widens none of them: no spatial tool, no content-aware fill and no procedure import
ever enters `AUTOPILOT_TOOLS_V1`.

### Invariant proof

1. A pause's capability is minted by a human gesture on an exact preview of an exact document at
   an exact revision and consumed before its first `await`; the grant is neither a prerequisite for
   it nor a substitute. The model cannot reach `marked-region` or `checked-local` at all.
2. A pause consumes no turn, request, observation or mutation attempt; the 24 / 2 / 8 / 12 / 6-min
   ceilings in `agentAutopilotLimits.ts` are unchanged and still spent before their async boundary
   and never refunded.
3. ADR 0008's profile budgets are verbatim; only `procedure-m`'s `surface` field moves.
4. Exactly one production minting site for the grant (`agentAutopilotTaskGrant.authority.test.ts`);
   the `proofRule` field is set there and nowhere else.
5. Every command id keeps its recorded parity tier; no `reviewed-local` row moves, because the
   pause keeps the human in the target-choosing role. The one door reuses `editor.window.agent-run`;
   no id is added or removed.
6. New code lands as a satellite under ADR 0068 §4.6 (≤ 12 closure ports by
   `scripts/measure-closure-ports.ts`) or the seam's price is recorded in ADR 0068 §2 first.
7. Generated artifacts (`docs/generated/*`, `automation-agent-kit/*`) are regenerated by their
   scripts; byte-identity of `automation:artifacts:check` across the program is the receipt that no
   tool was added.

### Receipt

The per-root bundle report naming each satellite; a four-format fixture-replay test admitting one
stored `agent-procedure-v1`, `-v2`, `-v3` and `procedure-envelope-v1` with verdicts identical to
the tree before the change; a two-direction mutation proof per rewritten source-as-text scanner;
the named inversion of `autopilot.agent-run.browser.spec.ts`'s `expectNoReviewedControls` into an
exhaustive per-rung presence list; `agent:parity:check` clean with no tier change; the mutation
receipt on `deriveAgentAutopilotCallProofV1`'s refusal under `marked-region` and `checked-local`.

## Relationship to existing decisions

Supersedes nothing. Amends **0008** (surface names only; budgets, Mask Authority and
`srgb8-rgba-absolute-v1` untouched), **0087** (adds the pause clause; export receipts and rollback
enter the grant's run; the spatial carve-out survives as mode-gated admission rather than
model-requested autonomy), **0068** (§2 records the intake, region-pause and steps-pause seams;
§4.6 governs where they land), **0070** (decision 18: the keyless Instant seat is reached by the pace's *Don't stop* position and exited by *Review each edit*; its admission, work and persisted-policy clauses are verbatim), **0013** (Plan Mode is the pace's middle position, not a checkbox; the plan still gates), and **0024** (the agent-lazy root now carries the region and steps
surfaces; its root is re-priced by measurement, never relaxed by category). **0004, 0005, 0006 and
0007** stay in force unamended — their execution contracts do not change; only where a person
reaches them does.

## Required proof

Each milestone of the program lands under the repository's one gate with the receipts above named
in its integration record. A milestone that cannot produce a receipt is not landed; a seam that
measures over twelve ports is priced in ADR 0068 §2 before it is built; a fence that measures over
its budget is escalated under `docs/agents/bundle-audit.md` § 5.2, never absorbed.
