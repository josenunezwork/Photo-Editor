# AX1 — The execution-policy dispatch seam

**Written 2026-08-27 by the planning session (Claude), for implementation by Codex.**

The AX program's diagnosis is that handing the agent a project is friction, and its Round 0 job is
to buy seams so Rounds 1–6 can run in parallel. Two files are the contention: the workspace
(AX0/AX2 own it) and `agentExecutionPolicy.ts`. This lane owns the second one. It is 1,694 lines,
and the part every future AX lane has to touch — `classifyAgentExecutionCall`, `:1336-1624` — is a
289-line hand-written `if (canonicalName === '…')` chain with one arm per tool. Two lanes that each
add a policy branch edit the same run of lines in the same function. That is a merge conflict by
construction, and the reason the north star lists this lane before any feature round.

The lever the north star points at is real but not what it looks like. `agentToolSurface.ts:51-67`
declares `AgentToolExecutionPolicyBranchV1`, a per-tool branch tag stamped onto all eighteen tools
at `:148-165`, and **nothing anywhere reads it**. It is a comment that costs bytes. Wiring it into
something with teeth is the point of this lane — but reading source shows the tag cannot be the
dispatch key, because it is lossy in exactly one place where the loss would change policy. §1 has
the evidence; §3 has the design that keeps the tag load-bearing without keying on it.

**This is a pure behaviour-preserving refactor. That is the whole point and the whole risk.** The
value of this lane is not the new shape; it is the *proof* that the new shape decides every call
identically to the old one. A refactor of an authority fence that is not proven byte-identical is
worse than no refactor: it is an unreviewed policy change wearing a cleanup's clothes. §7 is
therefore longer than §3, and the golden-fixture ordering rule in §3.5 is binding.

## Binding lane rules (these override anything below them)

1. **READ FIRST**, in order: `AGENTS.md` (guardrails, session hygiene, ADR-first rule),
   `docs/agents/spec-authoring.md`, `docs/agents/automation-contracts.md`, and
   `.codex/north-star-agent-experience.md` §2, §3, §7. Where this spec and `AGENTS.md` disagree,
   `AGENTS.md` wins and you stop and say so in your report.
2. **Do NOT edit `PLAN.md`.** The orchestrator writes every `PLAN.md` entry. Put the paragraph you
   would have written into your final report.
3. **Do not touch any file outside §4 File ownership.** If you believe one must change, stop and
   say so in the report rather than reaching for it.
4. **Spec-then-falsify.** Every `file:line` below was read against the working tree at `main` @
   `102fb644` on 2026-08-27 and is still a hypothesis. When one dies on contact, record it in *this
   file* as a dated blockquote — `> **DEVIATION (implementation, 2026-08-27): …**` — with the true
   `file:line` and what you built instead. Do not silently build the specced design anyway, and do
   not silently substitute your own.
5. **Never weaken a fail-closed test to make it pass.** Every `rejected` and `capability-gap`
   outcome in this file is a safety contract. If the refactor cannot reproduce one, **stop and
   escalate** — do not "fix" the policy. A disposition that changes is a red flag, not a diff.
6. **Never delete an `eslint-disable` comment.** `agentExecutionPolicy.ts` carries none today
   (`grep -n "eslint-disable" src/lib/automation/agent/agentExecutionPolicy.ts` is empty); if your
   change would need one, that is a signal the shape is wrong.
7. **No new provider tool declaration, under any circumstance.**
   `MAX_AGENT_PROVIDER_TOOL_DECLARATIONS_V1 = 20` at `agentProviderTurn.ts:502`; the fixed set is
   17 plus one conditional `propose_plan` = 18, so headroom is 2 and **Frontier M6 owns the raise**.
   This lane adds zero tools. If you conclude it needs one, stop and escalate.
8. **Measure the bundle; never raise a fence.** Report the three numbers from
   `npx vite-node scripts/check-bundle-budget.ts` before and after. Agent Run on-demand is
   280.40/300 kB gzip (**19.6 kB for the entire AX program**), install-precache 1117.30/1118 kB
   (0.34 kB), boot 521.09/522 kB (0.92 kB); constants at `scripts/check-bundle-budget.ts:186-197`.
   Raising a fence is the named anti-pattern in `AGENTS.md`.

---

## 1. Evidence

### 1.1 The finding confirmed: `executionPolicyBranch` is dead data

```
$ grep -rn "executionPolicyBranch" src/ scripts/ tests/ docs/ .codex/
src/lib/automation/agent/agentToolSurface.ts:136:  readonly executionPolicyBranch: AgentToolExecutionPolicyBranchV1;
src/lib/automation/agent/agentToolSurface.ts:148-165  (the eighteen literal values)
.codex/north-star-agent-experience.md:178              (this lane's row)
```

Nineteen hits, all of them the declaration or its literals. **No consumer exists.** The type is
declared at `agentToolSurface.ts:50-67` under its own header:

```ts
/** Stable labels identify the pre-existing branch, never grant authority. */
export type AgentToolExecutionPolicyBranchV1 =
  | 'get-status'
  | 'inspect-image-or-rect'
  | 'apply-or-validate-recipe'
  …
```

The field is required on `AgentToolSurfaceEntryV1` (`:136`) inside a Record whose own doc comment
(`:143-146`) says "Exhaustive by construction: removing any tool's side effect, parser, copy,
class, or policy identity is a TypeScript error." That claim is true of the *presence* of the tag
and false of its *correctness*: nothing checks that the tag names the branch that actually runs.
`agentToolSurface.test.ts:7-16` asserts `stepCopy`, `stepCapabilityClass`, and `sideEffect` against
their downstream consumers, and asserts nothing about `executionPolicyBranch` — because there is no
downstream consumer to assert against.

