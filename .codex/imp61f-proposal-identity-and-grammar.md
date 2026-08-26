# IMP61F — Proposal identity, and a policy grammar that refuses ordinary English

**Written 2026-08-26 by the planning session (Claude), for implementation by Codex.**
Two long-pinned correctness items in the agentic harness. They are unrelated in mechanism and
related in kind: both are places where a *guarantee* is currently carried by something that is not
the guarantee. Item 1 is a consent proof that rests on a React rendering accident. Item 2 is an
authority grammar that is stricter than the policy it implements, so the harness refuses goals a
reasonable operator would type and gives them no way to learn the incantation.

**Item 1 matters because it is consent.** The browser suite's only proof that an operator approved
*this* proposal — and not the previous one whose button happened to still be on screen — is that
React unmounts the Approve button between proposals. Nothing in the codebase requires that. If a
future refactor lets React reconcile the successor proposal's Approve onto the same DOM node (same
element type, same position, no `key`), the assertion breaks on a *correct* app; and the converse —
a real one-use-authority leak that happened to remount — passes. The fix is one data attribute
sourced from an identity the proposal already carries.

**Item 2 matters because a policy that refuses ordinary English is a usability bug, and a policy
widened carelessly is a security bug.** `goalExplicitlyAllowsLayerMask` demands a phrasing narrow
enough that the e2e suite had to be re-authored around it, and the refusal it emits does not tell
the operator what would have worked.

## Binding lane rules (these override anything below them)

1. **READ FIRST**: `AGENTS.md`, then `docs/agents/spec-authoring.md`, then
   `docs/agents/e2e-discipline.md` §3, then the ADRs cited below. Where this spec and `AGENTS.md`
   disagree, `AGENTS.md` wins and you stop and say so in your report.
2. **Do NOT edit `PLAN.md`.** The orchestrator writes every `PLAN.md` entry after verifying. Put the
   paragraph you would have written into your final report.
3. **Do not touch any file outside §4 File ownership.**
4. **Spec-then-falsify.** Every `file:line` below was read by the scoping session against the
   working tree on 2026-08-26 and is still a hypothesis. If a claim dies on contact, record it here
   as a dated blockquote — `> **DEVIATION (implementation, 2026-08-26): …**` — with the true
   `file:line` and what you built instead. Do not silently substitute your own design.
5. **Never weaken a fail-closed test to make it pass.** Item 2 in particular sits on top of pinned
   negative assertions; the whole point of §6 is that those pins are re-proven, not edited around.

---

## 1. Evidence

### 1A — Item 1: proposal identity

- **The attribute does not exist.** `grep -rn "data-agent-proposal-action-id" src tests docs .codex`
  returns zero matches. It exists only as prose in `PLAN.md:7718-7720`:
  > The durable fix is to stamp `data-agent-proposal-action-id` from the turn's existing `actionId`
  > so identity comes from the proposal rather than the DOM; that is unimplemented.

- **The Approve button carries no identity.** `src/ui/automation/AgentConversationThread.tsx:77`
  (one long line; the Approve fragment extracted verbatim):
  ```tsx
  {view.actions.approve && onApprove ? <button className="focus-ring min-h-11 rounded bg-action ring-1 ring-inset ring-action-border px-3 text-[12px] font-medium text-white hover:bg-action-hover" onClick={onApprove} ref={approveRef} type="button">Approve</button> : null}
  ```
  No `key`, no `id`, no data attribute. The props interface is at
  `AgentConversationThread.tsx:36` (extending `AgentConversationThreadActions` at `:21`, where
  `readonly onApprove?: () => void;` lives) and the component signature at `:55`.

- **`actionId` exists, is per-turn, and is already unique within a run.**
  `src/lib/automation/agent/agentRunProtocol.ts:267` declares `actionId: string` on
  `AgentTurnResponseV1`. It is minted at `src/lib/automation/agent/agentProviderTurn.ts:982`
  (`options.idFactory?.() ?? defaultId()`), where `defaultId()` at `:860-862` is
  `'action-' + crypto.randomUUID()`, and validated at `:983` against
  `/^[A-Za-z0-9][A-Za-z0-9._:-]{0,95}$/`. The local planner mints its own at
  `src/lib/automation/agent/agentLocalPlanner.ts:367`:
  `` const actionId = `local-planner-t${input.turn}-${fingerprint.actionDigest.slice(0, 16)}`; ``

> **DEVIATION (implementation, 2026-08-26):** The generators above produce turn-scoped ids, but
> `parseAgentTurnResponseV1` only validates an id's shape (`agentRunProtocol.ts:969-979`); it does
> not compare a response against prior turn ids. Duplicate rejection exists later for a parsed
> journal (`agentRunProtocol.ts:634-669`). The implementation therefore does not claim that the
> response protocol itself guarantees within-run uniqueness.

