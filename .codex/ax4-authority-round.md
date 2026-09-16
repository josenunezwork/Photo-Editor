# AX4 — The authority round: eight ADRs, written once, coherently

**Written 2026-08-27 by the planning session (Claude), for implementation by Codex.**
Six of the AX program's headline features are blocked by *written positions*, not by missing code.
Each position is a paragraph somebody committed on purpose, with a rationale, usually pinned by a
test. A lane told to "just build the feature" hits the paragraph, and then does one of two bad
things: deletes the guard and ships, or stalls and burns a worktree. Both happened often enough in
this repo that `AGENTS.md:349-354` carries two separate rules about it.

This lane's job is to move the paragraphs, before any lane needs them moved. Eight ADRs —
`0058`…`0065` — assigned by `.codex/north-star-agent-experience.md:148-160`. Written **together**, by
one reader, in one pass, so that the consent policy in ADR 0061 (segment preview consent) and the
consent policy in ADR 0062 (pre-authorized repair) and the consent policy in ADR 0065 (durable
graduation) are the *same* policy, expressed three times, rather than three lanes' three private
guesses at what "narrow the human decision without deleting it" means. That coherence is the whole
product of this lane. Splitting it across six later lanes is what the round exists to prevent
(north-star §3.5, §10.3).

**This lane writes no product code.** No `src/`, no `tests/`, no `scripts/`, no
`docs/AUTOMATION.md`. It emits zero bytes into any JS chunk, mints no provider tool declaration, and
does not touch `AgentRunWorkspace.tsx`. Its deliverable is eight decision documents and a small
`AGENTS.md` amendment, and its gate is `npm run docs:check`. If you find yourself editing a `.ts`
or `.tsx` file, you have left the lane.

## Binding lane rules (these override anything below them)

1. **READ FIRST**, in this order: `AGENTS.md`; `docs/agents/spec-authoring.md`;
   `.codex/north-star-agent-experience.md` (§2, §3, §4, §7 are binding on this spec);
   `.codex/imp61f-proposal-identity-and-grammar.md` (the exemplar for evidence density);
   `docs/adr/0056-bounded-transport-retry-on-rate-limit.md` and
   `docs/adr/0057-layer-mask-goal-grammar.md` (the two template precedents); then the nine governing
   ADRs enumerated in §1.9. Where this spec and `AGENTS.md` disagree, `AGENTS.md` wins and you stop
   and say so in your report.
2. **Do NOT edit `PLAN.md`.** The orchestrator writes every `PLAN.md` entry after verifying. Put the
   paragraph you would have written into your final report, using the
   `## Agent-experience AX4 — <title> (<date>) <emoji>` heading form
   (`.codex/north-star-agent-experience.md:302-303`).
3. **Do not touch any file outside §4 File ownership.** In particular: no `src/**`, no `tests/**`,
   no `scripts/**`, no `docs/AUTOMATION.md`, no `CHANGELOG.md` (this lane alters no behaviour, so
   there is nothing to change-log), no `docs/generated/**`, no `automation-agent-kit/**`.
4. **Spec-then-falsify.** Every `file:line` below was read against the working tree at `main` @
   `102fb644` on 2026-08-27 and is still a hypothesis. When one dies on contact, record it *here*,
   in this file, as a dated blockquote —
   `> **DEVIATION (implementation, 2026-08-27): …**` — with the true `file:line` and what you wrote
   instead. Do not silently build the specced design anyway; do not silently substitute your own.
5. **Never weaken a fail-closed test to make it pass.** No test in this repo may be edited by this
   lane at all (§4). Where an ADR *authorizes* a future lane to convert a guard assertion, the ADR
   must name the assertion by `file:line`, state the exact converted form, and say that conversion —
   never deletion — is what is authorized. See §3.2.
6. **Never delete an `eslint-disable` comment.** Not reachable from this lane's file set, and stated
   anyway because it is a standing rule (`.codex/north-star-agent-experience.md:291-292`).
7. **No ADR written here may mint a provider tool declaration, and at least one must say so out
   loud.** `MAX_AGENT_PROVIDER_TOOL_DECLARATIONS_V1 = 20` at
   `src/lib/automation/agent/agentProviderTurn.ts:502`; the fixed set is 17 plus one conditional
   `propose_plan` = 18; headroom is 2 and Frontier **M6 owns the raise**. If any decision you are
   drafting seems to require a nineteenth declaration, **stop and escalate in your report** rather
   than writing the permission into an ADR.
8. **Numbers come from the north-star §4 table only.** `0047-0053` are RESERVED for Frontier M2-M7.
   `0019` was never minted and is a permanent gap. Do not invent, recycle, or renumber. If you
   believe a ninth decision is needed, name it in the report and leave it unnumbered (§5.2).
9. **Use the IMP61-era template**, and give **every** one of the eight all eight sections:
   `## Status` · `## Context` · `## Decision` · `## Alternatives considered` · `## Consequences` ·
   `## Verification boundary` · `## Rollback` · `## References`. Note that neither precedent has all
   eight (`0056` has no Verification boundary; `0057` has no References) — this spec requires the
   full set anyway, and that requirement is an acceptance criterion (§6.4).
10. **There is no `Proposed` status in this tree.** A provisional record says so in prose, the way
    `docs/adr/0056-bounded-transport-retry-on-rate-limit.md:23-26` does. See §3.1 for the exact
    Status shape required.

> **DEVIATION (implementation, 2026-08-27):** this spec file did not exist in the lane worktree at
> start — the AX specs were untracked in the primary checkout, so branching from `main` @ `102fb644`
> carried none of them. The orchestrator copied this file and `.codex/north-star-agent-experience.md`
> into the worktree mid-lane; both are committed on this branch so these deviation records survive.

> **DEVIATION (implementation, 2026-08-27):** per the ORCHESTRATOR AMENDMENT in §2.2, the lane wrote
> **seven** ADRs, not eight: 0058, 0060, 0061, 0062, 0065, 0066, 0067. 0063 and 0064 were not written
> (released by their consuming lanes); **0059 was not written** — AX8's no-figure recommendation was
> re-verified against source by this lane and found correct (ADR 0025 contains no "never a figure"
> rule; `agentRunBurndown.test.ts:508,515` and `AgentRunCompareDialog.test.tsx:349-350` are extended,
> not inverted, by count-only disclosure; an estimate fails on unobservable billing, unbounded image
> input tokens, and a stale price table with no red gate). §6's criteria 1, 3, 8 and §7's mutation
> file references apply to the seven files actually written; criterion 8 is vacuous with no 0059.
> The §3.11 `AGENTS.md` bullet was adapted to record the amended envelope (0058–0067, 0059 unminted,
> 0063/0064 released) rather than the pre-amendment `0058`–`0065`.

---

## 1. Evidence

Everything below was read this session. Where the brief handed me a `file:line` that did not survive
the read, the correction is stated inline and repeated in §9.

### 1.1 The numbering ground truth

`ls docs/adr/` (2026-08-27) runs `0001`…`0018`, then `0020`…`0046`, then `0056`, `0057`. Verified
absent: `0019` (permanent gap), and `0047`–`0055` inclusive. **Highest in use: 0057.** So `0058`–
`0065` are free on disk, exactly as `.codex/north-star-agent-experience.md:146-148` claims.

There is **no ADR index file** — `ls docs/adr/README*` returns nothing, and the only inbound link to
`0057` in the whole tree is from inside `0056` itself
(`docs/adr/0056-bounded-transport-retry-on-rate-limit.md:25`). `0056` has **zero** inbound links.
So a new ADR needs no registration anywhere; it is discovered by `scripts/check-docs.ts`'s directory
walk (`:163-169`), which exists precisely because a hand-maintained list "silently excluded whatever
nobody remembered to add — … ADRs 0002-0012 among them (ADR 0011 had zero inbound links and nothing
noticed)" (`scripts/check-docs.ts:157-161`).