**The file's only `switch` is `:502`, and it is unrelated to dispatch.** It sits inside
`goalAllowsBroadCorrectionAction` (`:490-516`) and switches on a photo-action id
(`'denoise' | 'dehaze' | 'adaptive-equalize' | …`) to pick which goal-text regex triple must match.
The north star's parenthetical is correct.

### 1.2 The if-chain, exactly

`classifyAgentExecutionCall` is `:1336-1624`. It has three parts.

**Prologue, `:1337-1349`** — order-sensitive, and none of it is per-tool:

```ts
const parsed = automationToolCallFromUnknown(value);
if (!parsed.toolCall) return result('rejected', 'malformed_call', null);
// ADR 0009: narration lives only on the response envelope. …
if (Object.prototype.hasOwnProperty.call(parsed.toolCall.arguments, 'intent')
  || Object.prototype.hasOwnProperty.call(parsed.toolCall.arguments, 'expectation')) {
  return result('rejected', 'narration_not_authority', null);
}
const canonicalName = automationCanonicalToolName(parsed.toolCall.name);
if (canonicalName === 'gimpshop.complete' || parsed.toolCall.name === 'gimpshop_complete') {
  return result('completion', 'completion', { ...parsed.toolCall, name: 'gimpshop.complete' });
}
```

**Sixteen `if (canonicalName === …)` arms**, each opening `const call = { ...parsed.toolCall, name: canonicalName };`:

| arm | lines | tool(s) |
| --- | --- | --- |
| `set_layer_properties` | 1350-1363 | 1 |
| `inspect_image \|\| inspect_rect` | 1364-1374 | 2 |
| `manage_effect` | 1375-1403 | 1 |
| `manage_selection` | 1404-1423 | 1 |
| `manage_layer_stack` | 1424-1441 | 1 |
| `manage_layer_mask` | 1442-1461 | 1 |
| `request_export` | 1462-1469 | 1 |
| `add_adjustment` | 1470-1494 | 1 |
| `transform_raster_layer` | 1495-1509 | 1 |
| `transform_layer` | 1510-1525 | 1 |
| `revert_last_agent_change` | 1526-1537 | 1 |
| `resize_canvas` | 1538-1551 | 1 |
| `apply_portable_look` | 1552-1564 | 1 |
| `add_text_layer` | 1565-1578 | 1 |
| `validate_recipe` | 1582-1588 | 1 |
| `apply_recipe` | 1589-1605 | 1 |

