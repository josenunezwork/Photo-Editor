# IMP20 — common brief (read before your lane spec)

You are implementing **one lane** of the IMP20 round for GIMPshop Web. Your lane spec is a
sibling file, `.codex/imp20-<letter>-<slug>.md`. Read this file first, then your lane spec.

## 0. Read the binding contract first

Before you edit anything, read these in the repo you are working in:

1. **`AGENTS.md`** — the contract: stack, architecture, directory layout, design tokens,
   automation boundaries, copy conventions, session hygiene. It overrides your instincts.
2. **`CLAUDE.md`** — the working agreement.
3. **`PLAN.md`** — read the **IMP18** and **IMP19** sections at the end. They record the
   precedents and mistakes this round is built on. Do not repeat them.
4. **`GIMP_ALGORITHMS.md`** — only if your lane touches image math.
5. **`docs/AUTOMATION.md`** §"Bounded Local Agent Runs (V2 Surface)" — if your lane touches
   the agent harness (lanes A, B, C, D, F all do).

## 1. You are in a git worktree

Your working directory is `~/.gimpshop-worktrees/imp20-<letter>`, checked out on branch
`imp20-<letter>`, branched from `main`. Rules:

- **`node_modules` is a symlink** into the primary checkout. **Never run `npm install`,
  `npm ci`, or anything that writes to `node_modules`.** It would corrupt every other lane
  running concurrently.
- **Never start a dev server** (`npm run dev`, any `automation:*-companion` script,
  `vite preview`). Five other lanes are running right now; port collisions and stray
  processes are a real failure mode. Verify by tests and gates, not by a browser.
- **Never run `npm run build`** unless your lane spec explicitly authorizes it (bundle
  measurement). `tsc -b` writes build artifacts that other lanes share paths with.
- **Do not touch `main`**, do not rebase, do not force-push, do not delete or move any
  `baseline-green-*` or `release-*` tag.
- **Commit on your own branch, in coherent chunks**, with a `feat(scope):` / `fix(scope):` /
  `refactor(scope):` message naming the lane, e.g. `feat(automation): agent layer-mask
  authoring tool (IMP20 A)`.
- Other lanes are editing other files **in other worktrees**. You will not see their work.
  Do not try to coordinate with them; do not edit files your lane spec does not assign you.

## 2. File ownership — this is how six lanes merge without a fight

Each lane **owns** a set of files (create/edit freely) and may make **line-additive edits
only** to a small set of **shared registries**. Anything not in either list: do not touch.

### Shared registries (all lanes may edit, additively only)

These are ordered, one-entry-per-line lists. The merge strategy for the round is
*keep-both*, which only works if your edits are strictly additive and correctly ordered:

| File | Rule |
|---|---|
| `src/lib/automation/agent/agentRunProtocol.ts` → `AGENT_TOOL_NAMES` | Append your tool name. One name. Do not reorder or reformat the existing entries. |
| `src/lib/automation/agent/agentCapabilityCatalog.ts` | Add your `freezeItem({...})` as **one line**, positioned by intent group like its neighbors. Do not reflow existing lines. |
| `src/lib/automation/agent/agentCommandParityDecisions.ts` | Add/change **one line per command id**, in the existing id order, in both `AGENT_COMMAND_REACHABILITY_V1` and the decisions table. Never reformat. |
| `src/lib/automation/agent/agentOperationAllowlist.ts` → `AGENT_OPERATION_CLASS_IDS_V1` | Append your class id only if your lane spec says to. |
| `src/lib/automation/agent/agentExecutionPolicy.ts`, `agentProviderTurn.ts`, `agentStepExplanation.ts`, `procedure/agentProcedure.ts` | Add your case/entry alongside the existing ones for `manage_selection` / `manage_layer_stack`. Mirror their shape exactly. Do not restructure. |

**If a change to one of these files cannot be expressed additively, stop and say so in your
final message rather than restructuring the file.** The orchestrator will apply it at merge.
A restructure here turns a clean merge into a manual reconstruction across five branches.

### Never edit (any lane)

- `src/state/editorStore.ts` — except the *specific* additive action your lane spec names.
- `src/ui/automation/AgentRunWorkspace.tsx` — **except** the minimal insertion your lane spec
  names, and only in the region it names. This file is 6,590 lines and is being split by a
  later lane; every line you add there is a line someone has to move. Put your real UI in a
  **new file** under `src/ui/automation/runWorkspace/` and insert the smallest possible
  mount point.
- `PLAN.md`, `CHANGELOG.md` — the orchestrator writes the round entry. Exception: your lane
  spec may tell you to add a `[Unreleased]` CHANGELOG bullet; if so, add exactly one bullet
  at the end of the relevant subsection so it merges additively.
- Any `.codex/*.md` spec file, including your own.
- `docs/adr/*` — except a **new** ADR file your lane spec assigns you by number.

## 3. The wiring recipe for a new agent tool (lanes A, B, C)

Do not invent a shape. **`gimpshop.manage_selection` and `gimpshop.manage_layer_stack` are
your templates** — read both end to end before writing a line, and mirror them. Trace them
with `grep -rn "AGENT_LAYER_STACK_ACTIONS_V1\|agentLayerStack" src scripts`. The wiring spots,
in the order you should do them:

