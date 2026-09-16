# Playbook: before you move, rename, or restructure a source file

Use this for any source move, including a directory rename. A TypeScript import graph is only one
dependency in this repository: chunk routing, SHA attestations, boundary scripts, and source-text
tests can all name the old path without importing it.

## 1. Inventory the path before editing

Run the inventory with the exact file or the directory prefix you intend to move:

```sh
npm run docs:source-pins -- src/ui/canvas/CanvasView.tsx
npm run docs:source-pins -- src/ui/automation/
```

Use `--json` when another script will consume the result. The filtered table includes a prefix pin
that covers the requested file as well as entries below a requested directory. It deliberately
retains the `UNRESOLVED SOURCE READERS` bucket: a computed reader may depend on the path even when
static analysis cannot prove it.

Read every dependent before moving:

- `chunk-pin` — rewrite the exact or prefix entry in `MANUAL_CHUNK_SOURCE_PINS` in
  `vite.config.ts`. A prefix must still match at least one non-test source file.
- `sha-pin:historical` and `sha-pin:evidence` — do not change the pinned file. Historical evidence
  is immutable.
- `sha-pin:current` — move only with the `CURRENT_LIVE_EVALUATOR_SOURCE_SHA256` key and digest
  updated in the same reviewed commit, with the reason recorded.
- `boundary-script` — update the source-path constant in the matching
  `scripts/check-*-boundary.ts` guard.
- `source-reader:<test>` — rewrite that test's path literal before the move and retain what the
  assertion proves.
- `browser-module:<spec>` — rewrite the literal `/src/...` dynamic import in that browser spec.
- `docs-check-literal` — update the path in `scripts/check-docs.ts` without weakening its check.

Also grep the basename across `src/`, `scripts/`, and `tests/`. The inventory propagates exact
reader paths from a `src/test` helper to tests that import that helper directly, and records literal
`/src/*.ts(x)` browser imports. It does not follow helper-to-helper imports, resolve barrels or
extensionless browser paths, discover computed browser imports or `eval`, or infer every
runtime-computed reader value or repo-wide walker; those reader cases stay visible in the unresolved
bucket. This remains an inventory aid, not an import-graph or runtime-proof tool.

Cross-check the inventory against a `chmod 000` probe in both directions, because each one has a
blind spot the other covers (ADR 0068 §4.2; SHAPE2, 2026-09-16). The probe undercounts in two
ways: a test that both imports the file and reads it as text fails at the import first, so its
text assertion never runs and the probe files it as an importer (the store's AST walker in
`creativeStudioCanvasPublication.test.ts` was invisible this way); and Vitest groups consecutive
failing suites under one shared `EACCES`, so counting only the `FAIL` headers that print their own
error misses the rest of the group (five `src/ui/canvas` suites in one run). The inventory
undercounted by resolving only a path expression decidable on its own — 33 named readers against 53
probed for `CanvasView.tsx`, 1 against 11 for `editorStore.ts`; it now also resolves the forms the
tests actually use (`for…of` and array-callback frames over a listed set of paths, destructuring
included, and one-hop local reader helpers called from inside one), records a `readdir` root or a
computed reader's anchor directory as a prefix pin, and lists a `try`-guarded read as `optional`
rather than as a claim the file exists — 48 and 15 on the same two files (FIX1 lane SCAN,
2026-09-16). The reader set is still the union: neither instrument sees what the other does.

## 2. Classify source-text readers

ADR 0068 §1.3 and §4 define three classes:

- **Class A — repo-wide walker.** It discovers files from the tree and survives the move. Confirm
  its root still covers the destination; no path rewrite is normally needed.
- **Class B — rewrite before move.** It names a module or directory whose location is part of a
  cross-file boundary. Rewrite and mutation-check the reader before moving the source.
- **Class C — single-file locality.** It intentionally reads the parent module to protect ordering,
  hook shape, or a colocated contract. Keep it aimed at that parent; do not redirect it to an
  extracted child merely to make the test pass.

If the class is unclear, treat it as B until the assertion explains otherwise. Never delete or
broaden a fail-closed assertion to accommodate a move.

## 3. Make the move

1. Rewrite every class-B/C reader and every boundary or current-pin path that must change.
2. Run those readers against the pre-move tree; use a two-direction mutation when changing what
   the reader accepts.
3. Use `git mv` so history follows the file.
4. Update import specifiers and grep the old basename and old path again.
5. Update the matching row in the `AGENTS.md` Directory layout tree. If lane ownership excludes
   that file, hand the exact replacement row to the orchestrator.
6. Regenerate artifacts only when their owning workflow says to; never hand-edit generated files.

## 4. Verify

Run every `source-reader:<test>` listed by the inventory, not merely the first test found by grep.
Then run the lane's focused checks and:

```sh
npm run docs:check
```

If any `chunk-pin` changed, run `npm run build` once at the end. The build proves the rewritten pin
still routes a live production source and that no manual-chunk path went dead. Report unresolved
readers you inspected and any owner-only tree/index edit as handback work.

## 5. Navigation-round-2 examples

### A semantic boundary overruled the proposed destination

Navigation round 2 moved `agentWorkspaceGoalDraft` and `agentWorkspaceLayout` under
`src/lib/automation/agent/`. The full suite then tripped
`creativeStudioAgentRunHandoff.test.ts`: its class-B guard forbids static Agent Run imports from the
Creative Studio handoff. The modules were editor-shell state, so the correct repair was to place
them in `src/lib/shell/`, not to relax the guard. A path is an architecture decision when a boundary
test says it is.

### A reader kept the old spelling

The same round moved a command-palette dependency but left
`MenuBar.commandPaletteBoundary.test.ts` expecting its prior relative import. Runtime imports were
valid while the source-text assertion was stale, so the merged suite failed. The repair updated the
class-C expectation to the current path and reran that reader. Compile success alone could not find
this dependency because the test was comparing source text, not resolving the import.
