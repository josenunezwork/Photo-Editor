# IMP20 Lane D — Run continuation after a terminal outcome

**Read `.codex/imp20-common.md` first, then `AGENTS.md`, `CLAUDE.md`, and the IMP18 + IMP19
sections at the end of `PLAN.md`.** Branch: `imp20-d`. This is the round's friction lane.

## 1. Why this lane exists

An Agent Run's budget is hard and small: **8 UI turns, 2 provider requests per turn (16 per
run), 4 mutations, 5 visual observations, 24 journal entries.** Those numbers are correct and
this lane does not change them.

What is wrong is what happens when a run hits one. The run terminates with
`outcomeCode: 'budget-exhausted'` (or `needs-user-input`), and the person's only path forward
is to compose a brand-new goal from an empty box, re-describing work the harness just watched
them do. `GoalComposer` offers a "recent goals" list of prefix strings, which helps you retype
but carries nothing about what actually happened. Multi-step work — the work this harness
exists for — therefore hits a wall roughly every four mutations, and the wall costs the user
the whole context of the attempt.

## 2. What you are building — and the line you must not cross

**A continuation starts a new run. It never extends a running one.**

Say this back to yourself before you write code, because the tempting implementation is the
wrong one. Do **not**:

- raise `MAX_AGENT_TURNS`, `MAX_AGENT_MUTATIONS`, `MAX_AGENT_VISUAL_OBSERVATIONS`,
  `MAX_AGENT_JOURNAL_ENTRIES`, or the per-turn provider-request cap;
- add a "budget top-up", "extend by N turns", or "unlimited" affordance;
- carry the prior run's consent forward. `docs/AUTOMATION.md` is explicit that "fresh visual
  preview, goal edit, Stop, or run end breaks consent" — a continuation is a run end followed
  by a new run, so it requires **fresh consent**, full stop;
- reuse the prior `runId`, its journal, its rewind ledger, or its receipt identity.

What a continuation *is*: a one-gesture path from a terminated run to a **new run with a full
fresh budget**, whose goal box arrives **pre-filled and editable**, seeded from the prior run.
Every existing gate — consent, preflight, review-per-mutation, plan mode if armed — applies to
it unchanged, because it is an ordinary new run that happened to start with text in the box.

## 3. The seed — bounded, code-only, identity-free

The seed the continuation carries is deliberately thin:

1. **The prior goal, verbatim**, in the editable textarea. The person can change it; changing
   it is an ordinary goal edit.
2. **A bounded summary of what the prior run did**, built from the prior run's journal
   **summary codes and outcome codes only** — the closed vocabularies already parsed in
   `agentRunProtocol.ts` (`JOURNAL_SUMMARY_CODES`, `JOURNAL_ERROR_CODES`) and the terminal
   `outcomeCode`. Counts and codes. Nothing else.

The seed must carry **no** handles, layer ids, coordinates, revision numbers, document names,
filenames, model narration (`intent`), or `expectation` text. `agentRunProtocol.ts` states the
principle for plan steps and it applies here for the same reason:

> "it carries no handle (handles are revision-bound and would be stale by the time a later
> step runs), no parameter, no coordinate, and no free text"

A seed built from free text or stale identity is worse than no seed: it looks authoritative
and is wrong the moment the document moved. Build a **new strict parser** for the seed with
the usual discipline, and make the summary a structured value the UI renders — not a
pre-rendered string, and never provider-authored prose.

Cap the seed's size explicitly and reject anything over it rather than truncating.

## 4. Where it appears

Two surfaces, both new files under `src/ui/automation/runWorkspace/`:

1. **`RunContinuationCard.tsx`** — appears when a run reaches a terminal outcome of
   `budget-exhausted` or `needs-user-input`. It shows the bounded summary (what the run did,
   in the product's own words, derived from codes — not from the model's narration) and a
   single primary action, **"Continue in a New Run"**. Do **not** show it for `completed` or
   `no-safe-action`: a completed run needs no continuation, and `no-safe-action` means the
   agent found nothing safe to do, so re-running it unchanged is a loop, not a continuation.
