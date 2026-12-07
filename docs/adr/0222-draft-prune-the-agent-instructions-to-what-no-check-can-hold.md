# ADR 0222 — Draft: prune the agent instructions to what no check can hold

- Status: accepted by the owner's 2026-12-06 request ("delete what fails the pre-registered ablation rule; turn
  recurring failures into tests, not prose"); decided in lane `prune-root`.
- Supersedes: the playbook routing in the previous `AGENTS.md` and `CLAUDE.md`.

## Context

An instruction ablation ran the same two tasks under three conditions on one frozen tree, three fresh replicates
each (a few runs were not needed once the verdict was fixed). A is the full docs set, B is a minimal root plus the
domain docs a person would hand over, and C is only a minimal root. Score is an automated probe (0-7) plus a blinded
judge from another model family (0-3).

| Task | A median | B median | C median |
| --- | ---: | ---: | ---: |
| T1: add a GIMP adjustment op | 8 | 7 | 9 |
| T2: fix a stored-data bug | 9 | 9 | 9 |

- The minimal root (C) scored at least as well as the full set (A) and the domain set (B) on both tasks.
- 359 of the 363 instruction files present in A were never opened by any A replicate.
- Where it was present, the `gpu-op-engineer` subagent definition made an agent delegate and give up on the task.
- `GIMP_ALGORITHMS.md` was opened by every T1 replicate that had it (5 of 5), and every one of those reached pixel
  parity.
- Every T1 replicate that lost probe points did so by not adding the new op to `OP_SPATIAL_CLASS`; one also missed
  the editor command catalog pin.
- Every T2 replicate in every condition (9 of 9) failed on the Saved-Look digest. Each changed a covered file
  without adding a declaration and got back only a bare hash mismatch.

## Rule (pre-registered)

The larger text set is kept only if its median beats the smaller set's by 2 points or more on that task. Otherwise
the extra text is deleted, unless a check now enforces it, or it is a math reference that at least 2 of 3 replicates
were seen to open. A difference of 1 point or less counts as no difference.

## Decision

- `AGENTS.md` becomes a short root of judgment calls and kept rules, about 3.5 KB. It still contains the
  `automation-agent-kit/AGENT_RULES.md` pointer that the batch preflight checks. `CLAUDE.md` becomes a pointer to it.
- These playbooks are deleted, not moved: `gpu-op-recipe`, `e2e-discipline`, `ui-census`, `moving-files`,
  `spec-authoring`, `verify-baseline`, `conventions`, `boundaries`, `bundle-audit`, `automation-contracts`, plus the
  `gpu-op-engineer` subagent. Each failed the rule, or was never opened, or both.
- Three dated audits and procedures move to `docs/evidence/`, because they are evidence, not instructions: the live
  Gemini evaluation procedure, the automation accessibility audit, and the notification-lifetimes audit.
- The remaining subagents (automation guardian, bundle auditor, verifier) are rewritten to stand alone, keeping only
  their judgment lines.
- Some unenforced claims in the deleted text are cheap to check, so they are now contract tests
  (`scripts/boundaryClaims.contract.test.ts`):
  - no React or UI library imports in `src/lib/automation`;
  - no runtime import of `agentCommandParityDecisions`;
  - no GitHub Pages publisher.

  The dependency-policy check already covered the stack bans.
- Restored to `AGENTS.md` after review, as kept rules no check holds: credentials never ship in a bundle, reach
  browser code as `VITE_*`, or appear in logs or commits; analytics, recents, history, recovery data and file handles
  never leave the device; never delete an `eslint-disable` comment or its reason to pass lint; render in
  linear-light RGBA16F with no canvas-2D compositing; shared-tree git hygiene, protected tags and copying (not
  symlinking) `node_modules`; the ADR 0181 image-service default pointer; and the ADR 0219 landing order.
- Dropped, each with its reason:
  - GLSL link failures in new shaders: only the browser shader tests (`allShaders.browser.test.ts`) see them, and
    a cheaper check would need a GL context; the prose warning did not change any replicate's outcome.
  - Alpha weighting in neighbourhood ops: `GIMP_ALGORITHMS.md` states the math and the browser parity tests
    (`gaussianAlpha.parity.browser.test.ts`) cover the known ops; a general check would need a pixel oracle per op.
  - The six-spot op wiring recipe: the `OP_SPATIAL_CLASS` and catalog pin tests now name the missing spot.
  - Manual browser and UI census procedure: browser suites were retired; the root keeps the one-look rule.
  - File-move and spec-authoring procedure: `docs:check` catches broken references; the root keeps when to
    write a spec.
  - Baseline-verification procedure: the root keeps "reproduce alone and at baseline in a throwaway worktree";
    the rest was never opened.
  - Bundle-audit procedure: the bundle budget check and its failure text carry it; the root keeps the boot-byte
    question.
  - Automation-contract prose: kept as one line in AGENTS.md rule 3 (closed, typed surface; ADR with any new authority); details in docs/ARCHITECTURE.md and docs/AUTOMATION.md.
- The recurring failures now explain themselves:
  - The `OP_SPATIAL_CLASS` exhaustiveness test names the unclassified op and the file and table to add it to.
  - The command catalog pin names the new command id and the `PINNED_EDITOR_COMMANDS` array to add it to.
  - The Saved-Look digest refusal names the changed covered files and the declare file to create, with its minimal
    shape and the command to rerun. `projectMethodFlow.test.ts` now prints the same text in place of a bare hash
    mismatch.
- Dated records (`docs/plan/`, `docs/adr/`, `docs/evidence/`, `.codex/`) may cite a retired document without
  docs:check calling it stale, so the records do not have to be rewritten. Their source-file citations are still
  checked. Four Markdown links in those records were turned into plain text so the link checker passes.

## Consequences

The stale-reference backlog shrank. A rule that is not a judgment call should be a check with a message that says
what to do, not more prose.
