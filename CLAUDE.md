# GIMPshop Web — Claude session guide

Browser-based, 100% client-side GIMP/Photoshop-class photo editor (Vite + React 18 + TS strict,
Tailwind + Radix, Zustand, WebGL2). Use the two-tier route below before changing the tree.

## Read first (binding contract)

### Before any change

- **`AGENTS.md`** — read § Directory layout, § Session hygiene, and § Guardrails.
- **`PLAN.md`** — read § Open work.
- **Before any source move or rename:** read `docs/agents/moving-files.md`.

### When touching …

| Area | Read |
|---|---|
| Engine or ops | `GIMP_ALGORITHMS.md` and `docs/agents/gpu-op-recipe.md` |
| Anything under `src/lib/automation`, `src/ui/automation`, or `src/automationRuntime` | `docs/AUTOMATION.md`, `docs/agents/automation-contracts.md`, `docs/CAPABILITY_MATRIX.md`, and `docs/GLOSSARY.md` |
| Hosted or Supabase | `docs/DATABASE_ARCHITECTURE.md` and `docs/HOSTED_DEPLOYMENT.md` |
| E2E | `docs/agents/e2e-discipline.md` |
| A `.codex/` spec | `.codex/README.md` and `docs/agents/spec-authoring.md` |
| Any document under `docs/` | `docs/README.md` |
| Bundle bytes | `docs/agents/bundle-audit.md` |
| A failing test | `docs/agents/verify-baseline.md` |
| Everything else | The owning section of `docs/ARCHITECTURE.md` |

Note `I15` (a PLAN improvement item) and `IMP15` / `imp15-*` (an Agent Run round) are different things.

## Working agreement: Claude plans and verifies; the implementer is whoever the owner last named (as of 2026-09-03: Claude Opus subagents)
- **2026-09-03 (live instruction, owner):** *"use opus for workflows and implementation here after … and on anything you can."* Implementation lanes, review workflows and fixers run as Claude **Opus** subagents (one worktree per lane, file-ownership briefs, orchestrator mutation audits, fast-forward landings) until the owner says otherwise. The Codex account hit its usage limit on 2026-09-03 (resets 2026-09-07 06:34); Codex remains the implementer of record for planning specs written that morning and returns when the owner names it again.
- **Before that (2026-08-21 → 2026-09-03): Claude owns the plan and the proof. Codex writes the code.** The owner changes implementer by
  preference; follow the most recent instruction in the session, and if there is none, follow this
  file. The history of earlier agreements is tabulated in `PLAN.md § Working agreement`, not here.
- **The model is whatever `~/.codex/config.toml` says — read it, never quote it from memory.**
  As of 2026-08-21 it is `gpt-5.6-sol` with `model_reasoning_effort = "ultra"`. It has been
  `gpt-5.6-terra`/`medium` and `gpt-5.5`/`high` before that, and the wrapper's own banner and
  `~/.claude/commands/codex.md` both lag it every single time. The banner is cosmetic; `codex exec`
  reads the config.
- Hand off with `~/.claude/bin/codex-handoff.sh -C <workdir> -o <outdir> -e <effort>`. Always pass
  `-o`: the receipt it writes carries `produced_work=yes|NO`, and **`exit=0` does not mean the lane
  did anything** — a run can return a thoughtful, spec-aware message and zero commits.
- **Parallelism is one worktree per lane**, `git worktree add` under `~/.gimpshop-worktrees/` with
  `node_modules` symlinked to the primary checkout. Seven concurrent lanes have run cleanly.
  Give each lane an explicit **file-ownership list** and forbid edits outside it — that is what makes
  the branches merge without conflicts. Put lane briefs in a scratchpad outside the repo so nothing
  extra lands in a lane's commit.
- **Verification is Claude's, not the implementer's.** A lane reporting "23 tests passing" is a
  claim, not evidence. Audit new tests by mutation — break the source, require the test to go red,
  restore byte-identically — and audit refactors structurally (hook-call sequence, string literals,
  `aria`/`role`/`testid` values). Beware equivalent mutants over layered guards: if a single guard's
  removal survives, neutralise all of them before calling a behaviour unprotected.
- **Landing discipline (owner decision, 2026-09-05, after the Canvas Reply program's Wave 2):** one gate,
  no duplication. A lane proves its own scenarios serially plus the targeted unit files it touched and
  does not run the full Playwright suites; only the landing gate runs the full serial Vitest and both
  Playwright configs, once, on quiet ground. Orchestrator mutations are for new guards and fences only
  (skip them when the lane's own mutation arms already cover the guard). Land by wave, never by lane,
  unless a lane is alone in its wave. Unchanged: the heavy-process check before any build or browser
  run, sha256 restore after every mutation, and rerun-alone attribution of every red before landing.
- Milestone specs still live as committed files in **`.codex/<id>-<slug>.md`** (e.g. `m0-scaffold.md`,
  `imp29-outcome-repair-loop.md`). Keep writing the spec before implementing — the plan-first habit is
  what every version of this agreement was really buying, and it survives the change of implementer.
- Still **one milestone at a time, serial**: finish and verify milestone N before starting N+1.

## Verify after each milestone

```
npm run verify
```

It runs, in order: `typecheck`, `typecheck:scripts`, `lint`, `lint:imports`, `docs:check`,
`ui:contract:check`, `agent:parity:check`, `automation:check`, `automation:artifacts:check`,
`hosted:check`, and `build`.

Vitest is run separately, once, serially (`npx vitest run --no-file-parallelism`); `npm run dev` must boot.
Never delete an `eslint-disable` comment to make a run clean — several carry hand-written justifications.
See `AGENTS.md` for the binding rules.
Then update the relevant entry in `PLAN.md` (⬜ todo · 🔵 in progress · ✅ done · ⚠️ needs rework · ⚪ closed here).
Append new entries at the bottom of "Recent rounds"; to close an earlier entry, change its marker there and add a dated *Status note*.

## Guardrails
No backend/server/Electron/native deps. No canvas2d compositing. Keep adjustments non-destructive
(GEGL-style nodes). Keep `AGENTS.md` / `PLAN.md` / `GIMP_ALGORITHMS.md` authoritative — update them
if you must deviate.
