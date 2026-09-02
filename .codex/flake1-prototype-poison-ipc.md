# FLAKE1 — defuse the prototype-poison / vitest-IPC collision across 19 test files

Status: ✅ **shipped 2026-08-31** (see PLAN.md § "Suite-flake"). All 19 files migrated to the shared
recorder, plus a twentieth found by the lane's own review and migrated by the orchestrator in
`7eebe42a`. The intermittent full-suite red is gone.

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

## 5. Implementation deviations and closeout (2026-08-31)

> **DEVIATION (implementation, 2026-08-31 — inventory cardinality):** The explicit 19-file
> ownership grant was implemented as the async-window inventory below. Independent review then
> found a twentieth alias-based async hook in
> `src/lib/automation/spatial/regionSuggestionRequestReceipt.test.ts`: it aliases
> `Object.prototype` as `prototype`, installs a no-op inherited `then`, and holds it across an
> `await`. That falsifies the spec's cardinality, but the user's ownership grant was absolute, so
> this lane did not silently widen into a twentieth test file. The remaining hook retains the
> never-settling-then hazard and needs an explicit follow-up grant. **CLOSED 2026-08-31: migrated by the orchestrator in `7eebe42a`
> with the same recorder and a product-frame assertion; no un-migrated hook remains.**
>
> The 19 migrated files are:
>
> - `src/lib/automation/agent/agentDocumentGraph.test.ts`
> - `src/lib/automation/agent/agentObservation.test.ts`
> - `src/lib/automation/agent/agentProviderTurn.test.ts`
> - `src/lib/automation/provider/agentCompanion.test.ts`
> - `src/lib/automation/provider/regionSuggestionCompanion.test.ts`
> - `src/lib/automation/spatial/approvedMaskAuthority.test.ts`
> - `src/lib/automation/spatial/localSegmentationRuntime.test.ts`
> - `src/lib/automation/spatial/localSpatialGoalPreflight.test.ts`
> - `src/lib/automation/spatial/regionSuggestion.test.ts`
> - `src/lib/automation/spatial/spatialCleanup.test.ts`
> - `src/lib/automation/spatial/spatialCleanupReceiptExport.test.ts`
> - `src/lib/automation/spatial/spatialTreatment.test.ts`
> - `src/lib/automation/spatial/spatialTreatmentReceiptExport.test.ts`
> - `src/lib/automation/spatial/spatialTreatmentReceiptExportV3.test.ts`
> - `src/lib/automation/spatial/spatialTreatmentV3.test.ts`
> - `src/lib/automation/spatial/spatialTreatmentV4.test.ts`
> - `src/ui/automation/agentPreviewCapture.test.ts`
> - `src/ui/canvas/boundedCompositeSnapshot.test.ts`
> - `src/ui/canvas/spatialRegionalGaussianBlur.test.ts`

> **DEVIATION (implementation, 2026-08-31 — helper unit ownership):** Section 3 called
> `src/test/prototypePoison.ts` the only new file, while Acceptance 1 required the helper's own unit
> test. The user's handoff explicitly authorized “the new helper (+ its unit test),” so
> `src/test/prototypePoison.test.ts` is the one additional new file. No other file was added.

> **DEVIATION (implementation, 2026-08-31 — receiver-targeted tripwires):** Three original
> inherited-`then` getters deliberately counted only authority-shaped receivers while ignoring
> unrelated `Response`, stream-reader, and Promise-resolution records. Their migrated assertions in
> `agentCompanion.test.ts`, `regionSuggestionCompanion.test.ts`, and `regionSuggestion.test.ts`
> retain those exact receiver predicates *after* the shared helper's full-stack product-frame
> filter. Each assertion is still zero recorded product-frame reads for the object family the old
> tripwire guarded; broadening it to every intermediate receiver would change, rather than preserve,
> the tests' intent.

> **CLOSEOUT (implementation, 2026-08-31):** Commits `57425c25` and `7e8646fb` add the atomic
> recording-passthrough helper and migrate the authorized 19 files. The helper unit has two tests:
> ordinary test and synthetic node-internal calls are excluded; synthetic
> `src/lib/` calls are reported for both `toJSON` and `then`; JSON stays byte-identical; `await` on
> a plain object still resolves; exact descriptors restore; and a failed second hook install rolls
> back the first. All 19 files passed as separate solo commands (293 tests total), and the helper
> passed 2/2. Lint completed with 0 errors / 33 pre-existing warnings, typecheck passed, production
> build passed over 2,632 modules, and `git diff --check` was clean. Five strictly serial normal
> full-suite runs were green with the same result each time — 970 passed / 1 skipped files and
> 12,412 passed / 1 skipped tests — in 52.56s, 51.68s, 49.91s, 51.47s, and 53.28s. This satisfies
> the five-green acceptance bar; as section 4 states, it is not a proof that no probabilistic flake
> can recur. The separate session-hygiene run with `--no-file-parallelism` was also green at the
> same counts in 327.10s. No product source or Vitest configuration changed.