Every arm is a distinct `===` against a distinct literal, so **the arms are mutually exclusive and
their relative order is semantically irrelevant.** The comment at `:1579-1581` ("Handle them before
the generic tool-call converter") constrains only arms-vs-epilogue, not arm-vs-arm. That is what
makes a name-keyed Record a faithful substitution.

**Epilogue, `:1606-1623`** — and it is *not* a dead-letter branch:

```ts
const converted = automationToolCallToAgentCommand(parsed.toolCall);
if (!converted.result) {
  const authority = hasProviderAuthority(parsed.toolCall.arguments);
  return result('rejected', authority ? 'provider_authority_forbidden' : 'unsupported_tool', null);
}
const call = converted.result.toolCall;
const args = call.arguments;
if (hasProviderAuthority(args)) return result('rejected', 'provider_authority_forbidden', call);
const name = automationCanonicalToolName(call.name);
if (name === 'gimpshop.get_status') {
  return result('read-only-auto-executable', 'allowed_read', call);
}
if (containsRegionalTerm(name) || containsRegionalTerm(args)) {
  return result('local-region-review-required', 'local_region_review_required', call);
}
return result('capability-gap', 'capability_gap', call);
```

### 1.3 `gimpshop.get_status` is the branch that is *not* in the chain

This is the single most important behaviour fact in this spec. `'gimpshop.get_status'` is member 1
of `AGENT_TOOL_NAMES` (`agentToolNames.ts:18`) and carries `executionPolicyBranch: 'get-status'`
(`agentToolSurface.ts:148`) — but there is no `if (canonicalName === 'gimpshop.get_status')` arm.
It falls through to `:1606`, is put through `automationToolCallToAgentCommand`
(`recipe/toolCalls.ts:393-434`: `resolveContinuationToolCall` → `providerToolCallSafetyErrors` →
`agentCommandFromToolCall` → `validateAutomationCommandText`), is subjected to
`hasProviderAuthority` at `:1614`, and only then answers `allowed_read` at `:1617-1619` — with
`normalizedCall` set to **the converted call**, not `{ ...parsed.toolCall, name: canonicalName }`.

Consequently a naive `DISPATCH['get-status']` entry that returns `allowed_read` directly would:
(a) skip `providerToolCallSafetyErrors`, (b) skip `hasProviderAuthority`, and (c) return a
different `normalizedCall` object. `agentExecutionPolicy.test.ts:47-50` pins only the happy path:

```ts
expect(classifyAgentExecutionCall({ name: 'gimpshop.get_status', arguments: {} }, options()).disposition).toBe('read-only-auto-executable');
expect(classifyAgentExecutionCall({ name: 'gimpshop_list_editor_commands', arguments: {} }, options()).code).toBe('capability_gap');
```

so **today nothing goes red if you move `get_status` in front of the converter.** §7's M3 exists
for exactly this, and §3.5's golden must include a `get_status`-with-`allowUi` row.

### 1.4 The branch tag is lossy, and one collision is semantically wrong

Eighteen tools, sixteen tags. Two tags cover two tools each:

- **`'inspect-image-or-rect'`** covers `inspect_image` and `inspect_rect`, and the single arm
  `:1364-1374` re-branches internally on `canonicalName` at `:1369` to choose
  `parseAgentRectInspectionRequestV2` vs `parseAgentImageInspectionRequestV1`. Lossy but harmless:
  the surrounding guards are identical.
- **`'apply-or-validate-recipe'`** covers `validate_recipe` and `apply_recipe`, whose arms are
  **materially different policy**. `validate_recipe` (`:1582-1588`) has *no*
  `hasProviderAuthority` check, *no* `visualTreatmentRequiresLocalRegionReview`, *no*
  `checkDocumentFence`, *no* `recipeDisposition`, *no* whole-image scope proof, and *no* goal
  proof. `apply_recipe` (`:1589-1605`) has all six. Collapsing them onto one tag-keyed handler
  would either grant `apply_recipe` authority to `validate_recipe`'s inputs or impose
  `apply_recipe`'s six fences on a read.

**Therefore the dispatch key must be the canonical tool name, not the branch tag.** The tag stays
what its own header says it is — a label — and this lane's contribution is to give that label a
*consumer that fails* when it drifts (§3.4).

### 1.5 Three of eighteen names are aliased; fifteen are raw provider text

`automationCanonicalToolName` (`recipe/llmToolManifest.ts:213-223`) resolves a name only against
`AUTOMATION_LLM_TOOL_MANIFEST.tools`, first by exact name and then by `automationApiSafeToolName`;
otherwise it returns the input unchanged. The manifest contains exactly three Agent Run tool names:
`gimpshop.get_status`, `gimpshop.validate_recipe`, `gimpshop.apply_recipe`
(`llmToolManifest.ts:45,131,141`). For the other fifteen, **`canonicalName` is the raw string the
provider sent.**

That is safe against a chain of `===` comparisons and **not** safe against a Record index. `Object.freeze({ … })` on an object literal (`agentToolSurface.ts:147`) keeps `Object.prototype`, so
`DISPATCH['constructor']` and `DISPATCH['toString']` are truthy functions. A provider that names a
call `"toString"` would take an inherited value down the dispatch path. The repo already knows
this: `agentProviderTurn.ts:728-729`

```ts
const entry = Object.prototype.hasOwnProperty.call(AGENT_TOOL_SURFACE_V1, toolName)
  ? AGENT_TOOL_SURFACE_V1[toolName as AgentToolNameV1]
  : null;
```

That guard is mandatory here, and §7's M4 proves it.

### 1.6 What must not move: the code union and `MESSAGES`

`AgentExecutionPolicyCode` is `:69-121` — **52 members**, not ~50. `MESSAGES:
Record<AgentExecutionPolicyCode, string>` is `:174-227` — 52 entries, not `:174-291` as the lane
brief states. Both are consumed by `result()` at `:229-231`, which every helper and every branch
calls.

> The brief's `:69-122` / `:174-291` line spans are wrong; the true spans are `:69-121` and
> `:174-227`. Recorded here so the implementation does not chase phantom lines.

Three verified reasons to leave them exactly where they are:

1. **A documented chunking decision already depends on the split as it stands.**
   `agentPolicyFeedback.ts:1-22` header, verbatim in part: it "imports the policy-code union as a
   type only, and keeps the teaching copy in a separate module, so the precached wire-protocol
   chunk carries neither the execution-policy runtime graph nor the copy strings." Its
   `AGENT_POLICY_FEEDBACK_HINTS_V1` (`:48`) is an exhaustive `Record<AgentExecutionPolicyCode, …>`.
2. **Both current importers are type-only and therefore erased**: `agentRunProtocol.ts:44` and
   `agentPolicyFeedback.ts:24` both `import type { AgentExecutionPolicyCode }`. Moving the union
   buys nothing at runtime and edits two files this lane does not own.
3. **Splitting relocates bytes and can add chunks.** `vite.config.ts:403-412` records the measured
   IMP55 result: splitting `recipes.ts` into named modules made Rollup emit five extra
   install-precached chunks for the same code, and the names had to be pinned back into one unit.
   With 0.34 kB of install headroom, a speculative module split is the wrong risk to take.

**Report on this explicitly (§9), but do not move them.**

### 1.7 What already pins behaviour

- `agentExecutionPolicy.test.ts` — 1,113 lines, 54 `it()` blocks, all under one
  `describe('agent execution policy')`. It covers every tool family, but as *scenario* tests, not
  as a per-tool parity matrix: e.g. `:47` (status), `:52` (inspection), `:122` (masks), `:1063`
  (removed generic editor commands), `:1069` (authority/unknown/malformed), `:1075` (completion),
  `:1079` (narration keys).
- `agentExecutionPolicy.savedSelection.test.ts` — 129 lines.
- `agentCapabilityCatalog.test.ts:100-110` — asserts the advertised effect and portable-look
  examples stay executable under the policy.
- `agentLocalPlannerLexicon.test.ts`, `agentLocalPlanner.test.ts`, `agentExportRequest.test.ts`,
  `benchmarkTaskBinding.test.ts`, `tests/e2e/agent-run.browser.spec.ts` all call
  `classifyAgentExecutionCall` indirectly or directly.
- **No source-text scanner reads `agentExecutionPolicy.ts` as text.** Unlike the workspace's eight
  scanners (north star §3.4), a `readFileSync` search over the agent test files and `scripts/`
  returns nothing for this module. Refactoring it does not silently weaken a scanner.
- `eslint.config.js` (159 lines) declares no `max-lines`, `max-statements`, or `complexity` rule,
  so neither the current 1,694 lines nor any new module is lint-relevant.

---

## 2. Authority

**No ADR. This lane mints none, and takes no number from the north star §4 schedule — 0058 through
0065 all remain unclaimed after it.**

The argument, and it is conditional on the proof in §7 actually landing:

- `AGENTS.md:352-354` requires an ADR for **new agent authority** — "export, network, filesystem,
  spatial, cross-document, or any consent-model change." A refactor whose acceptance criterion is
  that every disposition, code, message, `normalizedCall` and `photoAction` is unchanged moves
  authority in neither direction, by definition.
- ADR 0014 (`docs/adr/0014-tighten-only-agent-policy.md`) is the governing charter: movement
  *toward* execution is an authority change. The golden fixture in §3.5 is the direct evidence that
  nothing moved toward execution — it is the artifact ADR 0014 would want, produced without an ADR
  because there is nothing to decide.
- No tool is added, so `agentProviderTurn.ts:502`'s cap is untouched. No wire field changes:
  `AGENT_POLICY_FEEDBACK_HINTS_V1` keys off the same 52-member union, unchanged. No consent
  surface, no UI, no `PLAN.md`.

**The escalation trigger is explicit.** If any golden row cannot be reproduced by the new shape,
the lane has found a latent policy question, not a refactor detail. **Stop, restore, and report the
exact row.** Do not amend the golden, do not amend the test, and do not open an ADR on your own
initiative — the north star's ADR numbers are pre-assigned to specific lanes and taking one
unilaterally double-books it.

---

## 3. The decision

### 3.1 Shape (*suggested*, and the type-level parts are load-bearing)

Inside `agentExecutionPolicy.ts`, immediately above `classifyAgentExecutionCall`, add:

```ts
type AgentPolicyBranchFnV1 = (
  tool: AgentToolNameV1,
  call: AutomationToolCall,
  options: AgentExecutionPolicyOptions,
) => AgentExecutionPolicyResult;

interface AgentPolicyDispatchEntryV1 {
  /** Mirrors this tool's `agentToolSurface` label. Names a branch; grants nothing. */
  readonly branch: AgentToolExecutionPolicyBranchV1;
  /**
   * `null` means: this tool has no pre-converter branch and is decided by the
   * converter epilogue. Exactly one tool is `null` — see §3.3.
   */
  readonly classify: AgentPolicyBranchFnV1 | null;
}

/**
 * Exported for `agentExecutionPolicy.dispatchParity.test.ts` only. Nothing on
 * an execution path may index this table other than `classifyAgentExecutionCall`.
 */
export const AGENT_EXECUTION_POLICY_DISPATCH_V1:
  Readonly<Record<AgentToolNameV1, AgentPolicyDispatchEntryV1>> = Object.freeze({
  'gimpshop.get_status': { branch: 'get-status', classify: null },
  'gimpshop.inspect_image': { branch: 'inspect-image-or-rect', classify: classifyInspectImageCall },
  'gimpshop.inspect_rect': { branch: 'inspect-image-or-rect', classify: classifyInspectRectCall },
  // …sixteen more, one per member of AGENT_TOOL_NAMES
});
```

`AgentToolExecutionPolicyBranchV1` is imported **`import type`** from `./agentToolSurface`, so no
new runtime graph edge is created. The `Readonly<Record<AgentToolNameV1, …>>` annotation is what
makes a missing tool a `tsc` error (M2).

`classifyAgentExecutionCall` keeps its prologue and epilogue verbatim and replaces the sixteen arms
with:

```ts
const entry = Object.prototype.hasOwnProperty.call(AGENT_EXECUTION_POLICY_DISPATCH_V1, canonicalName)
  ? AGENT_EXECUTION_POLICY_DISPATCH_V1[canonicalName as AgentToolNameV1]
  : null;
if (entry?.classify) {
  return entry.classify(canonicalName as AgentToolNameV1, { ...parsed.toolCall, name: canonicalName }, options);
}
```

Note `entry?.classify`, not `entry` — a truthiness test on the entry alone would call `null` for
`get_status`. Note also that `call` is constructed **inside** the guard, so the epilogue can never
be handed a normalized call it does not build itself (`:1609` must keep returning
`normalizedCall: null`).

> **DEVIATION (implementation, 2026-08-27): the suggested `entry?.classify` guard makes §7's M4 an
> equivalent mutant.** Under M4's bare index, `AGENT_EXECUTION_POLICY_DISPATCH_V1['toString']`
> resolves to the inherited `Object.prototype.toString` function, whose `.classify` is `undefined` —
> falsy — so `entry?.classify` falls through to the epilogue and returns the same result as the
> guarded code. No test can go red, and M4's "a green is a stop" fires with no fix available inside
> the suggested shape. Implemented `if (entry !== null && entry.classify !== null)` instead
> (`agentExecutionPolicy.ts:1670`): for every input with the own-property guard present it decides
> identically (own keys carry `classify: fn | null`; non-own names yield `null`), but under the M4
> mutation the inherited value's `undefined` classify now passes `!== null` and the call throws the
> predicted `TypeError`, turning the `constructor`/`toString` golden rows red. Confirmed in the M4
> audit: prototype rows fail with "entry.classify is not a function" and the other epilogue-bound
> rows with "Cannot read properties of undefined (reading 'classify')".

### 3.2 The eighteen handlers

Each arm becomes a module-scope `function classify<Tool>Call(tool, call, options)` whose body is
the arm's body with two edits and no others: the `const call = …` line is deleted (it is now a
parameter), and every literal `canonicalName` argument to `approvedPlanStepMatches` becomes `tool`.
`approvedPlanStepMatches` (`:350-362`) takes `tool: AgentToolNameV1`, so passing the parameter is
type-checked and removes fourteen copy-paste literals.

