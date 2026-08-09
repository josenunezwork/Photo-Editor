# IMP20 Lane A — Agent layer-mask authoring (`gimpshop.manage_layer_mask`)

**Read `.codex/imp20-common.md` first, then `AGENTS.md`, `CLAUDE.md`, and the IMP18 + IMP19
sections at the end of `PLAN.md`.** This is the round's flagship lane. Branch: `imp20-a`.

## 1. Why this lane exists

The agent harness today has 8 agent-run selection operations and, since IMP19-D, quick mask.
It has **zero** mask authoring. Every one of the five pinned mask commands is `manual-only`:

```
editor.layer.add-white-layer-mask      manual-only
editor.layer.add-black-layer-mask      manual-only
editor.layer.add-mask-from-selection   manual-only
editor.layer.apply-layer-mask          manual-only
editor.layer.delete-layer-mask         manual-only
```

All five carry the same rationale in `agentCommandParityDecisions.ts`:

> "masks-and-merge is manual-only because it changes pixel ownership."

**For three of the five, that rationale is contradicted by the repo's own pinned metadata.**
`editorCommandCatalogPin.ts` classifies the three *creation* commands as
`sideEffect: "reversible-edit", requiresConfirmation: false`, and the two destructive ones as
`sideEffect: "destructive", requiresConfirmation: true`. Adding a white, black, or
from-selection mask allocates a mask and flips `hasMask`; `editorStore.addLayerMask`'s `undo`
releases it and restores the prior document and edit target. Nothing is discarded. The
blanket class rationale was written for merge/flatten/rasterize/apply and swept the creation
commands along with it.

The consequence is the harness's biggest capability ceiling: **an agent cannot perform any
non-destructive local edit.** It can compute a selection (`manage_selection`, 8 ops) and it
can add an adjustment (`add_adjustment`), but it cannot connect the two, because the thing
that connects them is a mask. Every spatial request therefore deflects to human Local Region
Treatment. Closing this makes "darken just the selected area, non-destructively" a thing the
agent can actually do — with the selection still chosen by an existing reviewed path, not by
the provider.

## 2. What you are building

A new agent tool, `gimpshop.manage_layer_mask`, with a four-member operation registry:

| op id | pinned command | notes |
|---|---|---|
| `add-white-mask` | `editor.layer.add-white-layer-mask` | `addLayerMask('white')` |
| `add-black-mask` | `editor.layer.add-black-layer-mask` | `addLayerMask('black')` |
| `add-mask-from-selection` | `editor.layer.add-mask-from-selection` | `addLayerMask('selection')` |
| `set-mask-enabled` | `editor.layer.toggle-layer-mask` | takes an explicit boolean, **not** a toggle — see §4 |

`editor.layer.apply-layer-mask` and `editor.layer.delete-layer-mask` **stay `manual-only`.**
They are destructive, they carry `requiresConfirmation: true`, and they are exactly what the
class rationale was written about. Do not promote them. Do not add them to the registry. If
you think you have found an argument for promoting them, put it in your final message instead
of implementing it.

## 3. Capability-class split

`agentCapabilityCatalog.ts` currently has one entry covering all of this:

```
id: 'masks-and-merge'  availability: 'manual-only'  authority: 'human-target-and-review'
title: 'Masks, Merge, and Flatten'
```

Do **not** promote that entry — merge, flatten, and rasterize genuinely belong at
`manual-only`, and widening the whole class to reach three commands would be exactly the
exposure-by-omission bug the parity table exists to prevent.

Instead:

1. **Add a new catalog entry** `layer-mask-authoring`, `intent: 'layers'`,
   `availability: 'agent-run'`, `authority: 'agent-with-review'`, positioned adjacent to
   `masks-and-merge`. Title: **"Layer Mask Authoring"**. Description (sentence case, curly
   quotes, `…` if you need an ellipsis) must say plainly that it adds a white, black, or
   selection-shaped mask to the active layer and can disable or re-enable an existing mask,
   that every change is reversible through Undo, and that applying or deleting a mask remains
   a local task for a person.
2. **Edit the `masks-and-merge` description** so it no longer claims to cover creation. Keep
   it `manual-only`. Retitle if the existing title now overreaches — "Merge, Flatten, and
   Mask Application" is a reasonable landing spot, your call, but the title and description
   must not describe anything the new class now owns.
3. **Append `'layer-mask-authoring'` to `AGENT_OPERATION_CLASS_IDS_V1`** in
   `agentOperationAllowlist.ts`. That file's comment says "exactly one class per capability
   catalog entry" and a test keeps the two byte-equal — adding the catalog entry without the
   class id will fail that test, which is the guard working.
4. **Do not add it to `ADR_0010_NON_DESTRUCTIVE_CLASSES`.** That list is ADR 0010's closed
   grant vocabulary and its comment is explicit: "Expanding this list requires a new ADR, not
   a code change." Mask authoring is not allowlistable in this round. It requires review per
   mutation like every other `agent-with-review` class.

## 4. Behavior and fail-closed preconditions