**The two Status precedents, verbatim.**
`docs/adr/0056-bounded-transport-retry-on-rate-limit.md:5-7`:
```
**Accepted 2026-08-26** by the orchestrator under delegated authority. The number
is confirmed: 0047–0053 stay reserved for Frontier M2–M7, 0054 was released by
IMP61B, and 0055 remains assigned to the IMP61D spec.
```
`docs/adr/0057-layer-mask-goal-grammar.md:5-9`:
```
**Accepted 2026-08-26.** The IMP61 round assigned 0057 to this decision and the
orchestrator has confirmed the number: `docs/adr/` was contiguous through 0046,
0047–0053 stay reserved for the Frontier M2–M7 program, 0054 was released by
IMP61B, and 0055/0056 are assigned to the IMP61D and IMP61E specs — so 0057 is
free and does not double-book a sibling.
```
And the provisional-in-prose precedent, `0056:23-26`:
```
The IMP61 round originally assigned 0056 provisionally. No pre-existing `0056-*`
ADR occupied the number when this record was created, and [accepted ADR
0057](0057-layer-mask-goal-grammar.md) records 0056 as IMP61E's assignment,
but this record is not Accepted until the owner confirms it.
```

### 1.2 Position 1 — cost figures (→ ADR 0059)

**ADR 0025 in full** is `docs/adr/0025-cost-budgets-are-not-authority-budgets.md`. Its Decision
classifies budgets structurally: *cost budgets* are provider-capacity settings (turns, visual
observations, planning rounds, output tokens, dispatch interval) and "may be tuned to verified
provider capacity without a new authority ADR"; *authority budgets* are document-control settings
and "remain ADR-governed". Its review question: **"does raising it increase what the agent can
change without review?"** Nothing in ADR 0025 forbids a *number*. It forbids a number becoming an
axis of authority.

The **guard tests**. `src/lib/automation/agent/agentRunBurndown.test.ts:496-516`, the whole `it`
block, quoted from `:496` and `:507-515`:
```ts
  it('carries no cost, price, token, or quota figure anywhere in the projection', () => {
    …
    const serialized = JSON.stringify(burndown);
    expect(serialized).not.toMatch(/price|token|quota|usd|\$/i);
    // IMP30 lane R0-P3: "cost" now appears, but only ever as ADR 0025's budget
    // *kind* — a classification of an axis, never a figure. No key names a cost
    // and no numeric value is attached to the word.
    for (const match of serialized.match(/"[^"]*cost[^"]*"/giu) ?? []) {
      expect(match).toBe('"cost"');
    }
    expect(serialized).not.toMatch(/cost"\s*:\s*-?\d/iu);
  });
```
> **Correction to the brief:** the regex assertion is at `:508`, not `:507`, and the numeric-value
> assertion at `:515`, not `:516` (`:516` is the closing `});`). The block spans `:496-516`.

`src/ui/automation/AgentRunCompareDialog.test.tsx:345-351`:
```ts
  it('shows no currency figures, and says plainly that timings are not costs', () => {
    …
    expect(document.body.textContent).not.toMatch(/[$€£]|billing/i);
    expect(document.body.textContent).toContain('never a cost or a price');
  });
```
The brief's `:349` is exact.

**Falsification — token counters already exist in this tree, with ADR 0025 cited approvingly.**
`src/lib/automation/provider/anthropicNodeTransport.ts:437-449`:
```ts
/**
 * Reads the per-turn counters. A malformed counter yields zero rather than a
 * refusal: usage is cost telemetry (ADR 0025), and letting a bad counter fail
 * an otherwise valid proposal would make spending data an authority channel.
 */
export function anthropicTurnUsage(response: unknown): AnthropicTurnUsageV1 {
```
It returns `cacheCreationInputTokens`, `cacheReadInputTokens`, `inputTokens`, `outputTokens`. Its
consumer is the design-council path: `src/lib/automation/provider/councilDispatch.ts:94`
(`reportUsage`, "accumulates this call's cost telemetry") and
`src/lib/automation/studio/council/designCouncilBoard.ts:101-105`:
```
 * Cost telemetry comes from `context.reportUsage`, which only the port can call
 * because only the port sees the provider response. A port that never calls it
 * leaves the board's token counts at zero, and that is the honest reading: no
 * usage was observed. Nothing on the board reads those numbers back to decide a
 * status, an order or a value (ADR 0025).
```
So **ADR 0025's real, already-exercised boundary is the last sentence**: a figure may exist; nothing
may read it back to decide a status, an order, or a value. ADR 0059 does not have to invent that
line — it has to extend it to the Agent Run surface, where the two guard tests currently draw it one
notch stricter (no figure at all).

**What Agent Run's own transports report today: nothing.**
`grep -n "usage\|token" src/lib/automation/provider/agentBrowserProviderTurn.ts` returns **zero
matches**. The BYO-key browser route (ADR 0046) reads no usage counters. Any Agent Run figure is
therefore either (a) harness-computed from local request/response sizes, or (b) a transport change
that this ADR is not authorizing. State that in the ADR.

### 1.3 Position 2 — auto-revert in the default posture (→ ADR 0062)

`src/ui/automation/AgentRunWorkspace.tsx:5135-5144`, verbatim:
```tsx
            // ADR 0026 default posture (Review Every Change). Nothing is
            // reverted here. An automatic revert would delete the Keep/Undo
            // decision the operator currently holds, and deleting a human
            // decision point is new agent authority that needs its own ADR.
            // So the decision module's `retry` is deliberately REFUSED and
            // rendered as an offer instead: the operator's click is what
            // performs the revert, and therefore what makes it *proven*, which
            // is the only thing a refund may rest on. The proof value below is
            // the hypothetical "if they undo it, is another attempt warranted?"
            // — it is a question, not a claim, and it refunds nothing.
```
The offer it guards is `:5145-5161` (`decideRepair('proven')` → `commitRepairOffer`). The brief's
`:5135-5144` is exact.

The ADR behind it is `docs/adr/0026-repair-attempts-refund-on-proven-revert.md`, §Reachability:
"**The default posture is not automatic, and must not become so.** … Reverting it for them would
delete a decision point they hold today, and deleting a human decision point *is* new agent
authority no matter how bounded the retry is." and "**Making the default posture automatic requires
a new ADR.** It is a consent-model change, not a wiring detail, and this ADR does not authorize
it." ADR 0062 is that ADR.

The milestone-posture path that already ships is `AgentRunWorkspace.tsx:4850-4977`; its guard reads
`if (deferredToMilestone && outcomeEvaluation?.verdict === 'fail')` at `:4850`, with the ADR 0010
rationale at `:4851-4853`. Do not re-spec it (north-star §2 row 9).

### 1.4 Position 3 — per-document interactive review (→ ADR 0060)

`src/lib/automation/agent/agentAuthorityProfile.ts:7`, the type member, verbatim:
```ts
  | Readonly<{ version: typeof AGENT_AUTHORITY_PROFILE_VERSION; id: 'project-l'; surface: 'project-batch'; maxTargets: 1000; maxMutationsPerTarget: 16; maxMilestoneTargets: 25; proofRule: 'canary-target-milestones' }>;
```
and `:47`, the frozen value, identical in every field. The union at `:3` is
`'interactive-s' | 'procedure-m' | 'project-l'`; `parseAgentAuthorityProfile` at `:50-53` resolves
only by `id` against the frozen `profiles` record, so **adding a fourth profile is additive** and
does not disturb the existing three. The file's header at `:1` is the standing caveat:
`/** Wire-only authority profiles. A parsed profile is a policy description, never consent. */`

### 1.5 Position 4 — histogram / chroma outcome assertions (**no AX number**)

`src/lib/automation/agent/agentOutcomeAssertion.ts:88-92`, verbatim:
```ts
  // ADR 0031 additions — only the honestly verifiable scalars from the new
  // observation metrics: per-zone means, gray-world white-balance ratios (bp
  // of 2.0, 5,000 = balanced), and the perceptual checkpoint delta (bp of
  // ΔE00 = 100). Histogram bins, clip shares, and chroma percentiles stay out
  // on purpose: they are diagnosis surfaces, not outcome targets.
```
> **Correction to the brief:** the rationale is at `:88-92`, not `:90-93`. `:93-98` are the six
> admitted metric rows it introduces; `:99` closes the frozen record.

**This position has no assigned AX ADR number.** `.codex/north-star-agent-experience.md:150-159`
maps eight numbers and none of them is this. §2 of the north-star (`:46`) says widening the metric
vocabulary "needs an ADR **amendment**, not a lane" — an amendment to ADR 0031. **Do not take
0066.** See §2.3 and §5.2.

### 1.6 Position 5 — naming a saved selection (→ ADR 0063)