The one arm that becomes two handlers is `inspect_image || inspect_rect`: because the Record is
keyed by name, each tool gets its own handler with its own parser, dissolving the internal ternary
at `:1369-1373`. This is equivalent — `hasProviderAuthority` runs first in both, and the two
parsers were already selected by the same predicate — but it is a *change of shape*, so the golden
must carry rows for both tools, malformed and well-formed, with and without `allowUi`.

**Do all eighteen or none.** A half-converted chain is strictly worse than either end state: it
keeps the merge-conflict surface and adds a second place to look.

### 3.3 `get_status` stays behind the converter — deliberately

`classify: null` is a decision, not an omission, and its doc comment must say so, citing
`:1606-1619`. Moving it in front of the converter drops two safety passes and changes
`normalizedCall` (§1.3). If a later AX lane wants `get_status` dispatched early, that is a policy
change with its own evidence, not a tidy-up.

### 3.4 Giving the dead tag a consumer

A new test file asserts, for every member of `AGENT_TOOL_NAMES`:

```ts
expect(AGENT_EXECUTION_POLICY_DISPATCH_V1[tool].branch)
  .toBe(AGENT_TOOL_SURFACE_V1[tool].executionPolicyBranch);
```

plus: exactly one tool has `classify === null`, and it is `'gimpshop.get_status'`; and the two
many-to-one tags map to exactly the pairs named in §1.4. After this lane, editing
`executionPolicyBranch` in `agentToolSurface.ts` without editing the dispatch turns a named test
red (M6). That is the whole "wire the tag in" deliverable, and it costs zero runtime bytes.

