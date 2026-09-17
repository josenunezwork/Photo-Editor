# GIMPshop Web — contributor session guide

GIMPshop Web is a browser-based, client-side photo editor built with Vite, React, strict
TypeScript, Tailwind, Radix, Zustand, and WebGL2. This guide routes a contributor to the
contracts that apply to the work in hand. The current user request and the active tool session
decide who plans, implements, reviews, or verifies a change; this file does not assign a model,
an account, or a default implementer.

## Read first

Before changing the repository:

- Read [AGENTS.md](AGENTS.md), including **Directory layout**, **Session hygiene**, and
  **Guardrails**.
- Read [PLAN.md](PLAN.md#open-work) for the live work list.
- Before moving or renaming source, read [docs/agents/moving-files.md](docs/agents/moving-files.md).

Read these additional documents when the change touches their subject:

| Area | Required reading |
| --- | --- |
| Engine or image operation | [GIMP_ALGORITHMS.md](GIMP_ALGORITHMS.md) and [GPU-op recipe](docs/agents/gpu-op-recipe.md) |
| `src/lib/automation`, `src/ui/automation`, or `src/automationRuntime` | [Automation](docs/AUTOMATION.md), [automation contracts](docs/agents/automation-contracts.md), [Capability Matrix](docs/CAPABILITY_MATRIX.md), and [Glossary](docs/GLOSSARY.md) |
| Hosted or Supabase code | [Database architecture](docs/DATABASE_ARCHITECTURE.md) and [hosted deployment](docs/HOSTED_DEPLOYMENT.md) |
| End-to-end coverage | [E2E discipline](docs/agents/e2e-discipline.md) |
| A `.codex/` specification | [.codex index](.codex/README.md) and [spec authoring](docs/agents/spec-authoring.md) |
| Documentation | [Documentation router](docs/README.md) |
| Bundle budget or chunk residency | [Bundle audit](docs/agents/bundle-audit.md) |
| A failing test | [Baseline verification](docs/agents/verify-baseline.md) |
| Any other subsystem | Its section in [Architecture](docs/ARCHITECTURE.md) |

`I15` is a PLAN improvement item; `IMP15` and `imp15-*` identify Agent Run work. They
are separate numbering schemes.

## Worktree and verification practice

- Assign one writer to each checkout. Use a separate worktree for parallel lanes and give each
  lane an explicit file-ownership boundary.
- Do not symlink `node_modules` between worktrees that may run a dev server. Vite's shared
  dependency cache can load two React instances. Copy dependencies into the worktree instead;
  [AGENTS.md](AGENTS.md#session-hygiene-binding-for-every-coding-agent--codex-claude-or-other) has the required command and rationale.
- Review a lane's report against the implementation and its receipts. Audit new guards by
  mutation: deliberately break the relevant behavior, require the regression test to fail,
  then restore the source byte-identically. If the lane already supplied those mutation
  receipts, do not repeat them solely for acceptance. Refactor reviews also compare hook
  ordering, strings, roles, labels, and test IDs where they carry behavior.
- Run one milestone at a time. Independent lanes may work in separate worktrees within a
  milestone; integrate their commits serially, with no source edits during a gate run.
- Write a `.codex/` specification before implementation when the work is a milestone, a
  multi-lane round, new agent authority (which also needs an ADR), a new subsystem, or a source
  move; index it in `.codex/README.md`. A bounded fix — a handful of files, an existing or added
  covering test, no new authority or contract — needs no spec: its commit message and its test are
  the record. The integration owner updates PLAN and the changelog after reviewing the combined
  work.

## Verify while working

Run the fast tier after each coherent change and before each commit:

```bash
npm run verify:quick
```

It runs `typecheck`, a cached `lint`, and `test:fast` — the unit tests Vitest attributes to your
uncommitted changes — in seconds on a warm tree. It proves your change; it says nothing about
files you did not touch, so the complete corpus still runs once at the landing gate below. Run the
complete corpus earlier only when your change touches shared state, a test runner, a store, or a
contract that other tests read.

## Verify a completed slice

Lanes run the fast tier above plus the focused suites their change touches. The integration
owner runs the landing gate once on the combined, frozen tree, after checking that no competing
heavy jobs are running:

```bash
npm run gate
```

`gate` (`scripts/gate.mjs`) runs, in order and stopping at the first red: `verify` (type
checks, lint and import checks, documentation and UI contracts, automation and
hosted-readiness checks, then the production build), `test:parallel` (the complete unit
corpus on the qualified fresh-worker runner — the same files and the same case count as the
serial command), `test:e2e`, `test:e2e:agent-run`, `ui:census`, and the bundle budget. It
prints each step's wall time and ends with `GATE_RESULT=GREEN` or `GATE_RESULT=RED:<step>`;
the whole proof takes about fifteen minutes on a busy machine (twelve is the projection for a quiet one) on the Mac. Nothing is skipped or weakened: a test
that passes serially and fails here is a finding to reproduce, not a reason to drop it
([baseline playbook](docs/agents/verify-baseline.md)). Confirm that `npm run dev` boots.
Reproduce any failure alone and against the appropriate baseline before attributing it. See
the [README verification table](README.md#useful-scripts) and the applicable playbook.
Do not delete an `eslint-disable` comment to make lint pass: some contain required
reasoning. The binding completion and safety requirements remain in [AGENTS.md](AGENTS.md).

## Product boundaries

Keep the default editor offline-first and client-side. Do not introduce a general backend,
Electron, native dependencies, canvas-2D compositing, or destructive adjustment baking. Provider,
upload, hosted-control-plane, and Cloud-backup boundaries are defined in [AGENTS.md](AGENTS.md) and
the linked ADRs; follow them before changing any related behavior.
