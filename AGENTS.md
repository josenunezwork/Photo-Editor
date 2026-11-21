# GIMPshop Web — the contract for anyone changing this repository

Read this file in full before editing. It is short on purpose: every coding agent reads all of it, including ones
that cut a rules file off at 24,000 bytes. Detail lives in the linked documents; where one of them disagrees with
this file, this file wins and the other should be corrected.

An agent doing batch image work from the command line also reads
[automation-agent-kit/AGENT_RULES.md](automation-agent-kit/AGENT_RULES.md) in full; `npm run automation:agent-preflight`
says which agent CLIs are usable here.

## What this is

A browser photo editor whose image core faithfully ports GIMP / GEGL (blend modes, tone and colour operations,
filters, selections, colour management), with an assistant built in. The default build runs entirely in the browser
and works offline after installation.

**North star: the best-feeling photo editor that integrates AI.** A person says what they want, the photo answers at
once, they steer it, and nothing changes until they keep it.

It is used in two ways, and both are first-class:

- **At the screen.** One photo with the assistant, **Ask**, beside it: drafts on the photo, Keep, Undo. Requests Ask
  cannot draft on the device go to the optional **image engine** (a separately run worker) or to the editor's own tool.
- **From the command line, at scale.** A coding agent drives the editor's closed automation surface and the pipelines
  under `scripts/` across many images — for example, bringing a catalogue of product images into one consistent
  presentation from scraped listings and their metadata. Cost per image and unattended reliability matter here as
  much as feel matters at the screen. A capability worth having at the screen is usually worth exposing to the batch
  path through the command manifest, and a change for the screen must not break or slow the batch path.

## What comes first

**Kept without exception — these are the product.**

1. Nothing changes the document without the person's own action on the thing that changes it. A preview writes no
   History. One Keep is one History command, and one Undo removes it.
2. Work done on the device uploads nothing. Sending a photo or words to a provider needs the person's explicit,
   visible choice, inside their spending limit. Analytics, recents, history, recovery data and file handles never
   leave the device.
3. A model may not do more than a person may, and never proposes outside its own limits.
4. Credentials never ship in a bundle, never reach browser code as `VITE_*`, never appear in logs or committed files.
5. Adjustments stay non-destructive nodes. Only inherently destructive edits (paint, crop, flatten) write pixels, and
   they go through History.
6. Command ids, shortcuts and persisted formats do not change by accident: saved recipes and projects depend on them.

**How decisions are made.**

- **A draft previews; Keep applies at full size** ([ADR 0106](docs/adr/0106-drafts-preview-keep-applies.md)). The
  promise of a draft is its operations, not the bytes of its preview. Do not refuse a photograph of ordinary size to
  make a proof affordable.
- **An engine result is keepable when it arrives** ([ADR 0107](docs/adr/0107-engine-result-is-keepable-on-arrival.md)).
  A model's review of its own result is advice beside it, not a gate in front of Keep.
- **Decide, record, continue.** When an older rule, ADR or specification blocks the better product and it is not one
  of the six kept rules, take the decision, write a short ADR in the same change (next free number in `docs/adr/`,
  say who decided, add its row to `docs/adr/README.md`), and go on. An ADR is a record, not a permit.
- **The owner's word only:** pushing; deleting a person's stored data; changing what leaves the device by default;
  spending money. Two questions are open and theirs: whether the engine sends photos to an image model by default,
  and whether a hosted engine should exist so no local worker is needed.
- **Judge looks on real photographs.** A change to how a photo looks is not finished until it has been seen on real
  photographs of ordinary size (12 MP or more). Procedural images are for tests.

## Hard limits of the build

These hold until a recorded decision changes them. Detail and reasons: [docs/agents/boundaries.md](docs/agents/boundaries.md).

- **Stack:** Vite, React 18, strict TypeScript, Tailwind, Radix, Zustand, WebGL2, npm. Do not swap any of it. No
  general backend, no Electron, no native dependencies. New WASM only for decoding a format the browser cannot.
- **Rendering:** composite and filter in linear-light RGB on float (RGBA16F) textures; alpha is non-premultiplied in
  the layer model. No canvas-2D for compositing or filters, and never round-trip straight-alpha pixels through a 2D
  canvas. Match `GIMP_ALGORITHMS.md` exactly; it is the math reference.
- **Automation:** the command surface is closed and typed — no generic command-string, shell, browser, file or script
  authority. `src/lib/automation/recipe/commandManifest.ts` is its single source; generated files under
  `docs/generated/` and `automation-agent-kit/` are regenerated by their scripts, never edited by hand. A destructive
  or external command declares its `sideEffect` where it is defined.
