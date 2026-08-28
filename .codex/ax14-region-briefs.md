# AX14 — Region briefs: spatial delegation without coordinates

**Written 2026-08-27 by the planning session (Claude), for implementation by Codex.**

The owner's complaint is that handing the agent a project has friction. A large share of that
friction is spatial: a person looking at a photograph knows *where* the work is, and today there is
no way to say so. "Fix the sky" is not a brief the harness can act on — it is a phrase the model may
not ground, and the one grounding mechanism that exists (a saved selection) is addressed by a bare
integer nobody remembers.

The obvious design — mark a region, name it `@sky`, put `@sky` in the goal — is **architecturally
blocked, not merely unbuilt**. `docs/AUTOMATION.md:1466` decides it in one sentence, and that
decision is correct: a saved-selection name is user-authored text, and user-authored free text does
not travel provider-ward. This lane therefore does the opposite of what a naming feature would do.
It leaves the wire byte-identical, leaves the policy grammar byte-identical, leaves the durable
write on the human's own menu path, and spends its whole budget on the two things that are actually
missing: **helping the person write the ordinal the grammar already accepts**, and **telling them,
continuously, which stored entry that ordinal currently points at**.

That second half is the honest one. `docs/AUTOMATION.md:1470` documents a known limitation — slots
are positional, deleting renumbers, and the empty-slot refusal cannot catch an occupied-but-wrong
slot. A feature that inserts "slot 2" into a goal and then goes quiet makes that limitation worse.
A live binding readout that re-reads the store and names the entry sitting in slot 2 *right now*
makes it visible. This lane ships the affordance and the readout together, or it does not ship.

## Binding lane rules (these override anything below them)

1. **READ FIRST**: `AGENTS.md`, then `docs/agents/spec-authoring.md`, then
   `.codex/north-star-agent-experience.md` §2, §3 and §7, then `docs/AUTOMATION.md:1462-1474`.
   Where this spec and `AGENTS.md` disagree, `AGENTS.md` wins and you stop and say so in the report.
2. **Do NOT edit `PLAN.md`.** The orchestrator writes every entry. Hand back the paragraph you
   would have written, in the `## Agent-experience AX14 — <title> (<date>) <emoji>` heading form.
3. **Do not touch any file outside §4.** In particular `src/ui/automation/AgentRunWorkspace.tsx`,
   the three region modules, and `tests/e2e/agent-run.browser.spec.ts` are **out of bounds** — they
   are the program's contention unit (north star §3.3) and this lane is designed not to need them.
4. **Rebase relationship.** **AX0** (`.codex/imp61d-workspace-decomposition-scanner-first.md`) and
   **AX2** (`ax2-region-seam.md`) merge before this lane starts — **rebase onto post-AX2 `main`**
   and design against whatever seam AX2 provides rather than re-deriving prop-drilling. This lane
   deliberately takes **no props from the workspace** (see §3.2), so an AX2 shape change should cost
   it nothing; if it does, record it as a deviation rather than reaching into the workspace.
5. **Spec-then-falsify.** Every `file:line` below was read against the working tree on 2026-08-27
   and is still a hypothesis. When one dies, record it here as
   `> **DEVIATION (implementation, 2026-08-27): …**` with the true `file:line` and what you built
   instead. Do not silently substitute your own design.
6. **Never weaken a fail-closed test to make it pass.** Nothing in `agentExecutionPolicy.ts` moves in
   this lane; the existing saved-selection refusals are load-bearing and every one of them stays.
7. **Never delete an `eslint-disable` comment.** Lint must end at 0 errors and **≤33 warnings**.
8. **No new provider tool declaration.** `MAX_AGENT_PROVIDER_TOOL_DECLARATIONS_V1 = 20`
   (`agentProviderTurn.ts:502`), 18 in use. This lane adds none and needs none.

---

## 1. Evidence

### 1A — The blocker, quoted exactly

`docs/AUTOMATION.md:1466`, in §"Agent Saved-Selection Loads" (`:1462`):

> Addressing is an **ordinal slot**, 1 through 8, matching the model's own per-document cap. Never a
> name, never an id. A saved-selection name is user-authored text, and no user-authored text travels
> provider-ward; the tool also reports nothing back about the stored entry — not its name, not its
> bounds, and not how many entries exist. The provider therefore cannot discover a slot, only repeat
> one the person wrote in the run goal, and the goal proof refuses any call whose slot the goal does
> not state.

The same position is restated in source at `src/lib/automation/agent/agentSelection.ts:6-14` and
again on the field itself (`:40` — "1-based ordinal, never a name or an id"), and the north star
records it as row 6 of §3.5 and row 6 of §2's do-not-rebuild table.

### 1B — The second blocker, quoted exactly

`docs/AUTOMATION.md:1474`:

> Saving and deleting a selection are deliberately **not** agent operations. Both are durable writes
> to local storage with no document revision to prove, no History entry, and no rollback path, so
> neither an agent run's own rewind nor the user's Undo could reverse one. They remain human menu
> commands.

And the positional limitation, `docs/AUTOMATION.md:1470`:

> **Known limitation:** slots are positional, so deleting an entry renumbers every entry after it — a
> number remembered from an earlier session can be stale. … the refusal for an unoccupied slot
> (`saved-selection-empty-slot`) cannot catch the dangerous case, which is a slot that is occupied by
> a *different* entry than the person had in mind.

### 1C — What already works (verified by execution, not by reading)

