# AX23 — Segment-scoped preview consent: one grant, counted, revocable

**Written 2026-08-27 by the planning session (Claude), for implementation by Codex.**

This lane kills the most repetitive gesture in the whole delegation loop. An operator who approves a
proposal watches the edit commit, watches a fresh exact preview get prepared, and is then handed
**the same consent checkbox they ticked ninety seconds ago, with the same sentence, naming the same
recipient, about the same document**. Tick, Review & Continue, Keep — and on the next mutation the
identical checkbox is back. Four mutations is four identical ticks, and nothing about the second one
is a new decision.

The repetition is not an oversight, and this spec is careful not to treat it as one. It is written
down at `src/ui/automation/AgentRunWorkspace.tsx:4636-4639`:

> Do not re-enter the loop with the pre-mutation preview. Every committed mutation becomes its own
> exact local visual checkpoint and needs a new, explicit provider-transfer consent before any
> subsequent provider turn can exist.

That comment is right about the *checkpoint* and wrong-by-accident about the *consent*. The project
already has the counter-example in production: ADR 0023's plan-scoped grant lets an approved plan run
click-free through up to nine observations on exactly this reasoning — "each preview is the same
bounded artifact of the same open document the operator is watching live"
(`docs/adr/0023-standing-preview-consent.md` §Context). AX23's whole job is to make that argument
available to a run that does **not** have an approved plan, and to make it *stricter than the grant it
extends* by attaching the thing ADR 0023 never attached: **a count**.