*Alternative considered and not chosen:* deriving an exported `Record<AgentToolNameV1,
AgentToolExecutionPolicyBranchV1>` at module scope with `Object.fromEntries(AGENT_TOOL_NAMES.map(…))`
(the `agentStepExplanation.ts:234` pattern) so the derivation itself is the proof. It is marginally
tidier and it constructs an array and an object at module init inside the 19.6 kB-runway chunk.
Exporting the frozen table costs nothing. If you prefer the derived map, measure and say so.

### 3.5 The proof: a golden parity fixture, generated *before* the refactor

You cannot compare old against new once the old is deleted, and a golden generated from the code it
tests is circular. So the commit order is part of the design and is checkable afterwards:

**Commit 1 (no production change).** Add `agentExecutionPolicy.dispatchParity.test.ts` holding the
*scenario* table — the inputs — and `agentExecutionPolicy.dispatchParity.golden.ts` holding the
frozen expected outputs, generated by running the scenarios through the **unmodified**
`classifyAgentExecutionCall`. The test must be green on this commit, against the old if-chain.
Generate the golden with a `vite-node` script. **Paste its full source verbatim into your final
report** so the golden's provenance is reproducible by the orchestrator — an uncommitted generator
whose output is a 120-row literal is otherwise unauditable. Keep the script outside the repo
(your scratchpad) so it does not land in the diff, and do not use a Vitest snapshot — the north star names "a blind snapshot
update" as a failure mode, and a committed literal cannot be regenerated by reflex.

**Commit 2.** The refactor. `dispatchParity.golden.ts` must not appear in its diff.

Each golden row records `{ id, code, disposition, message, normalizedCall, photoAction }`.
`message` is included on purpose: it catches a `MESSAGES` mis-key that a code-only comparison would
miss.

Scenario coverage, minimum — for **each** of the eighteen tools:

1. the documented allowed path (well-formed args, goal that proves it, fence satisfied);
2. `{ allowUi: true }` added to otherwise-allowed args;
3. an unknown extra argument key (malformed);
4. a region-removal goal (`'Remove the background logo.'`) with otherwise-allowed args;
5. `basedOnStatus: null` (fence unsatisfied);
6. a state that makes the target unavailable (locked active layer, or no selection).

Plus envelope rows that are not per-tool: `gimpshop.complete`; `gimpshop_complete`; the api-safe
aliases `gimpshop_get_status`, `gimpshop_validate_recipe`, `gimpshop_apply_recipe`; an
`intent`/`expectation` narration key on an otherwise-valid call; `gimpshop_list_editor_commands`;
an unknown tool with a regional term in its name and in its args; a non-object `value`; and — from
§1.5 — `{ name: 'constructor', arguments: {} }` and `{ name: 'toString', arguments: {} }`.

Roughly 108 + ~12 rows. Where a scenario is impossible for a tool (e.g. `request_export` has no
goal proof), record the row anyway with whatever the old code returns; the point is coverage of the
*dispatch*, not of the grammar.

`manage_selection` (`:1414`) and `manage_layer_stack` (`:1432-1433`) read
`useEditorStore.getState()`. The scenario table must set that state deterministically before
generating and before asserting, exactly as the existing suites do.

> **DEVIATION (implementation, 2026-08-27): the generator could not run from the scratchpad.**
> vite-node resolves the project's `@/` aliases only for modules inside the project root, and the
> dev server's `server.fs` allow-list refuses `/@fs/` loads from outside it — running the generator
> from the scratchpad failed with `ERR_LOAD_URL`. The generator was authored in the scratchpad,
> copied to an untracked worktree-root path (`.ax1-golden-generator.ts`) to run, and deleted before
> any commit; it appears in no diff, and its full source is pasted in the lane report as §3.5
> requires. Additionally, because the generator cannot import the scenario table from the test file
> (importing a `.test.ts` executes `describe()` outside a runner), the table exists as two
> byte-identical copies — one in the generator, one in the test — and the emitted golden carries
> `DISPATCH_PARITY_SCENARIO_DIGEST_V1`, a sha256 of the table's JSON that the suite recomputes from
> its own copy, so the two copies cannot drift silently.

### 3.6 Deliberately NOT done

- **`AgentExecutionPolicyCode` and `MESSAGES` do not move** (§1.6). Report the recommendation; do
  not act on it.
- **The ~46 `goalExplicitly*` / `normalized*` / `locallyBinds*` helpers (`:385-1333`) do not move.**
  They are the other two-thirds of the file and the obvious next cleanup. They are also where every
  future AX grammar edit lands, so extracting them in the same commit as the dispatch would make
  the parity diff unreadable and would collide with any lane touching a grammar. Separate lane,
  separate proof.
