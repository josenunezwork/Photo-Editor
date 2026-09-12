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

Cleanup implementation and its required verification are complete. An additional
bundle check exposed a baseline failure under the tested Node 24 compressor; it
remains an explicit qualification follow-up rather than a green release claim.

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

The following commands used Node 24.20.0 and a cleared environment with the runtime
and repository tools on `PATH`. The verify run used `e2ad7437`; the complete unit
and browser suites used `655d3fe6`. Only documentation changed between those two
revisions and during the final evidence closeout. No edits occurred during browser
runs. All code changes were included in the verify run.

| Gate | Result | Wall time |
|---|---|---:|
| `npm run verify` | Passed: type checks, lint, imports, docs, UI/automation contracts, hosted readiness, build | 43.32 s |
| `npx vitest run --no-file-parallelism` | 1,404 files passed; 17,663 tests passed, 32 skipped, none failed | 453.63 s |
| `npm run test:e2e` | 148 passed | 230.05 s |
| `npm run test:e2e:agent-run` | 235 passed | 454.66 s |
| `npm run privacy:inspect:dist` | Passed standalone policy | 0.55 s |

The Playwright servers booted successfully. A fresh standalone build also passed
during bundle attribution. Final documentation integrity and whitespace checks
were rerun after the last editorial corrections. No coverage-floor, live-provider,
remote hosted-service, deployment, or manual-accessibility qualification is claimed.
This round did not run `verify:full` as a single command, and its additional bundle
check is not green under Node 24.

#### Bundle baseline investigation

The first standalone bundle check failed at 351.51 kB non-Agent on-demand gzip,
against the unchanged 351 kB limit. A fresh build reproduced it. Baseline
`ecf9920c` was checked out in an isolated worktree with a clone of the same
`node_modules`; both revisions were built with Node 24.20.0. Each artifact was
then measured by the unchanged checker with both installed runtimes:

| Checker runtime / bundled zlib | Starting revision | Cleanup revision | Result |
|---|---:|---:|---|
| Node 24.20.0 / `1.3.2.1-motley-42c2f19` | 351.53 kB | 351.51 kB | Both fail the 351 kB cap |
| Node 26.3.0 / `1.2.12` | 350.98 kB | 350.96 kB | Both pass all bundle guards |

The commands were `npm run build`, followed by
`vite-node scripts/check-bundle-budget.ts`, with the selected runtime and local
`node_modules/.bin` on `PATH`. The checker uses Node's `gzipSync`. Changing only
the measuring runtime changes pass/fail on the same emitted files; this establishes
compression-runtime dependence. The baseline reproduction establishes that the
Node 24 failure predates this cleanup. The small between-build delta is not claimed
as a performance improvement. Build configuration, dependencies, routing, budgets,
and executable application code were not changed to obtain a pass.

Node 26's pass does not qualify the required Node 24 environment. The remaining
work is tracked in `PLAN.md`. Original gate and matched-build logs are retained
locally under `/private/tmp/photo-cleanup-20260912/final-gates/` (files 01–14);
the evidence directory is outside the repository and is not a portable release artifact.