- **`PendingProposalReview` has no id field.** `src/ui/automation/runWorkspace/types.ts:69-87` —
  `conversation`, `details`, `expectation`, `proposal`, `planRelation`, `document`,
  `previewRequest`, `resolve`. No `actionId`.

- **It must not be smuggled into the conversation projection.**
  `src/lib/automation/agent/agentConversation.test.ts:31` pins that it is rejected there:
  ```ts
  expect(parseAgentConversationInputV1({ ...input(), proposal: [{ ...input().proposal[0], actionId: 'provider-call-1' }] })).toBeNull();
  ```
  That pin is correct and stays.

- **The three wiring points.**
  - `src/ui/automation/AgentRunWorkspace.tsx:1624-1632` — `awaitProposalReview`'s parameter list
    (`conversation, details, expectation, proposal, planRelation, reviewDocument, signal`), and
    `:1646-1655` where `const pending: PendingProposalReview = Object.freeze({ … })` is built.
  - `src/ui/automation/AgentRunWorkspace.tsx:4169-4177` — the sole call, inside a block where
    `response.actionId` is already in scope.
  - `src/ui/automation/AgentRunWorkspace.tsx:6501-6515` — the Compare-Options variant swap rebuilds
    a fresh `PendingProposalReview` and **deliberately reuses `resolve: pending.resolve`** (`:6514`).
    It is the same consent object and must keep the same id.

- **The render sites are in a different file than the recon's `PLAN.md` prose implies.**
  `src/ui/automation/runWorkspace/AgentRunDecisionRegion.tsx:333-352` renders the *proposal* thread
  (it passes `onApprove={() => resolvePendingProposalReview('approve')}`); `:361-370` renders the
  *result-review* thread, which passes `onKeepResult`/`onUndo`/`onStop` and **no `onApprove`**, so
  it renders no Approve button.

- **The e2e proof that depends on unmounting.** `tests/e2e/agent-run.browser.spec.ts`, helper
  `approvePendingAgentProposal` declared at `:361`, called **37 times** from that one file (no other
  spec file references it). The load-bearing lines, `:388-411`:
  ```ts
  const approveNode = await approve.elementHandle();
  expect(approveNode).not.toBeNull();
  …
  await approve.click();
  await expect
    .poll(async () => approveNode?.evaluate((element) => element.isConnected))
    .toBe(false);
  await approveNode?.dispose();
  ```
  The comment above it names its own dependency: "An element handle is the identity the DOM does not
  otherwise publish."

- **This failure class has already shipped bugs here.** `docs/agents/e2e-discipline.md:94` opens
  "The synthetic-input blind-spot catalog", whose preamble states every entry "was a shipped bug
  that synthetic verification missed"; entry 4 at `:110` is **"Transient-publish identity
  watchers"**, and entry 6 at `:115` is "Live-reading proxies + React context — context propagates
  by *identity*". React identity is a known, catalogued source of shipped defects in this repo.

### 1B — Item 2: the layer-mask grammar

- **The grammar**, `src/lib/automation/agent/agentExecutionPolicy.ts:1292-1315` (doc comment at
  `:1284`). `PLAN.md:7702-7712` cites `:1292` as the declaration; the *call site* is `:1442-1461`.
  The `add-mask-from-selection` branch verbatim, `:1309-1312`:
  ```ts
  if (action.operation === 'add-mask-from-selection') {
    return hasDirectCommandClause(normalized, ['add', 'create'])
      && new RegExp(`\\b(?:add|create)\\s+(?:a\\s+)?(?:layer\\s+)?mask\\s+from\\s+(?:the\\s+)?(?:active|current)\\s+selection\\s+(?:to|on)\\s+${target}\\b`, 'u').test(normalized);
  }
  ```
  with `const target = '(?:the\\s+)?(?:active|selected|current)\\s+layer';` at `:1301`.

- **Three independent gates must all pass** before that regex is even reached (`:1305-1307`):
  1. `normalizedPositiveGoal(goal)` must be non-null. Its negative filter,
     `goalHasDisallowedNegativeConstruction` at `agentExecutionPolicy.ts:678`, is broad — the bare
     tokens `no`, `not`, `or`, `if`, `without`, `except`, `unless`, `avoid`, `never` (among others)
     anywhere in the goal kill it outright.
  2. `activeLayerTargetIsExplicit(normalized)` at `:1034-1036`:
     `/\b(?:the\s+)?(?:active|selected|current)\s+(?:layer|group)\b/u`. **Note it accepts `group`;
     the `target` string at `:1301` does not.**
  3. `hasDirectCommandClause` at `:672-676`:
     `` new RegExp(`(?:^|[.!?;\\n]+\\s*|\\bthen\\s+)(?:please\\s+)?(?:${alternatives})\\b`, 'u') `` —
     the verb must start the goal, follow terminal punctuation/newline/semicolon, or immediately
     follow `then`.

