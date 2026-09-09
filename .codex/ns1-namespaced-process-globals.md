# NS1 — Process-global coordination resources get a namespaced identity

Status: ⬜ handed to Codex (`gpt-6-astra`) on 2026-09-09. Baseline: `main` at `2148011e`
(TSP5 landed). Implementer: Codex, one lane in worktree `~/.gimpshop-worktrees/ns1`.
Claude plans and verifies.

> **DEVIATION (implementation, 2026-09-09): Baseline.** The assigned worktree is clean
> `codex/ns1` at `ab460edf6a85317a1125596872773c433d928a6a`, not the header's `2148011e`.
> `ab460edf` adds the NS1/PAR1 specs on top of that TSP5 closeout; this is the implementation base.

> **DEVIATION (implementation, 2026-09-09): Routing cardinality.** The actual arrays in
> `tests/runner/isolated-projects.ts:38-59` and `qualify.mjs:140-160` contain 18 paths, not 19.
> TSP5's census (`.codex/tsp5-source-worker-scaling-and-browser-hardware.md:712-825`) is
> 19 unique users = four channel users + sixteen lock users - one overlap. Sixteen explicit
> entries were added by `2ac596ec`; the two panel mounts predate that change, and the nineteenth
> user (`provider/creativePartnerBrowserTurn.test.ts`) already has a provider-prefix process
> boundary. Constraint 7 takes precedence over the goal/acceptance shorthand: remove exactly
> sixteen entries, keep the two mounts and provider prefix. Sixteen users return to source
> concurrency; three retain their existing process routing. The specified repeated filter covers
> fourteen of those sixteen moved users, omitting `creativeReferenceHost.test.ts` and
> `creativeSeriesCanaryCapture.test.ts`; full-corpus execution remains the orchestrator's gate.

> **DEVIATION (implementation, 2026-09-09): Module resets and instance scope.** A module-local
> variable would lose the setup namespace when `libraryMaintenance.test.ts:27`,
> `libraryDb.test.ts:699`, and other Library tests call `vi.resetModules()`. The seam instead
> stores explicit configuration on a symbol-keyed, realm-local `globalThis` property, surviving
> module resets without sharing the value between worker globals. Names still resolve at lock
> request/channel open. Configuration is a bootstrap contract, not live channel rebinding or
> independent simultaneous stores in the same module realm: existing listeners/FIFO state and
> opened channels retain their lifecycle. Supporting multiple concurrent same-realm stores would
> require instance-owned storage and channel lifecycles beyond this lane.

> **DEVIATION (implementation, 2026-09-09): Storage identity remains explicit.**
> `libraryDb.ts:165` exposes `databaseName` in an envelope; it does not select an instance's
> database. Automatically using it would change existing wire names and would not describe the
> jobs database or the localStorage taste ledger. Production therefore keeps the empty scope;
> a future isolated storage owner must explicitly configure a shared scope before acquisition.

> **DEVIATION (implementation, 2026-09-09): Five ambient names, three optimization names.**
> The guards/injection in `executionGate.ts:98,151` and
> `agentTasteLedgerStore.ts:575,639-645` explain why their unit tests do not need TSP5 routing;
> they do not make their ambient default names caller-owned. Constraint 6 explicitly requires
> these product-owned names to join the seam, so ownership expands minimally to those two
> production modules. Only ambient defaults are scoped at acquisition; explicit lock names and
> injected managers keep their existing naming contracts (including the taste test's exact
> base-name assertion). Their fail-closed behavior is unchanged: unlike the original three,
> these are correctness gates, not optional optimizations. No existing test file changes.

## Verified resource inventory (implementation, 2026-09-09)