`docs/AUTOMATION.md:1466`, verbatim:
> Addressing is an **ordinal slot**, 1 through 8, matching the model's own per-document cap. Never a
> name, never an id. A saved-selection name is user-authored text, and no user-authored text travels
> provider-ward; the tool also reports nothing back about the stored entry — not its name, not its
> bounds, and not how many entries exist. The provider therefore cannot discover a slot, only repeat
> one the person wrote in the run goal, and the goal proof refuses any call whose slot the goal does
> not state.

> **Correction to the brief and to north-star §2/§3.5:** this rule is at `docs/AUTOMATION.md:1466`,
> not `:1468`. Line `:1468` is a *different* rule — that an `invert` or non-`replace` mode must be
> proven "scoped to the load clause". Both matter to AX14; only `:1466` is the naming block.

Two neighbouring facts the ADR must carry: `:1470` — "slots are positional, so deleting an entry
renumbers every entry after it — a number remembered from an earlier session can be stale"; and
`:1474` — "Saving and deleting a selection are deliberately **not** agent operations."

**The already-consented geometry channel.** `src/ui/automation/runWorkspace/agentPreviewConsent.ts:38-56`
builds the ADR 0033 consent sentence, and `:44-48` shows a *rectangle in pixel coordinates* is
already a named, consented preview part:
```ts
  if (parts.crop) {
    names.push(
      `a close-up crop of the ${String(parts.crop.width)} × ${String(parts.crop.height)} px rectangle at (${String(parts.crop.x)}, ${String(parts.crop.y)})`,
    );
  }
```
This is the load-bearing evidence for ADR 0063's recommended answer (§3.6): a region brief expressed
as *an ordinal plus an already-consented crop* adds no new class of information to the wire.

### 1.7 Position 6 — goal-text rewriting (→ ADR 0064)

The file is `src/ui/automation/runWorkspace/GoalComposer.tsx` (not `src/ui/automation/`). Its header
contract, `:42-53`:
```
 * - the **preflight badge** renders `agentGoalPreflight.ts`'s frozen verdict. …
 * - **starter chips** insert the catalog's own fixed draft text through
 *   `selectAgentCapabilityStarterV1`, which grants nothing and executes
 *   nothing;
 * - **recent goals** are read from the existing local-only IndexedDB run
 *   history (`agentRunHistoryStore.ts`), where the user's goal text is already
 *   retained. Nothing new is stored here and no second delete path is added —
 *   deleting stays in Run History, and the note beside the list says so;
 * - the **character counter** warns at the existing goal cap. It never
 *   rewrites or truncates what the user typed.
```

> **Falsification, and it changes ADR 0064's shape.** North-star §2 row 10 reads the sentence at
> `:52-53` as a whole-composer contract that the starter chips violate. Read in place, `:52-53` is
> the **fourth bullet**, and its subject is *the character counter* — "It" is the counter. The chips
> are the *second* bullet (`:45-47`) and they say what they do: they insert catalog draft text.
> `:638-648` confirms the mechanism is a wholesale `onChange(selection.composerDraft)`. So there is
> **no existing contract forbidding composition**; there is a contract about the counter, and a gap
> where the composer's transformation rule should be. ADR 0064 therefore *writes* a boundary that
> was never written, rather than *relaxing* one that was. Say this in the ADR's Context, and amend
> the header comment's wording rather than claiming a permission it never denied.

The upstream mailbox, for the ADR's Context: `src/lib/agentWorkspaceGoalDraft.ts:12-18` —
"Publishing a draft starts nothing. No run begins, no plan is prepared, no consent is granted, and
no authority of any kind is transferred." — with the cap at `:35`
(`AGENT_WORKSPACE_GOAL_DRAFT_CHAR_CAP = 2_000`).

### 1.8 The Assignment (→ ADR 0058) and segment-scoped preview consent (→ ADR 0061)

**Assignment — the two precedents for "a durable object that carries no authority."**
`src/lib/automation/project/jobs/interactiveRunCheckpoint.ts:87-92`:
```ts
  readonly reload: Readonly<{
    readonly phase: InteractiveRunReloadPhase;
    /** A parsed checkpoint is metadata only and can never grant execution. */
    readonly executionAuthority: 'none';
    readonly uncertainQuarantine: boolean;
  }>;
```
`executionAuthority: 'none'` is a **literal type**, not a runtime flag — the shape cannot express
authority. That is the strongest available model for ADR 0058. The second precedent is the goal-draft
mailbox quoted in §1.7 (`agentWorkspaceGoalDraft.ts:12-18`).

The behaviour ADR 0058 must license a change to: `AgentRunWorkspace.tsx:7308-7318`, where resume
**clears**:
```tsx
          runIdRef.current = null;
          runGoalRef.current = null;
          runDocumentRef.current = null;
          setGoal('');
          setAgentWorkspaceComposerOccupied(false);
          setResultConversation(null);
          setStage('idle');
          setStatusCode('run-cleared');
```
and the safe-boundary autosave that already ships at `:7111-7124`, whose comment at `:7108-7110`
reads "This is intentionally metadata-only; it never hydrates a proposal or authority back into
state." **Do not re-spec the checkpoint** (north-star §2 row 2).

**Segment consent — ADR 0023's shipped shape.**
`docs/adr/0023-standing-preview-consent.md` Decision, five numbered items: (1) scope enum
`'generation' | 'plan'`, default `'generation'`; (2) grant surface is exactly one **default-unchecked**
checkbox on the plan approval card, "No other surface may create it; it cannot be pre-checked,
persisted, or defaulted on by any setting"; (3) lifetime bound to the approved plan's identity;
(4) a persistent chip with one-click revocation; (5) capture pipeline unchanged.

The implementation, `src/ui/automation/runWorkspace/agentPreviewConsent.ts`:
```ts
/** The only two preview-consent tempos. Generation remains the default. */
export type AgentPreviewConsentScopeV1 = 'generation' | 'plan';           // :3-4
export interface AgentPlanPreviewConsentGrantV1 {
  readonly scope: 'plan';
  readonly documentId: string;
  readonly runId: string;
  readonly approvedAtMs: number;                                          // :6-11
}
```
`grantAgentPlanPreviewConsentV1` at `:70-88` refuses unless `checkboxChecked !== true` is false and
the plan is `approved` with valid ids — with the comment at `:66-69`: "The checkbox is intentionally
an explicit argument. There is no exported implicit/default grant path". Liveness at `:95-119` dies
on status, document id, run id, `approvedAtMs`, and `AGENT_RUN_PLAN_MAX_AGE_MS` age.
**Note what is absent: any count.** The plan grant auto-consents an unbounded number of observations
within the plan's own `maxVisualObservations`. The north-star's "explicit observation allowance"
(`:155`) is therefore genuinely new, and is the one thing ADR 0061 adds beyond re-scoping.

> **DEVIATION (implementation, 2026-08-27):** two line references in the table below drifted. The
> ADR 0010 row's quote "Bounded in-session lifetime; an abandoned tab must not hold a live grant" is
> at `agentOperationAllowlist.ts:99`, not `:93` (the file grew; ADR 0014's own §Context carries the
> same stale `:93` and was not edited by this lane). The ADR 0023-adjacent liveness function spans
> `agentPreviewConsent.ts:95-120`, not `:95-119`. ADRs 0058/0061/0065 cite the corrected lines.

### 1.9 The governing set, named

Each of the eight ADRs must state its relationship to these **by name**. Verified this session:

| ADR | the sentence that binds an AX decision |
| --- | --- |
| 0010 | grants are "review timing, not authority"; closed non-destructive class vocabulary; `agentOperationAllowlist.ts:93` "Bounded in-session lifetime; an abandoned tab must not hold a live grant" |
| 0014 | strictness ranks `allow < ask < block`; a persisted **policy** is legal precisely because "a stale persisted policy cannot resurrect authority" — the inverse holds for a grant |
| 0020 | mutation count is the authority boundary; a flat raise "directly widens the amount of provider-directed editing possible in one reviewed segment" |
| 0021 | plan step v2 `{tool, targetKind, operation?}`; `ADR_0010_NON_DESTRUCTIVE_CLASSES` widened by exactly three literals; the approved plan card **is** the re-timing consent |
| 0022 | plan-derived budget, `maxVisualObservations = maxMutations + 1` capped at 9, computed once at approval and never grown mid-plan |
| 0023 | the five Decision items quoted in §1.8 |
| 0025 | the cost/authority split and the review question quoted in §1.2 |
| 0026 | refund requires a **proven** revert; `MAX_AGENT_REFUNDED_ATTEMPTS = 8`; "a retry is not a standing authorization"; the default-posture paragraph quoted in §1.3 |
| 0031 | three additive request fields; "**No free text crosses the wire**" (`:58`); the invariant "a value the operator never typed can never execute" (`:86-87`) |
| 0034 | shipped presets are system constants that "pass the same closed parser the equivalent direct tool call would face" |
| 0046 | `agentic` artifact only; a *user-supplied* key; "A shipped key … remains forbidden, in every mode, absolutely"; "No provider-quality claim is made" |

