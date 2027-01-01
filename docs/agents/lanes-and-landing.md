# Lanes and landing

How one piece of work gets from an idea to `main`, for any contributor or agent.
[AGENTS.md](../../AGENTS.md) holds the rules; this page says who runs what, and where each check lives.

A **lane** is one piece of work on its own branch in its own checkout. **Landing** is merging finished
lanes into `main`. One person or agent, the **integrator**, combines them.

## What a lane does

1. Take one path from trigger to result, in its own worktree. Copy `node_modules`; never symlink it.
2. Read the code before trusting the brief. If the two disagree, the code wins; say so in the report.
3. Commit one fix or one named part at a time, by file name.
4. Run `npm run verify:quick` after each change: import records, both type checks, lint, and the tests the
   change is likely to reach.
5. For anything a person sees, use it in a real browser with a real mouse and keyboard at 1440 × 900, and
   at 1280 × 720 if the layout changed. [driving-the-app.md](driving-the-app.md) can film it.
6. Put a decision in `docs/adr/draft-<lane>.md`, unnumbered. Leave `CHANGELOG.md` and `PLAN.md` alone.
7. Finish with `node scripts/ready.mjs --fix` until it exits 0, and commit what it changed.
8. Report what changed, what you saw, what the code contradicted, and what you did not check.

A lane does not run the full gate, and does not push or merge unless its brief says so.

## What the integrator does

1. Merge the ready lanes into one branch from the current `main`. Settle a conflict by what each lane
   meant, not by taking one side whole.
   `node scripts/gate/merge-branch.mjs <branch> [...]` merges them in order and settles the two generated files itself.
2. Run `npm run pins` on the merged tree. Generated records are written again there, so whose copy the
   merge kept does not matter.
3. Run the fast checks on the merged tree: both type checks, lint on the changed files, `docs:check`, the
   build with its size budget, the changed tests and their neighbors, and the guard tests.
4. Look over the merged app (below).
5. Number the ADRs. Write the `[Unreleased]` changelog lines a person would notice, and the `PLAN.md` entry.
6. Merge. Then run `npm run gate` on `main`, and `npm run test:heavy -- --changed <base>` for the long tests.
7. If `main` turns red, rerun only the failing files, find the merge that did it, and fix or revert that merge.

Changes to spending, consent, recipients, credentials, what leaves the device, deleting data, hosted code
or a default are different: they run the full gate **before** the merge and land alone.
[ADR 0219](../adr/0219-draft-adr-land-first-verify-on-main.md) says why.

## What the look over the merged app is for

Each lane has already looked at its own part. This look finds what no lane could see: two changes in the
same corner, a bar that covers another, the same thing named two ways, a shortcut that no longer answers.
Open a photo, walk through the paths the lanes touched one after another, then Undo and export.
It is not a second review of each lane. A fault goes back as a fix with its own commit.

## Where each check lives

| Check | Command | Code |
| --- | --- | --- |
| Ready to land: records, notes, docs, UI contract, start-up imports | `node scripts/ready.mjs --fix` | `scripts/ready.mjs` |
| Type checks | `npm run typecheck`, `npm run typecheck:scripts` | `scripts/gate/typecheck.mjs` |
| Lint | `npm run lint` | `scripts/gate/lint.mjs` |
| Tests a change is likely to reach | `npm run test:fast` | `scripts/gate/testFast.mjs` |
| Import directions and file sizes | `npm run edges:check` | `scripts/gate/edges/` |
| Start-up imports, without a build | `node scripts/gate/boundary.mjs` | `scripts/gate/boundary.mjs` |
| Docs, privacy and dependency policy | `npm run docs:check` | `scripts/check-docs.ts` |
| Comments | `npm run comments:check` | `scripts/check-comment-conventions.ts` |
| Known holes in installed packages, by today's advisories | `npm run audit:check` | `scripts/ci-audit-gate.mjs` |
| UI contract | `npm run ui:contract:check` | `scripts/check-ui-contract.ts` |
| Download size | part of the gate | `scripts/check-bundle-budget.ts` |
| Generated records | `npm run pins` | `scripts/refresh-pins.mjs` |
| Long tests | `npm run test:heavy` | `scripts/test-heavy.mjs` |
| The landing gate; everything before a release | `npm run gate`; `npm run gate:full` | `scripts/gate.mjs` |
| After a push to `main` | runs by itself | `.github/workflows/push-checks.yml`, `scripts/ci/` |

A red check means the change is wrong, not the check. Before blaming someone else's work, run the failing
test alone, and again on the commit the branch started from.
