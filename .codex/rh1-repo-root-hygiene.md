# RH1 — Repo root hygiene: one home for generated artifacts

Status: ⬜ handed to Codex (`gpt-6-astra`) on 2026-09-09 at the owner's direction. Baseline: `main`
at `b1cde884`. Claude planned and will gate.

Implementation handoff (2026-09-09): additive cleanup and four diagnostic-output relocations
prepared on `codex/rh1`, actual clean starting HEAD `ff15e7f8` (the spec commit, with product
baseline `b1cde884`). `dist` and `dist-agentic` remain at the root. The implementation is
awaiting the orchestrator's execution gates; it is not a verified release. The reconciled
inventory and gate handoff live in [rh1-consumer-audit/REPORT.md](rh1-consumer-audit/REPORT.md).

> **DEVIATION (implementation, 2026-09-09): Current sizes and presence.** The six planning sizes
> describe the planning checkout, not this worktree. `ls -ld coverage dist dist-agentic
> test-results ai-treatment-runs playwright-report .artifacts` finds all seven paths absent
> here. No disk-space saving is claimed, and no existing output was moved or deleted. Git
> confirms zero tracked files under the six output roots and the six ignore rules; the
> `experiments/` claim is correct at 46 tracked files. `node_modules` is a real local directory.

> **DEVIATION (implementation, 2026-09-09): Census scope.** The approximate 108-reference count
> is not a reproducible consumer census. At `ff15e7f8`, `git grep -n -w -e dist ff15e7f8 --
> ':!package-lock.json' ':!.codex/**'` finds 425 matching lines in 67 files, including math,
> temporary fixtures, comments and command names; these are not 425 deploy consumers. The
> category inventories classify actual paths separately and preserve baseline line numbers.
> Seven root Playwright configs exist and **all seven** declare `outputDir`; first-wave prose
> incorrectly counted six although the Playwright table listed all seven. The second wave and
> central union correct that undercount and the tooling-dotfile omissions, rather than using
> a target count as proof.

> **DEVIATION (implementation, 2026-09-09): Four relocations, two build roots retained.** A
> fresh build under a deeper output directory cannot be assumed byte-identical: installed
> Rollup's `dist/es/shared/node-entry.js:20726-20739` derives map sources with
> `relative(dirname(file), source)` and `:20829-20842` resolves that file against `output.dir`.
> `vite.config.ts:887,894` emits hidden maps with source content excluded, not maps omitted.
> Moving `dist-agentic` beneath `.artifacts` would change those emitted map bytes. Therefore
> `dist-agentic` stays alongside `dist`, preserving its separate build/preview/read seams;
> coverage, test-results, playwright-report and ai-treatment-runs gain `.artifacts/` defaults.
> This narrows deliverable 2 under constraint 2; the full-build manifest proof is still deferred.
> `dist` additionally remains the literal Netlify and two Cloudflare deploy contract. No source,
> source pin, chunk root, or public URL is moved; the source-move commands in the moving-files
> playbook do not apply to these absent generated directories. No source pin is rewritten.

> **DEVIATION (implementation, 2026-09-09): Build identity is an input to byte comparison.**
> `vite.config.ts:39-44` reads the current Git SHA and `:133` stamps the service worker with it.
> Comparing builds at two different commits changes deployed bytes even for a docs-only commit.
> The orchestrator must hold Git HEAD and the environment fixed while applying the RH1 patch
> between builds in an isolated checkout; do not remove maps, normalize manifests or alter the
> shipped identity code to make the comparison pass. The actual agentic script is
> `npm run agentic:build` (`package.json`), not `npm run build:agentic`.
> That alias inherits Vite's default `dist`; `dist-agentic` is selected explicitly by
> `playwright.agentic.config.ts:13,43-44`, not by artifact mode alone.

> **DEVIATION (implementation, 2026-09-09): Header documentation.** The existing
> `docs/DEPLOYMENT.md:70` claimed hosts read `dist/public/_headers`; Vite copies the public file
> into the output root and `vite.config.ts:112-119` rewrites `dist/_headers`. That one documentation
> literal is corrected without changing deployment behavior.

> **DEVIATION (implementation, 2026-09-09): Hidden CI diagnostics.** Updating the two upload
> paths alone is insufficient: `actions/upload-artifact@v4` excludes files inside hidden
> directories by default. The dedicated deploy reviewer caught this during final-diff review.
> CI now sets `include-hidden-files: true` while restricting upload to
> `.artifacts/playwright-report` and `.artifacts/test-results`; the parent and other children
> are not upload inputs. The existing early-failure `if-no-files-found: ignore` remains.
> Neither deploy workflow nor Netlify configuration changes.

> **Owner decision, 2026-09-09.** The orchestrator recommended against relocating `dist`, on the
> grounds that 108 references and the deploy path make the risk/reward poor for a cosmetic gain.
> The owner reviewed that and directed the work to proceed with subagents. This spec therefore
> plans the full job, and puts its engineering effort into the risk the orchestrator named rather
> than re-arguing the decision.

## Read first

`AGENTS.md` (§ Session hygiene — npm scripts are additive-only, never delete an eslint-disable;
§ Guardrails), `PLAN.md`, `docs/agents/spec-authoring.md`, `docs/agents/moving-files.md` (**binding
before any move or rename**), `docs/agents/bundle-audit.md`, `docs/DEPLOYMENT.md`,
`docs/HOSTED_DEPLOYMENT.md`, `netlify.toml`, and the three workflows under `.github/workflows/`.

