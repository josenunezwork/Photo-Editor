# ADR 0210 — One real-GPU compile check for every shader, and destructive git denied for Claude agents

- Status: accepted (owner approval 2026-12-06; recorded by lane enf-guards)
- Amends in part: the 2026-11-21 removal of the browser suites. That removal stands; this adds one
  Vitest file, not a suite.

## Context

On 2026-11-21 the owner removed the browser suites and the UI census from the landing gate to cut
landing time. Since then a GLSL error (for example a reserved word such as `sample` used as a
variable name, which ANGLE rejects) could land without any test compiling the changed program:
the Node runner has no WebGL context, and only a handful of retained `*.browser.test.ts` parity
files compile the shaders they exercise.

Separately, AGENTS.md session hygiene forbids `git stash`, `git checkout -- <file>`,
`git reset --hard` and `git add -A` in shared trees, and pushing is the owner's word. The project
Claude Code settings still allowed `git stash`, `git restore` and `git checkout` without a prompt.

## Decision

1. **Shader compile check.** The owner approved a single compile check on 2026-12-06:
   `src/engine/shaders/allShaders.browser.test.ts`. It statically imports every module under
   `src/engine/shaders/`, collects each exported `#version 300 es` program (and zero-argument
   `*FragmentShader` functions), compiles each against `fullscreenVertexShader` in native headless
   Chromium WebGL2 (launch flags from `scripts/headlessBrowser/launchOptions.mjs`, ANGLE on Metal
   on macOS), and asserts `COMPILE_STATUS` and `LINK_STATUS`, putting the info log in the failure.
   Exported snippets that no program in the directory embeds are compiled in a minimal wrapper.
   A shader module that is not imported fails the test. It checks 74 programs in about a second.
   It is not a pixel-parity test and does not restore the deleted suites.
2. **How the gate selects it.** The landing gate selects units by import graph
   (`vitest list --changed <base>`), and `src/**` tests belong to the always-run `editor-unit`
   group. Because the test imports every shader module, a change to any file under
   `src/engine/shaders/` selects it (checked 2026-12-06: touching `ops/noise.ts` selected it, in
   the `independent-browsers` project). It is not in `UNIT_GUARDS`; it does not need to be for
   shader edits. Programs assembled outside this directory (the compositor's own programs in
   `src/engine/Compositor.ts`) are not covered by it.
3. **Destructive git denied.** `.claude/settings.json` no longer allows `git stash`,
   `git restore` or `git checkout`, and denies `git stash`, `git checkout --`, `git restore`,
   `git reset --hard`, `git add -A`, `git add --all`, `git add .`, `git push`, `git tag -d`,
   `git tag -f`, `git clean`, `git filter-repo` and `git filter-branch`. Claude Code applies deny
   before allow, so `Bash(git add:*)` and `Bash(git switch:*)`/`Bash(git branch:*)` stay allowed.
   `scripts/check-agent-settings.test.ts` asserts the deny entries and that no allow entry names a
   denied command. The `verifier` agent now reproduces baselines in a throwaway worktree.

## Consequences

- A broken GLSL program in `src/engine/shaders/` fails the landing gate that touches it.
- Landings that need a push or a stash do it outside a Claude Code agent session (the lander pushes
  under its own process).
- A change to `.claude/settings.json` alone selects no unit test through the import graph, so the
  settings test runs only when listed in the gate's `UNIT_GUARDS`. Adding it there is a follow-up
  for whoever holds `scripts/gate.mjs`.
