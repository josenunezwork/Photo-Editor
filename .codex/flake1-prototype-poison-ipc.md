# FLAKE1 — defuse the prototype-poison / vitest-IPC collision across 19 test files

## 1. The diagnosed defect (verifier report, 2026-08-31 — treat as established fact)

19 test files install throwing/counting hooks on `Object.prototype.toJSON` / `Object.prototype.then`
as a tripwire ("product code must not JSON-round-trip / await this object"), holding the poison
open **across `await`s** in the test body. Vitest's forks pool reports task updates over
child-process IPC: `process.send` → JSON serialization → `JSON.stringify` consults **inherited**
`toJSON` on every payload object. When a flush timer fires inside a poisoned window, the hook
throws from `node:internal/child_process/serialization` — a **suite-level unhandled error**, exit
1, zero failing test files, and the dropped batch silently loses up to ~15 test results (a red of
this kind under-reports; "969 files passed" on a red run is not proof every test reported).

Captured red: `src/lib/automation/spatial/approvedMaskAuthority.test.ts` (hook install lines
38–40), test "keeps an inherited then/toJSON out of the candidate-to-V2 authority path".
Reproduced at clean `935bccee`, run 3 of 3 (~1-in-5 historically); solo 5/5 green in ~1s (window
too short without suite contention). Deterministic standalone proof: a forked child with
`serialization: 'json'` and the poisoned prototype throws from `process.send([{ok:true}])` — repro
scripts preserved in the session scratchpad (`ipc-tojson-{parent,child}.mjs`).

Adjacent latent hazard, same files: the no-op `poisonedThen` makes every plain object a
never-settling thenable during the window — a vitest-internal `await` of a plain object during
that window would spuriously bump `thenCalls` or hang to timeout.

## 2. The fix (shape is decided; implement it faithfully)

Create ONE shared helper — `src/test/prototypePoison.ts` (it belongs beside `factories.ts` /
`setup.ts`) — and migrate all 19 files to it:

- **Recording passthrough instead of throwing.** `toJSON` hook: record
  `{ stack: new Error().stack ?? '' }` and `return this` (identity under `JSON.stringify` for
  plain data — a coinciding vitest IPC flush serializes byte-identically and is merely recorded).
  `then` hook: record stack and receiver, then behave as **undefined-equivalent** — it must NOT
  make objects thenable; the safe shape is installing a getter that records the read and returns
  `undefined`, so `await plainObject` resolves immediately exactly as with no hook.
- **Assertion helper filters to product frames.** The tripwire each test actually wants:
  after exercising the guarded path, assert no recorded stack contains a product frame
  (`/src\/(lib|ui|engine|app|model|state|tools)\//` excluding `/src/test/` and `.test.`).
  Out-of-band vitest/node-internal invocations are recorded but do not fail the test. Expose
  e.g. `installPrototypePoison()` returning `{ productToJsonCalls(), productThenReads(), restore() }`,
  restore in `finally` (keep each file's existing try/finally shape).
- Preserve each test's INTENT: where a test asserted `thenCalls === 0` / "toJSON must not run",
  the migrated assertion is "zero calls with product frames". Do not weaken any test's guarded
  path or delete any test.

Find the 19 with: `git grep -l "Object.prototype" -- '*.test.ts' '*.test.tsx'` filtered to
toJSON/then installs — verify the count and list them in your deviation note.

## 3. Ownership (binding)

- `src/test/prototypePoison.ts` (new) — the ONLY new file
- The 19 poisoning `*.test.ts` files — hook install/restore and the migrated assertions only;
  no other edits within them
- `.codex/flake1-prototype-poison-ipc.md` (deviations), `PLAN.md` (closeout entry)

Nothing else. **No product code** (`src/**` outside the test files and the one helper), no vitest
config changes (the threads-pool alternative was considered and rejected — it moves files off the
repo-standard forks environment).

## 4. Acceptance

1. Mutation-provable tripwire: in one migrated file, temporarily make the guarded product path
   JSON-round-trip its input (e.g. `JSON.parse(JSON.stringify(x))` inserted in the exercised
   code path via a test-local wrapper — do NOT touch product source; simulate by calling
   `JSON.stringify` on the object inside the poisoned window from a frame whose stack includes a
   product path, or prove via the helper's own unit test that a product-frame call fails and a
   vitest-internal-frame call does not). The helper gets its own small unit test proving both
   directions.
2. `npx vitest run` full suite **5× serially, all green** (this was ~1-in-5 red before; 5 greens
   is the acceptance bar, not proof — say so in the deviation note).
3. Solo runs of all 19 migrated files green.
4. Lint 0 errors (do not delete any eslint-disable) · typecheck · build untouched (test-only lane).
5. Commit on branch `flake1-prototype-poison`; deviation records appended here.
