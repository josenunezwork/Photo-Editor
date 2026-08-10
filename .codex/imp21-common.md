# IMP21 — common brief (read before your lane spec)

You are implementing **one lane** of the IMP21 round for GIMPshop Web. Your lane spec is a
sibling file, `.codex/imp21-<letter>-<slug>.md`. Read this file first, then your lane spec.

## 0. Read the binding contract first

1. **`AGENTS.md`** — the contract. It overrides your instincts.
2. **`CLAUDE.md`** — the working agreement.
3. **`PLAN.md`** — the **IMP18**, **IMP19**, and **IMP20** sections at the end. IMP20 is the
   round this one builds on and the source of every rule below.
4. **`GIMP_ALGORITHMS.md`** — if your lane touches image math (lane B does).
5. **`docs/AUTOMATION.md`** §"Bounded Local Agent Runs (V2 Surface)" — if your lane touches the
   agent harness (A, B, C, D, F all do).

## 1. Worktree rules (unchanged from IMP20, still binding)

Your working directory is `~/.gimpshop-worktrees/imp21-<letter>` on branch `imp21-<letter>`.

- **`node_modules` is a symlink.** Never run `npm install` / `npm ci`.
- **Never start a dev server.** Five other lanes are running concurrently.
- **Never run `npm run build`** unless your spec authorizes it.
- **Do not touch `main`.** No rebase, no force-push, no deleting `baseline-green-*` / `release-*` tags.
- **Commit in coherent chunks** with a message naming the lane, e.g.
  `feat(automation): agent layer authoring (IMP21 A)`.
- Other lanes are invisible to you. Do not edit files your spec does not assign you.

## 2. What IMP20 got wrong, and the two rules that come from it

IMP20 shipped six lanes. Every lane passed its own scoped tests and all six gates. The
end-of-round full suite plus a manual read still found **two real defects**, and both were the
same shape: **a lane wired N of N+1 spots in a hand-maintained parallel list.**

1. Lane C added Color Range's `combine`/`criterion`/`feather` to
   `AGENT_PROVIDER_PHOTO_ACTION_SCHEMA` instead of `AGENT_MANAGE_SELECTION_SCHEMA`. Result:
   `apply_photo_action` advertised three parameters its own parser rejects, **and Color Range's
   combine mode, criterion, and feather were unreachable through the provider surface.** The
   feature shipped half-wired.
2. Lane A wired `gimpshop.manage_layer_mask` through the parser, execution policy, provider
   catalog, capability catalog, and parity table — but missed `proposalSideEffectV1`. Result:
   mask proposals classified as `'none'`, so they **consumed no mutation budget and never
   triggered the post-mutation visual-review requirement.**

Therefore, binding on every lane:

- **RULE 1 — If you add or change a tool, you MUST run these two test files, scoped, before you
  finish, in addition to your own:**
  ```
  npx vitest run src/lib/automation/agent/agentRunProtocol.test.ts src/lib/automation/agent/agentProviderTurn.test.ts
  ```
  `agentRunProtocol.test.ts` now contains a **closed-surface guard** pinning the side effect of
  every `AGENT_TOOL_NAMES` entry. It will fail if you add a tool without declaring one. That is
  the guard working — add your row, do not delete or loosen the assertion.
  `agentProviderTurn.test.ts` pins each tool's exact provider schema and will catch a parameter
  landing on the wrong tool.

- **RULE 2 — When you add a tool or a tool parameter, walk the whole surface deliberately and
  say in your final message which spots you touched.** The spots are: the registry/parser,
  `AGENT_TOOL_NAMES`, `proposalSideEffectV1`, the args-parsing ternary in
  `parseAgentProposalV1`, `agentExecutionPolicy.ts`, `agentProviderTurn.ts` (the schema **and**
  the goal family — check you edited the right schema constant), `agentStepExplanation.ts`,
  `agentCapabilityCatalog.ts`, `agentCommandParityDecisions.ts` (tier **and** reachability),
  `procedure/agentProcedure.ts`, and the generated artifacts. Enumerate them. "I followed the
  recipe" is not an answer.

