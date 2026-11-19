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

## Worktree and working practice

[AGENTS.md § What comes first](AGENTS.md#what-comes-first) is the short list of what is
kept, how decisions are made and what is the owner's to decide. AGENTS.md wins over any other document.

- One writer per checkout; parallel lanes get their own worktrees. Do not symlink `node_modules` between worktrees
  that may run a dev server; copy it
  ([why](AGENTS.md#session-hygiene-binding-for-every-coding-agent--codex-claude-or-other)).
- Give a lane a path to own — "from this trigger to that result" — and every file on it. A lane that needs one more
  file edits it and says so.
- Proof is scaled to risk: a test that fails without the change; a deliberate break-and-restore only for guards on
  consent, spending, recipients, credentials, document publication and stored data; a real-browser look for anything
  a person sees. Review a lane's report against its diff, not against its own description.
- A change to how a photo looks is judged on real photographs of ordinary size before it is called finished.
- Decide, record, continue: a decision an older rule blocks is taken, written as a short ADR in the same change, and
  reported after. Pushing, deleting stored data, changing what leaves the device by default, and spending money are
  the owner's word.
- Write a `.codex/` specification only for a source move, a new subsystem, or a round whose lanes must share a
  contract. The integration owner updates PLAN and the changelog after reviewing the combined work.

## Verify while working

Run the fast tier after each coherent change and before each commit:

```bash
npm run verify:quick
```

It runs `typecheck`, a cached `lint`, and `test:fast` — the unit tests Vitest attributes to your
uncommitted changes — in seconds on a warm tree. It proves your change; it says nothing about
files you did not touch. The landing gate below adds broader, path-scoped evidence; run the
full gate when the shared test infrastructure changes or before a release tag.

## Verify a completed slice

Lanes run the fast tier above plus the focused suites their change touches. The integration
owner runs the landing gate once on the combined, frozen tree, after checking that no competing
heavy jobs are running:

```bash
npm run gate
```

`gate` (`scripts/gate.mjs`) checks mechanical pins first, then runs every static check,
the units Vitest relates to the change plus mandatory repository/build/provider/admission/GPU
guards, both browser suites, UI census and the experience-tied bundle guard (`check-bundle-budget.ts
--verify-baseline-pin` + `check-chunk-evaluation.ts`, verifying ceilings, per-change alarms against
`GATE_BASE`, first-use per-chunk/closure caps, structural fences, and baseline pin freshness). The comparison is the merge base with
`GATE_BASE` (default `origin/main`), including uncommitted and untracked files. Unknown bases,
shared infrastructure edits and broad changes fall back to all units. Every independent step
runs after a failure; a failed build skips the bundle check. `--fail-fast` restores early exit.
The final line states the unit count, browser coverage and scope actually proved.

Run `npm run pins` after changes that affect generated pins; review its per-pin diff before
committing. It refreshes the source release pin, menu tree, chunk collision table, bundle baseline
(`scripts/bundle-baseline.json`, pruning consumed entries in `scripts/bundle-growth-allowances.json`)
and generated automation artifacts. Provider wire snapshots encode behavior and require deliberate review:
`npx vitest run src/lib/automation/agent/agentProviderTurn.test.ts -u`.

Run `npm run gate:full` before a release tag; nightly also covers the complete corpus. The
released source-byte assertion runs in full/nightly proof; native-entry admission tests still
run in every landing. `npm run gate -- --plan` shows group selection; `--only <group>` is a
diagnostic partial run. `--check-jobs` checks the quiet-machine requirement without running any
checks. Wait for competing jobs; do not use a concurrency override for timings.

Owner-provided prior timings: static checks about 80 s, units 520–550 s, default browser 250 s,
Ask/engine 115–200 s, census 103 s, bundle 1 s. The final Node 24.20.0 scoped infrastructure gate passed in 1,100.39 s; measurements are recorded in
[the baseline playbook](docs/agents/verify-baseline.md); these prior numbers are not a matched
before/after claim. Ask and census overlap after three passing trials; unit and default browser remain serial.
Do not delete an `eslint-disable` comment to make lint pass: some contain required
reasoning. The binding completion and safety requirements remain in [AGENTS.md](AGENTS.md).

## Product boundaries

The editor is used at the screen (Ask beside a photo) and from the command line at scale (a coding agent driving the
automation surface and the pipelines under `scripts/` across many images); both are first-class. Keep the default
editor offline-first and client-side: no general backend, Electron, native dependencies, canvas-2D compositing, or
destructive adjustment baking. Provider, upload, hosted-control-plane and Cloud-backup boundaries are in
[AGENTS.md](AGENTS.md) and the linked ADRs. Whether the engine sends photos to an image model by default, and whether
a hosted engine exists, are open and the owner's to decide.