- **No new production module.** The dispatch table and its handlers stay inside
  `agentExecutionPolicy.ts`. The file gets shorter (the `const call = …` lines and the `if (…)`
  wrappers go), not longer, and the module graph is unchanged, so the bundle result should be a
  small net win rather than a relocation. If you believe a new module is warranted, measure it
  against §1.6's third reason and report both numbers.
- **The prologue and epilogue stay as code**, not as table entries. `gimpshop.complete` is not a
  member of `AGENT_TOOL_NAMES` and has no surface entry; forcing it into the Record would require
  widening the key type, which is exactly the kind of quiet widening this lane must not do.

---

## 4. Scope — file ownership

An implementer lane may create or edit **only** these paths. Everything else in the repository —
including `PLAN.md`, `AGENTS.md`, `docs/adr/*`, `agentPolicyFeedback.ts`, `agentRunProtocol.ts`,
`agentToolNames.ts`, `agentProviderTurn.ts`, `vite.config.ts`, `scripts/check-bundle-budget.ts`,
`AgentRunWorkspace.tsx` and every `runWorkspace/` region — is out of bounds:

- `src/lib/automation/agent/agentExecutionPolicy.ts`
- `src/lib/automation/agent/agentExecutionPolicy.test.ts`
- `src/lib/automation/agent/agentExecutionPolicy.dispatchParity.test.ts` *(new)*
- `src/lib/automation/agent/agentExecutionPolicy.dispatchParity.golden.ts` *(new)*
- `src/lib/automation/agent/agentToolSurface.ts`
- `src/lib/automation/agent/agentToolSurface.test.ts`
- `.codex/ax1-policy-dispatch-seam.md` *(deviation blockquotes only)*

## 5. Out of scope — with reasons

1. **Any change to a policy outcome.** The lane's success condition is that none changed. A found
   bug is a report line, not a fix (rule 5).
2. **Moving `AgentExecutionPolicyCode` / `MESSAGES`** — §1.6: a documented chunk split
   (`agentPolicyFeedback.ts:1-22`) depends on the current arrangement, both importers are
   type-only, and IMP55's measured lesson (`vite.config.ts:403-412`) is that source splits relocate
   bytes and can add chunks.
3. **Extracting the goal-grammar helpers** — §3.6. It is the largest remaining win in this file and
   it belongs to a lane whose proof obligation is grammar acceptance, not dispatch parity.
4. **Any new provider tool declaration** — north star §3.2; headroom is 2 and Frontier M6 owns the
   raise. Adding one is a five-file transaction against a budget two concurrent lanes cannot see
   each other spending.
5. **`CHANGELOG.md`.** `CHANGELOG.md:12-14` states the rule: "Internal refactors, tests, and
   docs-only changes don't need one." A refactor that changes no user-visible behaviour is exactly
   that. Adding an entry would misdescribe the change as behavioural.
6. **`docs/generated/*` and `automation-agent-kit/*`.** Regenerated, never hand-edited
   (`AGENTS.md:355-356`). Nothing here changes the manifest, so they should not move at all; if
   `npm run automation:artifacts:check` disagrees, stop and report — that would mean the refactor
   changed something it must not have.
7. **`AgentRunWorkspace.tsx` and the three regions.** North star §3.3: they are one contention unit
   owned by AX0/AX2, and `AgentRunWorkspace.regions.test.ts:41-68` pins a `REGION_MEMBERSHIP`
   matrix of literal JSX markers. **Do not quote any of those nineteen marker strings anywhere,
   including in a comment** — a mere mention in a new module turns that suite red.
8. **`agentToolSurface.ts`'s `argsParser` and `providerSchema` fields.** They have live consumers
   (`agentRunProtocol.ts:904`, `agentProviderTurn.ts:292-333`) and are not this lane's subject.
9. **Agent parity decisions** (`agentCommandParityDecisions.ts`). `docs/agents/spec-authoring.md:56-58`
   requires a parity tier only for a spec that *adds, removes, or re-keys an editor command*. This
   lane does none of the three, and `npm run agent:parity:check` must pass unchanged.
10. **Performance claims.** Nobody has measured the if-chain's cost and nothing here is motivated by
    speed. Do not report one.

## 6. Acceptance criteria

1. `executionPolicyBranch` has a consumer. *Check:* `grep -rn "executionPolicyBranch" src/` returns
   hits in `agentToolSurface.ts` **and** in `agentExecutionPolicy.dispatchParity.test.ts`.
2. The if-chain is gone. *Check:* `grep -c "canonicalName === 'gimpshop\." src/lib/automation/agent/agentExecutionPolicy.ts`
   returns **1** — the `gimpshop.complete` prologue check at `:1347` — and no other value.
3. The dispatch table is exhaustive by type, not by test. *Check:* deleting one key fails
   `npm run typecheck`; see §7 M2, whose output the report quotes.
4. Exactly eighteen entries, keyed by `AGENT_TOOL_NAMES`. *Check:* the dispatchParity test iterates
   `AGENT_TOOL_NAMES` and asserts `Object.keys(AGENT_EXECUTION_POLICY_DISPATCH_V1).sort()` equals
   `[...AGENT_TOOL_NAMES].sort()`, the shape `agentToolSurface.test.ts:8` already uses.
5. Every tag matches the surface, and the `get_status` exception is named. *Check:* the two
   assertions in §3.4 exist and are quoted in the report.
6. The Record lookup is prototype-safe. *Check:* `grep -n "hasOwnProperty.call(AGENT_EXECUTION_POLICY_DISPATCH_V1"
   src/lib/automation/agent/agentExecutionPolicy.ts` returns exactly one hit, and the golden carries
   the `constructor` and `toString` rows.
7. The golden predates the refactor. *Check:*
   `git log --oneline --follow -- src/lib/automation/agent/agentExecutionPolicy.dispatchParity.golden.ts`
   shows its introducing commit, and `git show --stat <refactor-sha>` does **not** list that file.