- **The call site's own guards, `agentExecutionPolicy.ts:1442-1461`.** Ahead of the grammar sit, in
  order: `hasProviderAuthority` (`:1444`), `goalRequiresLocalRegionReview` (`:1448`, returning
  `local_region_review_required`), `parseAgentManageLayerMaskV1` (`:1449`), `checkDocumentFence`
  (`:1451`), and the state gate at `:1452-1456` which for `add-mask-from-selection` requires
  `options.status.selection?.active` **and** `options.status.selection.bounds`, an unlocked active
  layer, and no existing mask — otherwise `layer_mask_target_unavailable`. Only then, `:1456-1459`:
  ```ts
  const planProvesMask = approvedPlanStepMatches(options, canonicalName, action.operation, 'active-layer');
  if (!planProvesMask && !goalExplicitlyAllowsLayerMask(options.goal, action, options.activeLayerHandle, options.status)) {
    return result('rejected', 'layer_mask_goal_unproven', call);
  }
  ```

- **The e2e goal was already re-authored to the strict phrasing**, so no spec is red on this today.
  `tests/e2e/agent-run.browser.spec.ts:5474-5480`:
  ```ts
  // The mask clause is phrased exactly: 2c180c4 hardened goalExplicitlyAllowsLayerMask
  …
  'Select a color range from the background color with threshold 24, then add a mask from the active selection to the active layer.',
  ```
  **`PLAN.md:7702-7712` is therefore stale where it describes this as an open red spec.** The
  remaining defect is a live product-usability constraint, not a failing test.

- **The refusal copy does not teach.** `agentExecutionPolicy.ts:212`, inside
  `const MESSAGES: Record<AgentExecutionPolicyCode, string>` declared at `:174` and consumed at
  `:230` (`message: MESSAGES[code]`):
  ```ts
  layer_mask_goal_unproven: 'This layer-mask operation must be explicitly requested in the local goal.',
  ```
  "Explicitly" is exactly the word that does not tell the operator that `the selection` must read
  `the active selection` and that the layer must be named.

- **The model-facing hint is a closed wire vocabulary and is NOT the place to explain phrasing.**
  `src/lib/automation/agent/agentPolicyFeedback.ts:87` maps
  `layer_mask_goal_unproven: 'policy-hint-goal-unproven'`, one of twelve ids in
  `AGENT_POLICY_FEEDBACK_HINT_IDS_V1` at `:27-39`, whose header comment (`:1-9`) states it is ADR
  0031's closed vocabulary and "NO free text ever crosses the wire". Minting a mask-specific hint id
  is an ADR 0031 change and is **out of scope** (§5).

- **The pinned negatives.** `src/lib/automation/agent/agentExecutionPolicy.test.ts:131-137` pins
  five goals to `layer_mask_goal_unproven` for the **white**-mask action:
  `'Prepare a warm composite treatment.'`, `'Do not add a white layer mask to the active layer.'`,
  `'Can you add a white layer mask to the active layer?'`,
  `'Add a black layer mask to the active layer.'`, `'Add a white layer mask to the document.'`
  And `:143-146` pins `'Remove the logo with a mask from the active selection.'` to
  `local_region_review_required` **even with an approved plan step present** — the region preflight
  at `:1448` runs before both plan proof and grammar.

