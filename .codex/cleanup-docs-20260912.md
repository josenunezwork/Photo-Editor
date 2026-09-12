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
At the baseline, the live plan contradicted its RF1 closure note, and the
specification index contained stale fixed counts. These are confirmed documentation defects, not product failures.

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
and the complete serial Vitest corpus on the integrated tree under Node 24. Run the
default and Agent Run Playwright suites sequentially as the shared landing gate.
Confirm the development server boots. Preserve external-service, deployment, and manual evidence boundaries.
Record exact integrated outcomes below; never substitute a lane report for a final gate.

## Outcome

Implementation integrated; final validation is pending.

### Editorial decisions and review

- Reconciled RF1's owner-reported manual closure and corrected stale current-looking
  counts, deployment descriptions, provider/Cloud-backup boundaries, and model/account
  instructions. No historical observation is promoted to current execution evidence.
- Revised all 14 existing plan archives and retained every heading. Added archive 15
  for completed September 8–10 rounds; the live plan now starts on September 11.
  A comparison against `ecf9920c` preserves every moved heading, and all 15 archive
  section counts match their index rows.
- Kept algorithm code blocks byte-identical. ADRs and historical specifications retain
  their decisions, requirements, and evidence; indexes and dated clarification notes
  provide current navigation. Generated files, licenses, and pinned evidence are untouched.
- Review rejected an over-condensed manual draft and required restoration of detailed
  workflows and original section anchors. It also restored the still-current warning
  about BYO-key sources displaying local-planner copy and preserved the full landing gate.
- Source cleanup corrects the stale `CARVE_CAP` comment. Distinct byte-format helpers,
  large coordinators, and retained Vite pins were reviewed but not changed without a
  concrete behavior or maintenance benefit.

### Documentation integrity

`docs:check` now covers maintained root guides and all configured documentation
indexes, with deduplication. `PLAN.md` is the required index for every plan archive.
The checker retains its exact-path, case, repository-boundary, and symlink checks.

The lane passed 34 focused tests. Removing root guides from the actual checker
inventory fails the inventory test; removing the PLAN index fails both archive
regressions. Both mutations were restored before the final lane checks. Known broken
heading links were repaired editorially. Fragment parsing and automatic validation
of prose counts are not part of the checker; its script reference states that limit.

### Final integrated verification

Pending the frozen-tree gate. Lane-only results are preliminary and do not replace it.