8. `agentExecutionPolicy.ts` is shorter than 1,694 lines. *Check:* `wc -l` before and after, both
   numbers in the report. (This is a sanity signal, not a target — do not golf it.)

   > **DEVIATION (implementation, 2026-08-27): the file grew — 1,694 → 1,761 lines (+67).** The
   > §3.6 prediction that only the `const call = …` lines and `if` wrappers go was half right: the
   > 16 `const call` lines and the inspect ternary go, but every arm still needs a function
   > signature and closing brace (matching the wrapper it replaced), and the additions — the
   > `AgentPolicyBranchFnV1` alias, the documented `AgentPolicyDispatchEntryV1` interface, the
   > 18-entry frozen table, blank lines between eighteen module-scope functions, and the
   > prototype-safety comment on the guard — cost about 100 lines against about 35 saved. Not
   > golfed, per this criterion's own instruction; the merge-conflict surface (one Record literal
   > line per tool) is the deliverable, not the line count.
9. Nothing outside §4 changed. *Check:* `git diff --name-only main...HEAD` is a subset of the §4
   list.
10. Every §7 mutation was performed, produced the named red, and was restored byte-identically.
    *Check:* the report quotes the failing assertion text for each, and `git diff --exit-code` after
    each restore.
11. The full battery is green and the warning ceiling did not grow. *Check, in order:*
    `npm run lint` (0 errors; **33 warnings is the ceiling and must not grow**) ·
    `npm run typecheck` · `npm run build` · `npx vitest run --no-file-parallelism` ·
    `npx vite-node scripts/check-bundle-budget.ts` (no npm alias exists; it must follow the build) ·
    `npm run docs:check` · `npm run automation:check` · `npm run automation:artifacts:check` ·
    `npm run agent:parity:check` · `npm run ui:contract:check` · `npm run test:e2e:agent-run`.
    Baseline to compare against: **871 test files / ~11,158 tests / 1 skip**; the new file adds to
    that count and nothing else may change. **Never run `test:e2e:agent-run:live` — it is billed.**
12. Bundle numbers reported. *Check:* the report quotes Agent Run on-demand, install-precache and
    boot gzip figures before and after, against 300 / 1118 / 522 kB.

## 7. Verification — the mutation script

A refactor's tests are worthless unless they have been red. Perform each mutation on the finished
tree, record the exact failing output, then **restore byte-identically** and confirm with
`git diff --exit-code` before starting the next one.

- **M1 — mis-keyed handler.** In `AGENT_EXECUTION_POLICY_DISPATCH_V1`, swap the `classify` values
  of `'gimpshop.add_adjustment'` and `'gimpshop.manage_effect'`.
  **Expected red:** the dispatchParity test, on every `add_adjustment` and `manage_effect` row
  (codes flip between `allowed_adjustment`/`allowed_effect` and their `*_goal_unproven` siblings).
  If fewer than four rows fail, the golden is too thin — widen it before proceeding.
- **M2 — exhaustiveness.** Delete the `'gimpshop.manage_layer_mask'` key from the table.
  **Expected red:** `npm run typecheck` — `Property 'gimpshop.manage_layer_mask' is missing in type
  … but required in type 'Record<AgentToolNameV1, AgentPolicyDispatchEntryV1>'`. This must fail at
  the compiler, not only at the test; if the only red is the test, the annotation is wrong (a bare
  `as const` object would do that).
- **M3 — the `get_status` exception.** Replace `{ branch: 'get-status', classify: null }` with a
  handler returning `result('read-only-auto-executable', 'allowed_read', call)`.
  **Expected red:** the golden row for `{ name: 'gimpshop.get_status', arguments: { allowUi: true } }`,
  which must stay `provider_authority_forbidden` and would become `allowed_read`; and the
  `normalizedCall` comparison on the plain `get_status` row, whose object comes from the converter.
  *If neither goes red, the golden does not cover §1.3 and criterion 5 is unproven — say so; do not
  paper over it.*
- **M4 — prototype pollution.** Replace the `hasOwnProperty` guard with a bare
  `AGENT_EXECUTION_POLICY_DISPATCH_V1[canonicalName as AgentToolNameV1]`.
  **Expected red — exactly one of these two, and nothing else is acceptable:** the golden rows for
  `{ name: 'constructor' }` / `{ name: 'toString' }` fail either (a) by throwing a `TypeError`, or
  (b) by returning a policy code different from the golden's. **Determine which before you mutate**
  by reading what the inherited property resolves to, state your prediction in the report, and then
  confirm it. **A green here is a stop, not a note** — it means the prototype rows are absent from
  the golden and the guard is unproven; add the rows and re-run before continuing.
- **M5 — the tag-keyed collapse (this proves the §1.4 finding).** Point
  `'gimpshop.validate_recipe'` at `apply_recipe`'s handler, i.e. build the naive
  `'apply-or-validate-recipe'` dispatch the lane brief hypothesised.
  **Expected red:** the `validate_recipe` golden rows — at minimum the `allowUi` row (currently
  `recipe_invalid`, would become `provider_authority_forbidden`) and the `basedOnStatus: null` row
  (currently `allowed_read`, would become `visual_check_required` via `checkDocumentFence`).
- **M6 — tag drift.** In `agentToolSurface.ts:163`, change `'gimpshop.manage_layer_mask'`'s
  `executionPolicyBranch` from `'manage-layer-mask'` to `'manage-layer-stack'`.
  **Expected red:** the §3.4 tag-parity assertion, and *only* that — no golden row may move, which
  is the point: the tag is documentation with a guard, not authority.