### 1.10 What the gates actually check about this lane's files

- `scripts/check-docs.ts:163-171` walks **`README.md` plus every `.md` under `docs/`** — so all eight
  new ADRs are link-checked the moment they land, with no registration step.
- `:315-325` — for every markdown reference: an image with blank `alt` throws
  (`"contains an image without useful alt text"`), and every local target is resolved by
  `assertExactPath`.
- `:239-241` — path resolution is **case-exact**:
  `` throw new Error(`Path case mismatch: expected ${part}, found ${caseInsensitiveMatch} in ${current}`) ``.
  On macOS's case-insensitive filesystem this is the only thing that catches a wrong-case link.
- **`AGENTS.md` is *not* in `markdownFiles`** (`:171`), so its links are not resolved by this gate.
  It *is* machine-read twice: `documentedSourceDirectories` parses the `## Directory layout` fenced
  tree (`:39-90`, throwing on a malformed entry, bad indentation, or an out-of-sync tree), and
  `:458-471` asserts AGENTS.md "mirrors every token in `src/theme/tokens.css :root`".
  **Your amendment must not touch either region.**
- `src/ui/automation/AgentRunWorkspace.regions.test.ts:21-30` collects `.tsx` files only, under
  `src/ui/automation/runWorkspace` plus the workspace file itself (`:41`). **A markdown file that
  quotes a `REGION_MEMBERSHIP` marker string is harmless** — the matrix at `:43-68` is scanned only
  against that `.tsx` universe. This falsifies the generalized form of the brief's warning; the trap
  is real for a new `.tsx` module and does not reach this lane.
  (Also: the matrix has **five** entries, not three — `AgentRunReceiptRegion.tsx` at `:66` and
  `AgentRunHistoryRegion.tsx` at `:67` are members too.)

---

## 2. Authority

### 2.1 Does this lane need an ADR? It *is* eight ADRs.

There is no charter argument to make. `AGENTS.md:352-354` — "**New agent authority requires an ADR
first** (export, network, filesystem, spatial, cross-document, or any consent-model change) — follow
the ADR 0004–0008 pattern: closed grammar, invariant proof, receipt" — is the rule this lane exists
to satisfy, in advance, for six later lanes.

### 2.2 The numbers, and what each must decide

Assigned by `.codex/north-star-agent-experience.md:150-159`. **Take these and no others.**

| number | file (create at this exact path) | consuming lane |
| --- | --- | --- |
| 0058 | `docs/adr/0058-agent-assignment-record.md` | AX6, AX9 |
| 0059 | `docs/adr/0059-run-cost-disclosure.md` | AX8 |
| 0060 | `docs/adr/0060-per-document-interactive-review.md` | AX17 |
| 0061 | `docs/adr/0061-segment-scoped-preview-consent.md` | AX23 |
| 0062 | `docs/adr/0062-preauthorized-repair-default-posture.md` | AX25 |
| ~~0063~~ | **DO NOT WRITE — released 2026-08-27** | AX14 |
| ~~0064~~ | **DO NOT WRITE — released 2026-08-27** | AX10 |

> **ORCHESTRATOR AMENDMENT (2026-08-27), binding and overriding every 0063/0064 instruction below.**
> Both lanes reached their own §2 and *declined* their number, with arguments this session accepted:
> **AX14** designs entirely within ordinal slots — the wire and the policy are byte-identical, so the
> question 0063 exists to answer is never asked. **AX10** ships an append-only interview, which is
> strictly narrower than behaviour already shipping without an ADR (four existing paths overwrite the
> whole textarea on one click); §1.7's own falsification of the `GoalComposer.tsx:52-53` citation is
> what dissolves the premise. **Write neither file.** Both numbers return to the free pool.
>
> Two numbers were *added* instead, and AX4 owns drafting both:
>
> | ADR | file | consumer | decides |
> | --- | --- | --- | --- |
> | **0066** | `docs/adr/0066-centaur-turn-human-step.md` | AX31 | A human-opened, single-use, scoped exception to the absolute document fence — **and** the loss of revertibility it causes (`agentRunRollback.ts:415`). `AgentRunWorkspace.tsx:5135-5144` says deleting a human *decision* point needs an ADR; removing a human *recovery* affordance needs one too. |
> | **0067** | `docs/adr/0067-numeric-verification-evidence.md` | AX22 | What may discharge the post-mutation evidence fence, and that a harness-computed verdict grants **no** authority beyond it — reconciling with `agentOutcomeAssertion.ts:22-27` invariant 2, which forbids the verdict being "accepted as an authority token". |
>
> Net: **eight ADRs to write, not eight as scheduled** — 0058, 0059 *(only if the owner rejects AX8's
> no-figure recommendation; see below)*, 0060, 0061, 0062, 0065, 0066, 0067.
>
> **0059 is conditional.** AX8 recommends shipping run *counts* the harness already computes, with no
> currency, no price table, and no estimate — which grants nothing, moves no bytes to a new recipient,
> and **extends** rather than inverts the two guard tests. If that recommendation stands, 0059 is
> unnecessary and must not be written. Draft it only on an explicit owner instruction to show a figure.
| 0065 | `docs/adr/0065-durable-trust-graduation.md` | AX24 |

The decision lists are §3.3 – §3.10. Filenames are *suggested* only in their slug; the **number
prefix is binding**. If you pick a different slug, report it, because six later specs will cite the
path.

### 2.3 What this lane must NOT number

The histogram/chroma position (§1.5) has no assigned number and must not receive one. If AX22
needs it, AX22 escalates for an amendment to ADR 0031, which is the ADR that admitted the six
neighbouring metrics. Write this refusal into ADR 0060's `## Alternatives considered` or its
`## References` so the next reader finds it where they will look — do **not** create a ninth file.

---

## 3. The decision

### 3.1 The required shape of all eight (binding)

Every file opens:

```markdown
# ADR 00NN: <Title Case Title>

## Status

**Accepted 2026-08-27** by the AX round orchestrator under delegated authority. The
number is confirmed against sibling reservations: `docs/adr/` is contiguous through
0046 and then 0056–0057; 0019 was never minted and is a permanent gap; **0047–0053
stay reserved for the Frontier M2–M7 program**; 0054 is released and 0055 remains
conditionally assigned to the IMP61D spec; and 0058–0065 are assigned as one block
to the Agent Experience program by `.codex/north-star-agent-experience.md` §4. This
record takes 00NN from that block, and no sibling AX record claims it.

<one paragraph, in prose, stating exactly what is provisional — modelled on
docs/adr/0056-bounded-transport-retry-on-rate-limit.md:23-26. At minimum: that no
lane has yet exercised this decision, that the implementing lane must record any
deviation against it, and that the record is not final until the owner confirms it.>
```

Then `## Context` (measured, with `file:line`), `## Decision` (numbered), `## Alternatives
considered` (each with the reason it lost), `## Consequences`, `## Verification boundary` (what a
future lane's tests must pin, and what this document does **not** claim — model on
`docs/adr/0057-layer-mask-goal-grammar.md:159-172`), `## Rollback` (concretely: which literal to
delete, and whether persisted data needs cleanup), `## References` (relative links to every governing
ADR named, `docs/AUTOMATION.md`, and `../../AGENTS.md` — model on `0056:204-209`).

**Two style rules, both enforced by criteria in §6:** every cited position is quoted **verbatim**
inside a fenced block or a blockquote with its `file:line`, never paraphrased-as-quoted; and every
relative link is exact-case (§1.10).

### 3.2 The single consent doctrine these eight must share

Write this sentence, or one that means the same thing, into every ADR that moves a review boundary
(0060, 0061, 0062, 0065):

