# IMP19 Lane F — boot-set tuning (size S, **merges before the additive lanes are measured**)

## Read first

1. `AGENTS.md` — the binding contract. Especially the IMP13 bundle guardrail (~:318–325: "Do NOT
   re-pin a split subsystem into the entry chunk", the `CanvasView` stays-eager clause) and
   **Conventions** (~:204–216).
2. `PLAN.md` — the IMP17 and IMP18 sections (IMP17 closeout carries the A-8a Color Range note this
   lane completes; IMP18 is the last landed round). **Note:** at spec-authoring time there is no
   `## IMP19` heading yet — the orchestrator appends it at merge. If `.codex/imp19-common.md`
   exists at your branch point, it is the binding round contract and nothing below may contradict
   it; if it does not exist, this spec is self-contained.
3. `docs/agents/bundle-audit.md` — **this lane's method playbook.** kB = 1000 bytes, quote the
   gate's own output, the three budgets answer different questions, splitting relocates bytes but
   never shrinks totals, the barrel-lazy pattern, shape-guard design rules. Every number you
   report follows it.
4. `docs/agents/spec-authoring.md` — spec-then-falsify. Your first task is re-verifying every
   anchor below against your branch point; record drift in the DEVIATIONS section of this file.

## Merge position and why it matters

Lanes B (16-bit TIFF export + MenuBar) and D (quick mask: tools + UI + MenuBar + keymap) **add
bytes** this round, and both add them to surfaces that are currently inside the measured boot set.
Lane F merges **before** those lanes are measured at their train checkpoints: this lane's final
measured numbers become the round's checkpoint baseline, and §F6 below defines the headroom
contract the orchestrator enforces at each subsequent merge. Do not defer the measurement step —
it is the deliverable the rest of the train consumes.

## Why this lane exists

Measured 2026-08-06 against HEAD `2df78bf` (IMP18 closeout; dist built from that commit, gate run
verbatim — `npx vite-node scripts/check-bundle-budget.ts`):

```
Bundle-size budget OK: entry index-CPvOOuEn.js 296.18 kB, boot 499.64 kB, total 1017.10 kB gzip
(budgets 340.00 kB / 520.00 kB / 1050.00 kB); shape guard clean.
WASM budget OK: 37766.00 kB raw / 11458.50 kB gzip across 4 files (budgets 38500.00 kB raw /
11800.00 kB gzip); approved path/hash allowlist clean; raw-wasm 0 files / 0.00 kB.
Install precache OK: 40 URLs, no raw-wasm/ / litert-wasm/ / .tflite assets warmed at install.
```

Headroom is thin exactly where this round adds weight: **boot 20.36 kB** (499.64 / 520) and
**total 32.90 kB** (1017.10 / 1050). Entry has 43.82 kB (296.18 / 340). For calibration: the
IMP13 reconciliation measured entry 269.05 / boot 455.46 / total 953.51 — three feature rounds
(IMP16/17/18) consumed ~27 / ~44 / ~64 kB gzip of the fences without any single regression ever
tripping a gate. The remembered "entry 272, boot 462, total 968" figures are post-IMP14 and are
**stale**; do not plan against them.

The boot set is entry + the four `<link rel="modulepreload">` chunks in `dist/index.html`:
`vendor` 67.10, `editor-core` 93.41, `radix` 32.33, `icons` 10.63 kB gzip. Attribution
(sourcemap `sourcesContent` ranking per the playbook §2) finds four lazy-eligible graphs still
riding it, all verified at spec-authoring time:

1. **Twelve always-mounted MenuBar dialogs** — static imports at `src/ui/layout/MenuBar.tsx:115–126`
   (`DocumentSizeDialog`, `NewLayerDialog`, `NewGroupDialog`, `DuplicateLayerDialog`,
   `RenameLayerDialog`, `TextLayerDialog`, `SizeOnlyDialog`, `NewGuideDialog`, `RecentFilesDialog`,
   `SelectionAdjustDialog`, `ColorRangeDialog`, `SavedSelectionDialog`), rendered always-mounted at
   `:3748–4054`. ~55.5 kB pre-minified in the entry sourcemap; every one is MenuBar-exclusive
   (verified by import grep). `ExportDialog` demonstrates the exact lazy pattern to copy **in the
   same file** (`MenuBar.tsx:141` lazy const; `:490` mounted flag; `:778–783` open callback sets
   mounted+open; `:4028` mount-gated render — "mounts on first open, then stays mounted so Radix
   keeps close animations and focus return intact").
2. **`CommandPalette`** — MenuBar-exclusive static import (`MenuBar.tsx:110`), always mounted at
   `:3580`. 33.5 kB pre-minified (the component only — MenuBar builds the command list itself and
   passes it as props, so the data stays eager either way).
3. **Lazy-only Radix packages force-merged into the preloaded `radix` chunk** by the blanket
   `manualChunks` rule (`vite.config.ts:208`). Verified by classifying every `@radix-ui/react-*`
   importer file against the eager source set (entry + editor-core sourcemaps): `react-scroll-area`
   30.0, `react-slider` 23.0, `react-context-menu` 13.6, `react-popover` 12.0, `react-tabs` 6.4,
   `react-separator` 1.1 kB pre-minified are imported **only** by lazy modules (panels, Slider
   primitive chunk, automation surfaces), ≈86 kB pre-minified ≈ **~9 kB gzip** at the radix chunk's
   measured 9.8:1 ratio. Same story for `lucide-react` (`vite.config.ts:209`): the lazy panel/
   automation surfaces import icons that are preloaded for every hub cold boot. The IMP17 sweep
   verified ~13 kB gzip combined for the two chunks.
4. **The export codec statics inside the preloaded `editor-core` chunk**: `src/lib/export/encode.ts:3–4`
   statically imports `encodeBmp` (bmp.ts, 80 lines) and `encodeTiff` (tiff.ts, 321 lines), yet
   every encoder call site is already inside an async function (`encodeTiffExport` :201–213;
   `encodePixelsToBlob` :313–314, :339–340), and the **same file already dynamic-imports**
   `./metadata`, `./srgbProfile`, and `./pdf` (:182, :197, :212, :244, :292, :319, :345). The
   static pair is an accident of history, not a design — and it is where **Lane B's 16-bit TIFF
   bytes would land this round** if left alone: inside the preloaded boot set.

Also completed here: **IMP17 A-8a**. `imp17-a-green-loop.md:123–130` records that the Color Range
shape-guard prefix was unlandable because `ColorRangeDialog.tsx` is a static MenuBar import and
MenuBar is statically imported by `AppShell.tsx` (the one persistent global header, deliberately
outside the `EditorChrome` barrel). Move 1 makes the prefix landable; §F5 lands it.

## Goal

Buy back boot-set headroom **before** the additive lanes spend it, using only moves whose
behavior-risk is bounded by an existing in-repo precedent; land the deferred A-8a shape-guard
prefix; and publish the measured post-F baseline plus the headroom contract (§F6) that lanes B and
D are measured against. Predicted end state (estimates — the report carries measurements):
entry ~287–290, boot ~473–483, total ~1018–1020 kB gzip. Wins are claimed **per gate** (ENTRY /
BOOT); TOTAL is expected to grow slightly (per-chunk overhead) and that is correct per the
playbook §3 — say so in the report rather than hiding it.

## Constraints

1. **Budget constants are frozen.** `ENTRY_GZIP_BUDGET_BYTES` / `BOOT_GZIP_BUDGET_BYTES` /
   `TOTAL_JS_GZIP_BUDGET_BYTES` (`scripts/check-bundle-budget.ts:42–44`) and all WASM/raw-wasm
   budgets do not change — TOTAL-budget re-litigation was **declined in IMP17** and stays
   declined. Gate changes in this lane are **additive rules only** (the IMP17-A precedent:
   "additive gate only — never budget constants"). The `index.html` skeleton idea is likewise
   declined; do not touch `index.html`.
2. **No WASM or precache regressions.** `APPROVED_WASM_ARTIFACTS` (path + SHA-256 allowlist,
   `check-bundle-budget.ts:61–70`), `PRECACHE_ON_DEMAND_PATH_SEGMENTS` / `_EXTENSIONS`
   (`:120–121`), and `scripts/sw-build.ts` are read-only to this lane. LiteRT must stay out of the
   install set. New JS chunks are automatically precached by `vite.config.ts`'s manifest emission
   and that is fine — "splits are free offline" (playbook §3). Acceptance includes the gate's WASM
   and precache lines staying verbatim-green.
3. **`CanvasView` stays eager** (AGENTS.md guardrail) and IMP17 §D2 explicitly declined further
   CanvasView/PropertiesPanel/useCanvasInteraction splitting. This lane does not touch
   `CanvasView.tsx`, `useCanvasInteraction.ts`, or `useDocumentIO.ts` at all — the openRaster and
   seamCarving pins are **recorded as deferred candidates** (see DEVIATIONS notes), not moved,
   because both require helper/codec module splits (restructures, not S-sized safe moves).
4. **kB = 1000 bytes; quote the gate's own output** (playbook §0). Every before/after number in
   your report comes from `npm run build` + `npx vite-node scripts/check-bundle-budget.ts` run in
   your worktree, quoted verbatim. **Builds are this lane's measurement instrument and are
   explicitly allowed** (batch `npm run build` only — no dev servers, ever). Run a baseline build
   at your branch point FIRST and re-verify the numbers above before changing anything.
5. **No new npm dependencies** (production or dev), no new outbound content, no service-worker
   changes.
6. **MenuBar discipline.** Do not add, remove, rename, or re-order anything in the `menus` memo
   literal or its dependency array — `MenuBar.memoDeps.test.ts` verifies it mechanically. The
   mounted-flag setters go **inside the existing open callbacks** (the `openExportDialog`
   precedent, `MenuBar.tsx:778–783`), which adds no new memo deps. Do not touch the Select-menu
   block (Lane D's region) or the export/File-menu items (Lane B's region).
7. **No editor-command surface changes.** This lane adds, renames, and re-tiers **zero** command
   ids — laziness of a dialog's module is invisible to `editorCommandCatalogPin.ts`, the parity
   decisions table, and the automation manifest. Therefore: no parity deltas, no
   `automation:manifest`/`automation:agent-kit` regeneration, no `docs/generated/*` churn. If you
   find yourself needing any of those, stop — you have left the lane.
8. **Fail-safe direction for the chunk policy.** In §F4's reachability walk, an unresolvable or
   unknown module resolves to **eager** ('radix'/'icons', the preloaded chunk) — the conservative
   direction that preserves today's byte shape rather than silently unpreloading something the
   boot path needs.
9. **Do not edit** `PLAN.md`, `CHANGELOG.md`, `src/lib/automation/agent/agentCommandParityDecisions.ts`
   (orchestrator-owned; you report entry text and deltas — this lane's deltas are "none"),
   `package.json`, or `.github/workflows/ci.yml` (the bundle gate is already wired in CI as a bare
   `npx vite-node scripts/check-bundle-budget.ts` step named "Bundle-size budget"; it needs no new
   script alias). Do not run `git commit` amendments against other lanes' files; commit your own
   work in coherent chunks on your branch.
10. **Verification posture.** `npm run typecheck` MUST be clean (note: `scripts/*.ts` sit outside
    `tsconfig.json`'s include, but §F4's helper is imported by `vite.config.ts`, which IS included
    — so the helper is typechecked transitively, same as `scripts/sw-build.ts`). You MAY run
    scoped vitest on the test files this lane writes or directly edits
    (`npx vitest run <file> --no-file-parallelism`), nothing broader. No dev servers, no
    Playwright, no full suite — the orchestrator and owner run those.

## Design (suggested; deviate with a dated blockquote in DEVIATIONS)

### F1 — Baseline (first commit contains no code changes)

`npm run build` + gate at your branch point. Record the three gate lines verbatim in this file's
DEVIATIONS section as "measured baseline at branch point". If entry/boot/total differ from the
numbers above by more than ±1 kB, stop and re-verify the anchors before proceeding (another lane
may have merged ahead of you — the orchestrator decides resequencing, not you).

### F2 — MenuBar dialog group behind one lazy chunk

- New barrel `src/ui/dialogs/menuBarDialogs.ts`: re-exports the twelve dialogs (nothing else; a
  doc comment modeled on `EditorChrome.tsx`'s explains the boundary and names this spec).
- In `MenuBar.tsx`: replace the twelve static imports (`:115–126`) with twelve `lazy()` consts
  each resolving a **named export from that one barrel** — the playbook's barrel-lazy pattern, so
  Rollup emits a single `menuBarDialogs` chunk, not twelve slivers.
- One mounted flag for the whole group (`menuDialogsMounted`), following the `ExportDialog`
  mount-on-first-open precedent: every open callback for the twelve sets it; the render region
  wraps in one `<Suspense fallback={null}>` gated on the flag. **Hazard to design around:**
  `SavedSelectionDialog` mounts open-state-less (`:3923`, store-driven visibility). The mount
  condition must be the union `menuDialogsMounted || <every open flag>`, including the store's
  saved-selection flag via a subscription — enumerate every open path per dialog (menu item,
  palette, keymap-registry handler, automation bridge; they all funnel through MenuBar callbacks,
  but prove it per dialog rather than assuming).
- Idle prefetch: a small `prefetchMenuBarDialogs()` mirroring `AppShell.tsx:86–89`
  (`requestIdleCallback`, 2000 ms timeout fallback, run once from a MenuBar effect) so the chunk
  is warm from cache before the first click. The root `LazyBoundary` (`AppShell.tsx:321`) plus the
  `vite:preloadError` handler already cover chunk-load failure; add nothing.
- Existing tests: `MenuBar.test.tsx`, `MenuBar.colorRange.test.tsx` (and any other test that
  synchronously queries a dialog after an open gesture) may need sync `getBy*` → `await findBy*`
  adjustments. Those edits are in scope and behavior-preserving; run them scoped.
- Predicted: entry −6 to −9 kB gzip (boot moves identically; entry ⊂ boot). The IMP17 sweep's
  "~25 kB gzip" estimate for dialogs+palette was optimistic — do not chase it; report what you
  measure.

### F2b — CommandPalette lazy (OPTIONAL — owner call, see Open Questions)

Same pattern (`lazy` const + `commandPaletteMounted || commandPaletteOpen` + the same idle
prefetch). All opens are MenuBar-local state (`setCommandPaletteOpen` at `:1798`, `:2427`,
`:3596`, hub launchers), so the mount union is trivial. Predicted additional entry −3 to −5 kB
gzip. **Ship only if the orchestrator relays owner approval**; the palette is a keyboard-first
surface (Ctrl+K on a cold hub) and the first-open latency call is not this lane's to make. If not
approved, keep the palette import static and omit its prefix from §F5.

### F3 — Export codec statics go dynamic (the Lane-B insulation move)

In `src/lib/export/encode.ts`: delete the two static imports (`:3–4`); at the existing async call
sites, `const { encodeTiff } = await import('./tiff');` / `const { encodeBmp } = await
import('./bmp');` — exactly the `./pdf` pattern already in the file. No signature, caller, or
behavior changes; `bmp.ts` and `tiff.ts` have no other non-test importers (verified). This evicts
both codecs from `editor-core` (preloaded) into lazy chunks — a small boot win now (predicted −2
to −4 kB gzip), and the structural point of the round: **Lane B's 16-bit TIFF growth lands outside
the boot set by construction.** Keep this diff minimal and self-contained; Lane B edits the same
file after you and rebases over it.

### F4 — Reachability-aware `radix` / `icons` chunk membership

- New pure helper `scripts/chunk-policy.ts` (imported by `vite.config.ts`, the `sw-build.ts`
  precedent — no DOM, no I/O, injectable everything):

  ```ts
  export interface ChunkPolicyModuleInfo {
    readonly isEntry: boolean;
    readonly importers: readonly string[];        // static importers
    readonly dynamicImporters: readonly string[]; // not traversed
  }
  export type GetChunkPolicyModuleInfo = (id: string) => ChunkPolicyModuleInfo | null;
  /** True when a static-import chain links id to an entry module. Cycle-safe
   *  (seen set), memoized via the caller's cache, and fail-safe: unresolvable
   *  modules count as eager. */
  export function isEagerReachable(
    id: string, getInfo: GetChunkPolicyModuleInfo, cache: Map<string, boolean>,
  ): boolean;
  ```

- In `vite.config.ts`, `manualChunks(id)` becomes `manualChunks(id, { getModuleInfo })` and only
  the last rules change (`:208–209`): `@radix-ui` → `isEagerReachable(...) ? 'radix' :
  'radix-lazy'`; `lucide-react` → `'icons'` / `'icons-lazy'`. The `editor-core`, `litert-runtime`,
  `photoshop-vendor`, `hosted-vendor`, and `vendor` rules are untouched — the IMP17 sweep's
  instruction was "do NOT delete the rules outright, that undoes a documented cache win", and the
  two `*-lazy` names keep the evicted members in stable named cache chunks rather than smearing
  them across app chunks. One fresh `cache` Map per build (config-closure scope).
- Because `radix-lazy`/`icons-lazy` are, by construction, never statically imported by the entry
  graph, Vite emits **no modulepreload** for them: the bytes leave the boot set without leaving
  the offline precache. Verify against `dist/index.html` after building — if either name appears
  in a `<link rel="modulepreload">`, the reachability predicate is wrong; fix it, do not ship.
- Predicted: boot −9 to −14 kB gzip (radix ~9, icons remainder), entry unchanged. Run F4 **after**
  F2 lands in your branch so the reachability computation sees the post-dialog graph (a dialog-only
  Radix package would then fall out of the preloaded chunk automatically).

### F5 — Gate hardening (additive rules only)

In `scripts/check-bundle-budget.ts` + its test:

- `BundleReport` gains the boot-chunk source lists (read each boot chunk's `.js.map`, not just the
  entry's; a missing map for any boot chunk is an error, mirroring the existing entry behavior —
  the guard must not silently stop guarding).
- New `BOOT_FORBIDDEN_SOURCE_PREFIXES`, checked against the **union of boot-chunk sources** (which
  includes the entry chunk, so boot-level is strictly stronger than entry-level):
  the twelve `src/ui/dialogs/<Name>Dialog.` file prefixes from F2 — `ColorRangeDialog.` first,
  with a comment naming IMP17 A-8a — plus `src/lib/export/tiff.` and `src/lib/export/bmp.` from
  F3, plus `src/ui/layout/CommandPalette.` iff F2b shipped.
- Additionally evaluate the existing `ENTRY_FORBIDDEN_SOURCE_PREFIXES` against the same boot union
  (verified clean today against `editor-core`; vendor chunks contain only `node_modules` sources).
  This closes the blind spot where an IMP13-evicted graph could re-enter through the keymap →
  `editor-core` graph without touching the entry chunk. Keep the two constants separate — their
  comments carry different history.
- New rule: no chunk named `radix-lazy*` / `icons-lazy*` may appear in the modulepreload (boot)
  list — the mechanical form of F4's promise.
- Tests: each new rule fires on a hand-built fixture and stays silent on a clean one; existing
  fixtures updated mechanically for the report-shape change; the "budgets above measured baseline"
  test is untouched (constants didn't move).

### F6 — The headroom contract (the report's centerpiece)

After F1–F5, rebuild and re-run the gate. Your report publishes, and the orchestrator pins at
merge:

1. **Post-F baseline**: the three gate lines verbatim, plus a per-move table (move → entry Δ /
   boot Δ / total Δ, measured, with the build's chunk list for attribution).
2. **The contract**: lanes B and D are measured at their train checkpoints against the post-F
   baseline. Proposed allocation, to be finalized with the measured numbers: B and D together may
   spend at most the post-F **boot** headroom minus a 15 kB reserve, and at most the post-F
   **total** headroom minus a 10 kB reserve; B's TIFF codec growth is expected at ~0 boot cost
   (that is what F3 buys — if a checkpoint shows tiff/bmp back in a boot chunk, the new
   `BOOT_FORBIDDEN_SOURCE_PREFIXES` rule has already turned it red). A lane that breaches its
   checkpoint carves its own addition behind a lazy boundary (playbook §3: additions to lazy
   chunks are TOTAL-only); the constants are never raised mid-round.

## File ownership

**OWNED SURFACE — this lane may edit exactly these:**

- `src/ui/layout/MenuBar.tsx` — the twelve dialog imports → lazy consts, the mount flag + gated
  render region, the prefetch effect, (F2b: the palette equivalents). Nothing in the `menus`
  literal or its dep array.
- `src/ui/dialogs/menuBarDialogs.ts` *(new barrel)*
- `src/lib/export/encode.ts` — the two static imports → dynamic at the existing call sites, only.
- `vite.config.ts` — the `manualChunks` radix/icons rules + helper import, only.
- `scripts/chunk-policy.ts` *(new)* + `scripts/chunk-policy.test.ts` *(new)*
- `scripts/check-bundle-budget.ts` — additive rules per §F5; **constants read-only**.
- `scripts/check-bundle-budget.test.ts` — new-rule tests + mechanical fixture updates.
- `src/ui/layout/MenuBar.lazyDialogs.test.tsx` *(new)* — see Tests.
- Existing MenuBar/dialog tests **only** for sync→async query adjustments forced by F2.
- This spec file's DEVIATIONS section.

**Explicitly NOT yours** — read-only: budget/WASM/precache constants, `scripts/sw-build.ts`,
`index.html`, `package.json`, `.github/workflows/ci.yml`, `src/lib/keymap.ts`, `CanvasView.tsx`,
`useCanvasInteraction.ts`, `useDocumentIO.ts`, `src/lib/project/openRaster.ts`,
`src/lib/seamCarving.ts`, the twelve dialog component files themselves (their internals don't
change), `src/lib/export/tiff.ts` / `bmp.ts` (Lane B's surface), `EditorChrome.tsx`,
`AppShell.tsx`, `editorCommandCatalogPin.ts`, `agentCommandParityDecisions.ts`, `PLAN.md`,
`CHANGELOG.md`, `docs/generated/*`, `automation-agent-kit/*`.

**Predicted shared-file overlaps (declare-and-coordinate, orchestrator hand-merges):**

- `src/ui/layout/MenuBar.tsx` — **Lane B** (export/File menu items) and **Lane D** (quick-mask
  Select-menu/keymap wiring; possibly a new dialog). Region ownership: F owns the import block,
  lazy consts, mount flag, and dialog render region; B/D own their menu-item additions. If Lane D
  adds a new MenuBar dialog, it lands **statically** in D's lane and the orchestrator (or a
  follow-up) folds it into the barrel — F's barrel is additive-friendly by design.
- `src/lib/export/encode.ts` — **Lane B** (16-bit TIFF dispatch). F merges first with a minimal
  diff; B rebases over it and keeps the dynamic-import shape (its spec should inherit the rule:
  codec imports inside `encode.ts` stay dynamic).
- `scripts/check-bundle-budget.ts` / `.test.ts` — should be F-exclusive this round (Lane C's
  "byte admission" is engine-side GPU memory, a different subsystem). If C's spec claims this
  file, escalate to the orchestrator before either lane merges.
- `vite.config.ts` — F-exclusive this round as far as known; flag immediately if Lane E's hygiene
  moves claim it.

## Tests to write (ship with the lane; scoped runs allowed)

1. `scripts/chunk-policy.test.ts` — fake module graphs: direct static chain to entry → eager;
   reachable only through a dynamic edge → lazy; cycles terminate; unresolvable info → eager
   (fail-safe direction asserted by name); memo cache is honored (an info stub that throws on
   second lookup).
2. `scripts/check-bundle-budget.test.ts` additions — the boot-prefix rule fires when a forbidden
   source appears in a preloaded chunk's map (not just entry's); the entry-list-against-boot rule
   fires; the `radix-lazy`-preloaded rule fires; missing boot-chunk sourcemap fails loudly; clean
   fixture passes all three.
3. `src/ui/layout/MenuBar.lazyDialogs.test.tsx` — before any open gesture, none of the twelve
   dialogs is in the DOM; triggering an open (e.g. the Color Range command path used by
   `MenuBar.colorRange.test.tsx`) mounts and shows the dialog (async queries); after close, the
   group stays mounted (the ExportDialog behavior contract); the store-driven
   `SavedSelectionDialog` open path also mounts the group.

## Acceptance

From your worktree, in order: `npm run build` (baseline), `npx vite-node
scripts/check-bundle-budget.ts` (quote verbatim), implement F2–F5 in separate commits with a
rebuild + gate run after each move (the per-move Δ table comes from these), `npm run typecheck`
(clean), scoped vitest on the three test files above plus any MenuBar test you edited. Gate lines
for WASM and precache must remain verbatim-green after every move. Do not run dev servers,
Playwright, the full suite, or `npm install`.

## Report

(1) status per move (F1–F5 shipped/deviated/dropped; F2b shipped only with relayed owner
approval); (2) DEVIATIONS summary, each recorded as a dated blockquote below; (3) the F6 tables —
baseline, per-move Δs, post-F baseline verbatim, proposed contract numbers filled with measured
values; (4) explicit statement that TOTAL moved by +N kB chunk overhead and why that is expected;
(5) parity deltas: **none** (state it); (6) proposed CHANGELOG `[Unreleased]` entry text; (7)
files touched; (8) typecheck + scoped-test results, with unrun tests labeled unrun.

## Open questions (owner calls — do not decide in-lane)

1. **F2b palette laziness**: is mount-on-first-open latency (bounded by idle prefetch + SW cache)
   acceptable for the Ctrl+K command palette on a cold hub boot? Default if unanswered: **skip
   F2b**, ship F2 only.
2. **Checkpoint allocation between B and D**: if the post-F measured headroom is smaller than
   predicted and B+D's combined additions exceed the §F6 reserves, which lane yields first at the
   train checkpoint? (F's contract defines the mechanism; the priority order is an owner call.)

## DEVIATIONS

*(Implementer: record every falsified spec claim here as a dated blockquote, per
`docs/agents/spec-authoring.md`. Anchors below were verified 2026-08-06 by the spec author against
HEAD `2df78bf`; verify them again at your branch point before building on them.)*

### Anchor notes carried from spec authoring (2026-08-06)

- Gate constants 340/520/1050 kB at `scripts/check-bundle-budget.ts:42–44`; WASM totals
  38,500/11,800, raw-wasm 0/0, four approved LiteRT digests (`:61–70`); precache on-demand classes
  `raw-wasm/`, `litert-wasm/`, `.tflite` (`:120–121`). CI step "Bundle-size budget" runs the gate
  as bare `npx vite-node` — there is **no npm script alias**, and this lane adds none.
- Measured on the 2026-08-06 08:22 dist from HEAD `2df78bf`: entry 296.18, boot 499.64, total
  1017.10 kB gzip across 37 chunks. Boot set = `index` + `vendor` 67.10 + `editor-core` 93.41 +
  `radix` 32.33 + `icons` 10.63. Post-IMP14 memory figures (272/462/968) are stale.
- The twelve dialog imports sit at `MenuBar.tsx:115–126`; renders at `:3748–4054`;
  `SavedSelectionDialog` renders prop-less (`:3923`, store-driven). All twelve are
  MenuBar-exclusive. `ExportDialog` lazy precedent: `:141/:490/:778–783/:4028`.
  `CommandPalette` import `:110`, render `:3580`, MenuBar-exclusive.
- `encode.ts` static codec imports `:3–4`; async call sites `:209/:213/:313–314/:339–340`;
  in-file dynamic-import precedent `:182/:197/:212/:244/:292/:319/:345`. `tiff.ts` (321 lines) and
  `bmp.ts` (80 lines) have no non-test importers besides `encode.ts`. Both currently ride the
  preloaded `editor-core` chunk.
- `manualChunks` at `vite.config.ts:193–211`; keymap→`editor-core` rule `:197`; blanket radix/icons
  rules `:208–209`. Lazy-only Radix members of the preloaded chunk, verified by importer
  classification: scroll-area 30.0, slider 23.0, context-menu 13.6, popover 12.0, tabs 6.4,
  separator 1.1 kB pre-minified. `react-select` is **eager** (hub `ProjectsSection`, `CanvasView`,
  MenuBar all use `<Select`) — do not expect it to move.
- IMP17 A-8a wording at `imp17-a-green-loop.md:123–130`. The existing entry-prefix list was
  checked against `editor-core`'s sourcemap: **clean**, so the §F5 boot-level evaluation of the
  entry list is safe to land.
- `tsconfig.json` includes `src` + `vite.config.ts` only; `scripts/chunk-policy.ts` is typechecked
  through the `vite.config.ts` import chain (the `sw-build.ts` precedent). One prior lane found
  `node_modules/.bin` empty in a worktree — if `npm run typecheck`/`npx vite-node` cannot resolve
  binaries, use the package entry points directly (`node node_modules/typescript/bin/tsc --noEmit`,
  `node node_modules/vite-node/vite-node.mjs …`) rather than installing anything.
- **Deferred candidates recorded, not moved** (restructures needing a helper/codec module split
  and touching Lane-A/D-adjacent files): `src/lib/project/openRaster.ts` (51.1 kB pre-minified in
  entry; mixed sync helpers `isOpenRasterFile`/`openRasterDownloadName` + async codec, imported at
  `useDocumentIO.ts:55–63` and `CanvasView.tsx:183–185`) and `src/lib/seamCarving.ts` (19.4 kB
  pre-minified; `CanvasView` + `wholeLayerFilterRegistry`). Estimated ~7–8 kB gzip combined entry
  headroom for a future round.

### Implementation deviations

> **F1 — measured baseline at branch point (implementation, 2026-08-06):** branch `imp19-f` at
> `c5e7ff4`, fresh `npm run build` + `npx vite-node scripts/check-bundle-budget.ts`, quoted
> verbatim:
>
> ```
> Bundle-size budget OK: entry index-Bi4LBxww.js 296.18 kB, boot 499.64 kB, total 1017.11 kB gzip (budgets 340.00 kB / 520.00 kB / 1050.00 kB); shape guard clean.
> WASM budget OK: 37766.00 kB raw / 11458.50 kB gzip across 4 files (budgets 38500.00 kB raw / 11800.00 kB gzip); approved path/hash allowlist clean; raw-wasm 0 files / 0.00 kB.
> Install precache OK: 40 URLs, no raw-wasm/ / litert-wasm/ / .tflite assets warmed at install.
> ```
>
> Matches the spec's HEAD-`2df78bf` numbers within +0.01 kB total (1017.10 → 1017.11; entry and
> boot byte-identical) — inside the ±1 kB tolerance, so no resequencing needed. Anchor re-checks
> at this branch point: twelve dialog imports at `MenuBar.tsx:115–126` (confirmed), all twelve
> MenuBar-exclusive by non-test import grep (confirmed; `SizeOnlyDialog`'s secondary export
> `SizeFields` is imported only by `DocumentSizeDialog.tsx`, itself in the group — no eager
> leak); `encode.ts` statics `:3–4` with async call sites `:209/:213/:313–314/:339–340`
> (confirmed); `manualChunks` radix/icons rules at `vite.config.ts:208–209` (confirmed); gate
> constants/WASM/precache at `check-bundle-budget.ts:42–44/:61–70/:120–121` (confirmed).

> **F2b SKIPPED per owner call F-1 (implementation, 2026-08-07):** the orchestrator relayed the
> owner default — the CommandPalette stays eager this round; its prefix is accordingly absent
> from §F5's list.

> **F2 measured smaller than predicted (implementation, 2026-08-07):** entry −5.90 kB gzip
> (predicted −6 to −9). The twelve-dialog `menuBarDialogs` chunk emitted once, not preloaded;
> the mount gate is the union `menuDialogsMounted || <14 open flags> || savedSelectionDialog !==
> null` because four open paths flip flags inline in the `menus` literal (Open Recent…/Image
> Size…/Content-Aware Scale…/Canvas Size…, untouchable per constraint 6) and one is
> store-driven — a latch `useEffect` keeps the group mounted after close (the ExportDialog
> contract). `RecentFilesDialog`'s JSX moved up beside the other eleven so ONE gated Suspense
> region covers the group (Radix portals — sibling order is inert). `MenuBar.memoDeps.test.ts`
> passes unmodified: zero new captured bindings in the memo bodies, zero dep entries.

> **F3 measured −1.38 kB gzip boot (implementation, 2026-08-07):** below the −2 to −4 predicted;
> entry exactly 0.00 (the codecs rode `editor-core`, not entry — the spec said as much). The two
> `encodeBmp` ternary sites use `(await import('./bmp')).encodeBmp(…)` inline rather than a
> hoisted destructure so the BMP module loads only when the BMP branch is taken; `encodeTiff`
> hoists per the spec inside `encodeTiffExport` (its only consumer).

> **F4 falsified two of six predicted lazy Radix members (implementation, 2026-08-07):**
> `react-context-menu`, `react-popover`, `react-scroll-area`, `react-tabs` moved to `radix-lazy`
> (7.14 kB gzip chunk; boot −5.69). `react-slider` and `react-separator` stayed eager because the
> eager `src/ui/primitives/index.ts` barrel statically re-exports `Slider`/`Separator` — the
> walk is module-granular, and a barrel edge makes every re-exported module entry-reachable
> regardless of which exports eager code uses. Same mechanism, larger effect on icons: **no
> `icons-lazy` chunk emitted at all** (the `icons` chunk hash is byte-identical to baseline) —
> every lucide icon reaches entry through the `lucide-react` package barrel that MenuBar imports
> statically. The icons half of the rule ships anyway: it is correct, costs nothing, and starts
> working the moment an icons-only-lazy graph exists. Export-granular classification (or direct
> per-icon imports in app code) is recorded as a possible future round, not attempted here.
> Entry moved +0.03 kB (chunk-graph jitter). The spec's suggested per-id reverse walk gained a
> soundness refinement: only *definitive* results are memoized — a `false` computed under a
> truncated cycle back-edge is path-dependent and caching it would poison the shared memo (unit
> test pins this with the A⇄B-plus-entry graph walked from both ends).

> **F5 shipped as specced (implementation, 2026-08-07):** `BOOT_FORBIDDEN_SOURCE_PREFIXES`
> (twelve dialog prefixes, `ColorRangeDialog.` first with the IMP17 A-8a note, + `bmp.`/`tiff.`),
> boot-union evaluation of the existing entry list (entry chunk skipped there to avoid double
> reporting one offense), the `icons-lazy`/`radix-lazy` preload ban, and loud missing-map errors
> per boot chunk. Constants untouched; failure output gains one explanatory line; success lines
> byte-stable. Hardened gate runs green against the real post-F4 dist — IMP17 A-8a is landed.

> **Test adjustments (implementation, 2026-08-07):** `MenuBar.colorRange.test.tsx` gains a
> `beforeAll` barrel prime plus `await act(async () => {})` settles after the open gesture (the
> mocked dialog now mounts through the lazy group; assertions unchanged). Without the prime, the
> first test in the file raced vite-node's first-transform of the one unmocked group member
> (`SavedSelectionDialog`'s graph). `MenuBar.test.tsx` needed NO changes (it never queries
> dialog DOM after an open gesture; all twelve remain module-mocked and the mocks intercept
> through the barrel). New `MenuBar.lazyDialogs.test.tsx` uses the real Radix dialogs plus a
> sentinel-stubbed `TextLayerDialog` to observe group mount/latch, with the `AppShell.test.tsx`
> ResizeObserver stub (the real Dialog primitive's close-button tooltip poppers need it in
> jsdom).

> **Infra note (implementation, 2026-08-07):** mid-session the Edit/Write tool hook path timed
> out repeatedly ("PreToolUse hook did not respond before its timeout"); per the orchestrator's
> instruction those edits were applied as exact-match python3 replacements through Bash. One
> such scripted edit mis-anchored on the file's FIRST `return {` (inside `hostedArtifactBoundary`)
> and re-indented too much of `vite.config.ts`; it was caught by `git diff --stat`, reverted via
> `git checkout`, and re-applied correctly — the committed diff is the minimal 21+/5− one. The
> returned config literal deliberately keeps its concise-form member indentation under the new
> block body so every member line stays diff-stable for the merge train.

### F6 — measured table and headroom contract (implementation, 2026-08-07)

Per-move gate lines (each from `npm run build` + `npx vite-node scripts/check-bundle-budget.ts`
in this worktree; kB = 1000 bytes):

| Move | Entry kB gzip | Boot kB gzip | Total kB gzip |
|------|--------------|--------------|---------------|
| F1 baseline (`c5e7ff4`) | 296.18 | 499.64 | 1017.11 |
| F2 dialog barrel | 290.28 (−5.90) | 493.75 (−5.89) | 1019.16 (+2.05) |
| F3 codec dynamics | 290.28 (±0.00) | 492.37 (−1.38) | 1019.86 (+0.70) |
| F4 radix reachability | 290.31 (+0.03) | 486.68 (−5.69) | 1021.38 (+1.52) |
| F5 gate hardening (script-only; fresh-build re-measure) | 290.31 (±0.00) | 486.69 (+0.01) | 1021.37 (−0.01) |
| **Net post-F** | **290.31 (−5.87)** | **486.69 (−12.95)** | **1021.37 (+4.26)** |

TOTAL grew +4.26 kB across the lane — that is per-chunk overhead from four new lazy chunks
(`menuBarDialogs`, `tiff`, `bmp`, `radix-lazy`) and is expected and correct per the playbook
§3: splitting relocates bytes off the boot path; it never shrinks their sum.

**Post-F baseline (verbatim, fresh build at `77037e3`'s tree):**

```
Bundle-size budget OK: entry index-CGUWSuLl.js 290.31 kB, boot 486.69 kB, total 1021.37 kB gzip (budgets 340.00 kB / 520.00 kB / 1050.00 kB); shape guard clean.
WASM budget OK: 37766.00 kB raw / 11458.50 kB gzip across 4 files (budgets 38500.00 kB raw / 11800.00 kB gzip); approved path/hash allowlist clean; raw-wasm 0 files / 0.00 kB.
Install precache OK: 45 URLs, no raw-wasm/ / litert-wasm/ / .tflite assets warmed at install.
```

**Headroom contract for the train checkpoints (measured numbers):**

- Boot headroom 520.00 − 486.69 = **33.31 kB**; minus the 15 kB reserve → **lanes B + D may
  together add at most 18.31 kB gzip to the boot set**, measured at Checkpoint 1.
- Total headroom 1050.00 − 1021.37 = **28.63 kB**; minus the 10 kB reserve → **B + D together
  at most 18.63 kB gzip total**.
- Entry headroom (informational): 340.00 − 290.31 = 49.69 kB.
- B's TIFF codec growth is expected at ~0 boot cost: `tiff16.` must load behind the F3 dynamic
  boundary, and the new `BOOT_FORBIDDEN_SOURCE_PREFIXES` rule turns any boot-chunk reappearance
  of `tiff.`/`bmp.` red mechanically (B adds its own `tiff16.` prefix entry per the ownership
  table). A lane that breaches its checkpoint carves its addition behind a lazy boundary;
  budget constants are never raised mid-round.
