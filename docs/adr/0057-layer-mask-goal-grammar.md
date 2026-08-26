# ADR 0057: Layer-Mask Goal Grammar

## Status

**Accepted 2026-08-26.** The IMP61 round assigned 0057 to this decision and the
orchestrator has confirmed the number: `docs/adr/` was contiguous through 0046,
0047–0053 stay reserved for the Frontier M2–M7 program, 0054 was released by
IMP61B, and 0055/0056 are assigned to the IMP61D and IMP61E specs — so 0057 is
free and does not double-book a sibling.

Confirmed on this evidence, independently of the lane's own report: the change is
a *narrow widening plus a real tightening*. It admits exactly one new source
phrase (`the selection`) while articleless and indefinite forms stay refused, and
it simultaneously closes a genuine authority hole — `hasDirectCommandClause` and
the mask expression were previously **independent whole-goal scans**, so
descriptive prose such as "Add warmth… the workflow will create a mask from the
active selection to the active layer" could borrow a direct-command clause from
an unrelated sentence and pass. Anchoring the mask clause to a direct-context
boundary makes the policy strictly tighter on that axis. The orchestrator
mutation-audited that tightening: reverting the anchor to the former loose
cross-clause scan turned the cross-clause negative red in
`agentExecutionPolicy.test.ts` (1 of 54), and the file was restored
byte-identically (sha256 `84d8879a…`).

This ADR is a narrow companion
to ADR 0014 (tighten-only policy), ADR 0018 (layer-mask authoring), and ADR 0021
(plan-scoped step authority, including its amendments to ADRs 0010 and 0013).
It leaves ADR 0031's closed model-facing feedback vocabulary unchanged.

## Context

`gimpshop.manage_layer_mask` may already create a selection-shaped mask from
the document's one live bounded selection. Outside an exact matched Plan Mode
step, the local execution policy also requires the operator's goal to prove
that operation and the active-layer target.

The existing source phrase accepts only `active selection`, `the active
selection`, `current selection`, or `the current selection`. It therefore
refuses the ordinary phrase `the selection`, even though the document has no
second selection that the provider could choose. Re-authoring one browser
fixture to say `the active selection` made the test pass but left operators to
discover that incantation themselves.

This is still authority movement: more goal text can satisfy the last local
proof before a reversible mutation is admitted. AGENTS.md therefore requires
an ADR before the grammar changes.

## Decision

### One closed source-phrase addition

Only the `add-mask-from-selection` branch gains a phrase. The exact grammar is:

```text
direct-context   := start | sentence-boundary | semicolon | newline | "then"
mask-command     := direct-context ["please"] ("add" | "create")
                    ["a"] ["layer"] "mask" "from" selection-source
                    ("to" | "on") active-layer-target
selection-source := ["the"] ("active" | "current") "selection"
                  | "the selection"                         # new
active-layer-target := ["the"] ("active" | "selected" | "current") "layer"
```

The grammar is matched case-insensitively after the existing normalization.
The only new source noun phrase is `the selection`. All existing optional
command and target spellings compose with it, so examples include:

- `Add a mask from the selection to the active layer.`
- `Create a layer mask from the selection on the current layer.`
- `Select a color range, then add a mask from the selection to the active layer.`

Those are examples of the formal grammar, not an assertion that only three
whole sentences can match. Articleless `selection`, `a selection`, and
`selected selection` remain refused.

Before this decision, the shared direct-command check and the selection-mask
phrase regex were independent whole-goal scans. An unrelated direct `Add …`
clause could therefore combine with a later descriptive sentence containing
`create a mask …`. This branch now repeats the same direct-context prefix on
the matching mask phrase. That is a safe-direction tightening: the admitted
start, punctuation, newline, semicolon, `then`, and optional `please` contexts
stay the same, but the mutation verb must belong to this mask command.

### Every surrounding authority fence stays literal

The direct command and target tail remain mandatory and local to the matching
mask clause. A mention of the active layer elsewhere in a longer goal cannot
authorize `add a mask from the selection` on its own. The shared positive-goal
and direct-clause gates are unchanged; the branch-local prefix is an additional
binding check.

At the classifier call site, these checks continue to run before goal grammar,
in this order:

1. provider-authored authority fields are rejected;
2. a spatial or region-removal goal routes to Local Region Review;
3. the mask payload is parsed through the closed operation grammar;
4. the document and revision fence is checked;
5. the active layer must exist, be unlocked and mask-free, and the selection
   must be live and bounded;
6. an exact matched Plan Mode step may prove the operation;
7. otherwise the local goal grammar above must prove it.

The white-mask, black-mask, and `set-mask-enabled` branches are byte-unchanged.
The target remains the active layer. No coordinates, selection bytes, mask
bytes, named layer, group target, new operation, or provider-selected referent
becomes admissible.

The run loop chooses review timing before `executeProposal` invokes this final
execution-policy classifier. ADR 0021 already permits `layer-mask-authoring` to
participate in a live, scoped allowlist or approved-plan review schedule. With
such a grant, review may already be deferred when this grammar admits or rejects
the call; without deferral, the operator reviews first and the classifier still
runs before local execution. This ADR creates no class and neither creates nor
widens that grant, but the existing grant can apply to the newly admitted goal
text. A matched approved plan already bypasses goal grammar, so that path is
unchanged.

### Refusal copy teaches the boundary locally

The local `layer_mask_goal_unproven` message names both the exact operation and
the active-layer target and gives one accepted example using `the selection`.
Its closed model-facing feedback hint remains unchanged, so no new free text or
wire vocabulary is introduced.

## Alternatives considered

**Re-author fixtures only.** Rejected as the product fix. It preserves the
incantation in test code and does not help an operator who types ordinary
English.

**Make the qualifier optional.** Rejected because
`(?:the\s+)?(?:(?:active|current)\s+)?selection` also admits the unreviewed
articleless phrase `selection`. The explicit alternation above adds only the
phrase this ADR names.

**Drop the target tail.** Rejected. The independent active-layer scan covers
the whole goal; without the tail, an unrelated earlier mention of the active
layer could license a targetless mask command.

**Support reversed clause order or new verbs.** Rejected. `mask … with`,
`mask to … from`, and `apply a mask` each widen a different part of the
authority grammar and have no evidence in this lane.

## Consequences

An operator can use `the selection` without naming that single selection
`active` or `current`, while still naming the active-layer target. Existing
qualified goals remain accepted. The canonical browser workflow now exercises
the new phrase, and unit tests pin the closed positive and negative boundary.

This ADR does not prove every natural English mask request. In particular,
`then add a mask from the selection.` remains refused because it omits the
target layer, and the refusal copy explains the required shape.

There is no persisted-data, project-format, command-catalog, receipt, provider,
or migration change.

## Verification boundary

Focused policy tests pin:

- all four pre-existing qualified-selection source forms;
- the new `the selection` source with add/create, target, and `then` variants;
- refusal of articleless, indefinite, and `selected selection` sources;
- the mandatory target tail, direct-command boundary, target vocabulary,
  clause order, verb set, question/conditional guards, and region preflight;
- unchanged white, black, enable/disable, state, and matched-plan behavior.

A deliberate mutation that makes the target tail optional must turn the
target-tail negative red. Full-suite and browser results belong in the lane
report and are not claimed by this decision document.

## Rollback

Remove the `|the\s+selection` source alternative and restore the prior local
copy if desired. No data cleanup or migration is needed.