1. **Registry + parser** — a new `src/lib/automation/agent/agent<Thing>.ts` exporting a frozen
   `AGENT_<THING>_OPERATIONS_V1` list, its union type, and a strict `parse…V1` that accepts
   only a plain/null-prototype object with exactly the expected enumerable keys. Copy the
   parsing discipline from `agentSelection.ts` (`exact()`, `enumValue()`, bounded ints, no
   prototype pollution).
2. **`agentRunProtocol.ts`** — append the tool name to `AGENT_TOOL_NAMES`; add args parsing
   for the proposal.
3. **`agentExecutionPolicy.ts`** — classify the tool's `sideEffect` and its preconditions
   (active layer, lock state, selection presence). Fail **closed**: an unknown or unproven
   precondition rejects *before* any side effect, never after.
4. **`agentProviderTurn.ts`** — the bounded provider-facing function description.
5. **`agentCapabilityCatalog.ts`** — the catalog entry (`availability`, `authority`,
   `keywords`, `operations`). Prose here is user-visible: follow `AGENTS.md` copy conventions
   (Title Case titles, sentence-case descriptions, `…` not `...`, curly quotes).
6. **`agentStepExplanation.ts`** — the human-readable "what this step will do" string.
7. **Execution** — a new `agent<Thing>Execution.ts` (or the existing
   `agentLocalToolExecution.ts` when your op is a plain store action), reached through the
   injected `canvasPort`. `src/lib/automation` is **UI-neutral**: it must not import React,
   canvas components, or anything under `src/ui`.
8. **`agentCommandParityDecisions.ts`** — a reachability row **and** a tier decision row for
   every affected pinned command id. Both, together, in the same commit. IMP18 proved that
   moving only one fires the closure rule in reverse.
9. **`procedure/agentProcedure.ts`** — add the op to the procedure vocabulary if your lane
   spec says the op is procedure-eligible.
10. **Regenerate artifacts** — `npm run automation:manifest && npm run automation:agent-kit`.
    These are **generated**; never hand-edit anything under `automation-agent-kit/`.

The compile-time guards will catch most omissions: exhaustive `switch` statements, `satisfies`
clauses, and the registry-closure gate in `scripts/check-agent-parity.ts`. If a gate fails with
a message about a member being unclaimed or unexcused, that is the design working — claim it,
do not excuse it, unless your lane spec says otherwise.

## 4. Authority discipline — the part that matters most

This repo's agent harness is built on a simple rule: **the decision table never grants
authority.** `agentCommandParityDecisions.ts` says so in its own header — the parser, the
execution policy, and the tool surface never read it. Writing `tier: 'agent-run'` makes
nothing reachable; it *records* that something already is.

So when your lane widens what an agent can do:

- The widening happens in the **execution policy and the tool surface**. The parity row is a
  statement of fact about that, written afterwards, and it must be true.
- **Fail closed on every unproven precondition.** Reject before the side effect. A rejection
  costs a turn; a wrong mutation costs the user's image.
- **Never infer authority from a string.** Not from a command id's spelling, not from an
  English menu title. `AGENTS.md` is explicit: a gated command that reaches its gate by
  inference fails the catalog guard.
- **No new provider surface.** Browser and static code must not contain provider credentials
  or a direct provider transport. Credentials stay a Node/loopback concern.
- **No raw pixels to a provider, ever.** `inspectImage` returns bounded basis-point integers;
  `snapshotComposite` returns a preview blob. If your lane needs per-pixel work, it runs
  **locally in the browser** and only its *result* (a selection, a mask, a metric) becomes
  visible. This is not negotiable and it is the specific reason lane C exists.

## 5. Verification — what you must run before you finish

Run these from your worktree. All must be clean:

```
npm run typecheck
npm run docs:check
npm run automation:check
npm run automation:artifacts:check
npm run ui:contract:check
npm run agent:parity:check
```

Plus **your own lane's test files only**, scoped — e.g.:

```
npx vitest run src/lib/automation/agent/agentLayerMask.test.ts src/lib/automation/agent/agentLayerMaskExecution.test.ts
```

**Do not run the full suite** (`npx vitest run` with no path) and **do not run Playwright**.
The orchestrator runs the full suite, the production build, and the bundle gate once at the
end of the round, on the integration branch. Your scoped run is there to catch the obvious;
the checkpoint is there to catch the cross-lane.

Write real tests. The standard this repo holds, learned the hard way in IMP18: **a unit test
of a function does not prove that function is reachable from the live path**, and **your own
manual check is not evidence**. If your lane adds a guard, add a test that proves the guard
fires *through the path a real run takes*, not by calling the guard directly.

## 6. Your final message

The orchestrator reads only your final message and your diff. Include:

1. **What you changed** — file by file, one line each.
2. **Gate results** — paste the actual output lines, including the parity gate's decision
   counts. Do not summarize them as "passed".
3. **Deltas you could not apply additively** to a shared registry, if any, spelled out
   precisely enough for the orchestrator to apply them by hand.
4. **Anything you deviated from** in the spec, and why. A spec default you overrode is fine
   if you say so; an undisclosed deviation is not.
5. **What you did not verify** — be explicit. "I did not run the full suite" is expected and
   correct. "I could not test the GPU path from Node" is useful. Silence is not.

If you cannot get your lane green, **say so plainly in your final message** with the failing
output. Do not leave the branch silently broken and do not describe unfinished work as done.