And one line has to be drawn very hard, because getting it wrong would be a real authority
regression. **"I consent to sending this preview" and "I approve this edit" are different decisions.**
The plan grant conflates them safely only because plan approval already authorized the operations
(`AgentRunWorkspace.tsx:5908-5925` auto-fires Review & Continue off the plan grant's marker). A
segment consent grant authorizes **pixels leaving the device** and nothing else. It must not resolve a
proposal, must not auto-continue a paused run, and must not touch Keep/Undo. Only the redundant
checkbox dies.

## Binding lane rules (these override anything below them)

1. **READ FIRST**, in this order: `AGENTS.md`; `.codex/north-star-agent-experience.md` §2, §3.1-3.5,
   §7; `docs/adr/0023-standing-preview-consent.md` **in full**; `docs/adr/0061-segment-scoped-preview-consent.md`
   (landed by AX4 in Round 0 — see §2); `.codex/ax2-region-seam.md` §3.1/§3.4; `.codex/ax3-bundle-runway.md`
   §3.5; `docs/agents/spec-authoring.md`; `docs/agents/e2e-discipline.md` §3. Where this spec and
   `AGENTS.md` disagree, `AGENTS.md` wins, you stop, and you say so in your report.
2. **Do NOT edit `PLAN.md`.** The orchestrator writes every `PLAN.md` entry. Hand back the paragraph
   you would have written, in the `## Agent-experience AX23 — <title> (<date>) <emoji>` heading form.
3. **Do not touch any file outside §4.** You are Round 5's workspace lane; siblings AX22/AX24/AX25/AX26
   are running beside you and `runWorkspace/AgentRunDecisionRegion.tsx` in particular is not yours.
4. **Spec-then-falsify.** Every `file:line` below was read against the working tree at `main` @
   `102fb644` on 2026-08-27 and **is still a hypothesis** — and you are rebasing across two prior
   rounds of edits to these same files, so expect drift. When a claim dies on contact, record it *in
   this file* as a dated blockquote — `> **DEVIATION (implementation, 2026-08-27): …**` — with the true
   `file:line` and what you built instead. Do not silently build the specced design anyway.
5. **Never weaken a fail-closed test to make it pass.** ADR 0023's three e2e proofs
   (`tests/e2e/agent-run.browser.spec.ts:5941-6012`) and the ten `agentPreviewConsent.test.ts`
   assertions must all end this lane green and **unedited**, except where §3 explicitly says otherwise.
6. **Never delete an `eslint-disable` comment.** `AgentRunWorkspace.tsx` carries exactly two
   (`:5049`, `:5745`), both with hand-written justifications.
7. **Add no provider tool declaration** (north star §3.2; cap 20, 18 in use, Frontier M6 owns the
   raise — nothing here goes near `agentProviderTurn.ts`), and **raise no bundle budget number**
   (`scripts/check-bundle-budget.ts:186-197`; see §6.11). If you think you need either, stop and
   escalate.
8. **Rebase.** **AX0 (`.codex/imp61d-workspace-decomposition-scanner-first.md`) and AX2
   (`.codex/ax2-region-seam.md`) merge before this lane starts; rebase onto post-AX2 `main`,** then
   onto whatever Rounds 1-4 landed. Re-verify every line number in §1 before your first edit; report
   the corrected ones.

---

## 1. Evidence

### 1.1 The ritual, traced end to end for one mutation

| step | site |
| --- | --- |
| Proposal approved | `AgentRunDecisionRegion.tsx:333-352` → `resolvePendingProposalReview('approve')` |
| Edit commits; reads invalidated | `AgentRunWorkspace.tsx:4628-4635` |
| **The written position** ("needs a new, explicit provider-transfer consent") | `AgentRunWorkspace.tsx:4636-4639` |
| Fresh exact preview auto-prepared | `:4667-4668` — `prepareExactPreview({ purpose: 'post-commit-review' })` |
| Generation bumped, consent cleared | `prepareExactPreview` at `:1987`, whose **first** act is `invalidatePreviewAuthority(...)` at `:1998-2000`; that helper (`:1551-1574`) sets `previewPendingRef=false`, `consentGenerationRef=null`, `consentProfileRef=null`, `planConsentGenerationRef=null`, `setConsented(false)` |
| Auto-consent decision — **the single fork this lane widens** | `:2100-2106`:<br>`const autoConsented = !localOnly && planPreviewConsentIsLive();`<br>`consentGenerationRef.current = autoConsented ? generation : null;`<br>`consentProfileRef.current = autoConsented ? 'interactive-s' : null;`<br>`planConsentGenerationRef.current = autoConsented ? generation : null;`<br>`setConsented(autoConsented);` |
| Observation counter incremented | `:2107` — `setVisuals((count) => (options.resetVisualBudget ? 1 : count + 1))` |
| The checkbox the operator must re-tick | `AgentRunStreamRegion.tsx:278-338` (`data-testid="agent-run-interactive-s-consent"` `:281`; `onChange` `:284-301`) |
| The provider-recipient paragraph above it | `AgentRunStreamRegion.tsx:233-265` — three source-conditional variants: local-planner `:236-241`, hosted `:243-250`, direct `:252-264` |
| The ADR 0033 parts sentence, then the detail paragraph | `:266-277` (from `agentPreviewConsentPartsSentenceV1`, `agentPreviewConsent.ts:38-56`); `:339-363` |
| "Review & Continue" | label `AgentRunWorkspace.tsx:6053-6055`; button `AgentRunStreamRegion.tsx:383-421`, `onClick` → `void run()` at `:413` |
| Keep / Undo | `AgentRunDecisionRegion.tsx:365-369` (`onKeepResult`, `onUndo={undoReviewedResult}`) |

The `prepareFromButton` variant of the same pause states the ritual in one line,
`AgentRunWorkspace.tsx:5515-5519`:

```tsx
            // The exact post-commit preview is a new provider-review segment:
            // it is unchecked and cannot dispatch until the user consents.
            setConsented(false);
            setStage('paused');
```

### 1.2 The shipped grant carries **no count** — confirmed, and it is the core of this lane

`src/ui/automation/runWorkspace/agentPreviewConsent.ts:6-11`:

```ts
export interface AgentPlanPreviewConsentGrantV1 {
  readonly scope: 'plan';
  readonly documentId: string;
  readonly runId: string;
  readonly approvedAtMs: number;
}
```

Four fields, none of them an allowance. `grantAgentPlanPreviewConsentV1` (`:70-88`) refuses unless
`checkboxChecked === true` and the plan is `approved` with valid ids — its docblock at `:66-69` reads
"The checkbox is intentionally an explicit argument. There is no exported implicit/default grant
path". `agentPlanPreviewConsentIsLiveV1` (`:95-120`) dies on plan status, `documentId`, `runId`,
`approvedAtMs`, scope-id mismatch, `nowMs < approvedAtMs`, and `AGENT_RUN_PLAN_MAX_AGE_MS` (30 min,
`agentRunPlan.ts:100`). **Nowhere is a number of observations consulted.** The only ceiling is the
plan budget's `maxVisualObservations`, enforced generically at `AgentRunWorkspace.tsx:2015-2020` for
every preview, granted or not. The scope enum is `'generation' | 'plan'` (`agentPreviewConsent.ts:3-4`).

**So: a grant with no count is an unbounded grant, bounded only incidentally by a budget that exists
for another reason.** Adding the count is what makes AX23 *stricter* than ADR 0023, not looser — and
that framing is the reason this lane is defensible at all. AX4's ADR draft says the same
(`.codex/ax4-authority-round.md:363`: "the one thing ADR 0061 adds beyond re-scoping").

### 1.3 What invalidates consent today — the lane's central invariant

**The grant object is deliberately not cleared by `invalidatePreviewAuthority`.** That helper
(`:1551-1574`) clears the per-generation markers including `planConsentGenerationRef` (`:1564`) but
leaves `planPreviewConsentRef` alone; that asymmetry is precisely why a plan grant survives the
generation bump inside `prepareExactPreview` and can re-consent the next preview. The true voider is
`revokePlanPreviewConsent` (`:1354-1358`):

```ts
  const revokePlanPreviewConsent = useCallback(() => {
    planPreviewConsentRef.current = null;
    planConsentGenerationRef.current = null;
    setPreviewConsentScope('generation');
  }, []);
```

Its call sites — **the list a segment grant must match, one for one**: chip Stop button
(`AgentRunIntakeRegion.tsx:286-291` → `AgentRunWorkspace.tsx:7871`), the consent checkbox's own
un-tick (`AgentRunStreamRegion.tsx:286-289`), document change `:1809`, budget-cliff plan teardown
`:4100` and `:4117`, plan-state change that is no longer live `:4296`, plan drift teardown `:4465`,
and goal edit `:5937` (inside `updateGoal`).

Two further consent-invalidating paths **do not call it**, and both are hazards for a segment grant:

- **Authority-profile change**: `:6076-6077` and `:6189-6190` both call `invalidatePreviewAuthority()`
  and null `consentProfileRef`, but never `revokePlanPreviewConsent()`. Both are guarded by
  `executionOwnerRef.current !== null || controllerRef.current` (`:6073`, `:6181`), not by `runIdRef`.
  *Hypothesis, unverified by execution:* a paused run holding a live plan grant, switched to
  `procedure-m`, keeps `planPreviewConsentRef` and would auto-consent the next preview back under
  `consentProfileRef = 'interactive-s'` (`:2104`). Reachability is unproven — do not "fix" ADR 0023's
  grant here (§5.6); **do** make the segment grant carry its granting profile and die on mismatch.
- **Run-source change**: the effect at `:1576-1599` calls `invalidatePreviewAuthority()` and
  `setBrowserProviderArmed(false)`, and early-returns at `:1583` when
  `controllerRef.current || runIdRef.current !== null`. A plan grant always implies a live `runId`
  (`runIdRef.current = nowRunId()` at `:3013`), so it can never leak past that early return. **A
  segment grant taken on a pre-run consent card would have `runId === null` and therefore would.**
  This is the single strongest argument for §3.2's narrow grant surface.

The one *module* that names the invalidation contract is `agentTrustPolicy.ts:47-59`, whose
`AgentTrustPolicyChangeV1.invalidates` is a literal-typed triple —
`{ preview: true; consent: true; unconsumedGrants: true }` — above the comment "The caller must clear
these before rendering another actionable preview", beside `authorityGranted: false`.
`INVALIDATES` at `:61-65` is that frozen all-true triple, and `changeAgentTrustPolicyV1` (`:212-225`)
returns it **unconditionally, regardless of availability** — docblock at `:208-211`: "Consumers must
invalidate every actionable preview, consent, and unused grant regardless of availability." A segment
grant is an unconsumed grant. **Trust-dial movement must void it.** This is the lane's central
invariant and its best mutation (§7 M3).

### 1.4 The source-text scanner that will bind your copy

`src/ui/automation/runWorkspace/providerRecipientCopy.test.ts` walks **every non-test `.tsx` under
`src/ui/`** (`:47-61`, rooted three levels up at `resolve(import.meta.dirname, '..', '..', '..')`) and
asserts two things about consent copy:

- `:63-79` — five banned regexes must not appear in any production `.tsx`, among them
  `/sending this exact preview,[^;]*?to Google Gemini/` and
  `/Interactive S sends Google Gemini this exact preview/`.
- `:81-85` — production sources must still contain `agentRunProviderRecipientLabelV1(` and
  `providerRecipientLabel`.

Its docblock (`:11-24`) records the shipped bug it exists for — an `openai-browser` run asking the
operator to approve sending a preview to Google Gemini while the bytes went to `api.openai.com` —
and concludes that a consent surface naming the wrong recipient "is worse than no consent surface,
because the person believes they decided". **Your new sentence must route its recipient through
`agentRunProviderRecipientLabelV1(renderedPreview.runSource)` and must spell no company inline.** Do
not weaken any of the five regexes; do not add an exemption.

**Corollary that decides file placement:** this scanner and `AgentRunWorkspace.regions.test.ts` are
`.tsx`-only (north star §3.4). **Consent copy moved into `agentPreviewConsent.ts` or `copy.ts` leaves
this guard's universe with no red anywhere.** The new sentence therefore stays a literal in
`AgentRunStreamRegion.tsx`. This is binding, not stylistic.

### 1.5 The membership matrix, and why this lane probably does not touch it

`AgentRunWorkspace.regions.test.ts:42-68` pins 18 marker strings across five region files with an
**exact** owner list (`:100-102`). The intake markers are `<GoalComposer`, `<PlanModeToggle`,
`data-agent-run-primary-action`, `<AgentRunSourceSelector`, `<GoalComposerHelpers`; the stream markers
are `<AgentRunBudgetHud`, `id="agent-run-connection-status"`, `<AgentRunStatusPanel`. **`<PlanPreviewConsentChip`
is not a marker.** So mounting a sibling chip in intake and a checkbox in stream adds no marker and
needs no matrix edit. Post-AX2 these live in five per-region `*.membership.test.ts` files
(`.codex/ax2-region-seam.md` §3.4), and AX2 also blanks comments before the ownership scan, retiring
the "a marker quoted in a comment turns the suite red" trap. **Verify both facts on your rebase; if a
marker edit turns out to be required, stop and escalate rather than reaching into a sibling's test.**

### 1.6 The surfaces that must not move

- **Chip precedent**: `runWorkspace/AgentRunIntakePresentation.tsx:3-42` — `PlanPreviewConsentChip`,
  `data-testid="agent-run-plan-preview-consent-chip"`, source-conditional `aria-label` and Stop-button
  name (`:15-19`, `:29-33`). Three e2e specs and one unit test pin its exact strings
  (`agent-run.browser.spec.ts:5968`, `:6000-6008`; `agent-run.agentic.browser.spec.ts:368`;
  `AgentRunWorkspace.localPlanner.test.tsx:745-760`).
- **Plan card checkbox**: `runWorkspace/PlanReviewCard.tsx:267-268`, testid
  `agent-run-plan-preview-consent`, written into `pendingPlanSharePreviewsRef`
  (`AgentRunDecisionRegion.tsx:258`, ref declared `AgentRunWorkspace.tsx:874`, consumed once at
  `:4015-4022`). **The decision region is not yours.**
- **The auto-continue effect**, `AgentRunWorkspace.tsx:5908-5925`. Its guard is
  `if (planConsentGenerationRef.current === null) return;` (`:5923`). This is the exact line that makes
  a plan grant also skip the *approval* click, and it is the line §3 forbids you to reuse.
- **Budget**: `AGENT_RUN_OPERATIONAL_BUDGET = { maxTurns: 20, maxMutations: 4, maxVisualObservations: 12 }`
  (`agentRunBudget.ts:27`, pinned `agentRunBudget.test.ts:17`). The consent copy already promises a
  *segment*: "for this segment of up to {maxTurns} turns and {maxMutations} edits"
  (`AgentRunStreamRegion.tsx:332-335`). **The word "segment" is already the operator's mental model;
  this lane makes the preview tempo agree with the sentence that is already on screen.**

---

## 2. Authority

**ADR 0061 — Segment-scoped preview consent.** Assigned by the north star §4 table
(`0058-0065` are AX's block; `0047-0053` are RESERVED for Frontier M2-M7 and must not be taken).

**AX4 owns the file.** `.codex/ax4-authority-round.md:426` lists
`docs/adr/0061-segment-scoped-preview-consent.md` as AX4's Round-0 deliverable, five rounds before
you, drafted at `:590-608`. Read it first and check it against §3. If it exists, **build to it** and
cite it by filename in every new module docblock; you may edit it **only** to record what shipped
(`## Status`, `## Consequences`, `## Verification boundary`) and **may not widen a Decision item**.
If it is absent — AX4 stalled, or the owner declined it — **stop and escalate; do not mint it
yourself and do not build the feature.** ADR 0023's Decision 2 ("No other surface may create it; it
cannot be pre-checked, persisted, or defaulted on by any setting") is a written prohibition on
exactly the surface this lane adds.

**The five things ADR 0061 must decide** (restate each in your report with the ADR's actual wording):

1. **What the grant covers.** Auto-consent of the *prepared exact preview transfer*, for the current
   segment, and nothing else. It is not operation authority, not review timing, not a mutation
   allowance. `authorityGranted` stays `false` everywhere it is expressible.
2. **Its maximum count.** An explicit integer allowance, stamped at grant time, `≤` the segment's own
   remaining observation budget, and additionally `≤` a hard module constant. Zero returns the run to
   `'generation'` with no further gesture.
3. **What voids it.** Everything on the `revokePlanPreviewConsent` call-site list in §1.3, **plus** the
   `agentTrustPolicy.ts:47-59` `invalidates.unconsumedGrants` contract, **plus** authority-profile
   change and run-source/transport change, **plus** age.
4. **Whether it survives a stage change.** Yes across `paused → requesting → executing → paused`; no
   at `finished`, `stopped`, `idle`. (This is what makes it a *segment* grant rather than a run grant.)
5. **That it is per-segment and never per-run-family.** It is bound to one `runId` on one `documentId`.
   A continuation seam mints a new `runId` (`:3013`/`:3020`) and therefore a new segment, which needs a
   new gesture. Nothing about the grant is persisted, and no project, assignment, or profile carries it.

**The authority line this lane must not cross, stated as sharply as possible.** ADR 0023's plan grant
is allowed to also skip the Review & Continue click because plan *approval* authorized the operations
in advance; the mechanism is the shared `planConsentGenerationRef` marker read at `:5923`. **A segment
consent grant has no such antecedent.** It says only "keep sending me the same bounded artifact of the
document I am watching." Reusing `planConsentGenerationRef` for it would silently convert a
pixels-off-device decision into an edit-approval decision — new agent authority by the exact
definition written at `AgentRunWorkspace.tsx:5135-5144`, and out of ADR 0061's scope. **The per-edit
Keep/Undo review and the Review & Continue click are unchanged by this lane.** Say so in the report.

---

## 3. The decision

### 3.1 Extend the module, do not fork it — `runWorkspace/agentPreviewConsent.ts`

Add, beside the existing plan grant (which is untouched):

```ts
/** The three preview-consent tempos. Generation remains the default. */
export type AgentPreviewConsentScopeV1 = 'generation' | 'plan' | 'segment';

/** Hard ceiling, independent of budget: a grant may never cover more. */
export const AGENT_SEGMENT_PREVIEW_CONSENT_MAX_OBSERVATIONS_V1 = 4;
export const AGENT_SEGMENT_PREVIEW_CONSENT_MAX_AGE_MS = 30 * 60_000;

export interface AgentSegmentPreviewConsentGrantV1 {
  readonly scope: 'segment';
  readonly documentId: string;
  readonly runId: string;
  readonly authorityProfile: 'interactive-s';
  readonly runSource: AgentRunSourceV1;
  readonly providerTransportKind: 'companion' | 'hosted' | null;
  readonly grantedAtMs: number;
  /** Auto-consented observations this grant may still cover. Immutable. */
  readonly observationAllowance: number;
}
```

`grantAgentSegmentPreviewConsentV1(checkboxChecked: boolean, input): AgentSegmentPreviewConsentGrantV1 | null`
returns `null` unless **all** hold — mirroring `:70-88`'s explicit-argument discipline, and keeping the
same "there is no implicit grant path" docblock:

- `checkboxChecked === true`;
- `input.primaryConsentGiven === true` (the operator consented to *this* preview first — §3.2);
- `input.runId` and `input.documentId` are non-empty strings;
- `input.authorityProfile === 'interactive-s'`;
- `validTime(input.nowMs)`;
- the computed allowance is `≥ 1`, where
  `allowance = Math.min(input.remainingObservationBudget, AGENT_SEGMENT_PREVIEW_CONSENT_MAX_OBSERVATIONS_V1)`
  and `remainingObservationBudget = budget.maxVisualObservations - visualsUsed`.

`agentSegmentPreviewConsentIsLiveV1(grant, scope): boolean` — pure, fail-closed, no clock of its own —
returns `false` unless every one of these holds: `grant.scope === 'segment'`; `scope.terminal === false`;
`documentId`, `runId`, `authorityProfile`, `runSource`, and `providerTransportKind` all equal the
grant's; `validTime(scope.nowMs)` and `scope.nowMs >= grant.grantedAtMs`;
`scope.nowMs - grant.grantedAtMs < AGENT_SEGMENT_PREVIEW_CONSENT_MAX_AGE_MS`; and
**`scope.observationsSpent < grant.observationAllowance`**.
`agentSegmentPreviewConsentRemainingV1(grant, observationsSpent)` clamps to `[0, allowance]` for the
chip.

**Deliberately NOT in the grant: the goal text.** Goal edits are voided through `updateGoal`'s existing
revoke (`:5937`); putting operator prose into a grant object adds a place for it to live for no proof
value.

### 3.2 The grant surface — narrower than AX4's suggestion, on purpose

ADR 0061 item 2 (`.codex/ax4-authority-round.md:592-594`) names the surface as *suggested:* "the
segment's first consent card". **Take the narrower reading: the offer renders only on a post-commit
consent card** — only when the run has already committed at least one mutation (`mutations > 0`) and
`previewPreparationPurposeRef.current === 'post-commit-review'` when the card was raised. Three
reasons, in order of weight: (1) it is exactly where the redundancy is — the first consent is a real
first look at a real artifact, and the tax begins at mutation #1's re-tick; (2) it closes the
`runId === null` hole in §1.3, since a pre-run grant would survive the run-source effect's early
return at `:1583` while a post-commit grant always has a live `runId`; (3) it keeps the offer off the
first thing a new operator sees, the worst moment to ask anyone to pre-authorize anything.

Render it as a **second, default-unchecked** checkbox immediately below the existing consent label in
`AgentRunStreamRegion.tsx` (after `:338`), `data-testid="agent-run-segment-preview-consent"`, and:

- **`disabled` until the primary consent checkbox is checked.** You may not grant a standing allowance
  without consenting to the observation in front of you. Un-ticking the primary consent revokes the
  segment grant in the same handler that already calls `revokePlanPreviewConsent()` (`:286-289`).
- Its label is source-conditional in the same shape as `PlanReviewCard.tsx:267-268`, and it names the
  extension in the same provider-recipient language, routed through
  `agentRunProviderRecipientLabelV1(renderedPreview.runSource)` — never an inline company name (§1.4).
  *Suggested* direct-provider wording, exact text is the implementer's:
  > Keep sending bounded previews to {label} for the next {n} edits in this segment, without asking
  > again. Each edit still needs your Keep or Undo.
  *Suggested* local-planner wording: "Keep using reviewed previews on this device for the next {n}
  edits in this segment. Nothing leaves the browser; each edit still needs your Keep or Undo."
- `{n}` is the computed allowance, rendered before the tick so the operator consents to a **number**.
- The ADR 0033 parts sentence at `:266-277` stays exactly where it is, above both boxes (ADR 0061
  item 6).

### 3.3 The chip — a live counter and a one-click revoke

New `SegmentPreviewConsentChip` in `runWorkspace/AgentRunIntakePresentation.tsx`, beside
`PlanPreviewConsentChip` (which stays byte-identical). `data-testid="agent-run-segment-preview-consent-chip"`,
mounted in `AgentRunIntakeRegion.tsx` next to the plan chip at `:286-291`. Text *suggested:*
`Sharing previews · {remaining} left · Stop` (local-planner: `Using previews on this device · {remaining} left · Stop`),
with a matching `aria-label` and a Stop button whose accessible name is distinct from the plan chip's.
**The two chips are mutually exclusive** — a plan grant and a segment grant cannot both be live,
because §3.2's surface only appears in a run whose plan grant is not auto-consenting.

### 3.4 The workspace wiring — five refs, one fork, and one function that must not be reused

1. `segmentPreviewConsentRef: MutableRefObject<AgentSegmentPreviewConsentGrantV1 | null>` and
   `segmentObservationsSpentRef: MutableRefObject<number>`, declared beside `planPreviewConsentRef`
   (`:831-833`); plus `segmentConsentGenerationRef: MutableRefObject<number | null>` — **a marker
   distinct from `planConsentGenerationRef`, and never assigned from the segment path into the plan
   ref.**
2. `segmentPreviewConsentIsLive()` — the `planPreviewConsentIsLive` twin (`:1383-1397`), reading
   document id, `runIdRef`, `authorityProfile`, `currentPreviewSourceBinding()`,
   `segmentObservationsSpentRef.current`, and `terminal = stageRef.current is 'finished' | 'stopped' | 'idle'`.
3. **`revokeSegmentPreviewConsent()`**, and then **one unified `revokePreviewConsentGrants()` that
   calls both revokes.** Replace every one of the eight `revokePlanPreviewConsent()` call sites listed
   in §1.3 with the unified call, and additionally call it from the two authority-profile transitions
   (`:6076`, `:6189`) and from the run-source invalidation effect (`:1590`, after
   `invalidatePreviewAuthority()`). One function replacing eight call sites is what makes "everything
   that invalidates consent voids the grant" a structural property rather than a checklist.
   **Keep `revokePlanPreviewConsent` exported/identically named where the Stream and Intake regions
   already receive it as a prop, so ADR 0023's e2e proofs keep passing unedited.**
4. **The fork at `:2100-2106`,** written so the two grants can never be confused:
   ```ts
   const planAutoConsented = !localOnly && planPreviewConsentIsLive();
   // ADR 0061: a segment grant consents to the TRANSFER only. It deliberately
   // does not set planConsentGenerationRef, which is what makes an approved
   // plan also skip Review & Continue (:5923). Consent is not approval.
   const segmentAutoConsented =
     !localOnly && !planAutoConsented && segmentPreviewConsentIsLive();
   const autoConsented = planAutoConsented || segmentAutoConsented;
   consentGenerationRef.current = autoConsented ? generation : null;
   consentProfileRef.current = autoConsented ? 'interactive-s' : null;
   planConsentGenerationRef.current = planAutoConsented ? generation : null;
   segmentConsentGenerationRef.current = segmentAutoConsented ? generation : null;
   if (segmentAutoConsented) segmentObservationsSpentRef.current += 1;
   setConsented(autoConsented);
   ```
   The granting generation itself is **manually** consented and does not spend allowance.
5. `previewAuthorityMatches` (`:1400-1442`) gains the exact mirror of its plan clause (`:1419-1422`) —
   `if (segmentConsentGenerationRef.current === candidate.generation && !segmentPreviewConsentIsLive()) return false;`
   — which is what stops an expired or revoked grant from spending a generation it already
   auto-consented.

**What is deliberately NOT done, and must be said out loud in the report:**

- **The auto-continue effect at `:5908-5925` is not touched.** A segment grant never fires `run()`; the
  operator still clicks Review & Continue after every edit. **Keep / Undo is not touched** either
  (`AgentRunDecisionRegion.tsx:365-369`) — not batched, not deferred, not pre-authorized; that is
  AX24/AX25's territory under different ADRs.
- **The plan grant is not given a count.** Retrofitting ADR 0023 is a separate authority movement
  (§5.6); AX23 only declines to repeat its omission.
- **Nothing is persisted** — no `localStorage`, no IndexedDB, no checkpoint field (ADR 0010's
  "an abandoned tab must not hold a live grant") — and **the capture pipeline is untouched**: same
  ≤768×768 bounds, same sha256, same receipt redaction, no journal shape change (ADR 0061 item 6).
- **No new status/timeline code.** Adding one means editing `runWorkspace/copy.ts`'s `STATUS_COPY`
  (`:119`), pinned by `copy.policy.test.ts` and `copy.repair.policy.test.ts` and a contention point
  with sibling Round-5 lanes. The chip's disappearance and the checkbox's return are the signal —
  ADR 0061 item 4's "without a further gesture".

---

## 4. Scope — file ownership

An implementer lane may create or edit **only** these:

- `src/ui/automation/runWorkspace/agentPreviewConsent.ts`
- `src/ui/automation/runWorkspace/agentPreviewConsent.test.ts`
- `src/ui/automation/AgentRunWorkspace.tsx`
- `src/ui/automation/runWorkspace/AgentRunStreamRegion.tsx`
- `src/ui/automation/runWorkspace/AgentRunIntakeRegion.tsx`
- `src/ui/automation/runWorkspace/AgentRunIntakePresentation.tsx`
- `src/ui/automation/AgentRunWorkspace.segmentConsent.test.tsx` *(new)*
- `tests/e2e/agent-run.browser.spec.ts`
- `docs/AUTOMATION.md` *(one paragraph, in the Agent Run consent section only)*
- `docs/adr/0061-segment-scoped-preview-consent.md` *(Status / Consequences / Verification boundary only — §2)*
- `CHANGELOG.md` *(`[Unreleased]`; this is behaviour-altering)*
- `.codex/ax23-segment-consent.md` *(deviation blockquotes only)*

Everything else is out of bounds — in particular `runWorkspace/AgentRunDecisionRegion.tsx`,
`runWorkspace/PlanReviewCard.tsx`, `runWorkspace/copy.ts`,
`runWorkspace/providerRecipientCopy.test.ts`, `AgentRunWorkspace.regions.test.ts` and its post-AX2
`*.membership.test.ts` successors, `src/lib/automation/agent/*`, `PLAN.md`, `AGENTS.md`, and
`docs/adr/0023-*.md`. If you believe one must change, **stop and report it**.

## 5. Out of scope — with reasons

1. **Auto-continuing the run** (`:5908-5925`). §2's authority line. Skipping the approval click on a
   consent grant is a different ADR and a different lane.
2. **Batching, deferring, or pre-authorizing Keep/Undo.** ADR 0062 (AX25) and ADR 0065 (AX24) own that;
   two lanes narrowing the same human decision point in one round is how a review model gets deleted
   by accident.
3. **Extending the grant across a continuation seam.** A new `runId` is a new segment (§2 item 5).
   AX19's segment train carries the *brief* across the seam, never the consent.
4. **Persisting the grant** anywhere — ADR 0010's bounded-lifetime rule — and **any settings toggle,
   profile default, or "remember this"**, which ADR 0023 Decision 2 forbids in words.
5. **A new provider tool declaration.** North star §3.2; headroom 2; Frontier M6 owns the raise.
6. **Retrofitting a count onto ADR 0023's plan grant, or fixing the §1.3 profile-change hypothesis in
   it.** Both are real; both amend a landed, Accepted ADR with three e2e proofs attached. Report them;
   do not do them here.
7. **New status or timeline codes** (§3.4's last bullet) — `copy.ts` contention plus a pinned key set.
8. **Any change to `agentTrustPolicy.ts`.** You *consume* its `invalidates` contract; you do not edit
   the module, and it belongs to no Round-5 lane.
9. **Widening the allowance beyond the observation budget.** The budget is ADR 0022's authority axis; a
   consent grant may never enlarge it, only decline to re-ask inside it.

## 6. Acceptance criteria

1. `AgentPreviewConsentScopeV1` has exactly three members and `'generation'` is still the initial
   state. *Check:* `grep -n "AgentPreviewConsentScopeV1" src/` and `AgentRunWorkspace.tsx:829-830`
   still reads `useState<AgentPreviewConsentScopeV1>('generation')`.
2. `grantAgentSegmentPreviewConsentV1` returns `null` for a false checkbox, absent primary consent, an
   empty `runId`, a non-`interactive-s` profile, and a zero remaining budget. *Check:* five assertions
   in `agentPreviewConsent.test.ts`, named in the report.
3. `observationAllowance` is `Math.min(remaining, 4)` and never exceeds `remaining`. *Check:* a
   table-driven assertion over `remaining ∈ {0,1,3,4,12}` yielding `{null,1,3,4,4}`.
4. `agentSegmentPreviewConsentIsLiveV1` returns `false` on each of: terminal stage, wrong `documentId`,
   wrong `runId`, wrong `authorityProfile`, wrong `runSource`, wrong `providerTransportKind`,
   `observationsSpent === allowance`, past the age bound, `nowMs < grantedAtMs`. *Check:* nine
   assertions, one per clause.
5. The offer never appears before the first commit. *Check:* an RTL assertion in
   `AgentRunWorkspace.segmentConsent.test.tsx` that `queryByTestId('agent-run-segment-preview-consent')`
   is `null` on the first consent card and non-null on the post-commit card.
6. The offer is `disabled` until the primary box is checked, and un-ticking the primary box removes the
   chip. *Check:* two RTL assertions.
7. **`planConsentGenerationRef` is never written from the segment path.** *Check:*
   `grep -n "planConsentGenerationRef.current =" src/ui/automation/AgentRunWorkspace.tsx` returns only
   assignments whose RHS is `null` or gated on `planAutoConsented`; plus §7 M5.
8. A live segment grant auto-consents the next post-commit preview **and the run stays paused**.
   *Check:* an RTL assertion that the primary action still reads `Review & Continue` and no further
   proposal was requested; plus §7 M5.
9. Every ADR 0023 proof passes **unedited**: the ten `agentPreviewConsent.test.ts` assertions,
   `AgentRunWorkspace.localPlanner.test.tsx:728-760`, `agent-run.browser.spec.ts:5941-6012`.
   *Check:* `git diff` touches none of those existing assertions.
10. `providerRecipientCopy.test.ts` passes **unedited** with the new copy in place. *Check:* the file is
    absent from `git diff --name-only`; `grep -n "Gemini\|OpenAI" AgentRunStreamRegion.tsx` shows no new
    hit inside the segment-offer label.
11. Bundle measured **before your first edit and after your last** (`npm run build` then
    `npx vite-node scripts/check-bundle-budget.ts`), all five numbers with deltas. This lane adds **no
    new lazy root** — its bytes land in `agent-lazy/` (`.codex/ax3-bundle-runway.md` §3.5 item 3, first
    bullet). Target `≤ 1.0 kB` gzip; **> 2 kB stops and escalates** (§3.5 item 2). Raise nothing.
12. Full gate sweep green, warning budget unmoved: `npm run lint` (0 errors, **≤ 33 warnings**),
    `typecheck`, `build`, `npx vitest run --no-file-parallelism` (baseline 871 files / ~11,158 tests /
    1 skip — report new totals), the bundle gate, `docs:check`, `automation:check`,
    `automation:artifacts:check`, `agent:parity:check`, `ui:contract:check`, `test:e2e:agent-run`.
    **Never run `test:e2e:agent-run:live` — it is billed.**
13. `CHANGELOG.md` `[Unreleased]` carries one entry, and ADR 0061's `## Status` names what shipped.

## 7. Verification — the mutation script

Restore every mutation **byte-identically** and record the sha256 of each touched file before and
after. A new assertion that has never been red is not trusted here.

- **M1 — the allowance is not enforced.** In `agentSegmentPreviewConsentIsLiveV1`, delete the
  `scope.observationsSpent < grant.observationAllowance` clause. **Expected red:** the criterion-4
  exhaustion assertion in `agentPreviewConsent.test.ts` fails with `expected false, received true`.
  This is the mutation that proves the count is real; if it survives, the grant is unbounded and the
  lane has not been done.
- **M2 — the allowance may exceed the budget.** Change `Math.min` to `Math.max` in
  `grantAgentSegmentPreviewConsentV1`. **Expected red:** the criterion-3 table row
  `remaining = 1 → allowance 1` fails, returning `4`.
- **M3 — the grant survives an invalidation.** In `revokePreviewConsentGrants`, drop the
  `revokeSegmentPreviewConsent()` call so only the plan grant clears. **Expected red:** the
  `AgentRunWorkspace.segmentConsent.test.tsx` case that edits the goal (`updateGoal`, `:5937`) and then
  asserts the primary consent checkbox is present and unchecked on the next preview. **If this does
  not go red, the invariant in §1.3 is untested and you must say so rather than assume it** — the
  likeliest cause is that the RTL harness never reaches a second preview generation.
- **M4 — profile drift is not fenced.** Delete the `scope.authorityProfile === grant.authorityProfile`
  clause. **Expected red:** the criterion-4 profile assertion. This is the clause that closes the
  hypothesised hole in §1.3 for the *new* grant without touching the old one.
- **M5 — consent is conflated with approval.** Change the fork in §3.4 item 4 so
  `planConsentGenerationRef.current = autoConsented ? generation : null` (i.e. the pre-lane line).
  **Expected red:** the criterion-8 assertion — the auto-continue effect at `:5923` now fires `run()`
  and the run leaves `paused` without the operator's click. **This is the most important mutation in
  the lane.** If nothing goes red, criterion 8 is proven only by reading, and you must report that as a
  gap rather than invent a passing test around it.
- **M6 — the offer is pre-checked.** Give the segment checkbox `defaultChecked` / an initial `true`.
  **Expected red:** the criterion-6 RTL assertion, and it must fail on the *unchecked* expectation, not
  on a render error. ADR 0023 Decision 2 is what this mutation defends.
- **M7 — the offer appears before the first commit.** Remove the `mutations > 0` condition on the
  offer's render. **Expected red:** the criterion-5 assertion that the first consent card has no
  segment offer. This proves §3.2's narrowing is enforced, not merely intended.
- **M8 — the granting generation spends allowance.** Increment
  `segmentObservationsSpentRef.current` at grant time as well as at auto-consent. **Expected red:** an
  assertion that a grant with `allowance = 1` auto-consents exactly one *subsequent* preview.

**What this proof does NOT establish — restate each as a non-claim in your report:**

- It does not prove any operator finds the loop less tiring. No telemetry and no usability instrument
  exists here; the opening argument is a gesture count, not a measurement.
- It does not prove the §1.3 profile-change hypothesis about **ADR 0023's plan grant** is real. M4
  fences the *segment* grant only; the plan grant is unchanged and untested by this lane.
- It does not prove the segment grant is unreachable pre-run by every path. `mutations > 0` and the
  `runId` requirement are two independent fences (M7 and criterion 2); neither enumerates every route
  into the consent card.
- Coverage of `previewAuthorityMatches` proves the mirror clause exists, not that the whole authority
  predicate is sound — older ground this lane does not re-verify.
- A green `test:e2e:agent-run` says nothing about the `shipped`, `live`, or `agentic` configs.
  `agent-run.agentic.browser.spec.ts:368` touches the plan chip and was **not** run.
- Bundle numbers are one measurement against one `dist/`; they do not predict what a sibling Round-5
  lane spends against the same 300 kB fence.

## 8. Risks / known failure modes

1. **Reaching for `planConsentGenerationRef` because it is already wired.** The single most convenient
   wrong move here, and it silently converts a transfer consent into an edit approval. M5 exists for
   exactly this; read `:5908-5925` before you touch `:2100-2106`.
2. **Missing one revoke site.** Eight today, two more this lane adds. The mitigation is structural —
   one unified `revokePreviewConsentGrants()` — not a checklist. A ninth bare
   `revokeSegmentPreviewConsent()` call means you took the wrong shape.
3. **Copy leaving the `.tsx` universe.** Moving the new sentence into `copy.ts` or
   `agentPreviewConsent.ts` looks tidy and silently removes it from `providerRecipientCopy.test.ts`'s
   scan (§1.4). Both scanners are `.tsx`-only — north star §3.4's named trap.
4. **Line-number drift.** Every citation predates AX0's extractions, AX2's seam, and Rounds 1-4. The
   ten AX2 core fields (`activeRunSource`, `stage`, `statusCode`, `pendingProposalReview`,
   `pendingPlanReview`, `rendererRecoveryRequired`, `runIdRef`, `controllerRef`, `focus`,
   `spatialGoal`) now arrive via `useAgentRunCore()`. **Do not re-drill any of them as props** — AX2
   §3.5 lands a fail-closed anti-redrill guard that will turn red.
5. **Sibling contention.** Four other Round-5 lanes are live. `AgentRunDecisionRegion.tsx`, `copy.ts`,
   and the membership tests are the files most likely to look necessary and most likely to conflict.
   Escalate rather than edit.
6. **Two chips on screen at once.** §3.3 asserts they are mutually exclusive; prove it with an
   assertion, not an argument — they mount in the same place and a double-mount is an operator-visible
   incoherence about what is consented.
7. **A stale rendered allowance.** `{n}` is computed at render time from `maxVisualObservations -
   visuals`; if another observation lands before the tick, re-compute at mint time and return `null`
   (leaving the box unticked) if the recomputed allowance is `0`.
8. **Vacuous e2e.** Asserting the checkbox is absent proves only absence. Show the click-free path
   *actually* prepared and sent a second observation — poll a `data-agent-run-stage` transition or an
   observation count, not just `toHaveCount(0)`. `docs/agents/e2e-discipline.md:94-120` catalogues this
   exact failure class.

## Implementation record (2026-08-28)

> **DEVIATION (implementation, 2026-08-28): every §1 line number drifted.** Rebased
> onto `main` @ `5b6544cb` (post-AX22/AX24/AX25/AX26). None of AX22/24/25/26 touched
> `AgentRunWorkspace.tsx`, `AgentRunStreamRegion.tsx`, `AgentRunIntakeRegion.tsx`,
> `AgentRunIntakePresentation.tsx`, or `agentPreviewConsent.ts` (confirmed by
> `git diff --stat` against the pre-round base), so the rebase was conflict-free.
> Corrected anchors, checked against the post-rebase tree: `revokePlanPreviewConsent`
> `:1439-1443`; `planPreviewConsentIsLive` `:1468-1481`; `previewAuthorityMatches`
> `:1483-1524`; `invalidatePreviewAuthority` `:1681-1703`; the run-source effect
> `:1712-1734`; the fork inside `prepareExactPreview` `:2288-2312`; the auto-continue
> effect's guard `line "if (planConsentGenerationRef.current === null) return;"` now
> at `:6222-6228`; the eight `revokePlanPreviewConsent()` call sites now at
> `AgentRunWorkspace.tsx:1952` (document change), `:4290`/`:4307` (budget-cliff x2),
> `:4486` (plan-state-change-no-longer-live), `:4655` (plan-drift teardown), `:6058`
> (goal edit), plus `AgentRunIntakeRegion.tsx:285` (chip Stop) and
> `AgentRunStreamRegion.tsx:282` (checkbox untick — see the next deviation).
>
> **DEVIATION (implementation, 2026-08-28): `agentPreviewConsent.test.ts` had 13
> assertions across 3 tests before this lane, not "ten".** §1.2/§6.9 cite "ten"; the
> actual pre-lane count (3 + 6 + 4 `expect(...)` calls) is 13. Acceptance criterion 9
> ("every ADR 0023 proof passes unedited... the ten `agentPreviewConsent.test.ts`
> assertions") is satisfied against the real 13, unedited.
>
> **DEVIATION (implementation, 2026-08-28): the segment offer's render gate uses
> `mutations > 0` alone, not `mutations > 0 && previewPreparationPurposeRef.current
> === 'post-commit-review'`.** `previewPreparationPurposeRef.current` is nulled in
> `prepareExactPreview`'s `finally` block before the component ever renders again, so
> it cannot be read at render time without adding a field to `PreparedPreview`
> (`runWorkspace/types.ts`, append-only per the AX2 seam, so this was available).
> `mutations > 0` is already the exact proxy this file uses for the identical
> distinction one line above (`{mutations > 0 ? 'Applied — Review Result' : 'Review
> Required'}`, `AgentRunStreamRegion.tsx:222` pre-lane), and every `purpose:
> 'post-commit-review'` call site runs after a mutation is recorded, so the two
> conditions are equivalent in practice. Additionally gated on `!segmentPreviewConsentLive`
> (not in the original §3.2 text) so the offer does not re-render on every
> subsequent post-commit card once a grant is already live — without it, the same
> "re-ask every time" tax this lane exists to remove would reappear at one remove.
>
> **DEVIATION (implementation, 2026-08-28): a real gap found and fixed — the primary
> consent checkbox's own un-tick did not recognize a segment-consented generation.**
> `AgentRunStreamRegion.tsx`'s pre-lane onChange only called `revokePlanPreviewConsent()`
> when `planConsentGenerationRef.current === renderedPreview.generation`. Under a live
> segment grant, that marker is never set (by design — see §3.4 item 4), so un-ticking
> the primary box would leave `previewConsentScope` at `'segment'` and the underlying
> `segmentPreviewConsentRef` untouched, live for the *next* preview generation with no
> visible sign (the chip and checkbox both concern `previewConsentScope`, which was
> never actually revoked). Widened the condition to
> `planConsentGenerationRef.current === candidate.generation || segmentConsentGenerationRef.current === candidate.generation`,
> added a `segmentConsentGenerationRef` prop to `AgentRunStreamRegionProps`, and wrote
> a mutation-audited RTL assertion for it (re-consent + one more mutation cycle;
> asserting only "chip disappears" does not catch this, since `previewConsentScope`
> is shared state either revoke path can reset without touching the grant ref that
> actually gates auto-consent).
>
> **DEVIATION (implementation, 2026-08-28): M5 did not go red in this harness.**
> Applying M5 exactly as specified (`planConsentGenerationRef.current = autoConsented
> ? generation : null`) did not cause a third automatic provider dispatch in
> `AgentRunWorkspace.segmentConsent.test.tsx`, even after an explicit 1200ms real
> wait past the dispatch pacing interval (`AGENT_RUN_DISPATCH_MIN_INTERVAL_MS` =
> 1050ms) following the auto-consented render. The auto-continue effect's guard
> (`AgentRunWorkspace.tsx:6222-6228`) requires `stage === 'paused'` in the same
> render/effect cycle as `consented`/`canRun` settling on their post-mutation values;
> reading the code, the mutated line should satisfy the guard, but this RTL harness
> did not observably trigger it within the polling this test performs. **Per §7's own
> instruction, this is reported as a genuine verification gap, not papered over**:
> criterion 8 ("the run stays paused") is proven by the *unmutated* code passing this
> test plus a code review of the fork (§3.4 item 4's comment names the exact hazard
> and the fork structurally separates `planAutoConsented`/`segmentAutoConsented`
> before either can reach `planConsentGenerationRef`), not by a red M5. A future lane
> with e2e-level control over effect timing (`test:e2e:agent-run`, not mocked) is
> better positioned to close this gap; it was not closed here.
>
> **DEVIATION (implementation, 2026-08-28): the segment offer's checkbox has no
> `aria-describedby` target collision and adds a detail paragraph not named in
> §3.2.** A one-line detail paragraph (`id="agent-run-segment-preview-consent-detail"`)
> mirrors the primary checkbox's own detail-paragraph pattern for accessibility
> parity; §3.2 did not specify one but did not forbid it either.

## 9. Report

Return, in this order: the diff summary per file; the corrected `file:line` for every §1 citation that
drifted on rebase; ADR 0061's five decisions restated in the ADR's own landed wording plus anything you
changed in its Status/Consequences/Verification-boundary sections; the eight mutation results with the
quoted failing assertion text for each (or, for M3/M5, the explicit statement that nothing went red and
why); the before/after bundle table with all five numbers and their deltas; the lint warning count; the
vitest file/test/skip totals against the 871 / ~11,158 / 1 baseline; every deviation you recorded as a
blockquote in §1; every non-claim from §7 restated in your own words; the two ADR 0023 follow-ups from
§5.6 written as a paragraph a future lane can pick up; and the exact `PLAN.md` paragraph the
orchestrator should apply. Do not claim a suite is green that you did not run, and do not run
`test:e2e:agent-run:live`.
