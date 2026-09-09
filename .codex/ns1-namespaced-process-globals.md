# NS1 — Process-global coordination resources get a namespaced identity

Status: ⬜ handed to Codex (`gpt-6-astra`) on 2026-09-09. Baseline: `main` at `2148011e`
(TSP5 landed). Implementer: Codex, one lane in worktree `~/.gimpshop-worktrees/ns1`.
Claude plans and verifies.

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