| Resource | Owner | In/out and reason |
|---|---|---|
| `gimpshop-library-tile-integrity-v1` Web Lock | `src/lib/library/tileIntegrity.ts`, `withTileIntegrityLock` | In; ambient name at request time. FIFO and transaction/fence authority retained. |
| `gimpshop-creative-context-v1` BroadcastChannel | `src/lib/library/creativeContinuityDb.ts`, `subscribeProjectContextChangedV1` | In; first-subscriber open. Local listeners, validation, messages, and final-unsubscribe close retained. |
| `gimpshop-automation-jobs-v1` BroadcastChannel | `src/automationRuntime/AutomationJobCoordinatorProvider.tsx`, mount effect | In; open-time name. IDs-only message and unconditional 8,000 ms poll retained. |
| `gimpshop-automation-execution` Web Lock | `src/lib/automation/recipe/executionGate.ts`, `runWithWebLock` | In for ambient default; explicit names/managers remain injected contracts. Browser/security checks, cancellation and fail-closed behavior retained. |
| `gimpshop-agent-taste-ledger` Web Lock | `src/lib/automation/agent/operation/agentTasteLedgerStore.ts`, `recordAgentTasteVerdictSerializedV2` | In for ambient default; injected managers retain exact base. Timeout, serialized read/write and coded refusal retained. |
| Supabase Auth channel/lock | dependency-owned `@supabase/auth-js`, `GoTrueClient` | Out; dependency owns its auth storage/coordination identity; hosted unit callers mock the client. No dependency change. |
| `gimpshop-library` IndexedDB | `src/lib/library/libraryDb.ts`, library envelope | Out; persistence identity. Tests install independent IDBFactory instances. |
| `gimpshop-library-tiles` IndexedDB | `src/lib/library/projectDocuments.ts`, snapshot tile store | Out; persistence identity. Tile store accepts an injected factory. |
| `gimpshop-tile-checkpoints` IndexedDB | `src/lib/platform/tileStore.ts`, `TileStore` | Out; injected factory/database-name support, independent factory maps. |
| `gimpshop-recovery` IndexedDB | `src/lib/platform/sessionRecovery.ts`, recovery envelope | Out; persistence identity, independent test factory. |
| `gimpshop-generated-references` IndexedDB | `src/lib/referenceImages/database.ts` | Out; factory/database-name options and ephemeral fallback. |
| `gimpshop-spatial-masks` IndexedDB | `src/lib/automation/spatial/spatialMaskStore.ts` | Out; factory/database-name options and ephemeral fallback. |
| `gimpshop-automation-jobs` IndexedDB | `src/lib/automation/project/jobs/database.ts` | Out; factory/database-name options and ephemeral fallback. |
| `gimpshop-automation-memory` IndexedDB | `src/lib/automation/project/memory/database.ts` | Out; factory/database-name options and ephemeral fallback. |
| `gimpshop-agent-project-fanout` IndexedDB | `src/lib/automation/agent/project/agentProjectFanOutStore.ts` | Out; factory/database-name options and ephemeral fallback. |
| `gimpshop-agent-run-history` IndexedDB | `src/lib/automation/agent/run/agentRunHistoryStore.ts` | Out; factory/database-name options and ephemeral fallback. |
| `gimpshop-creative-studio` IndexedDB | `src/lib/automation/studio/storage/creativeStudioDatabase.ts` | Out; factory/database-name options and ephemeral fallback. |

The seam's symbol-keyed global value, JavaScript listener sets/FIFO queues, fake localStorage,
jsdom sessionStorage and DOM events are realm-local; they are not native name-indexed cross-worker
services. Service-worker/Cache Storage operations keep their persistence identities and are not
unit-invoked resource users. Module-browser servers retain private caches and port 0; no additional
product SharedWorker, fixed server port or shared temporary file was found in this coordination census.

## Read first

`AGENTS.md` (§ Guardrails, § Session hygiene, § Test file naming), `PLAN.md`,
`docs/agents/spec-authoring.md`, `docs/DATABASE_ARCHITECTURE.md`, `docs/ARCHITECTURE.md` § the
library and automation-runtime sections, `docs/adr/README.md` (numbering), and the TSP5 entry in
`PLAN.md` plus `tests/runner/README.md` for why these names currently force serial routing.

## Why this lane exists (measured 2026-09-09)

Product code binds cross-tab coordination primitives to **hardcoded process-global names**:

| Resource | Declared | Used | Fallback when unavailable |
|---|---|---|---|
| Web Lock `gimpshop-library-tile-integrity-v1` | `src/lib/library/tileIntegrity.ts:9` | `withTileIntegrityLock()` at `:191` | process-local FIFO queue (`fallbackQueue`) |
| `BroadcastChannel('gimpshop-creative-context-v1')` | `src/lib/library/creativeContinuityDb.ts:107` | opened by the first subscriber in `subscribeProjectContextChangedV1` | in-process listener set; listeners re-read storage |
| `BroadcastChannel('gimpshop-automation-jobs-v1')` | `src/automationRuntime/AutomationJobCoordinatorProvider.tsx:329` | `:607` | the documented `FALLBACK_POLL_MS` interval |