- **The grammar already accepts ordinal phrasings.**
  `src/lib/automation/agent/agentExecutionPolicy.savedSelection.test.ts:44-53` pins
  `'Load saved selection 2.'`, `'Load the saved selection in slot 2.'` and `'Restore selection #2.'`
  to `{ code: 'allowed_selection', disposition: 'reversible-recipe-auto-executable' }`; `:55-64`
  pins the near-miss slot, `'Use saved selection 2.'`, and the interrogative to
  `selection_goal_unproven`.
- **The grammar itself** is `goalExplicitlyAllowsSelection`'s `load-saved-selection` branch,
  `agentExecutionPolicy.ts:1210-1230`. The address form is `:1217`
  `` const address = `(?:(?:in\\s+)?slot\\s+|#)?${slotLiteral}`; `` and the load clause is `:1220`
  `` `\\b(?:load|restore)\\s+(?:the\\s+)?(?:inverted\\s+)?(?:saved\\s+)?selection\\s+${address}` ``.
  The verb list is `['load', 'restore']` (`:1194`), gated by `hasDirectCommandClause`.
- **No live selection is required** for `load-saved-selection`
  (`agentExecutionPolicy.savedSelection.test.ts:114-121`), which is what makes a *pre-run* binding
  check possible at all.
- **Slot bounds.** `AGENT_SAVED_SELECTION_MIN_SLOT_V1 = 1` and
  `AGENT_SAVED_SELECTION_MAX_SLOT_V1 = MAX_SAVED_SELECTIONS_PER_DOCUMENT`
  (`agentSelection.ts:22-23`), and `MAX_SAVED_SELECTIONS_PER_DOCUMENT = 8`
  (`src/model/SavedSelection.ts:61`). The tool schema binds the same two constants
  (`agentToolSurface.ts:126`), and the tool entry is `agentToolSurface.ts:161`
  (`'gimpshop.manage_selection'`, `sideEffect: 'mutation'`,
  `stepCapabilityClass: 'selection-algebra'`).
- **Executed against the real classifier on 2026-08-27** (`vite-node`, synthetic status, no live
  selection, `{ operation: 'load-saved-selection', slot }`). These rows are *measurements*, not
  readings:

  | goal | slot | code |
  |---|---|---|
  | `Load saved selection 2.` | 2 | `allowed_selection` |
  | `Load saved selection 2` *(no period)* | 2 | `allowed_selection` |
  | `Load the saved selection in slot 2.` | 2 | `allowed_selection` |
  | `Brighten the sky. Load saved selection 2.` | 2 | `allowed_selection` |
  | `Load saved selection 2, then brighten the active layer.` | 2 | `allowed_selection` |
  | `Load saved selection 8.` | 8 | `allowed_selection` |
  | **`Warm the grade without clipping. Load saved selection 2.`** | 2 | **`selection_goal_unproven`** |
  | `Use saved selection 2.` | 2 | `selection_goal_unproven` |

  Row 7 is the single most important fact in this spec. `normalizedPositiveGoal`'s negative-token
  filter (`goalHasDisallowedNegativeConstruction`, `agentExecutionPolicy.ts:678`) kills the *whole*
  goal on a bare `without`, so a correct ordinal inserted into a perfectly reasonable operator
  sentence can still be refused. A badge that only pattern-matched "does the goal contain
  `Load saved selection N`" would lie here.
- **The composed phrasings do not trip local-region review and do not read as unsupported.**
  Executed the same way: `agentGoalRequiresLocalRegionReview` returns `false` and
  `inspectAgentGoalPreflightV1(...).admissibility` is `'likely-supported'` for all four of
  `'Load saved selection 2.'`, `'Load saved selection 2 and add it to the current selection.'`,
  `'Load saved selection 1 inverted.'`, `'Load saved selection 2, then brighten the active layer.'`.
  Note the trap this avoids: `region` **is** in the spatial-goal target set
  (`agentExecutionPolicy.ts:311-317`), so any composed text containing the word "region" beside an
  action word would route the goal into local review. The composed sentence must not contain it.

### 1D — The human path this lane rides, unchanged

- `src/ui/dialogs/SavedSelectionDialog.tsx` is the whole Save/Load/Delete surface. It already labels
  each entry with its ordinal — `:79-82` builds `'Slot ' + (index + 1) + ' · ' + entry.name + ' — ' +
  savedSelectionSummary(entry)` — and `:220-225` already prints the renumbering caveat:
  > `'Automation and Agent Run goals address this as slot ' + … + '. Deleting an earlier stored selection renumbers the ones after it.'`
- **It owns its own store access on purpose**, and says why at `:30-39`: "Unlike the other MenuBar
  dialogs this one owns its store access and reads its open state from `savedSelectionDialog` rather
  than taking props." That is the precedent this lane copies (§3.2).
- **Opening it is a plain store action.** `openSavedSelectionDialog(mode)` is declared at
  `src/state/slices/selectionSlices.ts:51` and implemented at `:131`; `MenuBar.tsx:3162/:3171/:3182`
  call it for save/load/delete. The dialog is mounted unconditionally at `MenuBar.tsx:4056` (lazy,
  gated on the store flag), so it opens from anywhere in the app — including the Agent Run dock.
- **The read path.** `savedSelections: Record<string, SavedSelection[]>`
  (`selectionSlices.ts:33`) and `savedSelectionsForDocument(documentId)` (`:57`, `:269`).
  `SavedSelectionDialog.tsx:44-46` reads it as
  `useEditorStore((state) => state.savedSelections[state.document?.id ?? ''] ?? EMPTY_SAVED_SELECTIONS)`
  — a stable-reference selector with a module-level `EMPTY_SAVED_SELECTIONS` (`:8`). Copy that shape
  exactly; a selector that *calls* `savedSelectionsForDocument` returns a fresh array per render.