> A decision may be **narrowed, counted, and made revocable**; it may not be **deleted**. An
> operator who could refuse a thing before must still be able to refuse it, with fewer gestures, and
> must be able to see how many gestures the harness is spending on their behalf.

That is the shape ADR 0023 already used (checkbox + chip + one-click revoke) and the shape ADR 0026
refused to leave (`:5135-5144`). Uniformity here is the product of writing the eight together.

Corollary, also binding on all eight: **a guard test is converted, never deleted.** Where an ADR
authorizes a future lane to change an assertion, it names the assertion by `file:line`, prints the
exact new assertion, and states that the negative it protects survives in the converted form.

### 3.3 ADR 0058 — The Assignment

Must decide, in this order:

1. **What an Assignment is:** a named, local-only, durable record above the run, owning an ordered
   chain of *segments*; each segment is one ordinary run. Suggested minimum fields: id, operator
   name, the brief text, the ordered segment ids, created/updated times. Nothing else.
2. **That it carries no authority — the load-bearing decision.** State it as a type-level property
   the way `interactiveRunCheckpoint.ts:90` does, i.e. the shape cannot express a grant. An
   Assignment is not consent, not a preview grant, not a session allowlist, not a plan approval, not
   a policy. Resuming an Assignment **re-prepares an exact preview and re-consents** (ADR 0023's
   grant dies with its run id; `agentPreviewConsent.ts:110-114`).
3. **What may persist and what may not.** Yes: the operator's own brief text (run history already
   retains goal text locally — `GoalComposer.tsx:48-51`), segment ids, local outcome summaries.
   No: provider responses, pending proposals, consent objects, session allowlist grants, provider
   keys, anything from `agentRunProtocol` that is a live authority value.
4. **Storage and the erase path.** `localStorage` under a `gimpshop:` key, *or* the existing
   `gimpshop-library` IndexedDB scope — and the ADR must say **which**, and cite
   `src/lib/hosted/localPrivacy.ts:26-28`'s prefix rule as the reason (ADR 0014 made exactly this
   argument). If IndexedDB, the ADR must say that `PRIVATE_DATABASES` (`localPrivacy.ts:16-24`)
   needs the name appended and that forgetting is the known failure.
5. **That the Assignment's name never travels provider-ward.** It is user-authored text; the rule at
   `docs/AUTOMATION.md:1466` generalizes. Only the brief text crosses, and only by the existing
   goal-text path that the operator submits.
6. **That budgets do not accumulate across segments.** Each segment mints its own ADR 0020/0022
   grant. An Assignment must never be a budget carrier; a ten-segment assignment is ten separately
   bounded runs, not one ten-times-larger run.
7. **Deletion.** Erase Local Data covers it; deleting an Assignment does not create a second delete
   path for run history (`GoalComposer.tsx:50-51` names that rule).

