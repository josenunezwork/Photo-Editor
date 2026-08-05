# IMP15 — Agent Harness Round: shared contract (read before any lane)

You are implementing **one lane** of a ten-lane parallel round on the GIMPshop Web
agentic harness. Every lane obeys this file. Your lane spec adds the specifics.

## Read first

1. `AGENTS.md` — stack, architecture, directory layout, design tokens, guardrails.
2. `docs/AUTOMATION.md` — especially **"Bounded Local Agent Runs (V2 Surface)"**.
3. `docs/adr/0004-agent-runs.md`, `0008-graduated-agent-authority.md`,
   `0009-legible-agent-runs.md`, `0010-session-operation-allowlists.md`.
4. The exact source files your lane names.

Do not skim. This subsystem's value is its boundaries; a change that is
technically correct but boundary-sloppy is a failed lane.

## Environment setup (do this first, in your worktree)

```
ln -s "/Users/josenunez/Projects/Photo Editor/node_modules" node_modules
git checkout -b <your lane's branch name>
```

Never run `npm install`. Never modify `package.json`, `package-lock.json`,
`vite.config.ts`, `tsconfig.json`, or any budget constant.

## Non-negotiable boundaries

- **100% client-side.** No backend, no server, no Electron, no native deps, **no
  new npm dependencies of any kind**. Pure TS + React 18 + Tailwind + Radix +
  Zustand only, plus what the repo already imports.
- **No new outbound content, ever.** Nothing your lane adds may be placed in a
  provider request, a companion POST, a fetch, or any network call. If your lane
  cannot be built without sending something new, stop and report that instead.
- **Zero authority.** Everything in this round is *legibility, ergonomics, or
  local capability*. Nothing you add may approve a proposal, grant consent, mint
  or extend a budget, bypass a checkpoint, skip a witness, widen an allowlist,
  or move the trust dial on its own. Human gestures stay human gestures.
- **No model text in local copy.** All user-facing strings are local,
  enum-driven, and exhaustive over closed unions. Provider narration (`intent`)
  renders only where ADR 0009 already permits it — the labeled "Agent says"
  block. Never invent a second place for model prose.
- **Receipt redaction is untouched.** `AgentRunReceiptV1` must not gain goal
  text, identifiers, paths, pixels, provider output, `intent`, or `expectation`.
  If your lane needs richer per-run data, keep it in **in-tab memory** or in the
  **existing local-only IndexedDB history DB**, and say so explicitly in the
  module doc comment with the same rigor `agentRunHistoryStore.ts` uses.
- **Fail closed, everywhere.** Every parse, every boundary, every uncertain
  state resolves to a coded refusal from a **closed** set — never a guess, never
  a repair, never a silent truncation. Unknown enum value → refuse.
- **Determinism and bounds.** Closed unions, explicit caps, integer/basis-point
  math, injectable clocks (`now?: () => number`) instead of ambient `Date.now`
  inside pure modules. Identical inputs → identical outputs.
- **Purity split.** Put all logic in a pure `src/lib/automation/agent/*.ts`
  module with no DOM, no React, no I/O. The React component is a thin renderer
  over that module's frozen view-model. This is how the rest of the subsystem is
  built and how it stays testable — match it.

## Code conventions

- TypeScript **strict**. No `any`, no non-null `!` on unproven values, no
  `as unknown as`. Prefer `Object.freeze` on returned view-models, matching
  neighbours.
- Match the surrounding file's style exactly: comment density, naming, import
  ordering, `@/` alias usage, Tailwind design tokens (`text-secondary`,
  `border-border`, `bg-input`, `text-danger`, etc. — never raw hex).
- Tests are colocated `*.test.ts` / `*.test.tsx`, Vitest, in the same style as
  neighbouring tests. Cover: the happy path, **every** coded refusal branch,
  boundary values at each cap, and determinism/idempotence where claimed.
- Accessibility is part of "done": real labels, keyboard reachability, focus
  visible, `aria-live` only where a transition genuinely warrants announcement,
  and `prefers-reduced-motion` respected by anything that animates or
  auto-advances.

## Editing shared files (merge discipline — this matters)

Six lanes touch `src/ui/automation/AgentRunWorkspace.tsx` and three touch
`src/ui/automation/AgentRunHistoryPanel.tsx`. These lanes run **concurrently in
separate worktrees** and are merged serially afterwards. Therefore:

- Keep every edit to a shared file **minimal and localized to your assigned
  anchor region**. Your lane spec names it.
- **Never** reformat, reorder, re-indent, rename, or refactor anything outside
  your anchor. Do not "tidy" imports. Do not change unrelated logic.
- Add your imports as one contiguous block at the **end** of the existing import
  list, prefixed with `// IMP15 lane <X>`.
- Your JSX insertion should be **one self-contained element**
  (`<YourComponent ... />`) with all logic inside your new component. If you need
  state from the workspace, pass it as props; do not scatter new state through
  the file.
- If you must add a hook/state to the workspace, add it as a single contiguous
  block tagged `// IMP15 lane <X>` adjacent to your anchor.

## Definition of done (all must hold before you report success)

```
npm run typecheck          # zero errors
npx vitest run <your new test files>   # all green
npm run build              # zero errors
```

Plus, whenever your lane touches the files each check guards:

```
npm run docs:check
npm run automation:check
```

Then commit everything on your branch with a conventional-commit message
(`feat(agent): …`, scope `agent`), and report:

- the branch name and commit SHA,
- every file added and every file modified,
- the exact commands you ran and their results,
- any **DEVIATION** from this spec, dated, with the reason — deviations are
  acceptable and expected; silently diverging is not,
- anything you deliberately left out of scope.

Do not run the full 6,000-test suite (slow, and other lanes are running); run
your own tests plus any suite your changed files clearly belong to. Do not run
Playwright. Do not touch `PLAN.md`, `CHANGELOG.md`, or `README.md` — the
orchestrator writes those after the merge.

## Honesty rules

- If a feature you were told to add already exists, say so with the file and
  line rather than building a duplicate.
- If your lane turns out to be a bad idea on inspection, implement the part that
  is sound, and report the rest as **not shipped** with the reasoning. A
  well-argued partial is better than a forced whole.
- Never report a gate as green that you did not actually run.
