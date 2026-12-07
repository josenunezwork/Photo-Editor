# ADR 0211 — Draft: instruction-doc enforcement in docs:check

Status: draft (lane enf-docs, 2026-12-06). The lander numbers it.

## Context

Instruction Markdown cited files, anchors and npm scripts that no longer exist, and tracked Markdown carried
absolute home paths and a private key-wrapper location in a public repository. Nothing checked either. Scripts could
be renamed or rewritten silently, and the stack's dependency bans (no Electron, native addons, backend frameworks or
Prettier) were prose only.

## Decision

`npm run docs:check` gains four arms, implemented in `scripts/docs-check/` and run from `scripts/check-docs.ts`:

1. **Stale references.** In the link checker's Markdown plus `.claude/agents/*.md`, every `#anchor` link into a
   Markdown file must match a heading slug or explicit id, and every inline-code repo path (`src|scripts|tests|docs`,
   `.ts|.tsx|.mjs|.md|.json`) must be a tracked file. `npm run <name>` must name a package.json script, except under
   `docs/plan/`, `docs/evidence/`, `.codex/` and in `CHANGELOG.md`. `.codex/README.md` is checked for paths only.
   Today's 350 violations are recorded by exact key in `scripts/docs-check/stale-reference-backlog.json`. That
   backlog fails on any new entry and on any entry that has been fixed but not removed, so it can only shrink.
2. **Privacy.** No tracked Markdown file and no generated agent-kit file may contain a macOS home-directory path (the `/Users` prefix) or the
   private key-wrapper directory under `~/.config`; the exact patterns are in `scripts/docs-check/references.ts`.
3. **Additive scripts.** Every script at the merge base of `GATE_BASE` (default `origin/main`) keeps its exact value.
   A deliberate change is recorded as `{script, from, to, reason}` in
   `scripts/docs-check/package-script-allowances.json`. The entry matches only that exact transition, so it stops
   applying once the change lands. Without a base, the arm is skipped with a notice.
4. **Dependency policy.** The declared dependency names must equal the allowlist in `scripts/dependency-policy.json`,
   which gives a reason for each. Banned patterns fail even when allowlisted.

## Amendment: the privacy backlog

The enforcement plan said privacy violations are fixed now, with no backlog. The leak was much larger than the
inventory found: 86 tracked Markdown files, almost all outside this lane's files. They include `PLAN.md` and
numbered ADRs, which are integrator-owned; another session's `scripts/engine-eval/**`; 14 tracked `.artifacts/`
reports; and many `.codex/` specs. This lane fixed every leak in its own files: the agent-kit generators and their
output, `docs/agents/agent-run-live-gemini-evaluation.md` and `docs/agents/general-image-runtime-tools.md`. The
remaining 78 files, holding 233 lines, are counted per file in `scripts/docs-check/privacy-backlog.json`. Each count
may only go down, a new leak anywhere fails, and the agent kit, `.claude/`, `AGENTS.md`, `CLAUDE.md` and `README.md`
may never appear in that file. One integrator-run sweep should empty it. Removing the leaks from the tip does not
remove them from history; rewriting history is the owner's decision.

## Consequences

A lane that renames a script, adds a dependency or cites a moved file now fails `docs:check` with the fix named in
the message. The prose prune shrinks the stale-reference backlog as part of ordinary editing.