2. **A seeded state for `GoalComposer`** — extend `GoalComposerProps` with an optional seed
   and render a dismissible "Continuing from your last run" affordance above the textarea,
   with the bounded summary. Dismissing it clears the seed and leaves the typed goal alone.
   Keep the existing props' semantics exactly as their doc comments describe; they were
   written to preserve the workspace's own consent teardown on `onChange`, and a continuation
   must not route around that.

Per the common brief: put the real UI in those new files and insert the **smallest possible**
mount point into `AgentRunWorkspace.tsx`. Lane B is inserting into that file concurrently and
lane E splits it afterwards.

Copy conventions from `AGENTS.md` are binding: Title Case action labels, sentence-case body,
`…` not `...`, curly quotes around any echoed goal text, a standalone toast ends with a
period, a one-line tooltip does not. The echoed prior goal is **user-authored text on a
user-visible surface** — bound its rendered length and never let it carry markup.

## 5. Honesty requirements on the copy

The card's text must not overclaim. Specifically:

- Do not say or imply the new run "resumes", "picks up where it left off", or "remembers" the
  prior run. It does not. It is a new run with a pre-filled goal and a fresh budget, and the
  agent's only knowledge of the prior attempt is the bounded summary the person can see.
- Do not present the summary as the agent's reasoning. It is derived from journal codes.
- If the prior run made mutations that are still in history, the card may say so as a count.
  Do not offer to undo them from here — `RunRollbackControl` already owns that path and
  duplicating it would create two rollback surfaces with different guarantees.

## 6. Files

**You own (create):**
- `src/lib/automation/agent/agentRunContinuation.ts` — seed type, strict parser, the
  code-to-summary derivation, and the terminal-outcome eligibility predicate.
- `src/lib/automation/agent/agentRunContinuation.test.ts`
- `src/ui/automation/runWorkspace/RunContinuationCard.tsx`
- `src/ui/automation/runWorkspace/RunContinuationCard.test.tsx`

**You edit:**
- `src/ui/automation/runWorkspace/GoalComposer.tsx` — the optional seed prop and its
  affordance. This file is 379 lines and yours for this round; no other lane touches it.
- `src/ui/automation/runWorkspace/GoalComposer.test.tsx` — extend, don't rewrite.
- `AgentRunWorkspace.tsx` — mount point only, smallest possible.
- `docs/AUTOMATION.md` — document the continuation and, explicitly, that budgets are unchanged
  and consent is re-taken.
- `CHANGELOG.md` — exactly one `[Unreleased]` bullet.

**Do not touch:** `agentRunProtocol.ts` budget constants, `agentLocalPlanner.ts`,
`agentRunReceipt.ts`, `agentRunRewindLedger.ts`, `agentRunRollback.ts`,
`RunRollbackControl.tsx`, `SaveRunAsProcedure.tsx`, `editorStore.ts`, the parity table, the
capability catalog. **This lane adds no tool and no agent authority**, so it touches none of
the registry surfaces — if you find yourself editing `AGENT_TOOL_NAMES`, stop; you have
misread the lane.

No ADR is required.

## 7. Verification

The six gates plus your scoped test files. The parity gate must report **unchanged** counts —
408 / 139 / 185 / 84. If it moves, you have widened something you should not have.

Tests must include:
- the eligibility predicate: seeds offered for `budget-exhausted` and `needs-user-input`,
  **refused** for `completed` and `no-safe-action`;
- the seed parser rejecting a handle, a coordinate, a revision number, free text, provider
  narration, and an over-cap payload;
- a test walking the built seed and failing on any free-form string outside the closed code
  vocabularies — this is the guard that matters most and it must assert on the *built* seed,
  not on the builder's inputs;
- a workspace-level test proving that starting a continuation **re-takes consent**. Assert on
  the consent state the workspace actually reads, through the path a real continuation takes.
  IMP18 left a defect of exactly this shape: Plan Mode's `planArmed` wire has no
  workspace-level fence, "so if a future edit drops it, Plan Mode goes silently dead again
  with every suite still green." Do not leave your feature in that condition.

Note in your final message which parts you could not exercise without a live companion, and
be specific about it.
