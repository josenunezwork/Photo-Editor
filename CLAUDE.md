# GIMPshop Web — Claude session guide

Browser-based, 100% client-side GIMP/Photoshop-class photo editor (Vite + React 18 + TS strict,
Tailwind + Radix, Zustand, WebGL2). Read the binding docs below before doing any work.

## Read first (binding contract)
- **`AGENTS.md`** — the contract: stack, architecture, directory layout, design tokens, and guardrails.
- **`PLAN.md`** — the live plan: open work plus the rounds since 2026-08-31, newest at the bottom.
  Everything older is archived verbatim under `docs/plan/` (index at the top of `PLAN.md`).
- **`.codex/README.md`** — index of all milestone specs and the prefix glossary (`m`, `imp`, `ax`, `dt`…).
  Note `I15` (a PLAN improvement item) and `IMP15` / `imp15-*` (an Agent Run round) are different things.
- **`GIMP_ALGORITHMS.md`** — authoritative math reference for blend modes / tone / color / filters.
  Match its formulas exactly.
- **`README.md`** — project onboarding, repository map, run commands, and doc index.
- **`docs/ARCHITECTURE.md`** — contributor map of the model, state, rendering, UI, and file IO.
- **`docs/manual/README.md`** — the user manual index: 26 task-shaped chapters, a five-chapter
  "Start here" path, and the routing table. `docs/USER_GUIDE.md` is only a redirect stub now.
- **`docs/README.md`** — the routing table for everything under `docs/` (which of the four automation
  docs and four hosting docs to read for what). **`docs/GLOSSARY.md`** defines the automation vocabulary
  side by side with owning source directory and manual chapter; both are gated by `npm run docs:check`.
- **`docs/adr/README.md`, `docs/agents/README.md`, `docs/benchmarks/README.md`, and `scripts/README.md`** —
  the decision-record index (with why the numbering has gaps), the agent-playbook index, the benchmark-document
  index, and the script-to-alias index. With `.codex/README.md` and `docs/README.md`, `npm run docs:check` keeps
  all six indexes complete. **`docs/agents/moving-files.md`** is the checklist before any source move.

## Working agreement: Claude plans and verifies, Codex implements (as of 2026-08-21)
- **Claude owns the plan and the proof. Codex writes the code.** The owner changes implementer by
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
- Milestone specs still live as committed files in **`.codex/<id>-<slug>.md`** (e.g. `m0-scaffold.md`,
  `imp29-outcome-repair-loop.md`). Keep writing the spec before implementing — the plan-first habit is
  what every version of this agreement was really buying, and it survives the change of implementer.
- Still **one milestone at a time, serial**: finish and verify milestone N before starting N+1.

## Verify after each milestone
```
npm install      # if deps changed
npm run lint     # eslint . — must be zero errors AND zero warnings (backlog retired 2026-09-01)
npm run build    # tsc -b && vite build — must be zero errors
npm run dev      # must boot at the printed localhost URL
npm run typecheck
```
`npm run lint` is the idiom gate added in IMP56; `typecheck` proves the code is well-typed, lint
proves it is written the way the rest of the repo is. Never delete an `eslint-disable` comment to
make a run clean — several carry hand-written justifications. See `AGENTS.md` for the binding rules.
Then update the relevant entry in `PLAN.md` (⬜ todo · 🔵 in progress · ✅ done · ⚠️ needs rework · ⚪ closed here).
Append new entries at the bottom of "Recent rounds"; to close an earlier entry, change its marker there and add a dated *Status note*.

## Guardrails
No backend/server/Electron/native deps. No canvas2d compositing. Keep adjustments non-destructive
(GEGL-style nodes). Keep `AGENTS.md` / `PLAN.md` / `GIMP_ALGORITHMS.md` authoritative — update them
if you must deviate.