- **Uploads:** the standalone build has no upload path. The only uploads are a signed-in hosted user's per-project
  Cloud backup and the explicitly chosen, task-scoped sharing with the image engine's providers.
- **Bundle:** a heavy or optional surface ships on-demand, not in the entry chunk; code nobody can reach yet gets no
  boot bytes. Budgets live in `scripts/check-bundle-budget.ts` and change only with a measured reason written there
  ([method](docs/agents/bundle-audit.md)).
- **npm scripts are additive:** never wrap, rename or re-plumb an existing script; add a sibling. A new script needs
  a row in `scripts/README.md`.
- **Fail-closed tests are the safety contract.** Never weaken a test that asserts consent, budget, provider
  absence, witness or quarantine behaviour to make it pass. Never delete an `eslint-disable` comment to get a clean
  run; a new one carries its reason.

## Directory layout

```
src/engine/            WebGL2 compositor, shader ops, GPU resources
src/model/             document, layers, adjustment nodes
src/state/             Zustand store, history
src/tools/             canvas tools
src/lib/               UI-neutral logic: pixelOps, image, export, shell, command, platform, automation
src/lib/automation/    closed automation contracts; agent/creativePartner is Ask's planner; generalImage is the engine
src/automationRuntime/ long-lived coordinators for Ask and the engine
src/ui/                React: layout, panels, dialogs, canvas, primitives
src/ui/automation/     Ask (agentRun/creative) and the engine's panel (agentRun/generalImage)
scripts/               gates and checks, the image worker, and the batch pipelines
tests/e2e/             Playwright journeys
docs/                  manual, ADRs, architecture, agent playbooks
```

The full, checked tree is [docs/DIRECTORY_LAYOUT.md](docs/DIRECTORY_LAYOUT.md); add a new `src/` directory there
(`npm run docs:check` compares it with the real tree). Subsystem descriptions are in
[docs/ARCHITECTURE.md](docs/ARCHITECTURE.md). Before moving or renaming source read
[docs/agents/moving-files.md](docs/agents/moving-files.md).

## How to work

- **A lane owns a path, not a file list:** everything from the trigger to the result. Edit whatever file lies on that
  path and say so; do not stop at a boundary and hand back half a feature. In the large hot files (`CanvasView.tsx`,
  `MenuBar.tsx`, `AppShell.tsx`, `LayersPanel.tsx`, `PropertiesPanel.tsx`) make small edits, do not reformat, and
  keep the `// SECTION MAP` true.
- **Fix the class, not the citation.** When a cause is a pattern, sweep its other users.
- **Proof is scaled to risk.** Every change has a test that would fail without it. Deliberately breaking a guard to
  watch its test fail is required only for guards on consent, spending, recipients, credentials, publication to the
  document and stored data. Anything a person sees gets a real-browser look with real mouse and keyboard input, at
  1440×900, and also 1280×720 when layout changed. Do not measure or screenshot what the change could not affect.
- **Record what a person would notice** under `[Unreleased]` in `CHANGELOG.md`.
- **Write a `.codex/` specification only** for a source move, a new subsystem, or a round whose lanes must share a
  contract (index it in `.codex/README.md`). Otherwise the brief, the commits and the tests are the record.

## Conventions

The essentials; the full rules are in [docs/agents/conventions.md](docs/agents/conventions.md).

- TypeScript strict, no `any`. Within `src/` use the `@/` alias for anything outside the current directory; a
  parent-relative `../` import into `src/` is forbidden everywhere (`npm run lint:imports`).
- Tests sit beside their module as `<module>.test.ts(x)`; the reserved infixes (`.browser`, `.process`, `.lint`,
  `.contract`, `.policy`, `.parity`, `.authority`) select how a file runs.
- Pure functions for math and colour; GL side effects stay in `src/engine/`. Never allocate per pixel in a hot path.
- Every interactive control is reachable by keyboard and has an accessible name.

### Copy conventions

One product voice: sentences live in a copy module and tests import the constant, never the sentence. Title Case for
menu items and dialog titles, sentence case for tooltips; the Unicode `…`, curly quotes, `W × H px` through
`dimensionText`, `→` through `arrowText`, counts through `countNoun`. **Delete** destroys, **Remove** detaches. Say
things the way a person would; no internal nouns in the default view. Full rules and the design tokens:
[docs/DESIGN_SYSTEM.md](docs/DESIGN_SYSTEM.md) (`npm run ui:contract:check` gates the mechanical ones).

### Comment conventions

