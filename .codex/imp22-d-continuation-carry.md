# IMP22 Lane D — Continuation context carry (ADR 0020's admitted path)

**Read `.codex/imp22-common.md` first**, then `docs/adr/0020-agent-mutation-economics.md`,
`docs/adr/0009-legible-agent-runs.md`, `src/lib/automation/agent/agentRunContinuation.ts` in
full, and the IMP20-D + IMP21-D entries in `PLAN.md`. Branch: `imp22-d`.

## 1. Why this lane exists

ADR 0020 weighed raising the mutation budget and rejected it; its accepted option was
**continuation** — end the bounded run, fresh human gesture, new segment. Its own text records
the cost: continuation "does not preserve the old run's local context."

Today's `AgentRunContinuationSeedV1` carries: the verbatim goal, the outcome code, summary/error
code *counts*, and the mutation count. That is enough to say "the last run ran out"; it is not
enough for the next segment to avoid re-observing, re-deriving, or — worst — re-doing work.
The practical failure: a run spends 4 mutations on select → adjustment layer → mask → effect,
exhausts, and the continuation segment starts by burning observations rediscovering what was
just done.

This is the one ergonomic lever ADR 0020 sanctions. This lane pulls it **without changing a
single budget number or authority boundary.**

## 2. What you are building

Enrich the continuation seed with a bounded, structured, **closed-vocabulary** record of what
the prior segment did, and surface it in both directions:

1. **Seed enrichment.** Add to `AgentRunContinuationSeedV1` an ordered digest of the executed
   mutations: per entry, the tool name (from `AGENT_TOOL_NAMES`), the journal summary code, and
   the outcome — all already-closed enums drawn from the prior run's journal. Cap the list at
   `MAX_AGENT_MUTATIONS` entries (it cannot exceed it). Consider also the final revision number
   observed, so the next run can detect out-of-band edits between segments. **No free text, no
   narration, no provider-authored content, no parameters, no handles** — the module's own
   comment ("intentionally contains no narration or identity") is the contract; you are adding
   closed codes to it, not prose.
2. **Into the next run.** Thread the digest into the *initial observation context* of the
   continuation run so the provider's first turn knows what the prior segment already executed.
   Find where the seed's goal currently enters the new run and follow the same path. The digest
   is **information, not authority**: it must not pre-consume budget, pre-satisfy the visual-
   evidence requirement, pre-arm anything, or skip the initial observation.
3. **Operator legibility (ADR 0009).** Wherever the workspace UI currently offers continuation,
   render the digest in plain terms ("Previous segment: 4 edits — selection, adjustment layer,
   mask, effect") so the human consenting to the next segment knows what they are continuing
   from. Match the existing continuation UI's copy voice.

## 3. Boundaries

- **Version the wire honestly.** If the seed shape changes incompatibly, bump
  `AGENT_RUN_CONTINUATION_VERSION` and refuse unknown versions — fail closed, exactly as the
  parser does today. An old seed must never half-parse.
- The digest is derived **only from the prior run's parsed journal** — the same validated
  entries, not from provider text.
- Budgets, consent gestures, review gates: untouched. If your change makes any of ADR 0020's
  "does not permit" list false, stop.
- **This lane adds no tool and no reachability.** Parity must stay exactly 408 · 170 · 159 · 79.
  If it moves, stop and report.

## 4. Files

**Own:** `agentRunContinuation.ts` + its tests.

**Edit (minimal):** the workspace continuation UI (`AgentRunWorkspace.tsx` or the component the
continuation affordance lives in — find it, keep the footprint to the continuation region), the
run-start path that consumes the seed, `docs/AUTOMATION.md` (continuation section),
`CHANGELOG.md` (one bullet). If `agentRunProtocol.ts` needs a hook for the initial-context
threading, keep it additive and run RULE 1's files.

**Do not touch:** budget constants, `agentSelection.ts` (lane C), transform/document tools
(lanes A/B), `playwright.config.ts` (lane F), the parity table except to not touch it.

No new ADR — ADR 0020 already argued this path; cite it in the code comment.

## 5. Verification

Six gates + scoped tests (+ RULE 1 if you touched protocol). Tests must include: digest built
from a real parsed journal, capped correctly; unknown-version seed refused whole; a seed with a
tampered digest (unknown tool name, count over cap, non-enum code) refused whole; the
continuation run's first observation still consumed from *its own* budget (prove the digest
pre-consumed nothing); UI rendering of the digest.

Final message: RULE 2 walk, the exact seed-shape diff (before/after fields), confirmation parity
is unmoved at 408 · 170 · 159 · 79, and one honest paragraph: what a continuation segment now
knows that it did not before, and what it still cannot know.
