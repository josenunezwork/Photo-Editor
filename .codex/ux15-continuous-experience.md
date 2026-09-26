# UX15 — Continuous user experience improvements

Read `AGENTS.md`, `PLAN.md`, and `docs/agents/spec-authoring.md` first.

## Owner instruction and baseline

The 2026-09-26 session requests autonomous UX improvements in repeated rounds,
using only GPT-6 subagents, with local commits and no testing until the owner
asks. This explicitly overrides the usual per-commit and landing verification
sequence for this work. Do not run tests, builds, lint, typechecking, browser
checks, or repository gates. Source inspection and independent code review
remain available. Commits are unverified; no green qualification is claimed.

The main checkout is `/Users/josenunez/Projects/Photo Editor`, clean on `main`
at `a40305be6a69398b5bc2e9c5b99aecc908116a3e` before this round. UX14 is the
preceding implementation baseline. No push or deployment is requested.

## Work organization

Eight GPT-6 Luna discovery lanes inspect navigation, panels, dialogs, projects,
Agent Run intake, Agent Run outcomes, canvas controls, and color/layers.
Bounded GPT-6 Sol implementation lanes use separate managed worktrees named
`ux-navigation`, `ux-panels`, `ux-dialogs`, `ux-projects`, `ux-agent-intake`,
`ux-agent-outcomes`, `ux-canvas`, and `ux-color-layers`. Each path is rooted at
`/Users/josenunez/.codex/worktrees/<name>/Photo Editor`.

The root owns serial integration, this spec, its index, `PLAN.md`, and
`CHANGELOG.md`. Each builder receives an exclusive source-file list. Builders
must not edit shared documentation, test files, budgets, or dependency files.
Source review uses GPT-6 Sol or Astra and does not execute checks.

## Product constraints

- Select source-supported, useful changes; discard speculative or already
  addressed findings before implementation.
- Preserve dark theme tokens, copy modules, keyboard access, responsive
  layouts, lazy-loading boundaries, and existing focus protections.
- Preserve document data, history/undo, checked mutations, consent, provider
  recipients, Stop, fixed budgets, and per-project Cloud opt-in boundaries.
- Prefer small existing surfaces and satellites over growth in large hosts.
- Commit coherent batches with hooks disabled for that invocation so the
  owner's deferred-testing instruction also covers automatic hooks.
- Record deferred qualification explicitly. Do not weaken tests or gate rules.

## Repeating work

The `Improve Photo Editor UX` heartbeat continues this chat every 30 minutes.
It carries the GPT-6-only, no-input, no-testing, local-commit instructions.
When the owner asks for testing or end-of-day review, stop starting new slices
and follow that request with the current combined tree.

## Accepted slices and results

Discovery is in progress. The integration record below will name accepted
changes, source-review corrections, commits, and deferred checks.