- **The durable writes** are `saveActiveSelection` (`selectionSlices.ts:52`, `:134`) and
  `deleteSavedSelection` (`:54`, `:222`). **This lane calls neither.**

### 1E — The composer, and why it is the right (and only reachable) host

- `src/ui/automation/runWorkspace/GoalComposer.tsx` — props `:62-95`, component `:207`, label +
  counter `:301-323`, textarea `:324-346` (`maxLength={AGENT_GOAL_PREFLIGHT_GOAL_CHAR_CAP}`,
  `:329`), cap notice `:348-358`, preflight card `:363-416`.
- Its header contract, `:52-53`: the character counter "never rewrites or truncates what the user
  typed". The shipped starter chips nonetheless **replace the entire field** —
  `:642-648`, `onChange(selection.composerDraft)`.
- `GoalComposerHelpers` (`:456`) renders **after** the primary action by product rule, stated at
  `:441-451`: "the goal input and the current next action have to reach the first screen together
  (the browser canary asserts it at 390 × 720…)". The canary is
  `tests/e2e/agent-run.browser.spec.ts:1146-1210`.
- `IntakeDisclosure` (`src/ui/automation/runWorkspace/intakeDisclosure.tsx:25`) is the one disclosure
  idiom; it takes `id`, `summaryLabel`, `supporting`, `testId`, `title`, `defaultOpen`.
- **The existing disclosure's identity is pinned outside this lane's ownership** and must not move:
  `summary[aria-label='Goal starters and recent goals']` and `#agent-run-goal-help-disclosure` are
  asserted in `tests/e2e/agent-run.shipped.browser.spec.ts:308-322` and in
  `AgentRunWorkspace.localPlanner.test.tsx:269,330,379,609` and
  `AgentRunWorkspace.hostedSource.test.tsx:520`. Do not rename it, do not change its id, do not
  fold new rows into it.
- **Mount site.** `AgentRunIntakeRegion.tsx:245` mounts `<GoalComposer`, `:399` mounts
  `<GoalComposerHelpers`. Both markers are pinned with an **exact single owner** in
  `AgentRunWorkspace.regions.test.ts:43-49`, and the matrix walk covers every non-test `.tsx` under
  `runWorkspace/` recursively (`:21-29`, `:31-41`). Consequences for this lane, both mechanical:
  a new `.tsx` under `runWorkspace/` **must not contain** the literal strings `<GoalComposer`,
  `<GoalComposerHelpers`, `<PlanModeToggle`, `<AgentRunSourceSelector`, or
  `data-agent-run-primary-action` — *including inside comments* — and it must not contain
  `<AgentRunRegion`, which `:105-113` counts across all production sources and expects to equal 3.
- `agentExecutionPolicy.ts` is already a **value** import in the agent-lazy graph
  (`AgentRunWorkspace.tsx:41`), and so is `@/state/editorStore` (`AgentRunWorkspace.tsx:173`,
  `:604`). Neither is a new chunk edge.

> **DEVIATION (implementation, 2026-08-27): every §1E anchor drifted under AX2/AX10, and one
> assumption died.** The preflight card now sits at `GoalComposer.tsx:554-615` (was `:363-416`);
> the helpers begin at `:729`; the starter chips overwrite at `:856-859`/`:917-921` (was
> `:642-648`); the exact-owner marker pins moved from `AgentRunWorkspace.regions.test.ts:43-49`
> into per-region membership files (`AgentRunIntakeRegion.membership.test.ts:20-26` over
> `src/test/agentRunRegionMembership.ts`, which blanks comments before scanning). The assumption
> that died: **`GoalComposerHelpers` never receives the goal text** — its mount
> (`AgentRunIntakeRegion.tsx:383-401`) passes `goalIsBlank`, `onChange`, and friends, but not
> `goal`, and an append-only picker cannot work without the current value. Built instead: an
> optional `value?: string` prop on `GoalComposerHelpers`; when supplied, the picker renders
> immediately after the existing disclosure, and when absent nothing renders (the
> `onShowCapabilities` absent-prop precedent). The one-attribute wiring — `value={goal}` on the
> `<GoalComposerHelpers` mount — is a handoff to the workspace-lane sibling, since the region
> module is out of bounds here (lane rule 3). Until it lands, the picker is dormant, its bytes
> are already measured on this lane, and the binding readout (inside `GoalComposer`, which does
> receive `value`) is live regardless.

### 1F — Why the "show the region to the model as a crop part" idea is dead here

Hypothesis in the lane brief, falsified by reading:

- `verifyPreviewParts.ts:1-21` scopes the crop role to **after a mutation**: "After a mutation, the
  next consented observation may carry up to three labeled image parts … and an optional 1:1
  close-up (`crop`) of a document rect the model asked to examine."
- `assembleAgentVerifyPreviewPartsV1` has exactly one call site, **`AgentRunWorkspace.tsx:3452`** —
  inside this lane's forbidden file.
- Roles are unique and the request parser demands an exact match against the manifest:
  `agentRunProtocol.ts:978` rejects a duplicate role, and `:981-982` requires
  `parts.length === manifestExtraRoles.length` with every manifest extra role present. There is
  **one** crop slot per observation, `MAX_AGENT_PREVIEW_PARTS_V1 = 4` (`:138`) with the request's
  `previewParts` capped at `MAX - 1` (`:970`).

So a pre-run "here is what slot 2 looks like" part cannot be added without editing
`AgentRunWorkspace.tsx` and without contending for the single crop slot the verify turn already
owns. It is §5.4, handed to AX13/AX22.

---

## 2. Authority

**ADR 0063 is NOT needed. Recommend the orchestrator releases it back to the schedule.**