Deliberately **not** decided here: the close-guard/`beforeunload` question (AX9's own design), and
whether an Assignment ever runs unattended (that is AX20 under existing grants).

> **DEVIATION (implementation, 2026-08-27):** three citations in §3.3 drifted, and ADR 0058 carries
> the corrected ones: the `gimpshop:` prefix rule (`isGimpshopKey`) is `localPrivacy.ts:29-31`, not
> `:26-28`; `PRIVATE_DATABASES` is `localPrivacy.ts:19-27`, not `:16-24`. Storage decision taken:
> `localStorage` under a `gimpshop:` key (the first of the two options offered), for the erase-path
> reason — the IndexedDB option's append-to-`PRIVATE_DATABASES` step is the known forgettable
> failure, which is itself the argument for not taking that option.

### 3.4 ADR 0059 — Run cost disclosure

Must decide, in this order:

1. **Whether any figure may be shown.** *Suggested:* yes — but only as a **harness-computed
   estimate**, explicitly labelled an estimate in copy, never a provider-reported bill, and never an
   axis of `AgentRunBurndown`.
2. **That ADR 0025's structural split survives verbatim,** with the operative rule taken from the
   already-shipped precedent rather than invented:
   `designCouncilBoard.ts:101-105` — nothing may read a usage number back "to decide a status, an
   order or a value". Restate it for Agent Run: the estimate may never gate, throttle, refuse,
   reorder, or size anything.
3. **Which of the two guard tests actually inverts.** *Suggested, and this is a real design call:*
   **only one.** Keep `projectAgentRunBurndown`'s output figure-free so
   `agentRunBurndown.test.ts:508` and `:515` pass **unchanged** — the estimate lives on a separate
   disclosure surface, not in the burndown projection. Then
   `AgentRunCompareDialog.test.tsx:349`'s `/[$€£]|billing/i` refusal **also stays** (see 4), and what
   converts is at most `:350`'s `toContain('never a cost or a price')` — into an assertion that the
   dialog names the figure an estimate and still refuses currency. If you conclude both must invert,
   say so and print both converted assertions; do not delete either.
   > North-star `:153` says ADR 0059 "names the two guard tests it inverts". Inverting fewer is a
   > deviation in the safe direction — record it as a `> **DEVIATION …**` blockquote here and
   > justify it in the ADR's `## Alternatives considered`.
4. **That currency is forbidden outright.** No price table ships. A price table goes stale, and a
   figure in dollars is a claim about the operator's own provider account that this app cannot
   verify — the same class of non-claim ADR 0046 makes about model quality (`:155-157`).
5. **What the number is derived from, given that Agent Run reads no usage counters** (§1.2: zero
   `usage`/`token` matches in `agentBrowserProviderTurn.ts`). Either a local size-based estimate with
   a stated method and a stated error bar, or nothing. Reading provider `usage` on the browser route
   is a transport change this ADR does **not** authorize.
6. **That the estimate is never a budget.** It does not appear in `AgentRunBudgetV1`, whose "exact
   three-key wire and receipt shape" ADR 0025 pins, and it never appears in a receipt.

### 3.5 ADR 0060 — Per-document interactive review

Must decide, in this order:

1. **Supersede by addition, not by edit.** *Suggested:* add a **fourth** authority profile (e.g.
   `id: 'project-review-l'`, `surface: 'agent-run'`, `proofRule: 'each-target-review'`) and leave
   `project-l` at `agentAuthorityProfile.ts:7,47` **byte-identical**, so the existing batch path and
   its parse table are untouched. Name `canary-target-milestones` explicitly as the rule the new
   profile does not use, and say why (it proves the *canary*, not the *target*).
2. **That fan-out is harness-driven and mints no tool.** The traversal is local code; the provider
   sees one document per turn and never learns the target list. Restate
   `MAX_AGENT_PROVIDER_TOOL_DECLARATIONS_V1 = 20` (`agentProviderTurn.ts:502`) and that Frontier M6
   owns the raise.
3. **That per-target review is ADR 0008/0010 review timing applied per target, unchanged.** The
   canary's approval authorizes the canary. It does not authorize target 2.
4. **Literal ceilings for the new profile,** low enough that a human can actually review them —
   `project-l`'s `maxTargets: 1000` / `maxMilestoneTargets: 25` are batch numbers and are the wrong
   order of magnitude for an interactive surface. Print the literals in the ADR so a later widening
   is a visible edit against this document (ADR 0022's mechanism).
5. **Per-target budgets.** Each target's segment mints its own ADR 0020/0022 grant; nothing pools.
6. **Stop semantics.** Aborting at target N leaves N+1…M untouched, and the ADR states what the
   operator is shown about the boundary. No silent partial continuation.
7. **Its relationship to ADR 0036** (user-initiated File System Access write-back): *suggested* —
   none. Per-target work reviews in-app; existing write-back consent is unchanged and is not widened
   by traversal.
8. **Where the histogram/chroma refusal lives** (§2.3).

### 3.6 ADR 0061 — Segment-scoped preview consent

Must decide, in this order:

1. **One new scope member:** `AgentPreviewConsentScopeV1` becomes
   `'generation' | 'plan' | 'segment'`. Default stays `'generation'` — ADR 0023 Decision 1, verbatim.
2. **Exactly one grant surface, default-unchecked,** restating ADR 0023 Decision 2's sentence: "No
   other surface may create it; it cannot be pre-checked, persisted, or defaulted on by any setting."
   Name the surface (*suggested:* the segment's first consent card).
3. **Lifetime,** modelled on `agentPreviewConsent.ts:95-119`: bound to `{documentId, runId,
   segmentId, grantedAtMs}` and dead at segment end, budget cliff, continuation seam (new run id),
   Stop, drift teardown, and an age bound. **Never persisted** — this is a *grant*, and ADR 0010's
   prohibition plus ADR 0014's "a stale persisted policy cannot resurrect authority" (which holds
   only because a policy tightens) apply in full force.
4. **The counted observation allowance — the genuinely new part.** The grant declares a maximum
   number of auto-consented observations; the chip displays the remaining count; reaching zero
   returns the run to `'generation'` without a further gesture. ADR 0023's plan grant is *uncounted*
   (§1.8), so state plainly that this is stricter than the grant it extends.
5. **Revocation** returns to `'generation'` immediately; an in-flight observation completes; nothing
   else auto-consents. ADR 0023 Decision 4, verbatim.
6. **Capture pipeline unchanged** — same ≤768×768 bounds, same sha256, same receipt redaction; and
   the ADR 0033 parts sentence (`agentPreviewConsentPartsSentenceV1`, `agentPreviewConsent.ts:38-56`)
   is still rendered on the granting surface, because consent copy must name what rides.

> **DEVIATION (implementation, 2026-08-27):** §3.6 item 6's "same ≤768×768 bounds" is stale — ADR
> 0033 amended the capture ceiling to 1024 px (`MAX_AGENT_PREVIEW_EDGE_V1 = 1024`,
> `agentRunProtocol.ts:133-134`, whose comment reads "was 768 before the amendment"). ADR 0061
> decision 6 cites the ADR 0033 bounds by constant name at 1024, not 768. ADR 0023's own historical
> text still says 768×768 and was not edited.

### 3.7 ADR 0062 — Pre-authorized repair in the default posture

Must decide, in this order:

1. **Narrowed, never removed** (§3.2). The opt-in is **per proposal**, offered *before* the attempt,
   and authorizes exactly one retry of exactly that target.
2. **The revert must still be proven.** ADR 0026's refund rests on a success receipt from
   `agentMutationCheckpoint.ts`; an unproven or partial revert refunds nothing and ends the loop.
   A pre-authorized revert is still a *proven* revert or it is nothing.
3. **`MAX_AGENT_REFUNDED_ATTEMPTS = 8` and the non-convergence stop are unchanged.**
4. **Never sticky.** ADR 0026: "A retry is not a standing authorization." The opt-in does not
   persist, does not carry to the next proposal, and does not survive a segment or run.
5. **`destructive` / `external` confirmations are never pre-authorizable** — ADR 0026, verbatim.
6. **The record is untouched.** Every attempt, including a pre-authorized reverted one, stays in the
   journal and receipt ("Refunding a budget never erases a record").
7. **That the comment at `AgentRunWorkspace.tsx:5135-5144` is superseded in place, not deleted.**
   The implementing lane rewrites it to cite ADR 0062 and to state what the operator still decides.
   Say this in the ADR, because the tempting edit is to delete ten lines of rationale.

### 3.8 ADR 0063 — Region briefs

Must decide, in this order:

1. **Whether a region may be addressed by anything but an ordinal.** *Suggested:* **no.** The rule at
   `docs/AUTOMATION.md:1466` holds unchanged; region briefs ride ordinal slots 1–8.
2. **What crosses the wire.** *Suggested:* the ordinal, plus — only under ordinary preview consent —
   a bounded crop, which already crosses today as a named ADR 0033 consent part
   (`agentPreviewConsent.ts:44-48`). Nothing new in kind.
3. **The operator-facing name stays local.** The UI may show the person's own label; the label never
   enters a request, a receipt, or a journal entry.
4. **The stale-ordinal hazard is restated** (`docs/AUTOMATION.md:1470`) and a region brief must be
   read from the dialog rather than remembered.
5. **Saving and deleting a saved selection remain human menu commands** (`:1474`). A region brief
   mints no agent save operation.
6. **The goal proof still binds the slot** — "the goal proof refuses any call whose slot the goal
   does not state" (`:1466`), unchanged. Note also `:1468`'s clause-scoped proof for `invert`/`mode`,
   which AX14 will meet and which this ADR does not relax.

If evidence forces the opposite answer to (1), the ADR must state exactly what user-authored text
crosses, why the `:1466` rule is wrong, and which test pins the new boundary — and you should expect
to be told to stop instead. Report it rather than writing it quietly.

### 3.9 ADR 0064 — Goal composition

Must decide, in this order:

1. **Propose, never apply.** The composer may *offer* a transformed goal; applying requires an
   explicit operator gesture, and the original text is recoverable in one gesture.
2. **Fix the contract's wording, do not claim a relaxation.** Record §1.7's falsification in the
   ADR's Context: `GoalComposer.tsx:52-53` is the *character counter's* bullet, and starter chips
   already replace the textarea wholesale at `:638-648`. This ADR writes the composer boundary that
   was never written.
3. **The fabrication boundary.** A composition may reorder or segment text the operator wrote, and
   may insert terms from a closed local vocabulary the operator explicitly picked (starter drafts,
   capability names, ordinals). It may **never invent a parameter value**. ADR 0014's
   parameter-mention proof stays the floor; a composer that could name a number the operator did not
   pick would manufacture authority, which is exactly ADR 0031's invariant ("a value the operator
   never typed can never execute", `0031:86-87`).
4. **Composition is local.** No provider round-trip composes a goal. The keyless local planner is
   permitted; a provider call is a different ADR.
5. **Proof runs on the submitted text**, exactly as today. There is no "original intent" side channel
   and no second text that the policy sees.
6. **The header comment at `GoalComposer.tsx:40-56` is amended, not deleted,** by the implementing
   lane, to state the true, wider contract.

### 3.10 ADR 0065 — Durable trust graduation

This is the hardest of the eight, because a persisted relaxation is precisely what ADR 0010 forbids
and what ADR 0014's load-bearing argument depends on forbidding. Must decide, in this order:

1. **What persists is a track record, not a grant.** An append-only local history of outcomes per
   operation class. It can make a graduation **offerable**; it can never make one **live**. The live
   grant is still minted by an in-session human gesture and still dies with the tab
   (`agentOperationAllowlist.ts:93`).
2. **`agentOperationAllowlist.ts` gains zero edits,** so the persistence-prohibition test at
   `agentOperationAllowlist.test.ts:188-228` (`expect(touches).toEqual([])` across a full
   grant → revoke → expire cycle) keeps its exact meaning. ADR 0014's **one-way import rule**
   extends: the track-record module may import from the allowlist; the allowlist may never import
   from it.
3. **Expiry and revocation.** Every row expires; the operator can clear a class; Erase Local Data
   clears all of it (`localPrivacy.ts:26-28`).
4. **Storage:** `localStorage` under a `gimpshop:` key, for ADR 0014's erase-path reason, stated as
   the reason.
5. **Fail direction, stated explicitly because it is the *opposite* of ADR 0014's.** An unreadable or
   malformed track record means **no graduation is offered**. ADR 0014's malformed-policy resolution
   forces *more* review because a policy only tightens; a track record is grant-adjacent, so its safe
   direction is silence. A reader will confuse these two; say which is which in one sentence.
6. **Timing only, inside the existing closed class vocabulary.** A graduation moves review timing
   within `ADR_0010_NON_DESTRUCTIVE_CLASSES` as widened by ADR 0021's three literals. It never widens
   the class set, the operation vocabulary, or the mutation grant.
7. **Its relationship to the shipped alternative.** `agentTrustPolicy.ts:201-205` already accepts an
   active session allowlist grant in place of a Procedure M schedule; north-star §2 row 3 marks the
   "needs a Procedure M schedule" premise **stale**. The remaining delta is durability, and the ADR
   must say only that.

> **DEVIATION (implementation, 2026-08-27):** §3.10's citations drifted: the persistence-prohibition
> describe block is `agentOperationAllowlist.test.ts:193-233` (its `expect(touches).toEqual([])` is
> at `:228`) — the spec's `:188-228` starts inside the previous test; the allowlist-instead-of-
> schedule acceptance is `agentTrustPolicy.ts:196-205` with the allowlist branch at `:202-204`.
> ADR 0065 cites the corrected lines.

### 3.11 The `AGENTS.md` amendment

Small and surgical. *Suggested:* one new bullet at the end of `### Automation boundaries` (after
`AGENTS.md:174`) recording that the AX authority envelope is `docs/adr/0058`–`0065` and that a lane
implementing one records deviations in its own `.codex/` spec; and one clause added to the
`AGENTS.md:352-354` guardrail stating that **an ADR number is taken from its program's ADR schedule,
never chosen by scanning `docs/adr/`** — the failure mode `0056:5-7` and `0057:5-9` both had to
defend against. Keep the total addition under ~12 lines.

**Forbidden regions of `AGENTS.md`:** the `## Directory layout` fenced tree (parsed by
`scripts/check-docs.ts:39-90`) and the design-token mirror (`:458-471`). Touch neither.

### 3.12 What is deliberately NOT done

- **No product code, no tests, no `docs/AUTOMATION.md`.** ADRs decide; lanes implement. AX14 updates
  `AUTOMATION.md:1466`'s neighbourhood if and when it ships something.
- **No ninth ADR** for histogram/chroma metrics (§2.3).
- **No `CHANGELOG.md` entry.** Nothing user-visible changes in this lane.
- **No ADR for AX0–AX3.** Scanners, seams, and reserved bundle roots move no authority.
- **No decision about which lane implements what, or in what order.** That is the orchestrator's.
- **No claim that any of the eight is finally accepted.** Each says so in prose (§3.1).

---

## 4. Scope — file ownership

An implementer lane may create or edit **only** these:

- `docs/adr/0058-agent-assignment-record.md` *(new)*
- `docs/adr/0059-run-cost-disclosure.md` *(new)*
- `docs/adr/0060-per-document-interactive-review.md` *(new)*
- `docs/adr/0061-segment-scoped-preview-consent.md` *(new)*
- `docs/adr/0062-preauthorized-repair-default-posture.md` *(new)*
- `docs/adr/0063-region-briefs-ordinal-addressing.md` *(new)*
- `docs/adr/0064-goal-composition-boundary.md` *(new)*
- `docs/adr/0065-durable-trust-graduation.md` *(new)*
- `AGENTS.md` *(the §3.11 amendment only; never the Directory-layout fence or the token mirror)*
- `.codex/ax4-authority-round.md` *(this file — deviation blockquotes only)*

**Everything else in the repository is out of bounds**, including `PLAN.md`, every file under
`src/`, `tests/`, `scripts/`, `docs/generated/`, `automation-agent-kit/`, `docs/AUTOMATION.md`,
`CHANGELOG.md`, and every existing ADR `0001`–`0057`. If you believe one must change, stop and say so
in the report.

## 5. Out of scope — with reasons

1. **Editing any existing ADR.** An amendment in this tree is a *new* ADR that names the one it
   amends in its Status section (ADR 0021 amends three; ADR 0025 amends two; neither edits them).
   Editing `0025` in place would destroy the record of what was true before AX.
2. **Any ninth ADR number, including 0066.** §2.3. The histogram/chroma widening belongs to an
   ADR 0031 amendment, and the north-star did not schedule one.
3. **`0047`–`0053`.** Reserved for Frontier M2–M7. Taking one silently breaks a program that is not
   in the room.
4. **Product code of any kind.** Eight ADRs plus untested code is how a round produces authority
   movement nobody verified. The implementing lanes carry the tests.
5. **`docs/AUTOMATION.md`.** It is the operator-facing contract and is regenerated-adjacent in
   places; changing its ordinal-addressing prose before AX14 ships would make the doc describe a
   product that does not exist.
6. **A new provider tool declaration, or any prose that implies one is available.** Headroom is 2
   against a joint budget (`agentProviderTurn.ts:502`); Frontier M6 owns the raise. Lane rule 7.
7. **`PLAN.md`.** `docs/agents/spec-authoring.md:48-50` names lanes editing `PLAN.md` as "the one
   reliable source of merge conflicts". Hand the paragraph back instead.
8. **Deciding whether the owner will accept any of these.** Each ADR states its own provisionality;
   the lane does not lobby, and does not write "Proposed" (there is no such status here).
9. **Reconciling the north-star's own stale line numbers.** Four are corrected in §1 of *this* file
   and must be repeated in your report; the north-star document itself belongs to the orchestrator.
10. **Any decision about scheduling, unattended execution, or the tab-open constraint.** AX20 owns
    that, and it is a product-honesty question rather than an authority one.

## 6. Acceptance criteria

Each is independently checkable, and each names how.

1. Exactly eight new files exist under `docs/adr/`, numbered `0058`–`0065`, one per number.
   *Check:* `ls docs/adr/ | grep -E '^00(5[89]|6[0-5])-' | wc -l` prints `8`.
2. No number is double-booked and no reserved number is taken.
   *Check:* `grep -h '^# ADR ' docs/adr/*.md | sed 's/:.*//' | sort | uniq -d` prints nothing, and
   `ls docs/adr/ | grep -E '^00(19|4[7-9]|5[0-5])-'` prints nothing.
3. Every one of the eight Status sections names the reserved range and justifies its own number.
   *Check:* `grep -c '0047' docs/adr/00{58,59,60,61,62,63,64,65}-*.md` returns `1` or more for each
   of the eight files.
4. Every one of the eight carries all eight required headings.
   *Check:*
   ```bash
   for f in docs/adr/00{58,59,60,61,62,63,64,65}-*.md; do
     for h in Status Context Decision "Alternatives considered" Consequences \
              "Verification boundary" Rollback References; do
       grep -q "^## $h\$" "$f" || echo "MISSING [$h] in $f"
     done
   done
   ```
   prints nothing.
5. No ADR uses the word `Proposed` as a status.
   *Check:* `grep -n '^\*\*Proposed\|^Proposed' docs/adr/00{58,59,60,61,62,63,64,65}-*.md` prints
   nothing; each file instead contains a prose provisionality paragraph, named in the report.
6. Every position quoted in an ADR is quoted **verbatim from source**.
   *Check:* for each quoted source line, `grep -F "<the quoted line>" <the cited file>` returns a
   hit. The report lists each quote, its cited `file:line`, and the `grep -F` result.
7. Each of the eight names its governing ADRs by number in prose and links them in `## References`.
   *Check:* `grep -o '](0[0-9][0-9][0-9]-[a-z0-9-]*\.md)' docs/adr/00{58,59,60,61,62,63,64,65}-*.md`
   lists at least two governing links per file, and `npm run docs:check` resolves every one.
8. ADR 0059 names both guard tests by `file:line` and states, for each, whether it is preserved or
   converted — with the exact converted assertion printed where it converts.
   *Check:* `grep -n 'agentRunBurndown.test.ts\|AgentRunCompareDialog.test.tsx' docs/adr/0059-*.md`
   returns both, and the surrounding prose states preserve-or-convert for each.
9. ADR 0060 states that no provider tool declaration is minted and cites the cap.
   *Check:* `grep -n 'MAX_AGENT_PROVIDER_TOOL_DECLARATIONS_V1\|agentProviderTurn.ts:502' docs/adr/0060-*.md`
   returns a hit.
10. ADR 0064's Context records the `GoalComposer.tsx:52-53` falsification (§1.7).
    *Check:* `grep -n 'character counter' docs/adr/0064-*.md` returns a hit.
11. `npm run docs:check` is green, with every local link resolving at exact case and no image lacking
    alt text. *Check:* the command exits 0.
12. `AGENTS.md`'s machine-read regions are byte-identical.
    *Check:* `git diff AGENTS.md` shows no hunk inside the `## Directory layout` fenced block or the
    token-mirror region, and `npm run docs:check` is green (it parses both).
13. Zero files outside §4 are modified. *Check:* `git status --porcelain` lists only §4 paths.
14. The bundle is untouched. *Check:* `npx vite-node scripts/check-bundle-budget.ts` (after
    `npm run build`) reports the same three numbers as the baseline in
    `.codex/north-star-agent-experience.md:69-71`: `280.40 / 1117.30 / 521.09` kB.

## 7. Verification

Run the full battery in this order, because `AGENTS.md` is machine-read and a docs-only change can
still turn a gate red: `npm run lint` (0 errors; **33 warnings is the ceiling and must not grow**) ·
`npm run typecheck` · `npm run build` · `npx vitest run --no-file-parallelism` (baseline **871 test
files / ~11,158 tests / 1 skip**) · `npx vite-node scripts/check-bundle-budget.ts` (no npm alias
exists; it must follow `build`) · `npm run docs:check` · `npm run automation:check` ·
`npm run automation:artifacts:check` · `npm run agent:parity:check` · `npm run ui:contract:check`.
No e2e suite is relevant to this lane; say so rather than running one, and **never** run
`test:e2e:agent-run:live` (billed).

**The mutation script. A gate that has never been red is not trusted here.** Perform each, record
the exact failure text, then **restore byte-identically** (`git diff` empty for that file
afterwards, and say so).

- **M1 — a broken relative link.** In `docs/adr/0059-…md`, change one governing-ADR link target from
  `0025-cost-budgets-are-not-authority-budgets.md` to `0025-cost-budgets.md`.
  **Expected red:** `npm run docs:check` throws from `assertExactPath`
  (`scripts/check-docs.ts:239-244`) naming the missing path. Restore byte-identically.
- **M2 — a wrong-case link.** In `docs/adr/0061-…md`, change a link target's case, e.g.
  `0023-standing-preview-consent.md` → `0023-Standing-Preview-Consent.md`.
  **Expected red:** `docs:check` throws `Path case mismatch: expected …, found … in …`
  (`scripts/check-docs.ts:240-241`). This is the mutation that proves the case rule is live on a
  case-insensitive macOS filesystem, where a naive `existsSync` would pass. Restore.
- **M3 — image alt text.** Only if any of the eight embeds an image. *Expected:* none does — ADRs in
  this tree are text-only. **If you embed none, do not fake this mutation:** state in the report
  that M3 was not performed because no ADR contains an image reference, and that
  `scripts/check-docs.ts:316-318` is therefore unexercised by this lane. That is an honest non-claim,
  not a gap to paper over.
- **M4 — a double-booked number.** Temporarily retitle `docs/adr/0060-…md`'s H1 to `# ADR 0059: …`.
  **Expected red:** criterion 2's command,
  `grep -h '^# ADR ' docs/adr/*.md | sed 's/:.*//' | sort | uniq -d`, prints `# ADR 0059`. Restore.
  (Note this is a *grep*, not a repo gate — no shipped script checks ADR numbering. Say so.)
- **M5 — a missing required heading.** Delete `## Verification boundary` from
  `docs/adr/0062-…md`. **Expected red:** criterion 4's loop prints
  `MISSING [Verification boundary] in docs/adr/0062-…md`. Restore.
- **M6 — a paraphrase presented as a quote.** In `docs/adr/0060-…md`, change one character inside the
  verbatim quote of `agentAuthorityProfile.ts:47` (e.g. `maxMilestoneTargets: 25` → `: 20`).
  **Expected red:** `grep -F "<the quoted line>" src/lib/automation/agent/agentAuthorityProfile.ts`
  returns nothing, where it returned a hit before. Repeat the same check for ADR 0062's quote of
  `AgentRunWorkspace.tsx:5135-5144` and ADR 0063's quote of `docs/AUTOMATION.md:1466`. Restore.
- **M7 — the `AGENTS.md` machine-read region.** Append a line `  bogus/` inside the
  `## Directory layout` fenced tree. **Expected red:** `npm run docs:check` throws
  `AGENTS.md Directory layout is out of sync with the real src/ tree.`
  (`scripts/check-docs.ts:138`). This is the mutation that proves you know which half of `AGENTS.md`
  is parsed. Restore byte-identically.

**What this proof does NOT establish — state these as non-claims in the report:**

- **`docs:check` green does not mean an ADR is correct.** It means every link resolves and no image
  lacks alt text. Not one sentence of authority reasoning in these eight files is machine-checked by
  anything in this repo.
- **Nothing here proves the eight are mutually consistent.** §3.2's shared doctrine is a writing
  discipline, not a test. If ADR 0061 and ADR 0062 disagree about what "narrow, don't delete" means,
  every gate stays green.
- **No number-uniqueness gate exists.** Criterion 2 and M4 are ad-hoc greps run by a human this once.
  A future lane can double-book a number and no CI job will notice.
- **Verbatim-quote checking is per-quote and manual.** M6 proves the method works on three quotes; it
  does not prove every quote in eight documents was checked. List the ones you checked.
- **None of the eight is accepted.** Each is provisional in prose until the owner confirms it, and
  writing "Accepted 2026-08-27 … under delegated authority" does not make it so — that is the
  precedent's wording (`0056:5`), and `0056:23-26` is the precedent's own correction of it.
- **The bundle and test baselines are unchanged *because nothing executable moved*,** not because
  this lane proved anything about them. Report the numbers you actually observed.
- **No claim is made about any AX lane's feasibility.** An ADR that permits a thing does not
  establish that the thing fits in 19.6 kB of agent-chunk runway or in the region seam.

## 8. Risks / known failure modes

1. **Writing eight documents by pattern instead of by reading.** The failure looks like eight
   Status sections that are word-identical and eight Contexts that cite nothing. The
   `## Context` of each must carry `file:line` evidence *this lane read* — §1 is a starting point,
   not a substitute.
2. **Number drift.** The temptation, on finding `docs/adr/` contiguous only to 0057, is to "tidy" by
   taking 0058–0065 in a different order or by filling 0054/0055. Both are wrong: 0055 is
   conditionally spoken for by IMP61D, and the AX mapping at north-star `:150-159` is what six later
   specs will cite.
3. **ADR 0059 quietly authorizing the deletion of a guard.** The phrase "inverts the two guard tests"
   reads like permission to delete two assertions. It is not. §3.2's corollary and §3.4 item 3 exist
   because this is the single most likely harm in the round.
4. **ADR 0065 becoming a persisted grant by accident.** One sentence in the wrong place — "the
   graduation is restored on load" — reverses ADR 0010's core prohibition and silently invalidates
   ADR 0014's whole persistence argument. Item 1 of §3.10 is the fence; write it first and check the
   rest of the document against it.
5. **ADR 0064 claiming a permission that was never denied.** §1.7's falsification means the honest
   framing is "this writes a boundary", not "this relaxes one". Getting this backwards would have the
   ADR appear to grant the composer more than it does.
6. **Editing `AGENTS.md` in a machine-read region.** `docs:check` will catch the Directory-layout
   case loudly; the token mirror at `:458-471` fails just as loudly and is less obvious. Keep the
   amendment to prose bullets.
7. **Scope creep into `docs/AUTOMATION.md`.** Once ADR 0063 is written, updating the ordinal prose
   looks like finishing the job. It would document a product that has not shipped, and it is §5.5.
8. **Over-length.** Eight ADRs at 0057's density is a lot of prose. Prefer the shortest document that
   decides the enumerated points; ADR 0025 is ~55 lines and is one of the most-cited in the tree.
9. **The ADR that cannot be written.** If ADR 0063's evidence forces "yes, names cross the wire", or
   ADR 0065's forces "the grant must persist", **stop and escalate**. Writing a bad ADR is worse than
   writing none, because six lanes will cite it.

## 9. Report

Return, in this order:

1. The eight paths written, with a one-sentence statement of what each decides.
2. For each ADR: its governing-ADR list (by number), and the one sentence in it that a later lane is
   most likely to get wrong.
3. The `AGENTS.md` diff, quoted in full.
4. The seven mutation results (M1–M7), each with the exact failure text produced, or — for M3 — the
   explicit statement that it was not performed and why. Confirm byte-identical restoration for each
   (`git diff` clean).
5. The verbatim-quote audit: every source quote you embedded, its cited `file:line`, and its
   `grep -F` result.
6. The full gate battery's actual output: lint errors/warnings, typecheck, build, vitest
   files/tests/skips, the three bundle numbers, and each of the five `*:check` scripts.
7. Every deviation you recorded as a dated blockquote in §1 or §3 of this file, restated.
8. The four corrections this spec already carries — `agentRunBurndown.test.ts:508/:515` not
   `:507/:516`; `agentOutcomeAssertion.ts:88-92` not `:90-93`; `docs/AUTOMATION.md:1466` not `:1468`;
   `GoalComposer.tsx:52-53` is the character-counter bullet — confirmed or re-corrected against the
   tree you actually have.
9. The exact `PLAN.md` paragraph the orchestrator should apply, under a
   `## Agent-experience AX4 — <title> (<date>) <emoji>` heading.
10. Every non-claim from §7, restated in your own words. Do not claim any of the eight is accepted.