## 3. File ownership

Shared registries — **line-additive edits only**, one entry per line, in existing order. The
round's merge strategy is keep-both and it only works if you never reflow an existing line:

`agentRunProtocol.ts` · `agentCapabilityCatalog.ts` · `agentCommandParityDecisions.ts` ·
`agentOperationAllowlist.ts` · `agentExecutionPolicy.ts` · `agentProviderTurn.ts` ·
`agentStepExplanation.ts` · `procedure/agentProcedure.ts`

**If a change cannot be expressed additively, stop and say so in your final message** rather
than restructuring. The orchestrator applies it at merge.

**Lane E is restructuring exactly these files and merges LAST.** Every other lane writes against
today's structure and ignores E entirely. Do not try to anticipate E.

Never edit: `PLAN.md`, `CHANGELOG.md` (except one `[Unreleased]` bullet at the end of the
relevant subsection), any `.codex/*.md`, another lane's owned files, or `docs/adr/*` except a
**new** ADR your spec assigns you by number.

`src/ui/automation/AgentRunWorkspace.tsx` is 6,531 lines. If you must touch it, insert the
**smallest possible** mount point and put real UI in a new file under
`src/ui/automation/runWorkspace/`.

## 4. Authority discipline

- **The parity table never grants authority.** Writing `tier: 'agent-run'` records that
  something already is reachable; it makes nothing reachable. The widening happens in the
  execution policy and the tool surface, and the parity row must be a true statement about it.
- **Fail closed on every unproven precondition, before the side effect.** A rejection costs a
  turn; a wrong mutation costs the user's image.
- **Never infer authority from a string** — not an id's spelling, not a menu title.
- **No new provider surface, no provider credentials in browser/static code.**
- **No raw pixels to a provider, ever.** Per-pixel work runs locally in the browser; only its
  result becomes observable.
- **The provider never chooses a pixel target.** No coordinates, no regions, no colour values.
  Where a target is needed it comes from a human-established source by ordinal or by name from a
  closed set — the precedent is `load-saved-selection`'s "1-based ordinal, never a name or an
  id" and IMP20-C's foreground/background/last-picked reference.

## 5. Verification

Run all six gates from your worktree; all must be clean:

```
npm run typecheck
npm run docs:check
npm run automation:check
npm run automation:artifacts:check
npm run ui:contract:check
npm run agent:parity:check
```

Plus your own lane's test files, plus RULE 1's two files if you touched a tool.

**Do not run the full suite** (`npx vitest run` with no path), Playwright, or `npm run build`.
The orchestrator runs the full suite, build, and bundle gate once at the end of the round. The
owner has explicitly chosen this mode knowing IMP20's two defects survived it — which is exactly
why RULES 1 and 2 exist. Follow them.

Regenerate artifacts if you changed a contract:
`npm run automation:manifest && npm run automation:agent-kit`. Never hand-edit anything under
`automation-agent-kit/`.

Write real tests. Standing lessons: **a unit test of a function does not prove that function is
reachable from the live path**, and **your own manual check is not evidence**. If your lane adds
a guard, prove it fires through the path a real run takes. If you add a test meant to fence a
wire, delete the wire locally, confirm the test fails, restore it, and say so.

## 6. Your final message

1. **What you changed** — file by file, one line each.
2. **RULE 2's surface walk** — the explicit list of wiring spots you touched.
3. **Gate output** — pasted verbatim, including the parity gate's decision counts. Not "passed".
4. **Deltas you could not apply additively**, precise enough to apply by hand.
5. **Deviations from the spec** and why. An overridden default is fine if you say so.
6. **What you did not verify.** "I did not run the full suite" is expected. "I could not
   exercise the GPU path from Node" is useful. Silence is not.

If you cannot get your lane green, **say so plainly with the failing output.** Do not leave the
branch silently broken and do not describe unfinished work as done.