A comment says what a reader cannot infer — the mechanism and the wrong edit it prevents — in the present tense.
Name the module, the ADR or the document; never a lane, a round, a date or a line number. Open work lives in
`PLAN.md`, not in comments. `npm run comments:check` gates the mechanical rules; the seven rules are in
[docs/agents/conventions.md](docs/agents/conventions.md#comment-conventions).

## Verification

```
npm run verify:quick   # after each coherent change: typecheck, lint, the unit tests for what you changed
npm run pins           # regenerate the mechanical pins (source hashes, menu tree, chunk table, bundle baseline, generated artifacts)
npm run gate           # landing proof for a batch: static checks, related unit tests + guards, build, bundle and chunk checks
npm run gate:full      # adds the full unit corpus; before a release tag or a push to a shared branch
npm run gate -- --browser  # opt in to Playwright suites and the UI census
```

- Run `npm run pins` before a gate, not after it fails, and read the diff it prints: a new menu entry is a product
  change. Snapshots that encode behaviour (the provider schema wire) are updated deliberately, never automatically.
- The gate runs every step and lists every failure; fix, then rerun the failed step and whatever had not run
  (`--only <group>`). A proof assembled that way is acceptable for unpushed work and is reported as what it is.
- Gate a batch of merged lanes, not each lane, and never hold the next batch for it: lanes for the next batch start
  as soon as a batch is merged. A lane runs only `npm run typecheck` and the test files for what it changed, and a
  browser only when its result is something a person sees or a time it must measure. The integrator runs lint, pins,
  docs checks, the build and the bundle and chunk checks once on the merged tree, and writes the
  batch's ADRs, changelog and PLAN entry; a lane writes none of those and reports its decisions in its final message.
  The gate needs Node 24.20.0.
- A failing test is reproduced alone and against the baseline before anyone is blamed
  ([docs/agents/verify-baseline.md](docs/agents/verify-baseline.md)). Measured timings live there too.

## Session hygiene (binding for every coding agent — Codex, Claude, or other)

- **One writer per checkout.** Parallel work uses separate git worktrees, with `node_modules` copied
  (`cp -Rc node_modules <worktree>/`), never symlinked: two dev servers sharing Vite's dependency cache load two
  copies of React and the app dies at boot.
- **Commit early, in coherent pieces, with explicit paths** (`git add <path>…`, never `-A`: other writers and
  thousands of untracked evidence files share the tree). Never `git stash`, `git checkout -- <file>` or
  `git reset --hard` in a shared tree. Never rewrite or delete `baseline-green-*`, `release-*` or `gate-green` tags.
- **Never end with `main` red.** If you cannot get `verify:quick` green, say so plainly in your final message.
- **Stop what you start.** Dev servers, watchers and browsers you launched are terminated before you finish.
- **Report plainly:** what changed with file and line, what you measured or saw, what the code contradicted, what is
  undone and why, what you did not verify.

The full list, with reasons: [docs/agents/conventions.md](docs/agents/conventions.md#session-hygiene-in-full).

## Agent playbooks (shared method, written once)

Read the one for your task instead of re-deriving it. When a round teaches a durable rule, amend the playbook.

| Task | Read |
| --- | --- |
| A failing test, a suspected flake | [docs/agents/verify-baseline.md](docs/agents/verify-baseline.md) |
| Bundle weight, chunk residency, a red budget | [docs/agents/bundle-audit.md](docs/agents/bundle-audit.md) |
| Playwright journeys, real-input blind spots, port bands | [docs/agents/e2e-discipline.md](docs/agents/e2e-discipline.md) |
| A new GPU effect or filter | [docs/agents/gpu-op-recipe.md](docs/agents/gpu-op-recipe.md) and `GIMP_ALGORITHMS.md` |
| The automation command surface | [docs/agents/automation-contracts.md](docs/agents/automation-contracts.md), [docs/AUTOMATION.md](docs/AUTOMATION.md) |
| The UI census | [docs/agents/ui-census.md](docs/agents/ui-census.md) |
| Moving or renaming source | [docs/agents/moving-files.md](docs/agents/moving-files.md) |
| Writing a `.codex/` specification | [docs/agents/spec-authoring.md](docs/agents/spec-authoring.md) |
| Stack, engine, automation, upload and bundle boundaries in full | [docs/agents/boundaries.md](docs/agents/boundaries.md) |
| Code, comment, test and lint conventions in full | [docs/agents/conventions.md](docs/agents/conventions.md) |
| Design tokens and product voice | [docs/DESIGN_SYSTEM.md](docs/DESIGN_SYSTEM.md) |
| Hosted control plane, Supabase, Cloud backup | [docs/DATABASE_ARCHITECTURE.md](docs/DATABASE_ARCHITECTURE.md), [docs/HOSTED_DEPLOYMENT.md](docs/HOSTED_DEPLOYMENT.md) |
| Open work and recent rounds | `PLAN.md`; history under `docs/plan/` |
