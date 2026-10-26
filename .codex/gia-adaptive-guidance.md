# GIA — Adaptive Feedback and Clear Decisions

## READ FIRST

Read AGENTS.md, PLAN.md, CLAUDE.md, docs/agents/spec-authoring.md,
docs/agents/automation-contracts.md, docs/agents/bundle-audit.md,
docs/agents/e2e-discipline.md and gia-repair-continuity.md before editing.
This is the second of the two owner-requested additional rounds.

## Baseline and provenance

Primary main f96c490e34b3a1696da3798e9b3f58fb44784109 is tracked-clean;
its untracked .artifacts directory is preserved. Root alone writes the integration
checkout /Users/josenunez/.codex/worktrees/general-image-agent/Photo Editor on
codex/image-adaptive-guidance. Lanes use separate clean worktrees and fresh branches
from this contract commit, preserving previous branches. Node 24.19.0 is mandatory.

The first round is fully qualified and locally landed. Its agentic Agent aggregate
is 784,989 bytes against the unchanged 785,000-byte cap. Standalone Agent remains
limited to 735,000; non-Agent limits remain 510,000/511,000. No routing, dependency,
feature-removal or cap workaround is permitted.

Fable 5.1 planned read-only through Claude CLI with Read/Glob/Grep, plan permissions,
empty strict MCP, no Chrome or persistence. The prompt, plan and machine receipt are
retained in primary .artifacts/retained/general-image-guidance-20261026/fable/.
Its design and byte estimates are hypotheses; source, emitted bytes and tests decide.

## Source-confirmed problem

setAttempts currently resets noProgressStreak for any changed, hard-valid candidate,
even when its later verdict is revise/rejected. Measurements count as no progress.
The UI's progress claim is therefore unsupported. plannerAttemptFeedback already has
stored verdict and attempted requirement IDs available but omits them. The question
block follows image review, setup and the ledger while Answer stays in the footer;
its input has a label but no association with the actual question.

## Accepted scope and invariant boundaries

1. Reuse noProgressStreak as a historical event count: recorded attempts since the
   latest model-accepted attempt in this task. Reset solely on verdict accepted.
   It has no decision authority and does not mean current-intent acceptance, improved
   coverage or failure. Attempts lack intent revision/met IDs; later steering must not
   rewrite history. Start/Continue Assignment clear it; existing same-task lifecycle
   preserves it. Pending, unreviewed and human-only paths remain neutrally described.
2. Replace the existing bounded attempt line with compact raw verdict and explicitly
   attempted requirement IDs alongside kind/outcome/note. Prefer replacement over
   adding fields: historical changed-pixel counts remain in the local typed ledger
   and candidate evidence. Keep 8 lines, 240 characters per line and 2,400 total;
   no header expanding that line count. Keep the existing visual-sharing gate.
   Current repair/reference priority within the 16,000-character feedback cap remains.
3. Node-only planner instructions explain claims versus satisfaction, historical
   verdicts, useful inspection/measurement and method changes after repeated failed
   attempts. Pending/unreviewed is unknown, not failed. Advisory text never grants
   more experiments, acceptance, automatic termination or publication. Critic, worker
   experiment and image-edit payloads retain their independent existing inputs.
4. Move the existing question/options directly after Outcome and before comparison.
   Make it the visual focus with existing accent surface/frame, compact heading and
   readable question, keeping neutral readable text and existing 44px option targets.
   Associate Answer with the actual question text. Use the existing focus handoff
   mechanism for a new needs-input question, preserving typing/nested-layer protection
   and scrolling only its body. Do not repeatedly focus on timer or unrelated updates.
   New Assignment focus, IME handling and one semantic polite live region remain.
5. Give the task body room at 390×844 and 720×400. The action bar remains persistent,
   independently usable and reachable; long questions/options scroll in the body.
   No new dashboard, fake percentage, hidden reasoning, icons library or animation
   subsystem. Existing reduced-motion behavior remains sufficient and is verified.
6. Preserve original-source/mask proof, incumbent promotion, exact selected Keep,
   native currentness/history, Stop/epoch, fixed deadlines/counters, sharing and cost
   controls. No wire action/view field, generic execution, grant or worker change.
   ADR0094 stays reserved. Live canary/credential repair remain deferred. No push/deploy.

> **DEVIATION (implementation, 2026-10-26):** Fable's richer projection would add a
> header beyond eight lines and several redundant fields with only 11 bytes headroom.
> Use compact verdict and attempted IDs in place of historical changed-pixel wording.
> maxOutsideMaskDelta is a channel delta, not a count of outside-mask pixels; repeatOf
> names a candidate, not an attempt sequence. Neither is relabeled or newly projected.
> The existing Answer input is labeled; the missing relationship is its description.
> One semantic live region permits a separate timer whose aria-live is off.

## Ownership

| Lane | Sole-owned files |
| --- | --- |
| Runtime | generalImageTaskController.ts; existing controller/continuation/steering tests; types.ts comment on historical count only |
| Independent runtime proof | new generalImageAdaptiveFeedback.test.ts only |
| Provider | scripts/generalImageWorker/provider.ts and provider.test.ts |
| Decision UI | GeneralImageTaskPanel.tsx, GeneralImageActionBar.tsx, generalImageWorkspaceTypes.ts, generalImageCopy.ts and their tests |
| Progress copy | GeneralImageProgress.tsx, generalImageSetupCopy.ts and GeneralImageProgress.test.tsx |
| Browser proof | tests/e2e/general-image.agent-run.agentic.browser.spec.ts |
| Root | this spec/index, ADR0093 clarification, PLAN/changelog/manual, serial integration and qualification |

Lanes are not alone and must not revert siblings. No child fan-out. Each verifies its
owned slice and runs verify:quick before a scoped commit. Root alone runs built browser
and heavy gates on a frozen combined tree. Read-only review/UX and isolated mutations
follow integration. Do not deduplicate superficially similar acceptance predicates:
Outcome, candidate labels, Keep and announcements may have different proof contracts.

## Acceptance and reporting

- Three distinct hard-valid revised/rejected candidates advance the historical count
  and expose actual verdicts/attempted IDs; no new phase or authority follows the count.
- Acceptance resets the count; later observations/attempts advance it. Same-task intent
  changes retain history. Pending/off-sharing/unreviewed remains neutral and private.
- Bounded projection truncation preserves verdict/IDs before note; critic/experiment/
  image-edit boundaries remain clean. Tests use admitted protocol-shaped fixtures.
- Question precedes image review, Answer describes exact text, arrival handoff respects
  typing and nested focus, repeat/timer updates do not steal focus, IME cannot submit.
- Browser proof covers option and freeform answers, exact userDirections, no native
  history changes from answering, short/phone/desktop geometry, and natural screenshots.
- Mutate acceptance predicate, verdict projection, sharing gate, critic isolation,
  question association and focus handoff: covering tests fail; restore bytes exactly.
- Measure actual emitted bytes. Freeze; npm install && npm run gate, both artifact
  privacy inspections, dedicated built-agentic suite, development boot and real OCI
  mock if runtime flow changed. No live-provider quality claim.
- Record source hashes, tests/counts, earlier failures, fixed budget measurements and
  limitations; locally fast-forward main only after qualification. This closes round two.

## Implementation and qualification

Pending. The plan alone is not implementation or qualification evidence.
