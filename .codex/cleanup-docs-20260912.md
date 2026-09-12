# Code and Documentation Cleanup (2026-09-12)

## Read first

Read `AGENTS.md`, `PLAN.md`, `docs/README.md`, and
`docs/adr/0068-deliberate-largeness.md` before implementing this round.

## Request and baseline

The owner requested codebase cleanup, including rewriting documentation and older plans
for clearer wording and greater accuracy. Work started on clean `main` at
`ecf9920c7af20e19a1ec2885aa25741a86d1c656`.
At that baseline, `git ls-files '*.md' '*.mdx' '*.rst' '*.txt'` listed 457
tracked files, including 14 plan archives and 278 entries beneath `.codex/`. The
latter includes nested records and non-Markdown receipts; it is not a count of
top-level specifications. Generated documentation, licenses, and raw evidence
are included in the inventory.
The live plan contradicts its RF1 closure note, and the specification index contains
stale fixed counts. These are confirmed documentation defects, not product failures.

## Scope and constraints

- Rewrite maintained guides and all 14 plan archives for clarity. Check present-tense
  claims against source, configuration, and current repository evidence.
- Preserve historical milestone headings, dates, identifiers, acceptance requirements,
  measured results, deviations, and explicit unresolved work. Edited archives are
  historical records, no longer described as verbatim copies.
- Preserve normative ADR/specification contracts and original evidence. Improve their
  navigation and correct factual drift without silently approving proposals or
  treating historical verification as current validation.
- Do not hand-edit generated artifacts, license texts, raw receipts, or screenshots.
- Select bounded source/tooling cleanup only after inspecting its consumers and
  existing tests. Preserve algorithm behavior, authority, and bundle boundaries.
- Do not reformat the entire source tree or split coordinators based on line count.
- Use one writer per worktree. Each lane owns explicit files and reports its commit,
  evidence, checks, and limitations. Root integrates serially and owns this record,
  `.codex/README.md`, `PLAN.md`, and `docs/README.md`.

## Verification and handoff

Run focused checks for changed code, the documentation integrity checks, `npm run verify`,
and the complete serial Vitest corpus on the integrated tree under Node 24. Confirm
the development server boots. Add runtime checks if source behavior changes require
them. Preserve external-service, deployment, and manual evidence boundaries.
Record exact integrated outcomes below; never substitute a lane report for a final gate.

## Outcome

In progress. Ownership, implementation decisions, and final validation will be
recorded before closeout.