The north star assigns 0063 to "whether an operator-marked region may be addressed by anything other
than an ordinal slot, and what (if anything) crosses the wire" (§4). This lane answers that question
by **not asking it**: it is designed entirely within ordinals, and nothing new crosses the wire.
State this in the report in exactly these four claims, each independently checkable:

1. **The wire is byte-identical.** The only provider-bound artifacts this lane influences are the
   goal string and the `slot` integer the model may later repeat. Both already exist. No new field,
   no new tool declaration (§ lane rule 8), no change to `agentToolSurface.ts`,
   `agentRunProtocol.ts`, or `agentProviderTurn.ts` — none of which is in §4.
2. **The policy is byte-identical.** `agentExecutionPolicy.ts` is **not** in §4. The accept/reject
   set of `goalExplicitlyAllowsSelection` does not move by one character; this lane only *adds
   assertions* to `agentExecutionPolicy.savedSelection.test.ts`. If you conclude a grammar change is
   required, **stop** — that is AX1's dispatch seam plus a new ADR, and it is a different lane.
3. **No name leaves the browser.** The stored entry's name is rendered in the composer's own DOM,
   next to the ordinal, and is never concatenated into the goal, never placed in an argument, and
   never persisted anywhere new. §6.4 is the grep that proves it.
4. **The durable write stays human.** The affordance's "save" control calls
   `openSavedSelectionDialog('save')` and nothing else; the person types the name and clicks Save in
   the dialog that `docs/AUTOMATION.md:1474` reserves to them.

**One boundary this lane must not cross, and must say so out loud.** ADR 0064 (AX10) owns "whether
the composer may transform operator text". Appending a fixed sentence on an explicit click is
argued here as *insertion*, not *transformation*: it never paraphrases, re-words, re-orders, or
truncates anything the person typed, and the shipped starter chips already do something strictly
more invasive by overwriting the whole field (`GoalComposer.tsx:642-648`). **If AX4's drafted
ADR 0064 claims every composer write rather than rewriting specifically, this lane defers, stops,
and reports** — do not renumber, do not mint an ADR of your own, and do not proceed under a sibling's
authority.

---

## 3. The decision

### 3.1 Shape

Two surfaces, deliberately split by vertical cost.

**(a) The picker — a second, collapsed `IntakeDisclosure`, rendered by `GoalComposerHelpers`,
immediately after the existing one.** It is below the primary action by construction
(`GoalComposer.tsx:441-451`), so its height cannot push "Prepare Exact Preview" off the first
screen. It contains, for the active document:

- One row per stored selection, in slot order, labeled with the **same three parts the dialog
  already uses** — `Slot N · <name> — <summary>` (`SavedSelectionDialog.tsx:79-82`; reuse
  `savedSelectionSummary` from `@/model/SavedSelection`, do not re-derive it). Each row's control is
  a button that **appends** the canonical phrase for slot `N` (§3.3).
- A "Save Current Selection…" button that calls
  `useEditorStore.getState().openSavedSelectionDialog('save')`. *Suggested* label; it must read as
  opening a dialog (`…`, U+2026 — the ASCII three-dot form is a `ui:contract:check` violation, rule
  2) and it must not imply the agent stores anything.
- The renumbering caveat, in the composer's own words and not a copy of the dialog's sentence, e.g.
  *"Slot numbers are positions. Deleting a stored selection renumbers the ones after it, so check
  the name beside the number before you run."* **This sentence is non-optional** (§6.6, M5).
- An empty state when the document has no stored selections, and a disabled state (with a reason)
  when there is no document.

**(b) The binding readout — one line appended inside the existing preflight card**
(`GoalComposer.tsx:363-416`), rendered **only** when the settled goal names at least one slot. Zero
added height for every goal that does not. It states, per named slot, one of exactly three things:

- **bound, occupied** — *"Slot 2 is `Sky` — 1200 × 430. The goal names it in a form the run policy
  accepts."*
- **bound, empty** — *"Slot 2 is empty in this document. The run will refuse this load."* (This is
  the `saved-selection-empty-slot` case, which *is* catchable — `docs/AUTOMATION.md:1472`.)
- **named but not proven** — *"This goal names slot 2, but the run policy will not accept it as
  written. `Load saved selection 2.` on its own is accepted."* This is the row-7 case from §1C and
  it is the whole reason the readout asks the real classifier.

The readout re-reads the store, so a delete that renumbers changes the name under the person's eyes
while the goal text stays put. That is the answer to `docs/AUTOMATION.md:1470`.

### 3.2 No props from the workspace

Both surfaces read the editor store directly, exactly as `SavedSelectionDialog.tsx:30-39` argues for
itself. This is not a shortcut: `AgentRunWorkspace.tsx` and the region modules are out of bounds
(lane rule 3), and `AgentRunIntakeRegion` already carries 56 props. Use the stable-reference selector
shape from `SavedSelectionDialog.tsx:44-46` with a module-level frozen empty array; **do not** write
a selector that calls `savedSelectionsForDocument`, which returns a new array on every render.

### 3.3 The canonical phrase and the append rule

`agentRegionBriefSlotPhraseV1(slot)` returns exactly `` `Load saved selection ${slot}.` `` for
`slot` in `[AGENT_SAVED_SELECTION_MIN_SLOT_V1, AGENT_SAVED_SELECTION_MAX_SLOT_V1]`, and `null`
otherwise. Import both bounds from `agentSelection.ts:22-23`; do not write `1` or `8`.

Appending obeys four rules, each of which is a real refusal in the grammar or a stated contract:

1. **Append, never replace.** The person's text survives verbatim.
2. **Force a sentence boundary.** `hasDirectCommandClause` (`agentExecutionPolicy.ts:672-676`)
   requires the verb to start the goal, follow `[.!?;\n]`, or follow `then`. So when the existing
   text does not already end in terminal punctuation, insert `'. '` before the phrase; when it does,
   insert `' '`. An empty field takes the phrase alone. `Brighten the sky Load saved selection 2.`
   is refused; `Brighten the sky. Load saved selection 2.` is accepted (§1C).
3. **Never exceed the cap.** If appending would push the value past
   `AGENT_GOAL_PREFLIGHT_GOAL_CHAR_CAP` (`GoalComposer.tsx:329`), do nothing and say so. Truncating
   would cross `GoalComposer.tsx:52-53`.
4. **Do not append a slot the goal already binds.** Idempotent by check, not by string search.

### 3.4 The binding inspector — ask the policy, never re-implement it

New pure module `src/lib/automation/agent/agentRegionBriefBinding.ts`:

```ts
export type AgentRegionBriefBindingV1 =
  | Readonly<{ state: 'none' }>
  | Readonly<{ state: 'bound'; slots: readonly number[] }>
  | Readonly<{ state: 'unproven'; slots: readonly number[] }>;

export function inspectAgentRegionBriefBindingV1(goal: string): AgentRegionBriefBindingV1;
```

Implementation, *suggested* in its details and binding in its principle:

- Cheap pre-filter first: if `/\b(?:load|restore)\b/u` does not match the normalized goal, return
  `{ state: 'none' }` without touching the policy. Ordinary goals pay nothing.
- Otherwise, for each slot in `1..MAX`, call the **real** `classifyAgentExecutionCall` from
  `agentExecutionPolicy.ts` with `{ arguments: { operation: 'load-saved-selection', slot },
  name: 'gimpshop.manage_selection' }` and options `{ basedOnStatus: s, goal, status: s }` where `s`
  is one frozen synthetic `AutomationEditorStatus` with `selection: null` — proven sufficient by
  `agentExecutionPolicy.savedSelection.test.ts:114-121`. `code === 'allowed_selection'` ⇒ bound.
- For `unproven`: a slot whose **canonical phrase alone** binds while the person's full goal does
  not. That difference is exactly "your own prose refused it", and it is what lets the readout name
  the fix instead of shrugging.
- **`basedOnStatus` must equal `status`**, and the synthetic status must be a module constant, so
  the check is provably about goal text and nothing else.

**Why synthetic and not live:** the claim the readout makes is *"the goal names this slot in a form
the policy accepts"*. It is not *"the run will succeed"* — the document fence, provider authority,
budget, and the live status all remain unproven at compose time. The copy must match the claim
(§6.7); overclaiming here is the failure mode this design exists to avoid.