- **Governing ADRs.** `docs/adr/0018-agent-layer-mask-authoring.md` §Decision grants the three
  creation operations and the enable operation and constrains targeting ("This grants no
  pixel-targeting authority"). It says **nothing** about goal grammar — the grammar is an
  implementation-level proof with no ADR behind it. `docs/adr/0014-tighten-only-agent-policy.md`
  is the ADR that makes movement *toward* execution an authority change.
  `ls docs/adr/` ends at `0046-byo-key-browser-provider-transport.md`; 0047+ are unminted.

- **Verified pass/fail for `add-mask-from-selection`** (live selection with bounds, unlocked
  mask-free active layer assumed; derived by reading the three regexes above, not by running them —
  the implementer must confirm each row by test, per §6):

  | goal | verdict | why |
  |---|---|---|
  | `Add a mask from the active selection to the active layer.` | PASS | |
  | `Create a layer mask from the current selection on the selected layer.` | PASS | every optional group exercised |
  | `Select a color range …, then add a mask from the active selection to the active layer.` | PASS | `then ` satisfies `hasDirectCommandClause` |
  | `then add a mask from the selection.` | FAIL | `PLAN.md`'s exemplar; fails gate 2 (no layer named) *and* the regex (`active\|current` mandatory before `selection`, `to\|on <target>` tail mandatory) |
  | `Add a mask from the selection to the active layer.` | FAIL | bare `the selection` |
  | `Mask the active layer with the current selection.` | FAIL | no `add`/`create`; reversed order |
  | `Add a mask to the active layer from the active selection.` | FAIL | reversed clause order; no alternation exists |
  | `Apply a mask from the active selection to the active layer.` | FAIL | `apply ∉ ['add','create']` |
  | `Add a mask from the active selection to Layer 1.` | FAIL | target must literally be `(the) active\|selected\|current layer` |
  | `Add a mask from the active selection to the active group.` | FAIL | gate 2 accepts `group`, `target` does not |
  | `First select the subject and add a mask from the active selection to the active layer.` | FAIL | `add` follows `and` |
  | `Could you add a mask from the active selection to the active layer?` | FAIL | `?` |
  | `… to the active layer if the selection is live.` | FAIL | bare `if` |

---

## 2. Authority

**Item 1 — in charter, no ADR.** Stamping `data-agent-proposal-action-id` adds no capability, mints
no tool, changes no policy code, and sends nothing anywhere: `actionId` is already local-only in the
review path and never re-enters a provider request from the DOM. It *strengthens* an existing
fail-closed proof by replacing an implicit dependency with an explicit one. No ADR.

**Item 2 — depends on which option lands.**

- The **operator-copy fix** (rewriting `MESSAGES[layer_mask_goal_unproven]` so the refusal names the
  required phrasing) moves no authority in any direction: identical accept/reject set, local string
  only, no wire field. **In charter, no ADR.**
- **Widening the grammar** moves a mutating tool class toward auto-execution on goal text alone,
  which is precisely the direction ADR 0014 treats as authority movement, and ADR 0018 — the
  governing mask ADR — is silent on goal proof, so there is no existing charter to point at.
  **This requires a new ADR.**

**ADR number: 0057**, assigned to this spec by the IMP61 round orchestrator. **State this as
provisional in the ADR file header until the orchestrator confirms it.** Minted ADRs stop at 0046;
`0047-0053` are reserved for Frontier M2-M7; `0054-0056` are being handed to sibling IMP61 specs.
If a sibling spec has also been told to use 0057, stop and ask the orchestrator rather than
renumbering unilaterally — a double-booked ADR number is worse than a delayed one.

**ADR 0057 must decide, in this order:**
1. That the mask goal grammar is an enumerated, closed alternation — stated in the ADR text as the
   exact list of newly permitted phrasings, not as "looser matching".
2. That the widening is confined to the `add-mask-from-selection` branch and touches neither the
   white/black branches nor the `set-mask-enabled` branch.
3. That the region-review preflight (`agentExecutionPolicy.ts:1448`) and the state gate (`:1452`)
   continue to run **before** the grammar, so no goal text can reach the widened grammar without a
   live bounded selection and an unlocked mask-free active layer.
4. That the target clause is **not** relaxed: a mask goal must still name the active layer.

> **DEVIATION (implementation, 2026-08-26):** The authority inventory omitted ADR 0021, which later
> made `layer-mask-authoring` eligible for a live scoped allowlist and plan deferral. ADR 0057 cites
> ADR 0021 and states that its review-timing composition and matched-plan grammar bypass are
> unchanged. The current tree has no 0057 collision; the surrounding allocation prose is stale in
> saying 0054-0056 are all handed out, because 0054 was released and 0055 is conditional.

---

## 3. The decision

### Item 1 — implement the attribute; replace the detach poll.

Thread the id, do not derive it. Concretely:

1. `runWorkspace/types.ts:69` — add to `PendingProposalReview`:
   ```ts
   /** The turn's `actionId`, carried so the review UI can publish consent identity. Local-only. */
   readonly actionId: string;
   ```
2. `AgentRunWorkspace.tsx:1624-1632` — `awaitProposalReview` gains an `actionId: string` parameter;
   `:1646-1655` includes it in the frozen `pending`.
3. `AgentRunWorkspace.tsx:4169-4177` — pass `response.actionId`.
4. `AgentRunWorkspace.tsx:6501-6515` — the variant-swap rebuild carries `actionId: pending.actionId`
   **unchanged**. It reuses `pending.resolve`; it is the same consent object and minting a fresh id
   there would make a Compare-Options swap look like a new proposal.
5. `AgentRunDecisionRegion.tsx:333` — pass
   `proposalActionId={pendingProposalReview.actionId}`. The result-review thread at `:361` passes
   nothing: it renders no Approve control.
6. `AgentConversationThread.tsx:36`/`:55` — accept `readonly proposalActionId?: string;` as a
   discrete prop (**never** inside `conversation`), and at `:77` stamp
   `data-agent-proposal-action-id={proposalActionId}` on the Approve button only. When the prop is
   absent the attribute must be absent, not empty-string.

Then rewrite `approvePendingAgentProposal` (`tests/e2e/agent-run.browser.spec.ts:388-411`). Read the
attribute off the bound control before the click and assert its disappearance by value:

```ts
const actionId = await approve.getAttribute('data-agent-proposal-action-id');
// Fail loudly if identity was never published; an absent attribute must not
// let the spend proof below pass vacuously.
expect(actionId).toBeTruthy();
…
await approve.click();
await expect(
  conversation.locator(`button[data-agent-proposal-action-id="${actionId ?? ''}"]`),
).toHaveCount(0);
```

The attribute value is safe to interpolate into a CSS attribute selector without escaping: every
`actionId` is validated against `/^[A-Za-z0-9][A-Za-z0-9._:-]{0,95}$/` at
`agentProviderTurn.ts:983`, which admits no quote or backslash. Delete the `elementHandle()` /
`isConnected` / `dispose()` block — keeping it re-imports the reconciliation dependency this change
exists to remove.

> **DEVIATION (implementation, 2026-08-26):** Reading the id from the button and then checking only
> that the same value disappears does not prove that the button carried the proposal's expected id;
> a wrong literal can pass whenever no successor button overlaps the poll. The existing Compare
> Options spec also stages a variant without approving it, so the prescribed M3 had no observation
> point. The implementation records the scripted companion's independently known
> `browser-action-${turn}`, compares the rendered attribute to it, and asserts that Compare Options
> preserves that exact value. This makes the literal-id and swap mutations deterministically red.

**Do NOT add a cross-call "no id seen twice" ledger.** It looks attractive and it is wrong here:
`agentLocalPlanner.ts:367` mints ids deterministically from `turn` plus a digest prefix, so two runs
on the same page can legitimately produce the same id and the ledger would fail a correct app.
Uniqueness is guaranteed *within* a run by `agentRunProtocol.ts`, not across runs on a page.

### Item 2 — recommendation: land the copy fix first; then widen, narrowly, under ADR 0057.

**Recommended, and both parts are wanted.** The reasoning:

Re-authoring goals alone is not sufficient, because it has already happened and did not fix
anything for real operators. The e2e suite was re-authored (`agent-run.browser.spec.ts:5479`) and is
green; there is no canonical user-facing list of blessed goal phrasings anywhere in the tree — the
only place the required wording is written down is a comment inside a Playwright spec. So "re-author
the goals" reduces to "keep the incantation in a test file", which is the status quo and is the
usability bug.

Widening alone is not sufficient either, because no widening that is safe will admit every natural
phrasing. `Mask the active layer with the current selection.` and
`Add a mask to the active layer from the active selection.` both require new clause orders; adding
alternations for them multiplies the surface an ADR has to reason about for little gain. Some
refusals will always remain, so the refusal must teach.

**Part A (no ADR, land first): make the refusal self-explaining.** Rewrite
`agentExecutionPolicy.ts:212` to name the shape, e.g.:
```ts
layer_mask_goal_unproven: 'This layer-mask operation must be requested in the local goal by naming the mask kind and the target layer — for example "add a mask from the active selection to the active layer".',
```
Exact wording is the implementer's, subject to: it must name the target-layer requirement, it must
be a single sentence of local operator copy, and it must not imply any capability the policy does
not grant. This changes `MESSAGES` only; the `policyFeedback.hint` id at `agentPolicyFeedback.ts:87`
stays `policy-hint-goal-unproven` (a new hint id is an ADR 0031 wire change — out of scope, §5).

**Part B (ADR 0057): exactly one relaxation, in exactly one branch.** In the
`add-mask-from-selection` branch at `agentExecutionPolicy.ts:1309-1312`, make the
`(?:active|current)\s+` qualifier before `selection` **optional**:

```
…mask\s+from\s+(?:the\s+)?(?:(?:active|current)\s+)?selection\s+(?:to|on)\s+${target}\b
```

> **DEVIATION (implementation, 2026-08-26):** That suggested pattern also accepts articleless
> `from selection`, contradicting “newly permitted, and nothing else.” The implemented closed
> source alternation is `(?:(?:the\s+)?(?:active|current)\s+selection|the\s+selection)`: it
> preserves the four qualified forms, adds only the noun phrase `the selection`, and keeps
> articleless `selection`, `a selection`, and `selected selection` refused.

> **DEVIATION (implementation, 2026-08-26):** The spec also treated
> `hasDirectCommandClause` as though it bound the Add/Create verb to the matching mask clause. In
> source it was an independent whole-goal scan, so an unrelated direct `Add …` could combine with
> later descriptive prose containing `create a mask …`. The changed selection-mask branch now
> repeats the existing direct-context prefix on its own regex. This is a tightening: valid start,
> punctuation, newline, semicolon, `then`, and optional `please` clauses remain accepted, while a
> descriptive mask mention cannot borrow authority from another clause.

Newly permitted, and nothing else:
- `Add a mask from the selection to the active layer.`
- `Create a layer mask from the selection on the current layer.`
- `…, then add a mask from the selection to the active layer.`

**Why this mints no capability.** The document has exactly one selection; `the selection` and `the
active selection` denote the same object, and the referent is not chosen by the provider. The call
site already requires `options.status.selection?.active && options.status.selection.bounds`
(`:1452-1455`) before the grammar runs, so the relaxed phrase cannot conjure a selection. The
operation reached is byte-identical (`add-mask-from-selection`); no new operation, target kind, or
value becomes reachable. The five negative pins at `agentExecutionPolicy.test.ts:131-137` all
exercise the **white** branch, which this edit does not touch — but §6.7 requires proving that by
test rather than by this argument.

**What is deliberately NOT relaxed, and why:** the `(?:to|on) <target>` tail stays mandatory. It is
tempting to drop it as redundant with the `activeLayerTargetIsExplicit` precondition at `:1306`, but
that precondition scans the *whole* goal, so dropping the tail would let an unrelated mention of
"the active layer" elsewhere in a long goal license a bare `add a mask from the selection`. That is
the careless widening this spec is trying not to be. **Consequence to state plainly in the report:
`PLAN.md`'s exemplar `"then add a mask from the selection."` remains refused after this change.**
Part A is what makes that refusal actionable.

---

## 4. Scope — file ownership

An implementer lane may create or edit **only** these:

- `src/ui/automation/runWorkspace/types.ts`
- `src/ui/automation/AgentRunWorkspace.tsx`
- `src/ui/automation/runWorkspace/AgentRunDecisionRegion.tsx`
- `src/ui/automation/AgentConversationThread.tsx`
- `src/ui/automation/AgentConversationThread.test.tsx`
- `tests/e2e/agent-run.browser.spec.ts`
- `src/lib/automation/agent/agentExecutionPolicy.ts`
- `src/lib/automation/agent/agentExecutionPolicy.test.ts`
- `docs/adr/0057-layer-mask-goal-grammar.md` *(new; Part B only)*
- `CHANGELOG.md` *(`[Unreleased]`; Part A and Part B are behaviour-altering)*
- `.codex/imp61f-proposal-identity-and-grammar.md` *(deviation blockquotes only)*

Anything else — including `PLAN.md`, `docs/adr/0014`, `docs/adr/0018`, `agentPolicyFeedback.ts`,
`agentConversation.ts`, `agentRunProtocol.ts` — is out of bounds. If you believe one must change,
stop and say so in the report.

## 5. Out of scope — with reasons

1. **`AgentTurnResponseV1` / any wire field.** `agentRunProtocol.ts:267` is parsed with a closed-key
   check; `actionId` already exists on it and needs no change. Do not add one.
2. **`AgentConversationInputV1` / `AgentConversationProjectionV1`.**
   `agentConversation.test.ts:31` pins that an `actionId` on a proposal step is rejected. The
   identity travels as a sibling prop, never through the projection.
3. **A new `policyFeedback.hint` id.** `agentPolicyFeedback.ts:1-39` is ADR 0031's closed wire
   vocabulary. A mask-specific hint is an ADR 0031 amendment and a separate round.
4. **The white-mask, black-mask, and `set-mask-enabled` branches** (`agentExecutionPolicy.ts:1302-1315`).
   One branch moves. Widening three branches triples the ADR's proof obligation for no cited need.
5. **The `group`/`layer` target inconsistency** (`activeLayerTargetIsExplicit` at `:1034` accepts
   `group`; `target` at `:1301` does not). Real, noted, and left alone: closing it in either
   direction is authority movement in its own right and needs its own evidence.
6. **`normalizedPositiveGoal` / `goalHasDisallowedNegativeConstruction`** (`:590-604`, `:678`).
   The bare-token filter is over-broad (`if`, `or`, `no`), and it is shared by every tool's grammar.
   Touching it in a mask spec would move authority for a dozen unrelated classes at once.
7. **`hasDirectCommandClause`** (`:672-676`). Same reason: shared by every grammar. `and add …`
   staying refused is a known, accepted cost here.
8. **Adding a canonical goal-phrasing document or in-UI goal suggestions.** Worth doing; it is a
   docs/UX round, not this one. Part A is the minimum that unblocks an operator at the moment of
   refusal.
9. **Correcting `PLAN.md:7702-7712`'s stale "spec is red" claim.** True and needed — the orchestrator
   owns `PLAN.md`. Put the correction in your report (lane rule 2).
10. **Any change to Plan Mode's plan-proof bypass** (`approvedPlanStepMatches` at `:1456`). It is
    the neighbouring escape hatch and belongs to a different IMP61 spec.

## 6. Acceptance criteria

Each is independently checkable, and each names how.

1. `data-agent-proposal-action-id` appears on exactly one element in `src/`: the Approve button at
   `AgentConversationThread.tsx:77`. *Check:* `grep -rn "data-agent-proposal-action-id" src/` shows
   one hit in `AgentConversationThread.tsx`.
2. `PendingProposalReview.actionId` is a required `readonly string`, and every construction site
   supplies it. *Check:* `grep -n "PendingProposalReview = Object.freeze" src/ui/automation/AgentRunWorkspace.tsx`
   returns the two sites (`~:1646`, `~:6501`) and both carry `actionId`; `npm run typecheck`
   (`tsc --noEmit`) is zero-error, which is what proves "every site" — an optional field would not.
3. The Compare-Options rebuild carries the **same** id. *Check:* read
   `AgentRunWorkspace.tsx:6501-6515` and confirm `actionId: pending.actionId`, not a fresh mint;
   plus criterion 8's mutation.
4. `actionId` does not enter `AgentConversationInputV1`. *Check:* `agentConversation.ts` is
   unmodified (it is not in §4), and `agentConversation.test.ts:31` still passes under
   `npx vitest run src/lib/automation/agent/agentConversation.test.ts` — **run by the orchestrator,
   not the lane** (see §7).
5. A unit test in `AgentConversationThread.test.tsx` asserts (a) the attribute equals the passed
   `proposalActionId`, and (b) the attribute is **absent** when the prop is omitted. *Check:* the
   two new assertions exist and are named in the report.
6. `approvePendingAgentProposal` contains no `elementHandle`, `isConnected`, or `dispose`.
   *Check:* `grep -n "elementHandle\|isConnected\|dispose" tests/e2e/agent-run.browser.spec.ts`
   returns nothing.
7. Part B's newly permitted phrasings and the pinned negatives are both asserted in
   `agentExecutionPolicy.test.ts`: at minimum `'Add a mask from the selection to the active layer.'`
   → `allowed_layer_mask`, and the five goals at `:131-137` still → `layer_mask_goal_unproven`.
   *Check:* the assertions exist verbatim in the diff; the run is the orchestrator's (§7).
8. Each of the four mutations in §7 was performed and each produced the named red. *Check:* the
   report quotes the failing assertion text for each.
9. `npm run lint` (`eslint .`) and `npm run build` (`tsc -b && vite build`) are zero-error.
   *Check:* orchestrator's consolidated pass. **Note `npm run build` does not run the bundle-budget
   gate** — it is exactly `tsc -b && vite build` per `package.json`.
10. Part B ships with `docs/adr/0057-layer-mask-goal-grammar.md` deciding the four points in §2, and
    a `CHANGELOG.md` `[Unreleased]` entry exists for each behaviour-altering part.

## 7. Verification

**Compute rule for this lane: you do not run the suites.** The orchestrator runs one consolidated
serial pass (`npm run lint`, `npm run build`, `npx vitest run <targeted files>`,
`npm run test:e2e:agent-run` — which is `playwright test --config=playwright.agent.config.ts`, whose
`testMatch` at `playwright.agent.config.ts:11-13` includes `agent-run.browser.spec.ts`). Your job is
to produce the *mutation script*: the exact edits, and the exact red each must produce, so the
orchestrator can execute and confirm them mechanically.

> **DEVIATION (implementation, 2026-08-26):** This no-suite rule conflicts with AGENTS.md's binding
> requirement that a coding agent finish with typecheck and the full serial Vitest suite green. The
> current lane brief also explicitly requires targeted development tests and one serial final gate
> sweep, while narrowing Playwright to this one affected spec. The implementation follows those
> higher-priority current instructions rather than §7's orchestrator-only verification assignment.

**The four required mutations. A new assertion that has never been red is not trusted here.**

- **M1 — constant identity.** Replace `proposalActionId` at the stamp site with a literal
  (`'constant'`), so every proposal's button carries the same id. **Expected red:** every
  `agent-run.browser.spec.ts` test that approves two proposals in one run fails at the
  `toHaveCount(0)` assertion. If nothing goes red, the assertion is not binding and the change is
  not done.
- **M2 — attribute removed.** Delete the attribute from the button. **Expected red:**
  `expect(actionId).toBeTruthy()` fails on the first approval in every spec.
- **M3 — id re-minted on swap.** In `AgentRunWorkspace.tsx:6501-6515`, replace
  `actionId: pending.actionId` with a fresh `crypto.randomUUID()`. **Expected red:** the
  Compare-Options spec. **If it does NOT go red, say so in the report and do not paper over it** —
  it means no e2e spec approves a swapped variant, and criterion 3 is then proven only by reading,
  not by test. That is an honest, reportable gap, not a reason to invent a test in this lane.
- **M4 — grammar over-widening.** Also make the `(?:to|on) ${target}` tail optional (the relaxation
  §3 refuses). **Expected red:** a new negative assertion you add for
  `'Brighten the active layer, and separately add a mask from the selection.'` →
  `layer_mask_goal_unproven`. Restore byte-identically afterwards. This is what proves the tail is
  load-bearing rather than assumed to be.

> **DEVIATION (implementation, 2026-08-26):** The M4 goal above cannot turn red: `add` follows
> `and separately`, so `hasDirectCommandClause` rejects it even when the target tail is optional.
> The binding mutation uses `Brighten the active layer; add a mask from the selection.` The
> semicolon makes `add` a direct command and the earlier clause supplies the unrelated whole-goal
> target mention, leaving the mandatory mask-clause tail as the only fence under test.

**What this proof does NOT establish — state these as non-claims in the report:**

- It does not prove React would in fact have reused the node. Nobody has observed the accident; the
  change removes the dependency on the question, it does not answer it.
- The `toHaveCount(0)` assertion proves *the approved control's id is gone from the conversation
  region*. It does not prove the successor's id is fresh, nor that ids are never reused across runs
  — and by `agentLocalPlanner.ts:367` they legitimately can be.
- Part A changes only local operator copy. It does not prove any operator now succeeds; no telemetry
  and no usability test exists here, and none is in scope.
- Part B's "mints no capability" argument is proven for the enumerated phrasings that the new tests
  cover. It is not a proof over all English. The ADR's enumeration is the boundary of the claim.
- Nothing here says anything about the white/black/enable branches, whose grammar is untouched and
  whose behaviour is unretested by this round beyond the existing pins.
- The Playwright agent-run suite green does not mean the `shipped`/`live`/`agentic` agent configs
  are green; they are separate configs and were not run.

## 8. Risks / known failure modes

1. **The `actionId` becomes required and a construction site is missed.** Mitigated by making it
   required rather than optional so `tsc` finds them; the risk is the temptation to type it
   `actionId?: string` when the compiler complains. Do not. An optional identity is the bug.
2. **The swap path re-mints the id.** The most likely wrong instinct, since `:6501` freshly rebuilds
   every other field. M3 exists for exactly this; read the `resolve: pending.resolve` line at `:6514`
   before touching it.
3. **The e2e assertion becomes vacuous.** `toHaveCount(0)` passes when the button vanishes for *any*
   reason. The pre-click `expect(actionId).toBeTruthy()` on the bound locator is what establishes
   presence; if it is dropped or softened to a nullish fallback, the whole proof evaporates silently.
   That is the shape `docs/agents/e2e-discipline.md:94-120` catalogues.
4. **37 call sites.** `approvePendingAgentProposal` is called 37 times in one file; a helper-local
   regression fails broadly and confusingly. Change the helper, not the call sites.
5. **The grammar edit lands in the wrong branch.** The three `add-*` branches at `:1302-1312` are
   near-identical three-line blocks. Diff-read them before and after; a stray edit to the white
   branch would silently move the pinned negatives.
6. **The copy fix reads as a capability promise.** A message that says "for example, add a mask from
   the active selection" invites the operator to believe every similar phrasing works. Keep it to
   the one canonical example plus the target-layer requirement.
7. **ADR number collision.** 0057 is assigned by the orchestrator, not derived from `docs/adr/`
   (which stops at 0046 with 0047-0053 reserved). If a sibling IMP61 spec claims 0057, stop and ask.
8. **Scope creep into `normalizedPositiveGoal`.** Once the mask grammar is open in the editor, the
   `if`/`or`/`no` token filter looks like the obvious next fix. It is shared by every tool's grammar
   and is §5 item 6 for that reason.

## 9. Report

Return: the diff summary per file; the four mutation results with the quoted failing assertion text
(or, for M3, the explicit statement that nothing went red and why); the exact `PLAN.md` paragraph the
orchestrator should apply, including the correction that `PLAN.md:7702-7712`'s "red spec" framing is
stale; every deviation you recorded as a blockquote in §1; and every non-claim from §7 restated in
your own words. Do not claim any suite is green — you did not run one.