All three are **optimizations with working fallbacks** — the code says so in its own comments
("Safety never depends on this lock: projects-store transactions and fences do"; the jobs channel
"is not a durable recovery signal"). That is what makes this change low-risk.

A name that is a module constant cannot be isolated by a caller. The consequences are two:

1. **Test scheduling.** TSP5's audit and census found 19 tests reaching these names through
   production APIs. Sixteen reach the native Web Lock via `libraryDb.saveProject()` →
   `replaceProjectWithTileIntegrity()` → `withTileIntegrityLock()`, and Node exposes a real
   `navigator.locks`, so every worker in the process contends on one name. Tests already isolate
   *storage* per file (`fake-indexeddb`'s `IDBFactory`) but cannot isolate these names, so all 19
   are pinned to the one-file-at-a-time group in `tests/runner/isolated-projects.ts`.
2. **The product.** Two app instances that should not coordinate — a future sandbox or preview
   mode, a second database, an embedded instance — would silently share one lock and one hint
   channel, because the name is a constant rather than a property of the storage they act on.

The storage identity this should key off already exists: `DB_NAME = 'gimpshop-library'`
(`src/lib/library/libraryDb.ts:88`), already surfaced as `databaseName` at `:165`.

## Goal

Give every product-owned process-global coordination resource an identity derived from one
namespace seam, so that:

- **Production strings are byte-identical to today.** Two tabs of the shipped app must coordinate
  exactly as they do now, including a tab running the previous release during a deploy. The
  default namespace is empty and the emitted names are the three literals above, unchanged.
- **A caller can scope them.** Tests give each worker its own namespace; the product can, in
  future, scope an instance to its storage identity.
- The 19 tests return to the concurrent source group, and the routing exception and qualifier
  oracle entries added by TSP5's fix are removed for exactly those files.

## Constraints (numbered)

1. **The three production names must not change.** Add a test that asserts the exact literals
   `gimpshop-library-tile-integrity-v1`, `gimpshop-creative-context-v1` and
   `gimpshop-automation-jobs-v1` are what the product emits with no namespace set. Mutation-audit
   it (change one literal → red; restore byte-identically, report the sha256).
2. **Do not remove or weaken any fallback**: the FIFO queue, the in-process listener set, the jobs
   poll interval. Do not change message shapes, the `-v1` suffixes, the lazy open/close lifecycle,
   or any lock's critical section.
3. **The seam is one module, not three ad-hoc hooks.** Suggested `src/lib/platform/` (deviate with
   reason): a function that maps a base name to an emitted name, plus a setter for the namespace.
   Every one of the three call sites goes through it. Do not scatter `import.meta.env.MODE` checks
   — the repo has exactly one such test-mode branch today and this must not add more.
4. **The namespace must not be random in production.** A random per-instance name would break the
   cross-tab coordination these resources exist for. Default empty; a caller sets it explicitly.
5. **Tests get their namespace from `src/test/setup.ts`**, once, per worker, from a value that is
   distinct per worker and stable within a file (thread id, pid, or Vitest's own worker env var —
   check which is actually populated in both pools before choosing). It must be a no-op for any
   non-test consumer.
6. **Check for more resources than the three.** `src/lib/automation/recipe/executionGate.ts:80` and
   `src/lib/automation/agent/operation/agentTasteLedgerStore.ts:599` also touch `navigator.locks`;
   TSP5's census reported them as guarded or injected, so verify rather than assume, and bring any
   product-owned name through the same seam. Report the complete inventory, including the eleven
   fixed IndexedDB names TSP5 cleared, with the reason each is in or out.
7. **Undo TSP5's workaround for exactly these files.** Remove the named-resource entries from the
   parallel-only list in `tests/runner/isolated-projects.ts` and the matching entries in the
   `qualify.mjs` routing oracle — but only those, and only after the seam proves isolation. The two
   `AutomationPanel` mounts and every unrelated exclusive exception stay. Update
   `tests/runner/README.md`.
8. **ADR 0086** (the next free number) records the decision: what a process-global coordination
   name is keyed to, why production stays literal, and the rule that a new cross-tab primitive is
   registered through the seam. Follow the house ADR shape.
9. No product behaviour change beyond the seam. No dependency changes. No npm script changes
   (additive-only rule). Do not touch `PLAN.md`, `.codex/README.md` or `CHANGELOG.md`.
10. **One benchmark slot, shared with a peer lane (PAR1) running concurrently.** Before any test
    run, check `ps aux | grep -E 'vitest|playwright|chrom|vite'` is quiet; if a peer is running,
    wait and retry rather than proceeding. Run only targeted suites; the orchestrator runs the
    full corpus and the landing gate.

## Suggested design (deviate with justification recorded here as a dated DEVIATION)

A `resourceScope` module exporting something like `scopedResourceName(base)` and
`setResourceScope(scope)`. Empty scope returns `base` unchanged; a set scope returns a
deterministic composition (e.g. `` `${base}:${scope}` ``) that can never collide with the
unscoped literal. `tileIntegrity.withTileIntegrityLock` resolves the name at call time, not at
module load, so a scope set after import still applies. The two channel owners do the same at open
time. `src/test/setup.ts` sets the scope once per worker.

Consider whether the product should immediately key its scope to `databaseName`
(`libraryDb.ts:165`). It is the honest long-term identity, but it changes production strings unless
the default database maps to the empty scope. If you take it, prove the emitted names are still the
three literals for the default database, and say so; if you decline it, record why and leave the
hook for a later lane.

## File ownership

`src/lib/platform/` (the new seam module and its test), `src/lib/library/tileIntegrity.ts`,
`src/lib/library/creativeContinuityDb.ts` (the channel name and open path only),
`src/automationRuntime/AutomationJobCoordinatorProvider.tsx` (the channel name only),
`src/test/setup.ts`, `tests/runner/isolated-projects.ts` and `tests/runner/qualify.mjs` (only the
named-resource entries added by `2ac596ec`), `tests/runner/README.md`, `docs/adr/0086-*.md`,
`docs/adr/README.md` (its index row), `docs/ARCHITECTURE.md` (one sentence if a section owns this),
and this spec. Everything else is out of bounds — in particular the 19 test files themselves, whose
assertions must not change.

## Acceptance

```
npx vitest run --no-file-parallelism src/lib/platform src/lib/library src/state/libraryStore.test.ts
npx vitest run --no-file-parallelism src/ui/automation/agentRun/creative/partner/context src/automationRuntime
npm run test:parallel -- --reporter=default src/lib/library src/state/libraryStore.test.ts src/ui/automation/agentRun/creative/partner/context
node tests/runner/qualify.mjs && node tests/runner/qualify.mjs --two-source-workers
npx vitest list --no-file-parallelism --filesOnly | wc -l
npm run verify
```

Expected: 1,337 files discovered; the 19 named-resource files route to the concurrent source group
again and pass there repeatedly (run the concurrent filtered command **three times**, all green,
and say so); the production-name assertion passes with its mutation receipt; `verify` green.

## Report

The complete resource inventory with in/out reasons; the seam's API and why; the production-name
assertion and its mutation sha256s; the routing entries removed; the three concurrent repeats;
whether you keyed the scope to `databaseName` and why; the ADR number; files changed; commit SHAs.
State plainly whether any test's assertions changed (they must not).

## Implementation evidence (2026-09-09)

Initial seam verification on Node `v26.3.0`: `resourceScope.test.tsx` passed 5/5; the
specified platform/Library/store command passed **42 files / 743 tests**, and the specified
context/automation-runtime command passed **37 files / 468 tests**. Before each command,
the receipt runner checked the requested process census and waited while PAR1 was active.
Logs and start-tree/file-hash receipts are in `../ns1-receipts/runtime/` outside this worktree.

The production-name test observes actual acquisition arguments for the three original owners
after removing the test namespace property, modeling an unconfigured product realm. Changing
only the registered tile literal to `gimpshop-library-tile-integrity-v1-MUTATED` fails that
assertion (exit 1, expected original versus received mutated name); restoring the bytes is
green in the 42-file command. The final test's additional four cases prove scoped ownership,
channel lifetime, module-reset persistence, collision separation, and ambient/injected lock
contracts. No existing test assertion or test file changed.

| Mutation artifact | SHA-256 |
|---|---|
| `resourceScope.ts`, before and restored | `e7634ac787be923237e8f710c47492d039924de1b1acfb310bc171dd0444cd51` |
| `resourceScope.ts`, deliberate mutation | `e697816e60bffca15c5bcc448af1ca42a1b9d121e4104b0928011cf0b4846e31` |
| Final `resourceScope.test.tsx`, audited unchanged | `8906d12d4c91703edc24717db81ebf7b43e8d95327e98df86134d72e8143d05e` |
| Unchanged `package-lock.json` | `930e7af12c7a21a50690a9559da9ee6574ef44b9640e546c99c37f101d5f6404` |

> **DEVIATION (implementation, 2026-09-09): Discovery grows by the required new test.**
> The Acceptance block's 1,337-file expectation omits the new seam test it requires.
> Fresh `vitest list --no-file-parallelism --filesOnly` emits **1,338 file rows**; the
> qualifier's default, serial and parallel JSON identities agree exactly. Parallel routing is
> **1,228 source / 19 browser / 91 exclusive**. No baseline file is removed or duplicated.

Final acceptance on Darwin, Node `v26.3.0`:

| Requested gate | Result |
|---|---|
| Platform + Library + libraryStore serial target | 42 files / 743 tests passed |
| Context + automationRuntime serial target | 37 files / 468 tests passed |
| Specified concurrent filter, repeat 1 | 34 files / 570 tests passed |
| Specified concurrent filter, repeat 2 | 34 files / 570 tests passed |
| Specified concurrent filter, repeat 3 | 34 files / 570 tests passed |
| `node tests/runner/qualify.mjs` | Exit 0; all seven scenarios meet their expected outcomes, including negative fixtures |
| `node tests/runner/qualify.mjs --two-source-workers` | Exit 0; all 32 scenarios meet expected outcomes, including six-peer Node/DOM handshakes, discovery/routing and refusal probes |
| File-only discovery | 1,338 exact paths |
| `npm run verify` | Exit 0; typechecks, lint/import lint, docs/UI/parity/automation/artifact/hosted checks and production build all passed |

Every selected released path runs in `isolated-source` in all three concurrent repeats.
The repeated command is exactly the specified filter; it covers fourteen of the sixteen
released users. No execution proof is claimed here for the two omitted callers or three
retained process users. The context workspace mount logs six React `act(...)` environment
warnings in both the serial context command and each concurrent repeat; all cases pass.
Node also emits its experimental localStorage/deprecation notices during the existing
verification scripts, and Vite retains its large-chunk advisory; none fails `verify`.
Full-corpus, coverage, Node 24 and Playwright/landing runs were not performed in this lane.
No performance improvement is inferred from these correctness runs.

Exact entries removed from both parallel-only routing and its independent oracle:

- `src/lib/library/creativeContinuityCompatibility.test.ts`
- `src/lib/library/creativeContinuityDb.test.ts`
- `src/lib/library/creativeContinuityLifecycle.test.ts`
- `src/lib/library/creativeExampleDb.test.ts`
- `src/lib/library/libraryDb.restore.test.ts`
- `src/lib/library/libraryDb.test.ts`
- `src/lib/library/libraryDb.transactionLifecycle.test.ts`
- `src/lib/library/libraryMaintenance.test.ts`
- `src/lib/library/libraryVersionActions.lazy.test.ts`
- `src/lib/library/projectDocuments.test.ts`
- `src/lib/library/projectSyncSidecars.lazy.test.ts`
- `src/state/libraryStore.test.ts`
- `src/ui/automation/agentRun/creative/partner/context/ProjectContextWorkspaceAdapter.test.tsx`
- `src/ui/automation/agentRun/creative/partner/context/projectContextController.test.ts`
- `src/ui/automation/agentRun/creative/references/creativeReferenceHost.test.ts`
- `src/ui/automation/agentRun/project/creativeSeriesCanaryCapture.test.ts`

The two `AutomationPanel` mounts, `creativePartnerBrowserTurn`'s provider prefix, and every
unrelated exception are unchanged. Independent read-only implementation and routing reviews
report no remaining findings. **All nineteen existing census tests are byte-identical to
`ab460edf`; no existing assertions, tolerances, fixtures or skips changed.**

Implementation commits: `ef10258f` (`feat(platform): namespace ambient coordination resources`)
and `8e69a9c7` (`perf(test): release namespaced resource callers to source workers`); the final
evidence-only commit follows. Changed files are the seam and its new test, the five production
owners, setup, the three runner documents/modules, ADR 0086 and its index row, one architecture
sentence, and this spec. `PLAN.md`, `.codex/README.md`, `CHANGELOG.md`, `package.json` and
`package-lock.json` are unchanged. Publication and the full landing gate remain with the orchestrator.