- **M7 — prologue order.** Move the `intent`/`expectation` narration check (`:1342-1345`) to after
  the dispatch guard.
  **Expected red:** the narration golden rows — e.g. `gimpshop.inspect_image` with
  `{ intent: '…', metrics: ['noise'], scope: 'document' }` must stay `narration_not_authority` and
  would become `malformed_call`. This proves the prologue is pinned, not merely preserved by
  accident.

**What this proof does NOT establish — restate each as a non-claim in the report:**

- It proves parity **over the enumerated scenarios only**. It is not a proof over all inputs, and
  it is certainly not a proof over all goal text. The `goalExplicitly*` helpers are unchanged by
  construction rather than by test; that is a *reading* claim, and the report must say so.
- It says nothing about whether any current policy outcome is *correct*. Bug-for-bug parity is the
  goal; a preserved bug stays preserved and unreported unless you spotted it.
- It does not prove parallel-safety. It removes the shared 289-line function as a textual conflict
  surface; two lanes that each add a key to the same Record literal still touch the same file, and
  the merge is merely line-local instead of hunk-overlapping. Claim that, not more.
- It says nothing about runtime cost. No benchmark was run and none is in scope.
- The state-dependent branches (`manage_selection` `:1414`, `manage_layer_stack` `:1432-1433`) are
  proven at one fixed `useEditorStore` state. The golden fixes that state; it does not enumerate it.
- A green `npm run test:e2e:agent-run` does not mean the `shipped` / `live` / `agentic` Playwright
  configs are green. They are separate configs and were not run.
- The bundle figures are one measurement of one build on one machine, not a guarantee that the
  refactor is byte-neutral for a later lane.

## 8. Risks / known failure modes

1. **Silent policy drift in a hand-copied handler body.** Eighteen bodies, moved by hand, several of
   them multi-guard (`manage_effect` `:1375-1403` has six sequential decisions). The golden is the
   only thing standing between a dropped guard and a shipped authority change. Generate it first
   (§3.5); do not "just start moving arms and write the test after".
2. **The golden generated after the refactor.** The single most likely way to make this whole lane
   worthless, and it is invisible in the diff. Criterion 7's `git show --stat` check exists because
   the ordering cannot be recovered later.
3. **The `get_status` trap.** It looks like an omission in the chain and it is a decision (§1.3).
   The instinct to "complete the table" is exactly wrong.
4. **The `validate_recipe` / `apply_recipe` tag collision.** The lane brief's own premise pushes
   toward keying on the tag. Doing so grants or imposes six fences on the wrong tool (§1.4).
5. **Prototype pollution via the Record.** Fifteen of eighteen names are raw provider text (§1.5).
   The `===` chain was immune by construction; the Record is not. Copy the
   `agentProviderTurn.ts:728-729` guard verbatim.
6. **`normalizedCall` identity.** Several golden comparisons are on object *contents*. The epilogue
   returns the *converted* call (`:1612`), the arms return `{ ...parsed.toolCall, name: canonicalName }`,
   and the completion arm returns a third shape (`name: 'gimpshop.complete'`). Compare structurally
   and include all three shapes.
7. **Bundle surprise from a new module.** §3.6 says no new production module for this reason; if you
   deviate, `npx vite-node scripts/check-bundle-budget.ts` must run *after* `npm run build` (there
   is no npm alias) and the install-precache figure has 0.34 kB of room.
8. **Test-count drift.** Baseline is 871 files / ~11,158 tests / 1 skip. If any number other than
   "+1 file, +N tests" moves, something in an unrelated suite changed and the lane must find out
   what before reporting green.
9. **Quoting a `REGION_MEMBERSHIP` marker.** North star §3.4: a new module that merely mentions one
   of the nineteen literal JSX markers in a comment turns `AgentRunWorkspace.regions.test.ts` red.
   This lane has no reason to name any of them; do not.
10. **Scope creep into the grammar helpers.** Once the file is open, the 900 lines of
    `goalExplicitly*` are the obvious next thing. They are §5 item 3 for a reason: their diff would
    drown this one's proof.

## 9. Report

Return, in this order:

1. **The finding, confirmed or falsified.** State explicitly whether `executionPolicyBranch` had
   zero consumers before this lane, whether the file's only `switch` was `:502`, and whether the
   `validate_recipe` / `apply_recipe` tag collision is real. Quote the grep output.
2. **Per-file diff summary**, with `wc -l` for `agentExecutionPolicy.ts` before and after.
3. **The two commit shas**, and the `git show --stat` output proving the golden file is absent from
   the refactor commit (criterion 7).
4. **The golden's shape:** number of rows, the scenario axes covered, and any tool×scenario cell you
   could not construct, with the reason.
5. **All seven mutation results**, each with the quoted failing assertion or compiler error — and,
   for any that did not go red, an explicit statement of that fact and what it means for the
   corresponding acceptance criterion. An honest gap is a result; a papered-over one is a defect.
6. **The full battery output** in the criterion-11 order, with lint error/warning counts and the
   test file/test/skip counts against the 871 / ~11,158 / 1 baseline.
7. **The three bundle figures** before and after, against 300 / 1118 / 522 kB gzip.
8. **Every deviation** you recorded as a dated blockquote in §1, restated.
9. **Every non-claim from §7**, in your own words.
10. **The `PLAN.md` paragraph the orchestrator should apply**, written as if for
    `## Agent-experience AX1 — Execution-policy dispatch seam (2026-08-27) ✅`, following the
    `## Frontier-agency M1 —` precedent at `PLAN.md:9386`. You do not write it into the file.
11. **Recommendations you deliberately did not act on** — at minimum the `AgentExecutionPolicyCode`
    / `MESSAGES` question from §1.6 and the grammar-helper extraction from §3.6, each with your own
    read of whether a later lane should take it.

Do not claim a suite is green that you did not run, and do not claim behaviour is preserved beyond
the rows the golden actually contains.