## Why this lane exists

Six generated directories sit at the repo root. All are gitignored with zero tracked files, so this
is not a source-control problem — it is that the root is noisy and 209 MB of regenerable output has
no single home and no way to clear it.

| Directory | Size | Consumers found so far |
|---|---:|---|
| `coverage` | 60 MB | `vitest.config.ts` `reportsDirectory` |
| `dist` | 49 MB | `netlify.toml` `publish`, all three workflows, `privacy:inspect:dist`, `hosted:inspect:dist`, the bundle gate, `sw-build.ts`, `playwright.agentic.config.ts`, ~100 more |
| `dist-agentic` | 45 MB | agentic artifact mode |
| `test-results` | 34 MB | `playwright.agent.config.ts` `outputDir`, other configs |
| `ai-treatment-runs` | 20 MB | `scripts/ai-treatment-run.ts` |
| `playwright-report` | 0.5 MB | `playwright.config.ts` reporter |

`experiments/` is **not** in scope: it is 46 tracked source files covered by `typecheck:scripts`.
The orchestrator's grade wrongly grouped it with build output; that error is corrected here.

## Goal

A tidy root and a supported way to reclaim the space, **without changing a single deployed byte or
breaking a deploy**. Two deliverables, in this order, and the first must land even if you conclude
the second is unwise:

1. **A `clean` npm script** (additive; never rewire an existing one) that removes the regenerable
   directories, plus a `clean:artifacts`-style variant if you want a narrower one. Document it in
   `README.md` § Useful scripts and wherever the script index lives.
2. **Relocation of the generated directories under one parent** (suggested `.artifacts/`), with
   every consumer updated and proven.

## The risk this lane exists to manage

`dist` is not just a build output; it is the **deploy contract**. `netlify.toml` publishes `dist`,
`deploy.yml` and `deploy-static.yml` run `pages deploy dist`, and both strip or check files inside
it by path. A wrong move here breaks production and **cannot be verified from this machine**.

Therefore:

- **Treat `dist` separately from the rest.** Move the five non-deploy directories first and prove
  them. Then decide about `dist` on evidence, and be willing to conclude that `dist` should stay
  where it is because it is the conventional name every deploy target expects. **Recommending
  against moving `dist`, with reasons, is an acceptable and possibly correct outcome of this lane** —
  the owner authorised the work, not a predetermined answer.
- If you do move `dist`, every deploy surface must be updated in the same commit: `netlify.toml`,
  `deploy.yml`, `deploy-static.yml`, `ci.yml`, and any doc that names the path. List them
  exhaustively and state plainly in your report that **no deploy was executed or verified**, so the
  owner knows a real deploy is the first true test.

## Constraints

1. **Follow `docs/agents/moving-files.md` before any move**, including its source-pin rules. Run
   `npm run docs:check` (it verifies documentation targets and source pins) as part of your batch.
2. **No deployed byte changes.** The emitted artifact contents, filenames and hashes must be
   identical before and after; only the directory holding them may change. Prove it by comparing a
   full file-by-file sha256 manifest of a build before and after.
3. **Every consumer updated, none missed.** There are ~108 textual references. Use subagents to
   fan out the audit across categories (scripts, workflows, configs, docs, tests, service worker)
   and reconcile their findings centrally; a single missed path in a workflow is a broken deploy.
   Report the complete list with old → new.
4. **`.gitignore` updated to match**, keeping the ignore surface exactly as broad as it is now —
   no generated file may become trackable as a side effect.
5. Additive-only npm scripts. No lockfile change. No product source change. Do not touch
   `PLAN.md`, `.codex/README.md`, `CHANGELOG.md`, `tests/runner/**`, or `experiments/**`.
6. **The `clean` script must be safe**: it may only delete paths it owns, must not follow symlinks
   out of the repo, must not touch `node_modules`, and must be a no-op when the directories are
   absent. Show the exact command.

*** SCHEDULING — TWO PEER LANES ARE RUNNING RIGHT NOW ***

BR1 owns this machine's single benchmark slot and is taking 16-minute timed Playwright samples;
TSP5c is also live. **Do not run builds, test suites, or `npm run verify` while they run.** Do all
reading, analysis and editing with nothing heavier than git/grep/cat/sed/ls. Your `typecheck` and
`docs:check` are permitted only inside one batched window opened after polling
`ps aux | grep -E 'vitest|playwright|chrom|vite'` and waiting for quiet. **Builds and the full
verification are deferred to the orchestrator's gate by design** — given constraint 2, the
orchestrator wants to run the before/after artifact comparison itself. Commit your work and say
exactly what remains unverified.

## Acceptance (orchestrator runs these; you prepare for them)

```
npm run verify                       # typecheck, lint, docs:check, ui/agent/automation/hosted, build
npm run privacy:inspect:dist
npx vite-node scripts/check-bundle-budget.ts
npm run build:agentic                # or whatever the agentic artifact mode's entry point is
```

Plus the sha256 artifact manifest comparison from constraint 2, and a `clean` round-trip: run it,
confirm the directories are gone, rebuild, confirm the artifact manifest is unchanged.

## Report

The complete consumer inventory with old → new paths, grouped by category and naming which subagent
found each; the `clean` script and its safety argument; your verdict on `dist` with reasons; the
exhaustive deploy-surface list if you moved it, with an explicit statement that no deploy was
verified; what you left unverified for the orchestrator; files changed; commit SHAs.