> **DEVIATION (implementation, 2026-08-27): the specced `unproven` test cannot identify a slot.**
> "A slot whose canonical phrase alone binds while the person's full goal does not" is true of
> **all eight slots for every goal**, because the canonical phrase binds its slot by construction
> (that is exactly criterion 2's loop) — so the specced difference selects no particular slot and
> would report `unproven: [1..8]` for any refused goal containing "load". Built instead
> (`agentRegionBriefBinding.ts:180-196`): a slot is *named* when the goal **contains the canonical
> sentence itself** — a case-blind string search, terminal period optional, with a digit-boundary
> check so slot 2 never matches "…selection 21" — and `unproven` is a named slot the classifier
> refuses under the full goal. The verdict still comes only from `classifyAgentExecutionCall`;
> the containment detects only the sentence this lane itself mints, which is also the sentence the
> readout's copy quotes back ("`Load saved selection 2.` on its own is accepted"). Known limit,
> stated rather than hidden: a *hand-typed variant* form (`Load the saved selection in slot 2`)
> inside a self-killing goal is reported as `none`, not `unproven` — the readout goes quiet there
> instead of guessing, and the states it does report never lie. Consequence for §6.3's grep: the
> file's one goal-facing regex remains the `load|restore` pre-filter; the append helper in the same
> module carries a `[.!?;\n]$` end-of-text check to force the clause boundary (§3.3 rule 2), and
> the banned grammar fragments (`saved\s`, `slot\s`, `inverted`) appear nowhere.

### 3.5 Deliberately NOT done

- No name, alias, `@handle`, id, colour, or bounds is introduced anywhere near the goal string.
- No change to `agentExecutionPolicy.ts`, `agentSelection.ts`, `agentToolSurface.ts`, or any wire
  type. The classifier is *consumed*, never modified.
- No save, delete, or reorder of a stored selection from Agent Run.
- No image of the marked region is shown to the model (§1F, §5.4).
- No new persisted state of any kind — no localStorage key, no IndexedDB store, no receipt field.

---

## 4. Scope — file ownership

An implementer lane may create or edit **only** these:

- `src/ui/automation/runWorkspace/GoalComposer.tsx`
- `src/ui/automation/runWorkspace/GoalComposer.test.tsx`
- `src/ui/automation/runWorkspace/AgentRegionBriefPicker.tsx` *(new)*
- `src/ui/automation/runWorkspace/AgentRegionBriefPicker.test.tsx` *(new)*
- `src/lib/automation/agent/agentRegionBriefBinding.ts` *(new)*
- `src/lib/automation/agent/agentRegionBriefBinding.test.ts` *(new)*
- `src/lib/automation/agent/agentExecutionPolicy.savedSelection.test.ts` *(additive assertions only)*
- `docs/AUTOMATION.md` *(§"Agent Saved-Selection Loads", `:1462-1474`, only)*
- `CHANGELOG.md` *(`[Unreleased]`)*
- `.codex/ax14-region-briefs.md` *(deviation blockquotes only)*

Everything else is out of bounds — explicitly including `PLAN.md`, `AgentRunWorkspace.tsx`, the three
region modules, `AgentRunWorkspace.regions.test.ts`, `agentExecutionPolicy.ts`, `agentSelection.ts`,
`agentToolSurface.ts`, `SavedSelectionDialog.tsx`, `selectionSlices.ts`, `MenuBar.tsx`, and every
file under `tests/e2e/`. If you believe one must change, stop and say so in the report.

## 5. Out of scope — with reasons

1. **Naming a region.** `docs/AUTOMATION.md:1466` and `agentSelection.ts:6-14`. Architecturally
   decided; §2 argues this lane does not reopen it.
2. **Saving or deleting a stored selection from Agent Run.** `docs/AUTOMATION.md:1474` — durable
   local-storage writes with no revision, no History entry, and no rollback path.
3. **Any grammar widening** (e.g. accepting `Use saved selection 2.`, or a bare `slot 2`). That is
   authority movement under ADR 0014 and it belongs with AX1's dispatch seam plus its own ADR.
4. **Showing the marked region to the model as a `crop` part.** Falsified in §1F: the only assembly
   call site is `AgentRunWorkspace.tsx:3452`, the role is post-mutation by design
   (`verifyPreviewParts.ts:1-21`), and there is exactly one crop slot per observation
   (`agentRunProtocol.ts:978-982`). Hand to AX13/AX22.
5. **Multi-rect or multi-slot batching in one call.** One load per clause; the option-scoping window
   (`agentExecutionPolicy.ts:1183`) exists precisely to stop a second clause borrowing authority.
6. **Renaming, re-iding, or reflowing the existing "Goal starters and recent goals" disclosure.**
   Pinned outside §4 at `agent-run.shipped.browser.spec.ts:308-322` and four workspace tests.
7. **Fixing the positional-renumbering limitation itself** (stable ids for slots). It is a model +
   policy + docs change and would invalidate the shipped ordinal contract.
8. **Adding to `tests/e2e/agent-run.browser.spec.ts`.** It is the program's most contended file.
   This lane runs the suite unchanged as a regression gate — especially the first-screen canary at
   `:1146-1210` — and adds nothing to it. §7 restates this as a non-claim.
9. **Anything in `PLAN.md`.** Lane rule 2.

## 6. Acceptance criteria

1. **The canonical phrase is generated, not typed.** `agentRegionBriefSlotPhraseV1(2)` returns
   `'Load saved selection 2.'`; `(0)` and `(9)` return `null`; the bounds come from
   `agentSelection.ts`. *Check:*
   `grep -n "AGENT_SAVED_SELECTION_M\(IN\|AX\)_SLOT_V1" src/lib/automation/agent/agentRegionBriefBinding.ts`
   returns both, and `grep -nE "\b[19]\b" ` shows no hand-written bound in the phrase builder.
2. **The inserted phrase is the one the shipped policy accepts.** A new assertion in
   `agentExecutionPolicy.savedSelection.test.ts` feeds
   `agentRegionBriefSlotPhraseV1(slot)` for **every** slot `1..8` to `classifyAgentExecutionCall` and
   expects `{ code: 'allowed_selection' }`. *Check:* the loop exists and imports the phrase builder
   rather than a literal; `npx vitest run src/lib/automation/agent/agentExecutionPolicy.savedSelection.test.ts`.
3. **The binding inspector asks the policy.** It imports `classifyAgentExecutionCall` and contains no
   regex over the goal beyond the `load|restore` pre-filter. *Check:*
   `grep -n "classifyAgentExecutionCall" src/lib/automation/agent/agentRegionBriefBinding.ts` hits;
   `grep -nE "saved\\\\s|slot\\\\s|inverted" src/lib/automation/agent/agentRegionBriefBinding.ts`
   returns nothing (no re-implemented grammar).
4. **No stored name is ever concatenated into the goal.** *Check:*
   `grep -rn "onChange\|goal" src/ui/automation/runWorkspace/AgentRegionBriefPicker.tsx` shows the
   only value written back is `agentRegionBriefSlotPhraseV1(...)`; and a unit test appends from a row
   whose entry name is `'Sky'` and asserts the resulting goal does **not** contain `Sky`.

> **DEVIATION (implementation, 2026-08-27), criterion 4's grep only:** the single `onChange` write in
> the picker is `onChange(row.appended)` where `row.appended` is
> `appendAgentRegionBriefPhraseV1(value, slot)` (`AgentRegionBriefPicker.tsx:75`, `:130`) — the
> operator's own text plus the phrase-builder's sentence, because §3.3 rule 1 demands append, not
> replace, and the bare phrase alone would overwrite. The criterion's substance is unchanged and
> test-pinned: the append helper is built only from the goal string and
> `agentRegionBriefSlotPhraseV1(slot)`, and the `'Sky'` unit test asserts the name never reaches the
> goal.
5. **The durable write stays on the human path.** *Check:*
   `grep -rn "saveActiveSelection\|deleteSavedSelection" src/ui/automation/` returns nothing, and a
   unit test asserts the save control calls `openSavedSelectionDialog('save')`.
6. **The renumbering caveat is present and mentions both the position and the name.** *Check:* a
   `GoalComposer`/picker test asserts the rendered text matches `/renumber/i` **and** `/name/i`.
7. **The readout does not overclaim.** Its bound-state sentence contains no form of "will work",
   "will succeed", or "guaranteed"; it names the policy's acceptance of the *goal*. *Check:*
   `grep -niE "will (work|succeed)|guarantee" src/ui/automation/runWorkspace/AgentRegionBriefPicker.tsx src/ui/automation/runWorkspace/GoalComposer.tsx`
   returns nothing.
8. **`without` is honest.** A unit test asserts
   `inspectAgentRegionBriefBindingV1('Warm the grade without clipping. Load saved selection 2.')`
   is `{ state: 'unproven', slots: [2] }`, and that
   `inspectAgentRegionBriefBindingV1('Brighten the sky. Load saved selection 2.')` is
   `{ state: 'bound', slots: [2] }`.
9. **The region matrix is untouched and cannot be tripped.** *Check:*
   `grep -nE "<GoalComposer|<GoalComposerHelpers|<PlanModeToggle|<AgentRunSourceSelector|<AgentRunRegion|data-agent-run-primary-action" src/ui/automation/runWorkspace/AgentRegionBriefPicker.tsx`
   returns nothing, and `npx vitest run src/ui/automation/AgentRunWorkspace.regions.test.ts` is green
   **without editing that file**.
10. **Bundle.** `npm run build` then `npx vite-node scripts/check-bundle-budget.ts` passes with the
    Agent Run on-demand root at **≤ 282.0 kB gzip** (baseline 280.40; this lane's budget is
    **≤ 1.6 kB gzip**, hard ceiling 2.0). There is **no npm alias** for the budget script. *Check:*
    the report quotes the measured before/after number for the `agent-lazy` root. If it exceeds 2.0
    kB, cut the readout's explanation prose and re-measure — **never raise a fence**
    (`AGENTS.md`; north star §3.1).

> **DEVIATION (implementation, 2026-08-27): criterion 10's numbers were superseded before this lane
> started.** The Agent on-demand fence was repriced 300 → 355 kB with a written justification
> (`777a2d84`), and the fixed-HEAD baseline measured here is Agent on-demand **293.28** kB
> (agent-lazy 290.98 + agent-brief-lazy 2.31), boot 521.13, install-precached 1117.77, non-Agent
> 214.70, entry 298.10. The lane's own ≤ 2.0 kB stop-and-escalate clause is unchanged and applies
> against the total Agent on-demand figure. Likewise the §6.11/§7 vitest baseline (871 files /
> ~11,158 tests) is stale: the pre-lane tree measures **915 files / 11,787 tests / 1 skip**.
11. **Gates.** `npm run lint` 0 errors / ≤33 warnings · `typecheck` · `build` ·
    `npx vitest run --no-file-parallelism` (baseline 871 files / ~11,158 tests / 1 skip; this lane
    adds files and tests, and removes none) · `docs:check` · `automation:check` ·
    `automation:artifacts:check` · `agent:parity:check` · `ui:contract:check` ·
    `npm run test:e2e:agent-run`. **Never run `test:e2e:agent-run:live`** — it is billed.
12. **`agent:parity:check` is a no-op decision, stated.** This lane adds, removes, and re-keys **no**
    editor command and **no** agent op. *Check:* the report says so explicitly, per
    `docs/agents/spec-authoring.md:53-62`, and the gate is green with
    `agentCommandParityDecisions.ts` unmodified.
13. **Docs and changelog.** `docs/AUTOMATION.md`'s saved-selection section gains a short paragraph
    describing the composer affordance and repeating that saving stays a human menu command; a
    `CHANGELOG.md` `[Unreleased]` bullet exists. *Check:* `npm run docs:check` green; if
    `automation:check` or `automation:artifacts:check` goes red, regenerate with
    `npm run automation:manifest && npm run automation:agent-kit` and say so in the commit.

## 7. Verification

Run the mutation script yourself, record the exact failing assertion text for each, and restore
**byte-identically** (`git diff --exit-code` clean before you continue to the next).

- **M1 — wrong canonical verb.** In `agentRegionBriefSlotPhraseV1`, change `Load` to `Use`.
  **Expected red:** criterion 2's 1..8 loop in
  `agentExecutionPolicy.savedSelection.test.ts` fails with `selection_goal_unproven` instead of
  `allowed_selection` (measured in §1C, row 8). If it stays green, the loop is reading a literal, not
  the builder, and criterion 1 is not met.
- **M2 — the readout stops asking the policy.** Make `inspectAgentRegionBriefBindingV1` return
  `{ state: 'bound', slots }` for any slot digit found by regex, without calling
  `classifyAgentExecutionCall`. **Expected red:** criterion 8's `without` assertion — the goal is
  reported `bound` where the policy refuses it. This is the mutation that proves the badge is not a
  pattern match wearing a policy's clothes.
- **M3 — the readout goes stale.** Replace the store subscription in the picker/readout with a
  one-shot `useEditorStore.getState()` read at mount. **Expected red:** a new test that renders with
  two stored selections, asserts the readout names the second entry for slot 2, deletes slot 1
  through `useEditorStore.setState`, and asserts the readout now names a different entry for slot 2.
  This is the only test that proves the answer to `docs/AUTOMATION.md:1470` actually works.
- **M4 — the lane grows a durable write.** Change the save control to call
  `useEditorStore.getState().saveActiveSelection('Region')` instead of
  `openSavedSelectionDialog('save')`. **Expected red:** criterion 5's unit test, plus the grep in
  criterion 5 finding a hit. If only the grep catches it, add the test — a grep is not a gate.
- **M5 — the caveat is deleted.** Remove the renumbering sentence. **Expected red:** criterion 6's
  `/renumber/i` assertion.
- **M6 — the append overwrites.** Change the row button to `onChange(phrase)` instead of appending.
  **Expected red:** a test that seeds the field with `'Brighten the sky.'`, clicks slot 2, and
  asserts the value is `'Brighten the sky. Load saved selection 2.'` — it becomes
  `'Load saved selection 2.'`.
- **M7 — the sentence boundary is dropped.** Join with `' '` unconditionally. **Expected red:** a
  test that seeds `'Brighten the sky'` (no terminal punctuation), clicks slot 2, and asserts the
  composed goal inspects as `{ state: 'bound', slots: [2] }`; without the inserted `'. '` it becomes
  `unproven`, because `hasDirectCommandClause` (`agentExecutionPolicy.ts:672-676`) never sees a
  clause start.

**What this proof does NOT establish — restate every one of these in the report:**

- **It does not prove a run will succeed.** The readout checks the goal against a *synthetic*
  status. The document fence, provider authority, budget, run source, and the live editor state are
  all unproven at compose time, by design (§3.4).
- **It does not prove the slot holds the entry the person meant.** Only that the slot is currently
  occupied (or empty) and by which stored name *right now*. `docs/AUTOMATION.md:1470`'s dangerous
  case — an occupied-but-wrong slot — remains uncatchable by any mechanism in this lane, and the UI
  copy says so rather than papering over it.
- **It does not prove the affordance is discoverable.** No telemetry, no usability test, and the
  picker is collapsed by default for a canary reason (§3.1), which is a real cost this lane accepts.
- **It says nothing about what the model sees.** No image, name, bound, or coordinate of the marked
  region reaches a provider. Spatial *grounding* for the model remains unsolved and is AX13/AX22's.
- **The jsdom tests do not prove the 390 × 720 first-screen canary.** Only
  `npm run test:e2e:agent-run` does, and only for the `agent` Playwright config — the `shipped`,
  `agentic`, and `live` configs are separate and are not run by this lane.
- **Nothing here is evidence about the saved-selection grammar's behaviour beyond the phrasings
  asserted.** The eight canonical phrases and the handful of negatives in §1C are the boundary of
  the claim; the existing pins in `agentExecutionPolicy.savedSelection.test.ts` are re-proven, not
  extended.

## 8. Risks / known failure modes

1. **The first-screen canary.** `tests/e2e/agent-run.browser.spec.ts:1146-1210` asserts the goal and
   the primary action share the first screen at 390 × 720. Anything added *above* the primary action
   is a direct threat. The design puts the picker below it and limits the readout to one line inside
   an already-conditional card for exactly this reason. If the canary goes red, shrink the readout —
   do not move the primary action, which lives in a file you do not own.
2. **`REGION_MEMBERSHIP` tripped by a comment.** The matrix scans every non-test `.tsx` under
   `runWorkspace/` and requires an **exact** owner list per marker
   (`AgentRunWorkspace.regions.test.ts:43-49`, `:86-101`). Writing `<GoalComposer` in a doc comment
   in the new file turns the suite red for a reason that looks unrelated. Criterion 9 is the grep.
3. **A fresh-array selector loops the render.** `savedSelectionsForDocument(...)` returns a new array
   each call. Use `SavedSelectionDialog.tsx:44-46`'s shape with a module-level frozen empty array.
4. **Negative tokens silently kill a correct ordinal.** Verified: `without` in the operator's own
   prose refuses the whole goal (§1C row 7). The `unproven` state exists to name this; if it is
   collapsed into `none`, the feature becomes a trap. Do not "fix" it by touching
   `goalHasDisallowedNegativeConstruction` — it is shared by every tool's grammar and is out of §4.
5. **Bundle creep.** 19.6 kB gzip is the runway for the entire AX program (north star §3.1) and this
   lane is one of thirty-four. Measure with `npx vite-node scripts/check-bundle-budget.ts` after
   `npm run build`; there is no npm alias. If over, cut prose, not the policy call.
6. **Overclaiming copy.** "Slot 2 is bound" reads as a promise. The three states in §3.1 are worded
   as goal-shape statements on purpose; criterion 7 greps for the promise words.
7. **ADR 0064 collision with AX10.** If AX4's draft claims all composer writes, this lane stops and
   reports (§2). Do not renumber into 0063 to get around it, and never take 0047-0053 — those are
   reserved for Frontier M2-M7.
8. **`ui:contract:check` on new copy.** The ASCII `...` in an opener label is rule 2; an opacity
   modifier on a semantic token (`bg-accent/10`) is rule 5 and emits **no CSS at all**;
   `role="alert"` prose may not be `text-danger` (rule 4). Also honour `min-h-11` on every new
   control — it is a 372-site convention (`docs/agents/agent-ux-a11y-audit.md:666`), not a
   suggestion.
9. **Test-count drift.** The full serial vitest run is the baseline gate (871 files / ~11,158 tests /
   1 skip). Report the exact new totals; a *drop* anywhere is a finding, not a rounding error.

## 9. Report

Return, in this order:

1. The diff summary per file in §4.
2. The **ADR verdict**: that ADR 0063 was found unnecessary, with §2's four claims each restated and
   each named with the grep or test that establishes it — and an explicit recommendation that the
   orchestrator release 0063 back to the schedule rather than minting an empty record.
3. The seven mutation results, each with the quoted failing assertion text. If any mutation does
   **not** go red, say so plainly and say what that means about the criterion it was meant to prove.
   Do not invent a test to cover it in this lane.
4. The measured `agent-lazy` gzip before and after, and the same for boot and install-precache.
5. Every deviation you recorded as a dated blockquote in §1, quoted again here.
6. Every non-claim from §7, restated in your own words — especially that the readout proves goal
   *shape*, never that a run will succeed, and that an occupied-but-wrong slot remains uncatchable.
7. The exact `PLAN.md` paragraph the orchestrator should apply, under the heading form
   `## Agent-experience AX14 — Region briefs (2026-08-27) ✅`.
8. The parity statement required by criterion 12: no editor command and no agent op added, removed,
   or re-keyed.