Execution routes through the injected `canvasPort` to the existing `editorStore` actions.
**Add no new mask mutation logic to `editorStore.ts`** — `addLayerMask(fill: MaskFill)`
already exists at `src/state/editorStore.ts:5558` and already handles admission
(`admitDocumentGrowthOrWarn`), the resource bridge, the selection upload path, history, and a
correct `undo` for both raster and non-raster owners. Your job is to reach it safely, not to
reimplement it.

`agentExecutionPolicy.ts` must **reject before any side effect** when:

- there is no active document, or no active layer;
- the active layer is **locked**;
- the active layer **already has a mask** and the op is one of the three `add-*` ops
  (`addLayerMask` silently returns in this case — a silent no-op that the agent would read as
  success is worse than a rejection, so catch it in the policy, not in the store);
- the op is `add-mask-from-selection` and there is **no active selection with bounds**
  (`document.selection?.bounds` is the exact condition `addLayerMask` checks);
- the op is `set-mask-enabled` and the active layer has **no** mask.

`set-mask-enabled` takes an explicit `enabled: boolean` and must **assert the observed state
before acting**: if the layer's `maskEnabled` already equals the requested value, return a
`skipped` outcome rather than dispatching. A blind toggle is not safe for an agent — the
harness is turn-based and the observation it planned against may be stale, so a toggle can
land inverted. This is the same class of bug as IMP18's rewind ledger writing `null`: the
operation "worked" and did the opposite of what was intended.

Every mutation consumes one of the run's 4 mutations and requires a fresh visual review, like
every other `agent-with-review` op. Do not special-case the budget.

## 5. Files

**You own (create):**
- `src/lib/automation/agent/agentLayerMask.ts` — registry, types, strict parser.
- `src/lib/automation/agent/agentLayerMask.test.ts`
- `src/lib/automation/agent/agentLayerMaskExecution.ts` — execution through `canvasPort`.
- `src/lib/automation/agent/agentLayerMaskExecution.test.ts`
- `docs/adr/0018-agent-layer-mask-authoring.md` — see §6.

**You edit (line-additive only, per the common brief §2):**
- `agentRunProtocol.ts` (`AGENT_TOOL_NAMES` + args parsing)
- `agentExecutionPolicy.ts`, `agentProviderTurn.ts`, `agentStepExplanation.ts`
- `agentCapabilityCatalog.ts` (one new entry + the `masks-and-merge` prose edit)
- `agentOperationAllowlist.ts` (`AGENT_OPERATION_CLASS_IDS_V1`)
- `agentCommandParityDecisions.ts` (4 tier rows → `agent-run`, 4 reachability rows)
- `procedure/agentProcedure.ts` (mask authoring **is** procedure-eligible)
- `canvasPort.ts` if a port method is genuinely needed — prefer routing through an existing
  store-command path (`agentExactStoreCommand.ts` / `agentLocalToolExecution.ts`) first, and
  only widen the port if that path cannot express it.
- `docs/AUTOMATION.md`, `docs/CAPABILITY_MATRIX.md` — both are checked by `docs:check` and
  both currently state that masks are not an autonomous capability. Fix those statements.
  `AGENTS.md` §"Automation boundaries" does not enumerate mask ops; check whether it needs a
  touch and say so either way in your final message.
- `CHANGELOG.md` — exactly one `[Unreleased]` bullet.

**Do not touch:** `editorStore.ts` (beyond reading it), `AgentRunWorkspace.tsx`, anything
under `src/ui/` — the existing proposal-rendering path handles a new tool generically. If it
does not, stop and report that in your final message rather than editing the workspace file;
lane E is restructuring it concurrently and lane D is inserting into it.

## 6. ADR 0018

Write `docs/adr/0018-agent-layer-mask-authoring.md` following the shape of the existing ADRs
(read 0014 and 0016 for the house style). It must argue, not assert:

- the evidence that mask *creation* is reversible (the pin's `sideEffect` classification, the
  `undo` implementation, the admission check);
- why creation and application are different authority questions, and why splitting the class
  is the honest fix rather than promoting `masks-and-merge`;
- why `set-mask-enabled` takes an explicit boolean rather than being a toggle;
- what stays manual-only and the condition under which that would be revisited;
- explicitly: that this grants **no** new pixel-targeting authority. The mask's *shape* comes
  from an existing selection the human's reviewed path produced, or from a uniform fill. The
  provider never proposes coordinates. Say this plainly — it is the load-bearing claim.

Add the ADR to whatever ADR index `docs:check` validates.

## 7. Verification

The six gates from the common brief, plus your two scoped test files. Report the parity gate's
decision counts verbatim — the expected shift is **139 → 143 agent-run** and **84 → 80
manual-only**, with the total staying **408**. If your numbers differ, that is a finding:
report it, do not adjust the table to make it match.

Tests must include, at minimum:
- the parser rejecting a prototype-polluted, extra-key, and wrong-type payload;
- each of the five fail-closed preconditions in §4 rejecting **before** any store dispatch
  (assert the store was not called, not merely that the result says `rejected`);
- `set-mask-enabled` returning `skipped` when the observed state already matches;
- a round trip proving the mutation is undoable through the real history path.
