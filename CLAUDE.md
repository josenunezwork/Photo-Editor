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
  [AGENTS.md](AGENTS.md#session-hygiene) has the required command and rationale.
- Treat a lane's report as evidence to review, not as a substitute for the checks its change
  requires. Preserve unrelated work, diagnose failures before attributing them, and keep any
  mutation-based test check reversible.
- Keep milestone specifications in `.codex/` and update their index when adding one. Follow the
  source-controlled plan and changelog rules in [AGENTS.md](AGENTS.md).

## Verify a completed slice

Run the proportionate checks for the files changed. The normal static/build gate is:

```bash
npm run verify
```

It runs type checks, lint and import checks, documentation and UI contracts, automation and
hosted-readiness checks, then the production build. The unit and browser suites are separate;
see the [README verification table](README.md#useful-scripts) and the applicable playbook before
running them. Do not delete an `eslint-disable` comment to make lint pass: some contain required
reasoning. The binding completion and safety requirements remain in [AGENTS.md](AGENTS.md).

## Product boundaries

Keep the default editor offline-first and client-side. Do not introduce a general backend,
Electron, native dependencies, canvas-2D compositing, or destructive adjustment baking. Provider,
upload, hosted-control-plane, and Cloud-backup boundaries are defined in [AGENTS.md](AGENTS.md) and
the linked ADRs; follow them before changing any related behavior.
