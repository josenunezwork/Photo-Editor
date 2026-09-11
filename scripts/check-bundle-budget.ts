import { createHash } from 'node:crypto';
import { existsSync, readFileSync, readdirSync } from 'node:fs';
import { basename, relative, resolve } from 'node:path';
import { gzipSync } from 'node:zlib';

import { MANUAL_CHUNK_SOURCE_PINS } from '../vite.config';
import {
  WORKER_OUTPUT_FILE_KINDS,
  workerOutputFileName,
  type WorkerOutputFileKind,
} from './chunk-policy';
import { buildCspMetaValue, type CspBuildMode } from '@/lib/security/cspPolicy';

// SECTION MAP (ADR 0068 — deliberately large; do not split for size)
//   1. Boundary Evaluator Imports       — Import markers and deferred evaluators compose the standalone artifact checks once.
//   2. Budget Rationale and Limits      — Measured policy, byte fences, approved WASM, and adjustment history stay auditable together.
//   3. Source Pins and Forbidden Graphs — Source-path pins and eager/boot exclusions define the expected bundle shape.
//   4. Chunk and Precache Routing       — Chunk-name fences, on-demand paths, roots, and extensions share install-cost policy.
//   5. Agent Artifact Fence             — Reserved roots and forbidden literals keep provider credentials and companions unshipped.
//   6. Report Contracts and Policy Evaluation — Bundle, WASM, and precache report shapes feed their pure evaluators.
//   7. JavaScript Bundle Evaluation     — Byte budgets and source-shape checks produce one ordered diagnostic list.
//   8. Distribution Readers and CLI     — Dist scanners, report readers, diagnostics, and process exit share filesystem context.
// Search for "── N." to jump. Readers that parse this file as text: ui/layout/MenuBar.commandPaletteBoundary.test.ts.
// ─────────────────────────────────────────────────────────────────────────────

// ── 1. Boundary Evaluator Imports ─────────────────────────────────────────────

// This script is also directly runnable. Mark the imported evaluator so it
// does not execute its own CLI report while the central gate is composing it.
process.env.COMMAND_PALETTE_BOUNDARY_IMPORTED = '1';
const { evaluateCommandPaletteArtifact } = await import('./check-command-palette-boundary');
process.env.SEGMENTATION_BOUNDARY_IMPORTED = '1';
const { evaluateSegmentationLazyArtifact } = await import('./check-segmentation-lazy-boundary');
process.env.PROJECT_MISSION_BOUNDARY_IMPORTED = '1';
const { evaluateProjectMissionLazyArtifact } = await import('./check-project-mission-boundary');

// ── 2. Budget Rationale and Limits ─────────────────────────────────────────────

// Bundle-size budget over the STANDALONE production build's JavaScript.
//
// vite.config.ts's `chunkSizeWarningLimit: 900` only prints a warning — the
// build still exits 0 while an overweight entry chunk sails past it. This
// script turns a size regression into a hard CI failure.
//
// Reconciled 2026-08-04 (IMP13 Lane D), after Lanes A + B split the automation
// library and the editor chrome out of the boot path. Measured on that build
// (`npm run build`, node `gzipSync`, kB = 1000 bytes, matching vite's report):
//   • entry chunk (`assets/index-*.js`):                269.05 kB gzip
//   • boot-critical set (entry + index.html preloads):  455.46 kB gzip
//   • all `dist/assets/*.js` combined:                  953.51 kB gzip across 31 chunks
//
// What each budget means — they answer different questions:
//   • ENTRY fences the hub's cold boot. 340 kB is ~26% above the measured
//     269.05: room for normal churn, red before an eagerly-imported subsystem
//     lands. Lowered from 420 (the pre-split monolith's fence) so the win the
//     splits bought cannot silently erode back.
//   • BOOT fences everything index.html loads before first paint (the entry
//     `<script>` plus every `<link rel="modulepreload">`). ENTRY alone would
//     miss a regression that merely shuffles weight into a preloaded vendor
//     chunk.
//
//     WHAT BOOT DOES NOT COUNT, and it is not a small remainder. Its input is
//     index.html — the entry `<script>` and the `<link rel="modulepreload">`
//     set, read in `readBundleReport` — so it counts what the STATIC entry
//     graph pulls and nothing else. A chunk reached by `import()` is absent
//     from both, and `lazy()` plus an unconditional render is exactly that:
//     the tree mounts it on the first render pass with no condition that can
//     fail, so the browser fetches it on every cold load while BOOT reports
//     zero for it. Measured on the 2026-09-11 standalone build, from the gate's
//     own figures:
//       BOOT, as fenced .................. 533.15 kB / 13 chunks
//       + AutomationRoot's static closure  140.13 kB / 15 chunks
//       + prefetchEditorChrome's warm ..   130.77 kB /  9 chunks
//       = fetched on every cold load ..... 804.04 kB / 37 chunks
//     That is +50.8% over the fenced figure, and 104.04 kB above the 700 kB
//     BOOT cap itself. Good to the kilobyte, not the hundredth: two builds of
//     the same source gave 533.16/804.07 and 533.15/804.04, because content
//     hashes are themselves bundled bytes. Both roots are declared in
//     STARTUP_RESIDENT_DYNAMIC_ROOTS with the file:line that makes them
//     unconditional, and `summarizeStartupResidency` re-derives the total on
//     every gate run so the number stays honest as the tree changes.
//
//     What actually bounds those bytes today is PRECACHED, not BOOT: every
//     startup-resident chunk is under `assets/`, so all 804.04 kB is inside the
//     1111.69 / 1126 kB install figure, which is the tightest fence in this
//     file. `evaluateStartupResidency` arm 2 is what keeps that true — the one
//     way out of it is a startup-resident chunk under a first-use root, where
//     no byte fence prices it correctly.
//
//     The rule this implies, which is the reason any of it is written down:
//     `lazy()` on an unconditionally rendered root is a CHUNK BOUNDARY, NOT A
//     DEFERRAL. It moves parse off the critical path — a real and worthwhile
//     win — and it buys BOOT headroom the user never receives. So it is not a
//     way to fit new startup work under this cap. Make the render conditional,
//     or accept the work as startup cost and justify it as startup cost.
//   • PRECACHED fences all JavaScript every standalone visitor downloads at
//     install. It inherited the former TOTAL fence's 1050 kB, which had that
//     exact install-cost meaning. Repriced to 1080 kB at IMP24 integration
//     against a measured 1065.21 kB: shipping Agent Run (ADR 0024) moved
//     195.65 kB into the on-demand segment but left +32.45 kB behind — ~7 kB
//     of genuinely shared protocol/policy code that a precached consumer also
//     imports, and ~25 kB of chunk-fragmentation cost from carving a 190 kB
//     feature out of Rollup's automatic chunking pool. Both were traced to
//     live import chains; no dead code remained. Two alternatives were
//     measured and rejected: content-based agent-lazy routing (1246 kB, far
//     worse — Rollup merges agent modules into shared chunks without the
//     manualChunks force) and further splitting (adds ~0.34 kB overhead per
//     new chunk, so it costs more than it recovers). ~5.8 kB was recovered by
//     deferring procedure-skill instantiation.
//
//     Repriced to 1115 kB on 2026-08-14 after the shipped-artifact browser
//     guard proved that Rollup had named a boot-reachable Jobs/checkpoint
//     shared chunk `agentRunLimits` and the `agentRun*` prefix rule had hidden
//     it under `agent-lazy/`. The app therefore downloaded those bytes during
//     boot but excluded them from install precache, so an ordinary offline
//     reload could fail before Project Hub mounted. Replacing the prefix rule
//     with exact reviewed names and putting the interactive checkpoint parser
//     behind its real first-use boundary measured 1102.04 kB precached and a
//     3.24 kB on-demand checkpoint chunk. The rejected alternatives were to
//     weaken the early-request test, leave the boot dependency uncached, add a
//     path exception that made `agent-lazy/` lie, or defer the durable Jobs
//     coordinator and break automatic queued-job resume. 1115 kB leaves
//     12.96 kB measured headroom for ordinary churn. Do not raise this again
//     without the same measured justification.
//   • ON_DEMAND fences the separately emitted Agent Run segment. It is not
//     install-time cost, but lazy loading is not permission for unbounded
//     growth; 430 kB caps the provider-free workspace with measured headroom
//     (repriced from 300 at AX3 and from 355 by owner decision on 2026-09-03;
//     see ON_DEMAND_JS_GZIP_BUDGET_BYTES for both measured arguments).
//
// IF THIS GATE JUST WENT RED, READ THIS BEFORE RAISING A NUMBER.
//
// The usual right answer is not "the budget is too tight" — it is "this landed
// on the wrong path". The eager/on-demand split is the lever, and this codebase
// already leans on it hard: ~5.7 MB gzip of reachable WASM, a 16.4 MB LiteRT segmentation
// model, and Agent Run's ~225 kB all ship without costing a single install-time
// byte, via PRECACHE_ON_DEMAND_PATH_SEGMENTS. That is far more weight than
// every precached chunk combined.
//
// So the default for a new heavy or optional surface — anything Pro-only,
// rarely opened, or large — is an on-demand segment, not an eager import and a
// bigger fence. A budget exemption by feature category ("Pro does not count")
// is the one thing to avoid: it is a hole that widens, because every feature
// eventually finds a reason to be optional.
//
// BOOT is the number to defend hardest. It is what a user waits for before
// first paint, so raising it slows the app for everyone — including people who
// never open the feature that needed the room. Entry and precache regressions
// are recoverable by re-routing; a boot regression is paid on every cold load.
//
// Defend it for what it measures, though, and know what that is. BOOT is the
// *fenced* part of the cold load, not the whole of it: 533.15 of the 804.04 kB
// the 2026-09-11 build actually fetches before the visitor has asked for
// anything. The rest arrives through two `lazy()` roots the initial tree mounts
// unconditionally, which is a chunk boundary and not a deferral — the BOOT
// bullet above has the breakdown, STARTUP_RESIDENT_DYNAMIC_ROOTS has the
// declarations, and the gate prints the total on every run. The consequence for
// this paragraph: "it stayed under BOOT" is not the same claim as "it did not
// slow the cold load", and re-routing startup work through an unconditionally
// rendered lazy root moves the number without moving the wait.
//
// Raising a budget is allowed. It costs a measured argument, in this comment,
// with the alternatives you rejected and their numbers — see the PRECACHED
// paragraph above for the shape. That cost IS the mechanism: it is what stops a
// fence drifting upward one convenient kilobyte at a time. If the argument is
// good, make it and raise the number.
//
// One decision is open and deliberately not taken here: the Automation panel's
// lazy chunk graph is still precached, worth roughly 27% of the precache
// budget. Moving it on-demand is not a build tweak — it decides whether that
// surface works offline before a user has ever opened it, which is a product
// promise for an app whose premise is running with no backend. That wants an
// ADR, not a config edit.
//
// Shape guard: byte budgets cannot see a single careless `import` that drags a
// split subsystem back into the entry chunk while staying under the cap. The
// entry chunk's sourcemap must therefore contain no sources from the
// directories Lanes A and B evicted.
const KB = 1000;
export const ENTRY_GZIP_BUDGET_BYTES = 340 * KB;
// IMP53 raised BOOT from 520 to 521 kB. The measured argument, per the rule above:
//
// Consolidating the eleven duplicated per-tool metadata records into
// `src/model/toolRegistry.ts` moved boot from 519.62 to 520.05 kB (+0.43). The
// bytes are not new — they are relocated. Before, the tool metadata shipped
// TWICE: one copy in editor-core (boot) and a second in EditorChrome (lazy),
// verified by grepping both chunks for 'Magnetic Lasso'. Now one copy exists,
// and it lands in boot because `keymap.ts` needs `toolForKey` at startup, so the
// shared module resolves into a boot chunk. Total shipped JS moved +0.09 kB
// while one duplicate copy of the labels was eliminated. That duplication was
// not theoretical: the two copies had already drifted on Bucket Fill's name, and
// a shortcut published in the help dialog dispatched to nothing.
//
// Alternatives tried, with numbers:
//   • Dropped 8 redundant `paintChipLabel` fields (all equalled the label): -0.02 kB.
//   • Collapsed five derivation passes into one loop: 0.00 kB (gzip noise).
//   • Replaced the three single-consumer 26-entry records (status, shortcut-help,
//     paint-chip labels) with accessors: -0.03 kB. Kept — leaner and no worse to read.
//   • Deriving the sentence-case shortcut-help labels from the canonical ones
//     instead of storing them: rejected. It saves ~0.05 kB by making user-visible
//     copy implicit, and 'Clone stamp' and 'Direct Selection (edit path anchors)'
//     are not derivable anyway, so it buys a rule with two exceptions.
//
// Recorded here as the identified follow-up, and WITHDRAWN at IMP55 after being
// measured: `KEYBOARD_SHORTCUT_SECTIONS` is ~1 kB of help-dialog copy in boot,
// and the note claimed its only non-test consumer, MenuBar, was lazy. It is not.
// `dist/assets/index-*.js.map` lists `src/ui/layout/MenuBar.tsx` among the ENTRY
// chunk's sources, so moving the table to its own module relocates bytes into a
// module the entry still pulls: measured at IMP55, boot went 522.12 -> 522.24 kB,
// i.e. 0.12 kB WORSE, and the split was reverted. Do not spend a day on this
// again without first checking which chunk MenuBar is actually in.
//
// Repriced to 522 kB at IMP55 against a measured 521.22 kB, and precache to
// 1116 kB against 1115.04 kB. What was bought, and what each piece cost:
//   • +1.02 kB precached (0.00 boot): `src/lib/export/pngWriter.ts`, an exact
//     RGBA8 PNG writer. The project writers encoded layer pixels through a 2D
//     canvas, whose backing store is premultiplied 8-bit, so straight-alpha RGB
//     was quantized by alpha on every `.gimpshop` / `.ora` save — measured in
//     Chromium on the produced PNG's IDAT, 25 of 33 samples came back wrong and
//     `(200, 100, 37, 1)` came back as `(255, 0, 0, 1)`. It is precached but NOT
//     booted: both project writers and the export path load it with a dynamic
//     import, which took it out of the modulepreload set (7 preloads -> 6) and
//     recovered 1.02 kB of the first measurement's 1.49 kB boot regression.
//   • +0.11 kB boot: routing unscaled transparent PNG *export* through the same
//     writer. Same defect, same fix, and nothing is resampled on that path so
//     the canvas was pure loss. Scaled exports still use the canvas.
//   • +0.11 kB boot: selection-mask byte accounting in `Selection.ts`, which the
//     store bills at history-push time. Boot-resident because history push is.
//     It stops a 512 MB undo budget from under-counting by a full-resolution
//     Float32Array (96 MB on a 6000 x 4000 document) per selection state.
// Alternatives measured and rejected: leaving the export path on the canvas
// (saves 0.11 kB and boot is still over, so it buys nothing while keeping a
// known data-loss path); folding the accounting into a lazy module (the store
// is boot, so it would follow it back in).
//
// Precache repriced again in the same milestone, 1116 -> 1118 kB against a
// measured 1117.10 kB, for the `recipes.ts` decomposition. Splitting the
// 3,123-line god module into 13 modules named for what they hold cost
// +2.06 kB gzip of install-time bytes for zero new code. Where it went, and
// where it did not:
//   • NOT per-chunk overhead. Rollup first emitted five extra chunks; naming
//     the catalog back into one `recipe-catalog` chunk in vite.config.ts took
//     the build 66 -> 62 chunks and moved the total by 0.03 kB. Kept anyway,
//     for the request count.
//   • NOT the ten internal symbols the split had to promote to cross-module
//     exports (three numeric caps, two patterns, five small helpers).
//   • It is the module boundaries themselves: what used to be one file Rollup
//     could shake as a unit is now thirteen, and a consumer chunk that reached
//     one corner of the old file now carries whole modules.
// The trade is 2.06 kB gzip of install cost against a file that 42 non-test
// importers had to read in full to use any part of, and whose contents ranged
// from localStorage persistence to LLM prompt copy. Every importer is now
// pointed at the specific module it needs, and `recipes.surfacePin.test.ts`
// (831 kB of pinned schemas, capability tables, rendered markdown and exact
// validation errors) went through the split byte-identical.
// Repriced 522 -> 524 kB by the owner during the Agent-experience (AX) program,
// against a measured 521.25 kB (0.75 kB headroom). Boot is the budget this file
// defends hardest and the reasons above stand, so the argument is recorded in the
// same measured form:
//   * What forced it: `assets/toolRegistry-*.js` is BOTH a modulepreload and an
//     install-precached chunk (verified in `dist/index.html` and
//     `dist/precache-manifest.json`), so a byte added there is charged twice. AX28's
//     demonstration compiler must mint its witness synchronously at command commit
//     inside `editorStore.ts`, which lands in exactly that chunk. Its forecast band
//     is +0.63 to +0.89 kB, so at the expected figure BOOT goes red at 522.14 while
//     PRECACHE, with 1.65 kB free, would still have passed. The prior amendment
//     called install-precache "the real and larger overrun"; that is true of
//     magnitude and false of which fence breaks first.
//   * AX15a (the standing project brief) is built, verified, and measured at
//     +0.79 kB boot. It is held back deliberately, but a 0.75 kB fence cannot even
//     hold the decision open.
//   * What it costs a user: 2 kB gzip more before first paint, once, then cached.
//     On a slow connection that is tens of milliseconds; it is not free and it is
//     not a rounding error either.
// Alternatives measured and rejected: cutting AX28 to ~3 mint sites (~0.45 kB) still
// overran the old fence and drops supersession, which is the feature's load-bearing
// piece -- paying a real capability cost to save bytes we can afford; and there is no
// lazy boundary to hide the synchronous mint behind, which is what makes this a
// budget decision rather than a chunking one.
// OUTSTANDING DEBT against this reprice, recorded so the next person to consider
// moving this fence sees the bill first. Of the +0.90 kB of boot growth on
// 2026-08-28, +0.77 kB is AX15a: `LibraryProjectBriefV1` types, the `libraryDb`
// brief/decision validation (the caps and the strict field rejection), and three
// `libraryStore` actions. **No user can reach any of it.** Its only consumer, AX15b
// (the project-surface editor and run-time inheritance), is deferred, so today the
// validation guards data that cannot exist. Two ways this resolves, and only two:
//   * AX15b ships. The bytes then serve a reachable feature and the debt is paid --
//     this is the expected outcome and the reason the code was kept rather than
//     reverted.
//   * AX15b is abandoned. Then AX15a is dead weight on every cold load and should be
//     REMOVED, not left to rot behind a fence that was raised for it.
// Do not let a third outcome happen quietly: AX15a still sitting here, unreachable,
// while some later lane cites this reprice as precedent for its own.
// RF1 owner authorization, 2026-09-08: raise 524 -> 528 kB after the exact
// Node 24.20 integrated artifact bf2a3067 measured 524.73 kB (12 preloads).
// The Library extractions already recovered 4.38 kB against their matched
// control; further small chunk merges would couple unrelated cache units.
// This changes only the acceptance threshold, not emitted bytes or residency.
// The 4 kB allowance is 0.76% of the prior cap and leaves 3.27 kB of measured
// headroom. Other aggregate, source-shape, privacy and WASM fences are unchanged.
// RF2 follows the owner's authorization to raise justified size limits in this
// refactor program. After the first-use moves (manual geometry planner and
// inline text projection), final c49f3022 measured 528.92 kB standalone and
// 530.47 kB hosted. The synchronous native input/splice validation, styled
// draft history, checked text replacement and manual command admission must
// be ready when the edit arrives. The neutral geometry codec was separated
// from optional Agent chunks, fixing offline manual editing without making
// those optional graphs boot-reachable.
// Calibrate 528 -> 531 kB against the final three-mode artifacts: the largest
// observed boot is 530.47 kB, leaving 0.53 kB of bounded headroom. This is not
// permission to move first-use work into boot. Install, optional-family,
// source-shape, privacy and WASM limits stay intact.
// Owner decision, 2026-09-09: raise the boot allowance to 700 kB for development
// headroom. The recorded RF2 maximum above is 530.47 kB, leaving only 0.53 kB
// under 531 and 169.53 kB under the new cap. After considering 650 kB and
// 1000 kB, the owner explicitly chose 700 kB. This is a budget policy change,
// not a new startup-performance measurement: emitted bytes and loading paths
// do not change. Optional and dormant graphs retain their first-use requirements;
// entry, precache, on-demand, source-shape, privacy and WASM guards stay intact.
export const BOOT_GZIP_BUDGET_BYTES = 700 * KB;
// Repriced again, 1118 -> 1120 kB, against a measured 1117.97 kB (0.03 kB headroom) partway
// through the Agent-experience (AX) program. Nothing here is one lane's fault: AX13's shared
// `icons` chunk growth (+0.09 kB, an unrelated new icon import), the ADR 0060 fourth authority
// profile literal the orchestrator added to unblock AX17 (+0.09 kB), and the ordinary
// content-hash cascade every merge causes across the ~65 precached URLs (a handful of hundredths
// of a kB each, because renamed hashes shift the precache manifest's own string bytes) had, by
// this point, spent all but three hundredths of a kilobyte of the last reprice's 0.90 kB
// headroom. None of it is a new precached *feature* — no new precached chunk exists, and every
// raw chunk byte count not named above is unchanged — it is accounting overhead from a program
// landing 25+ lanes in series. Two kB of headroom buys the remaining AX lanes (AX17's authority
// wiring, AX18, and five more queued) room to land without every one of them needing its own
// stop-and-measure cycle over hundredths of a kilobyte. Alternative rejected: hold the line and
// force each remaining lane to prove a 0.00 kB precache delta — already tried for AX13 and AX17,
// and it makes an ordinary icon import or a type-union literal an escalation-worthy event, which
// is a worse trade than two kilobytes of one-time install cost across the whole program.
// Repriced 1120 -> 1122 kB in the same owner decision, against a measured 1118.35 kB.
// The AX28 witness bytes land in the dual-membership `toolRegistry` chunk described
// above, so they are charged here as well as to boot; raising boot alone would move
// the red line here instead of removing it. This keeps the two fences moving together
// for the one chunk that belongs to both.
// Repriced 1122 -> 1124 kB (owner decision, 2026-09-01), against a measured 1123.39 kB.
// What bought it: IMP62 wave 4a's three correctness fixes — scopes no longer plot transparent
// pixels as opaque black (a false 0-IRE floor colorists read as black point), the four Auto
// enhance commands no longer silently no-op on adjustment layers, and library size figures no
// longer omit archived version tiles while a delete now frees bytes in-session. Total 1.53 kB
// gzip. No new precached chunk exists — the bytes landed inside `index`, `toolRegistry`, and
// `ProjectAutomationWorkspace`, so there was nothing structural to evict. Alternative rejected:
// claw back 1.5 kB by deferring a boot-resident module, which trades a hot-path indirection for
// hundredths of a kilobyte — the same trade the 1120 -> 1122 note already rejected. The gate did
// its job here: it forced this to be a recorded decision instead of silent drift.
// Repriced 1124 -> 1126 kB (owner decision, 2026-09-01) against a measured 1124.68 kB.
// **This is the SECOND reprice in one day** (1122 -> 1124 -> 1126, +4 kB), recorded here
// deliberately so the next one is visibly the third and has to justify a trend rather than an
// increment. What bought it: IMP62 wave 4b — the Curves keyboard route (a keyboard-only user
// could previously never create a control point), the Layers treegrid honouring the Left/Right/
// Home/End contract its own markup advertises to assistive tech, the history timeline's roving
// tab stop (also removing 121 focus-triggered full-canvas previews), the trust dial no longer
// promising authority the saved operation policy overrides, the status bar telling the truth in
// Quick Mask, and the inline text editor no longer showing two texts at once. 1.29 kB gzip.
// Eviction was investigated and rejected as unavailable, not skipped: no new precached chunk
// appeared, the growth is boot-resident (statusBar, CanvasView, panel keyboard handlers), and
// AgentTrustDial already lives in agent-lazy. If a third reprice is proposed, do the eviction
// lane first — a ceiling that only ever rises is not a budget.
export const PRECACHED_JS_GZIP_BUDGET_BYTES = 1126 * KB;
// ── ON_DEMAND, 355 -> 430 kB. Owner decision, 2026-09-03 (Canvas Reply). ──
//
// The governing argument for the number below. The AX 300 -> 355 argument that
// follows it is kept as the history the measurement is taken against, on the
// PRECACHED precedent above: a fence carries every reprice it has had.
//
// Measured at the reprice: the Agent on-demand family totals **350.81 kB of
// 355.00** gzip with CR3b's canvas rail landed and pinned — agent-lazy 333.06,
// agent-review-lazy 4.91, agent-brief-lazy 4.70, agent-learn-lazy 8.14. That is
// 4.2 kB of headroom.
//
// Eviction was done first, not skipped. A sourcemap audit of the whole family
// found **no module duplication anywhere in it** and no dead code worth
// deleting — the largest removable candidate measured 0.26 kB. CR3b's own new
// code is 5.6 kB; another 3.7 kB is CR3a substrate (release token, taste ledger
// V2) that had already shipped and only became reachable when the rail imported
// it. There is nothing left to take out.
//
// The remaining Canvas Reply lanes' own estimates sum to roughly 50-80 kB
// (cr3c <=1, cr4 5-8, cr6 7.5, cr7 ~5, cr5a 8-13, cr8 4-7, cr9 23-39) against
// those 4.2 kB. So the playbook's fix order (docs/agents/bundle-audit.md §5.7:
// move the module behind a real first-use gesture -> delete duplication ->
// escalate with the measurement, never raise the number in-lane) is **exhausted
// at step 2 for this family**: every module here already sits behind the Agent
// Run open gesture and is runtime-cached by the service worker after first use.
// Step (iii) is the escalation, and this is it.
//
// What the fence actually prices, and therefore what 430 buys. Every
// `agent-*-lazy/` root is on PRECACHE_ON_DEMAND_PATH_SEGMENTS and none is
// modulepreloaded by index.html, so these bytes are the **first-use fetch cost
// of a surface the visitor has explicitly opened** — not install cost, and not
// boot cost. A visitor who never opens Agent Run pays zero, on every load, and
// a visitor who opens it once pays it once. That is a different kind of byte
// from the two fences this reprice deliberately does NOT move:
// PRECACHED_JS_GZIP_BUDGET_BYTES stays at 1126 and BOOT_GZIP_BUDGET_BYTES stays
// at 524. Boot is the binding fence for this program (CanvasView.tsx,
// CanvasActionsContext.tsx and AppShell.tsx are boot-resident, and no
// on-demand eviction buys boot a single byte); raising this number does not
// give any lane permission to spend there.
//
// And it does not dissolve the per-lane discipline. bundle-audit §5.2's
// stop-and-escalate rule is unchanged: a lane measuring **more than 2 kB gzip**
// on any fence stops and escalates to the orchestrator before landing,
// whatever headroom this constant reports. The fence having room is not
// permission — that sentence survives every reprice this file has had.
//
// ── Where 355 came from (AX3, kept as history) ──
//
// The Agent-experience (AX) program repriced ON_DEMAND from 300 to 355 kB.
// The measured argument, per the rule above:
//
// Measured at the reprice: 293.29 kB across the five `agent-*-lazy/` roots,
// after seventeen AX lanes landed. Forecast for the seventeen remaining lanes:
// 53.04 kB expected (41.17 low / 69.10 high), priced lane by lane against the
// landed lanes' own measured bytes-per-line rather than estimated — the model
// reproduces `agent-brief-lazy` to within 0.9% and AX5/AX6 to within 4%.
// 293.29 + 53.04 = 346.33, plus 8.67 kB of margin = 355.
//
// Where the bytes go. ~41 kB is the seventeen specced lanes. ~12 kB is code
// ALREADY WRITTEN and sitting unmounted: AX22's verification pair, AX24's
// autonomy pair, AX7's track record, AX27's taste ledger, AX30's critic,
// AX6's `AssignmentsStrip`, AX11's `RunRefineCard`. That half is not
// speculation — it is a bill with a due date. AX6 measured 0.00 kB at landing
// and charged 3.10 kB two lanes later when AX9 wired it. Unmounted is
// deferred, not free, and a fence that ignores the deferred half goes red for
// reasons already known today.
//
// The margin is sized from where the error actually lives. Compression
// modelling is accurate; line-count estimation for unwritten code is not, and
// in this repo it errs low in one direction — three lanes forecast 2-4.5x
// their own spec estimates. Four lanes (AX13, AX17, AX29, AX32) forecast above
// 3.78 kB, the largest AX lane ever landed, so they are extrapolations beyond
// the calibration range; 8.67 kB covers those four coming in ~44% over.
//
// What this trade buys, and its honest cost. Every `agent-*-lazy/` root is on
// PRECACHE_ON_DEMAND_PATH_SEGMENTS and none is preloaded by index.html, so this
// chunk costs ZERO at install and ZERO at boot: only an operator who opens
// Agent Run pays it. That operator's first Agent Run fetch grows by up to 55 kB
// gzip — about 19%, roughly half a second on a slow connection, on a click that
// already fetches 293 kB. Real, and not excused by nobody else paying it.
//
// Alternatives measured and rejected:
//   • Staging to 330 kB for Rounds 3-4 and re-measuring: two fence arguments
//     where the evidence supports one, and the second would arrive with less
//     information than this one has.
//   • Holding at 300 by deferring the AX25 and AX26 mounts: recovers ~2.5 kB,
//     but concentrates a ~6.9 kB indivisible charge onto a lane with no spec —
//     the AX6 shape at scale, which is what put this fence under pressure.
//
// Two things this reprice deliberately does NOT do. It does not raise
// PRECACHED (0.20 kB free) or BOOT (0.86 kB free): seven forecast lanes overrun
// those, and NOT ONE of their overrunning bytes lands on this fence — they are
// structural placement errors that a bigger number here would only ratify, and
// they need routing and spec fixes instead. And it does not excuse any lane
// from its own stop-and-escalate clause: a lane that measures 2.94 kB against
// its own 2.0 kB trigger still stops and reports. The fence having room is not
// permission.
// Creative Continuity, 2026-09-06: 430 -> 487 kB. The owner delegated all
// program decisions to the integrating root; this is the measured owner-level
// decision after all six waves are mounted, not speculative feature headroom.
// Same Node 26.3 / npm 11.16 baseline 47bf4888 -> product a65b4cf4:
// entry 291.842 -> 292.805; boot 518.708 -> 523.606; install 1028.640 ->
// 1042.403; Agent 405.090 -> 483.900; non-Agent 348.038 -> 348.692 kB gzip.
// Production/dependency sources in the later main baseline 22720d98 match
// 47bf4888. The Agent delta is +78.810 kB, principally agent-run +51.800
// and agent-project +22.857 for continuous correction, native proof/lifecycle,
// instruments/directions, explicit examples and complete per-photo series.
// The real emitted sourcemap inventory contains no duplicated source module.
// Fix order: these graphs already load through the user's Agent first-use
// gesture; splitting again only relocates this aggregate. No duplicate graph
// is available to delete. All shape, static-precache, source and WASM checks
// pass. The new constants leaf remains under the existing agent-lazy root
// and fixes actual artifact initialization; it creates no eager import edge.
// Accept ceil(483.900 + 2.5) = 487 for build/hash churn. Opening Agent Run
// pays the added optional bytes. The measured +4.898 boot and +13.763 install
// kB are separately charged under their unchanged fences; this reprice never
// excuses eager residency. Entry, boot, install, non-Agent and WASM budgets
// remain unchanged. Evidence: .codex/north-star-creative-continuity.md.
// Creative Partner, 2026-09-07: 487 -> 637 kB. Owner decision (“up ceiling”)
// after the CP00–CP19 continuation landed on codex/creative-partner at b2bf1cbb.
// Same Node 24.20 gate: entry 200.85; boot 523.45 (green, unchanged 524 fence);
// install 1069.09 (green); Agent 633.66; non-Agent 349.66 kB gzip. The Agent
// delta since the pre-CP baseline 3e291cfe (485.00) is +148.66 kB and is live
// Creative Partner code: the Ask host, assignment coordinator/lifecycle/modes,
// canonical contracts, native proof and streaming, regions, taste, provider
// adapter and covered exploration, context storage/UI, series runtime/review,
// demonstration and Activity. Read-only sourcemap attribution
// (/private/tmp/cp-claude-evidence/root-findings.md R34): zero source modules
// ship in more than one chunk; every candidate cut re-lands inside this same
// fence because the code is fetched only when Ask opens; the jobs database
// already sits in install precache; the only other exits are precache
// (forbidden for an optional surface) or the non-Agent root with 1.54 kB of
// headroom, which would misname the fetcher. Boot was repaired to green by
// first-use loading instead (approved-mask authority, palette synonyms,
// regional blur), so this reprice never excuses eager residency. Legacy
// creative surfaces stay until public parity (no route is retirement-ready).
// Accept ceil(633.66 + 2.5) = 637 for build/hash churn. Entry, boot, install,
// non-Agent and WASM budgets remain unchanged. Evidence:
// .codex/cp-execution-ledger.md § final gate and closeout.
//
// Creative Partner wave 3, 2026-09-07: 637 -> 642 kB. Owner decision (“reprice
// to 642”) after the wave-3 gate on c290711e measured Agent 639.16 kB gzip
// (agent-lazy 575.69; the other five Agent chunks unchanged). Read-only
// sourcemap attribution against the last push 07524bb1
// (/private/tmp/cp-claude-evidence/final-gate-c290711e/bundle-attribution.log,
// root-findings R90): +5.48 kB gzip-scaled, 489 -> 492 modules, zero removed,
// zero duplicated — three new modules for the protected-area controls, copy
// and registry (1.91), the canvas host’s protection and retained-draft wiring
// (1.32), and the rest spread over the Ask surface and the Creative Partner
// library (coverage preflight, stage composition, registry per-path admission,
// proof accounting, series settlement). All of it is fetched only when Ask
// opens. The one dormant candidate — the W1 raster-carrier native strategy
// made unreachable by the masked-row promotion — is a source removal for a
// follow-up lane, not a fence argument. Accept ceil(639.16 + 2.5) = 642 with
// the same churn margin as the previous reprice. Entry (green), boot (green,
// 524), install, non-Agent and WASM budgets remain unchanged. Evidence:
// .codex/cp-execution-ledger.md § Wave 3 landed and final gate.
export const ON_DEMAND_JS_GZIP_BUDGET_BYTES = 642 * KB;
// Agentic builds retain the same first-use roots and accounting as the offline
// artifacts, but their reviewed browser-responder surface has a measured mode
// premium. A169's unchanged Agentic baseline measured 661.55 kB, already
// above the common 642 kB fence. RF1 snapshot 085f72fb measured 663.79 kB:
// +2.24 kB from the refactor. The owner authorized repricing on 2026-09-08.
// A169 standalone had 642 - 638.23 = 3.77 kB of headroom; preserving that
// margin gives ceil(663.79 + 3.77) = 668, with 4.21 kB measured headroom.
// Select solely from the built artifact's exact CSP markers below, never
// from build-time environment state.
export const AGENTIC_ON_DEMAND_JS_GZIP_BUDGET_BYTES = 668 * KB;
// Optional editor surfaces must remain measured even though they deliberately
// avoid the install path. This is an aggregate (rather than a feature-size
// exemption): a new first-use root has to be explicitly named below and pays
// against the same fence. The 2026-08-17 baseline is 201.13 kB gzip after the
// exact no-options LiteRT call proved its threaded and JSPI pairs unreachable
// and the local Batch Treatment matcher moved behind first use. A 220 kB fence
// preserved routine headroom without erasing either distribution win. Raw
// decoder bytes retain their stricter dedicated WASM gate.
//
// ── 220 -> 232 kB. Owner decision, 2026-09-03 (Canvas Reply, north-star
// §11.14). This one is NOT the usual reprice, and the difference is the whole
// argument: it does not buy room for new code. ──
//
// The same change that raises this number lowers PRECACHED_JS by more than it
// raises this one. The 22 whole-layer CPU filters (CLAHE, non-local means,
// SLIC, low-poly, anisotropic Kuwahara, …) and the 21 pixel-op modules only
// they import were already behind a first-use `await import()` — CS3a-1's
// single door in `pixelOps/wholeLayerFilterActions.ts` — but with no on-demand
// route they still emitted into `assets/` and were warmed into every install.
// Reserving `whole-layer-filters` (chunk-policy.ts) and pinning them into it
// measured, on this tree:
//
//   install-precache   1123.03 -> 1110.81 kB gzip  (-12.22)
//   non-Agent on-demand 216.42 ->  229.12 kB gzip  (+12.70)
//
// So this is a **relocation from install cost to first-use cost, not a size
// win**: the 0.48 kB the sum grew is per-chunk framing, exactly as
// docs/agents/bundle-audit.md §3 says splitting always behaves. What changes
// for a person is that a visitor who never opens Image > Filters stops paying
// ~12 kB gzip at install, and a visitor who does opens it pays one fetch that
// the service worker then runtime-caches. The honest cost is the other half of
// that sentence: a COLD first open with no network now degrades where the
// filters previously worked offline. Layer > Merge is deliberately NOT part of
// the trade — `exposureFusion`, `focusStack` and `imagePyramid` stay in the
// install-precached `whole-layer-pixel-ops` chunk.
//
// Why the fence has to move at all, given that the totals barely did: at 220
// the moved bytes simply do not fit (229.12 > 220.00), and the alternative to
// moving the fence is not moving the code — which leaves the 12 kB in every
// install for no benefit. 232 restores roughly the headroom this aggregate had
// before the move (2.88 kB measured here, against 3.58 kB before it), and
// deliberately not more: it is sized for routine chunk-hash churn, not for the
// next feature.
//
// It is therefore NOT a budget for pending work. `editor-coach-lazy` (CR8's
// Guard) is charged to this same aggregate and estimates 4-8 kB; 2.88 kB does
// not cover it, and this reprice does not pretend to. CR8 still stops and
// escalates under bundle-audit §5.2's 2 kB rule, and its room has to come from
// an eviction or its own owner decision.
//
// Alternatives measured and rejected:
//   • Leave the registry install-precached. Costs every visitor ~12 kB of
//     install for a menu most never open, and gives up the only clean precache
//     unlock the byte-runway audit found (north-star §11.14).
//   • Move the Merge trio too, to reach the 14.84 kB the whole
//     `whole-layer-pixel-ops` chunk weighed. Rejected: those three are reached
//     from CanvasView's own merge `await import()`, not through the registry
//     door, so they are not covered by this argument — and un-precaching them
//     would break a cold offline merge for 2.53 kB.
//   • Reprice to a rounder 240 and stop thinking about it. Rejected for the
//     reason the PRECACHED comment above gives: a ceiling that only ever rises
//     is not a budget, and the next lane should meet a fence, not a cushion.
//
// ── 232 -> 240 kB. Owner decision via north-star §11.31, 2026-09-04 (Canvas
// Reply CR8c, `editor-coach-lazy`). This one DOES buy room for new code, and
// says so. ──
//
// `editor-coach-lazy` — the editor Guard: its command-keyed evidence cache, the
// two verified auto-enhance correction candidates, the keyless suppression
// memory and the one line that renders them — was reserved on 2026-09-03 in
// both `PRECACHE_ON_DEMAND_PATH_SEGMENTS` and `NON_AGENT_ON_DEMAND_JS_ROOTS`,
// with the note above that the then-2.88 kB of headroom "does not cover it, and
// this reprice does not pretend to". Measured at CR8c's base the aggregate was
// 229.45 of 232.00 — 2.55 kB free. The root measures 7.62 kB gzip
// (23,668 raw, one chunk), and the family measures 237.24 after the lane, so
// 0.17 kB is chunk-hash churn outside the root.
//
// Fix order first, per docs/agents/bundle-audit.md §5.7.
//   (i) Move it behind a first-use gesture — already true. The whole graph is
//       reached through exactly one door, CanvasView's
//       `lazy(() => import('./editor-coach-lazy/EditorGuardSurface'))`, taken
//       only after a committed editor edit. Nothing here is warmed at install
//       and nothing is modulepreloaded.
//  (ii) Delete duplication — audited 2026-09-04 over the sourcemaps of every
//       chunk in this family. Absent: no source path appears in two chunks
//       anywhere in the build, the dead `studio/delivery/` graph is already
//       tree-shaken to 0.00 kB, and the new root's own sourcemap contains
//       exactly its nine pinned modules and nothing else.
// (iii) Escalate — this comment.
//
// What the fence is actually holding. 133.38 kB of the 229.45 (58%) is
// `litert-wasm/`: two hash-pinned emscripten glue files, one relaxed-SIMD and
// one compat, selected at runtime by LiteRT's own `loadWasmOnce`. No browser
// fetches both and no lane can shrink either. The next 42.86 is Creative
// Studio, 17.38 local segmentation, 12.69 the CPU filters moved here on
// 2026-09-03. Authored, lane-influenceable code is ~87.6 kB, so the old
// headroom was 2.9% of the movable half.
//
// The only >= 5 kB eviction available, and why it is refused. Dropping the
// compat LiteRT pair frees 66.72 kB gzip of JS and 9.33 MB of WASM — and
// removes local segmentation from every browser without relaxed SIMD. A byte
// gate does not get to make that call.
//
// N is measured, not forecast. CR8's spec estimated 4-7 kB and this repo's
// estimates err low (the AX reprice recorded three lanes at 2-4.5x their own
// figure), so the estimate was never pre-approved. N = ceil(229.45 + 7.79 +
// 2.55) = 240 — today's headroom carried forward unchanged, so the reprice is
// headroom-neutral: sized for chunk-hash churn, not for the feature after CR8.
//
// What a person pays. Zero at boot and zero at install: `editor-coach-lazy/`
// is on `PRECACHE_ON_DEMAND_PATH_SEGMENTS` and no `<link rel=modulepreload>`
// names it. An editor user's first Guard interaction fetches one 7.62 kB chunk,
// which the service worker then runtime-caches. The honest cost is the one the
// filters move accepted: a cold first Guard with no network degrades — to no
// Guard line at all, never to an unmeasured claim.
//
// Alternatives measured and rejected.
//   - Hold at 232 and evict 5 kB. No such set exists above 1 kB except the
//     LiteRT compat cut; every intra-family move is fence-neutral by
//     construction (ten roots, one number) and costs ~0.17 kB of framing per
//     new chunk.
//   - Charge the Guard to `agent-lazy` (36.69 kB free). Dishonest: §5.3 routes
//     by fetcher, and no Agent Run workspace is open when a hand edit commits.
//   - Charge it to install-precache (3.42 kB free after this lane). Makes an
//     optional coach mandatory for everyone, reversing the 2026-09-03 trade.
//
// What this reprice deliberately does not do. It does not move
// `PRECACHED_JS_GZIP_BUDGET_BYTES` or `BOOT_GZIP_BUDGET_BYTES`, and it does not
// relax §5.2: a lane measuring above 2 kB on the SHARED parts of this aggregate
// still stops and escalates. CR8c's own shared-part delta was 0.17 kB, and its
// install-precache delta 0.93 kB — both under the stop, and the second only
// after the three pins the lane's own commit records. The
// fence having room is not permission. A later, separate decision splits this
// constant into a vendor-runtime fence (`litert-wasm` + `raw-wasm`, ~135 kB)
// and an editor-first-use fence (the ten `*-lazy` roots, ~100 kB), so a LiteRT
// security patch and an editor feature stop consuming each other's room.
// ── 240 -> 348 kB. Owner decision via north-star §11.38, 2026-09-05 (Canvas
// Reply cr-precache-evict). This one pays for a RELOCATION, like the 220 -> 232
// argument two blocks above and unlike the 232 -> 240 one — at eight times the
// scale, and this time the install fence is what moves. ──
//
// Why it was done at all. cr9's inert half adds +3.23 kB to install precache and
// its reachable half about +1.67 kB more; with cr8's +0.93 the 1126 kB install
// fence would have been crossed before Phase D. A read-only attribution of the
// precached family at cr8's build found ZERO duplicated modules across the whole
// build and no dead code, so docs/agents/bundle-audit.md §5.7's step (ii) was
// exhausted — and the PRECACHED constant's own stacked comment had already said
// that a third reprice must do the eviction lane first, because "a ceiling that
// only ever rises is not a budget". This is that lane. The install fence stays
// at 1126 and gains ~103 kB of room; this constant pays for it.
//
// The two graphs that moved, and why each was honest to move.
//
//   • `project-automation-lazy/` — the project automation workspace and the
//     three treatment surfaces it hosts (AI Treatment, Full Project Request,
//     Local Region Cleanup), 96.16 kB gzip in one chunk over 35 pinned modules.
//     It was ALREADY behind `AutomationWorkspaceHost`'s
//     `lazy(() => import('@/ui/automation/projectMission/ProjectAutomationWorkspace'))`
//     and had been since it shipped; it was warmed into every install only
//     because a chunk with no on-demand route emits into `assets/`. Exactly the
//     `whole-layer-filters` shape, at eight times the weight.
//   • `agent-provider-lazy/` — the OpenAI-shaped provider seat
//     (`responsesProtocol`, `openaiSmoke`, `openaiBrowser`,
//     `openaiBrowserApiResult`, `visionGrid`), 11.95 kB gzip in one chunk. This
//     one needed real work rather than a pin: seven static import sites in
//     `AutomationPanel.tsx` and `AutomationBridge.tsx` became `await import()`
//     at their asynchronous call sites, and the two things those consumers need
//     SYNCHRONOUSLY moved to always-precached homes instead of being awaited —
//     the model name to `provider/providerDefaults.ts` and the run-event guard
//     to `recipe/bridge.ts`, beside the event name it validates.
//
// Measured on this tree, before -> after both evictions:
//
//   install-precache   1123.42 -> 1020.51 kB gzip  (-102.91)
//   non-Agent on-demand 237.38 ->  345.43          (+108.05)
//   entry               289.35 ->  289.36          (+0.01)
//   boot                515.84 ->  515.85          (+0.01)
//   Agent on-demand     393.96 ->  394.01          (+0.05)
//
// So this is a **relocation from install cost to first-use cost, not a size
// win**: the sum grew 5.14 kB, which is per-chunk framing for two new roots plus
// the re-grouping around them, exactly as bundle-audit §3 says splitting always
// behaves. Neither entry nor boot moved, and no precache eviction ever buys boot
// a byte.
//
// N is measured, not forecast: N = ceil(345.43 + 2.55) = 348. The 2.55 kB is the
// headroom this aggregate had before the lane (237.38 of 240.00 = 2.62) carried
// forward, so the reprice is headroom-neutral — sized for chunk-hash churn, not
// for the next feature. cr9 gets its room from the INSTALL fence this lane
// opened (~103 kB), and still owes its own §5.2 accounting there.
//
// What a person pays, stated plainly because it is the real cost. Zero at boot
// and zero at install: both roots are on `PRECACHE_ON_DEMAND_PATH_SEGMENTS` and
// no `<link rel=modulepreload>` names either. The honest half is the same one
// the filters move accepted, and it is larger here: a COLD FIRST open of the AI
// Treatment, Full Project Request or Local Region Cleanup workspace with no
// network now fails until the browser has been online once, and so does a cold
// first use of the Automation panel's mock provider harness. After one online
// visit the service worker runtime-caches both roots and offline behaviour is
// what it was. This is not a new shape for that surface: Local Region's LiteRT
// engine and the Batch Treatment matcher (`project-mission-lazy/`) were already
// un-precached, and `ProjectMissionWorkspaceBoundary.tsx` already catches
// exactly this failure one level down with "The local matcher needs to load once
// while you're online."
//
// Alternatives measured and rejected.
//   - Raise `PRECACHED_JS_GZIP_BUDGET_BYTES` a third time instead. Refused by
//     that constant's own comment, which is the reason this lane exists.
//   - Pin only the six workspace entry modules. MEASURED on this lane's first
//     build: it moves 63.48 kB and leaves the other 38 members of the one
//     baseline chunk in install precache, because Rollup does not follow a
//     manual chunk's exclusive dependencies into it. The pin list is 35.
//   - Pin the nine members of that chunk that a precached consumer statically
//     imports (`referenceImages/types`, `referenceImages/encodedImage`,
//     `image/encodedDimensions`, `provider/localPlanningFailure`,
//     `project/projectVisualAnalysis`, `spatial/regionSuggestionText`,
//     `project/memory/procedureSkillRetrieval`, `projectMission/projectMissionModel`,
//     `shared/BatchTreatmentJourney`). Refused: each has a precached fetcher, so
//     pinning them reds `evaluatePrecacheStaticImportBoundary` — correctly. They
//     stay warmed, which is why the drop is 102.91 and not the chunk's 100.57
//     plus the seat's 9.52 in isolation.
//   - Charge `agent-provider-lazy` to the Agent family (36 kB free there).
//     Dishonest by §5.3: the seat's reason for existing is the Automation
//     panel's harness, reached with no Agent Run workspace open. Stated in full:
//     `agent/agentProviderTurn.ts` — emitted under `agent-lazy/` — is a SECOND
//     static consumer of the Responses protocol, so an opened Agent Run also
//     fetches this root. That is a shared fetcher, not an Agent-family root, and
//     pricing it against the Agent fence would charge Agent Run for a harness it
//     does not own.
//   - Take the `.psd` graph too. It measures 103.58 kB gzip here
//     (`photoshop` 15.20 + `photoshop-vendor` 88.38) behind one static importer
//     in `bulkIngest.ts`, and it is the next eviction if one is ever needed. NOT
//     taken now: this lane's job was to open room for cr9, that is done, and
//     un-precaching PSD import is a separate product decision about a file
//     format people open offline.
//
// What this reprice deliberately does not do. It does not move
// `PRECACHED_JS_GZIP_BUDGET_BYTES` or `BOOT_GZIP_BUDGET_BYTES` — it exists so
// the first of those does not have to move — and it does not relax §5.2: a lane
// measuring above 2 kB on the shared parts of this aggregate still stops and
// escalates. The fence having room is not permission.
// ── NON_AGENT_ON_DEMAND, 348 -> 351 kB. Orchestrator, 2026-09-05 (Canvas Reply Wave 1, north-star §11.39). ──
//
// The eviction lane sized 348 as ceil(345.42 + 2.5): the measured aggregate after the two
// install-precache evictions plus a 2.5 kB margin for chunk-hash churn. In the same wave
// cr7c's Cut 2 (the ring assist on the segmentation root) charged +2.58 kB — above its own
// ≤ 1.8 kB estimate and the 2 kB per-lane clause, reported and accepted — and consumed that
// margin exactly: the stacked wave measured 348.01. So the constant is set once more from the
// measured stack, by the same rule (N = ceil(348.01 + 2.5) = 351): headroom-neutral, sized
// for churn, not for the next feature. Nothing here excuses the next lane's 2 kB clause.
export const NON_AGENT_ON_DEMAND_JS_GZIP_BUDGET_BYTES = 351 * KB;
// A169's unchanged Agentic baseline measured 353.56 kB, already above the
// common 351 kB fence. RF1 snapshot 085f72fb measured 354.24 kB (+0.68 kB).
// The same owner-authorized reprice uses ceil(354.24 + 2.5) = 357, preserving
// the established churn margin. Standalone and hosted retain 351 kB.
export const AGENTIC_NON_AGENT_ON_DEMAND_JS_GZIP_BUDGET_BYTES = 357 * KB;
// WASM is measured separately from JavaScript so a binary cannot hide outside
// every gate. The current standalone baseline is the only two LiteRT binaries
// reachable by loadLiteRt(path): 18,702,115 bytes raw / 5,677,239 bytes gzip.
// These fences leave roughly 2% / 3% routine packaging headroom.
export const TOTAL_WASM_RAW_BUDGET_BYTES = 19_100 * KB;
export const TOTAL_WASM_GZIP_BUDGET_BYTES = 5_850 * KB;
// ADR 0011's qualification candidate is not distribution-cleared. Any emitted
// decoder artifact under raw-wasm/ therefore fails closed until a separately
// reviewed, notice-corrected prebuilt artifact justifies non-zero budgets.
export const RAW_WASM_RAW_BUDGET_BYTES = 0;
export const RAW_WASM_GZIP_BUDGET_BYTES = 0;
// Path + digest allowlist for every WASM binary the product is permitted to
// distribute today. Size budgets catch growth; this manifest catches a small,
// renamed, or path-unclassified binary that would otherwise fit beneath them.
// Update only with the licence/provenance review for that exact prebuilt file.
export const APPROVED_WASM_ARTIFACTS = {
  'litert-wasm/litert_wasm_compat_internal.wasm':
    '5255c8ad06eabdbd2522cdebf6b22fc10faf74625c23a49b9e072570cd1fa41c',
  'litert-wasm/litert_wasm_internal.wasm':
    '7280cf4471774867e385e6c3cd53e2b45e2975b80fea338fff4ef359b0865614',
} as const satisfies Readonly<Record<string, string>>;

/** Exact same-origin LiteRT distribution; extra loader variants fail closed. */
export const APPROVED_LITERT_RUNTIME_ARTIFACTS = {
  'litert-wasm/NOTICE.txt': 'bef2e981426cc57227b35f19faf93170a071b01956ee25b7d061bfc12bb028a4',
  'litert-wasm/litert_wasm_compat_internal.js': '4d8f894b7883654fd6e8439730aa41e79ceaab7d19184fc4f1f0b0f1a2a2c8a5',
  'litert-wasm/litert_wasm_compat_internal.wasm': '5255c8ad06eabdbd2522cdebf6b22fc10faf74625c23a49b9e072570cd1fa41c',
  'litert-wasm/litert_wasm_internal.js': '68efb69f770e3f76aff36a377de629ca496c131b86ac0f0f4b592a1543a898eb',
  'litert-wasm/litert_wasm_internal.wasm': '7280cf4471774867e385e6c3cd53e2b45e2975b80fea338fff4ef359b0865614',
} as const satisfies Readonly<Record<string, string>>;
// NOT the whole of src/lib/automation: canvas pixel ops and the command
// manifest legitimately keep `agent/`, `core/`, `spatial/`, and the two small
// recipe plumbing files (`executionGate`, `editorCommands`) in entry — that is
// the shape Lane A shipped. The prefixes below are the graphs the lanes
// actually evicted.
// ── 3. Source Pins and Forbidden Graphs ───────────────────────────────────────

export const SHIPPED_FORBIDDEN_SOURCE_PREFIXES = [
  // Frontier M7 stage A: the task-success benchmark is test-and-harness-only.
  // Scan every emitted Rollup chunk so an accidental lazy import cannot ship
  // the benchmark while still satisfying the narrower entry/boot guards.
  'src/lib/automation/benchmark/',
] as const;

export const ENTRY_FORBIDDEN_SOURCE_PREFIXES = [
  // IMP13 Lane A: LLM provider protocols load with the lazy AutomationRoot.
  'src/lib/automation/provider/',
  // IMP13 Lane A: procedure/project graphs live in the automation chunks.
  'src/lib/automation/procedure/',
  'src/lib/automation/project/',
  ...SHIPPED_FORBIDDEN_SOURCE_PREFIXES,
  // IMP13 Lane B: the 105 kB recipe catalog is menu-action data, fenced out of
  // the entry chunk and out of the whole boot set.
  //
  // Corrected 2026-09-11, because the rationale this comment used to give was
  // stale and flattering. It said the catalog is "loaded on demand inside
  // MenuBar's callbacks", which reads as "a visitor who never opens that menu
  // never fetches it". That is not what ships. `assets/AutomationRoot-*.js`
  // carries a top-level `import{…}from"./recipe-catalog-*.js"` — a real static
  // edge, not a callback — and AutomationRoot is rendered unconditionally by
  // the first render pass (AppShell.tsx:642). So the catalog's 20.08 kB gzip is
  // startup-resident on every cold load, through the one door these prefixes do
  // not watch. The prefixes below are still correct and still load-bearing:
  // they keep the catalog out of ENTRY and out of BOOT, which is what a source
  // prefix can do. They were never able to keep it out of the cold load, and
  // the fix is at the mount site, not here. See STARTUP_RESIDENT_DYNAMIC_ROOTS.
  //
  // It was one `recipes.ts`, so a file-level
  // prefix fenced the whole catalog. IMP55 split that god module into modules
  // named for what they hold, and every importer was repointed at them — which
  // would have left this rule guarding an orphan barrel while the catalog itself
  // walked into the entry chunk through any of the new names. Each piece is
  // fenced by name instead, so adding a module to the catalog means adding it
  // here too (deliberately: a new catalog module is exactly the thing that
  // should have to justify itself).
  'src/lib/automation/recipe/recipes.',
  'src/lib/automation/recipe/agentCapabilities.',
  'src/lib/automation/recipe/agentCommandSchema.',
  'src/lib/automation/recipe/agentPlaybook.',
  'src/lib/automation/recipe/builtInRecipes.',
  'src/lib/automation/recipe/designerLoopTaskPacks.',
  'src/lib/automation/recipe/llmToolManifest.',
  'src/lib/automation/recipe/recipeMarkdown.',
  'src/lib/automation/recipe/recipeSchemas.',
  'src/lib/automation/recipe/recipeStats.',
  'src/lib/automation/recipe/recipeStorage.',
  'src/lib/automation/recipe/recipeTypes.',
  'src/lib/automation/recipe/recipeValidation.',
  'src/lib/automation/recipe/recipeVariables.',
  // IMP13 Lane B: the panel graph loads with the lazy EditorChrome barrel.
  'src/ui/panels/',
  // IMP16 Lane F: the photographic merges (Exposure Fusion / Focus Stacking) are
  // hundreds of lines of float-pyramid math behind two Layer-menu commands. They live
  // under src/lib, which CanvasView makes reachable from the eager entry path, so only
  // the `await import()` at the call site keeps them out of the hub cold boot. Without
  // a shape guard, one absent-minded static import silently undoes that for every user
  // who never runs a merge.
  'src/lib/pixelOps/exposureFusion.',
  'src/lib/pixelOps/focusStack.',
  'src/lib/pixelOps/imagePyramid.',
  // IMP17 Lane I: the EXIF capture-metadata parser rides the lazy bulkIngest chunk
  // (its only import site). The entry-reachable libraryDb.ts deliberately declares its
  // own string cap locally instead of importing this module — a static edge from
  // libraryDb would re-pin the parser into the entry chunk.
  'src/lib/library/captureMetadata.',
  // IMP19 Lane B (2026-08-07): the 16-bit deep-color TIFF codec (ADR 0017) is
  // reached only through `await import()` inside encode.ts's deep dispatch. A
  // static edge would drag the deep writer into every boot that never exports
  // 16-bit, so the module is fenced out of the entry chunk by prefix, following
  // the exposureFusion/captureMetadata precedent.
  'src/lib/export/tiff16.',
  // CS3a-1 bundle repair: the 22 whole-layer CPU filters (CLAHE, non-local
  // means, SLIC, low-poly, anisotropic Kuwahara, …) moved behind the first-use
  // `await import()` in wholeLayerFilterActions.ts. The registry is the single
  // door to all 21 exclusively-owned filter modules, so banning it here is what
  // keeps the eviction from being silently undone: CanvasView still imports the
  // module for `WholeLayerFilterSpec`, and turning that `import type` into a
  // value import would put 11.99 kB gzip of pixel math back into every cold
  // boot while staying well under the byte fences.
  'src/ui/canvas/pixelOps/wholeLayerFilterRegistry.',
  // A cold shell with no notifications must not fetch the notification UI.
  // Its first-use gate is the active/history predicate in CanvasView.
  'src/ui/canvas/overlay/NotificationCenter.',
] as const;

// IMP19 Lane F — the BOOT-set shape guard. The byte budgets cannot see a
// static import quietly re-pinning a lazily-loaded graph into a PRELOADED
// vendor/core chunk (the entry guard above only reads the entry chunk's
// sourcemap), so these prefixes are checked against the union of boot-chunk
// sources: the entry chunk plus every `<link rel="modulepreload">` chunk.
// Boot-level is strictly stronger than entry-level. Ban the evicted graphs,
// not directories (bundle-audit playbook §4).
export const BOOT_FORBIDDEN_SOURCE_PREFIXES = [
  // Install-precached, but parsed only when actual Library maintenance is due.
  'src/lib/library/libraryMaintenance.',
  // Install-precached project tiles parse only through the fixed first-use facade.
  'src/lib/library/projectDocuments.',
  // Pure version planners load before their Library transaction begins.
  'src/lib/library/libraryVersionActions.',
  // Compatibility accounting and destructive cleanup load through the fixed
  // Library database facade before their fresh companion-store transaction.
  'src/lib/library/creativeCompanionActions.',
  // Install-precached Cloud-sidecar policy is first-use Library work, not boot work.
  'src/lib/library/projectSyncSidecars.',
  // Hold the same first-use notification contract against modulepreloads.
  'src/ui/canvas/overlay/NotificationCenter.',
  // IMP17 A-8a, landable now that IMP19 Lane F made the dialog lazy: Color
  // Range rides the menuBarDialogs chunk; a static MenuBar import would put
  // its preview pipeline back into every cold boot.
  'src/ui/dialogs/ColorRangeDialog.',
  // IMP19 Lane F (F2) — the rest of the twelve-dialog menuBarDialogs group.
  'src/ui/dialogs/DocumentSizeDialog.',
  'src/ui/dialogs/DuplicateLayerDialog.',
  'src/ui/dialogs/NewGroupDialog.',
  'src/ui/dialogs/NewGuideDialog.',
  'src/ui/dialogs/NewLayerDialog.',
  'src/ui/dialogs/RecentFilesDialog.',
  'src/ui/dialogs/RenameLayerDialog.',
  'src/ui/dialogs/SavedSelectionDialog.',
  'src/ui/dialogs/SelectionAdjustDialog.',
  'src/ui/dialogs/SizeOnlyDialog.',
  'src/ui/dialogs/TextLayerDialog.',
  // IMP19 Lane F (F3) — the export codecs load on demand inside encode.ts;
  // Lane B's 16-bit TIFF module adds its own `src/lib/export/tiff16.` entry
  // when it lands. `tiff.` deliberately does not match `tiff16.`.
  'src/lib/export/bmp.',
  'src/lib/export/tiff.',
  // IMP19 Lane B (orchestrator graft at merge, per Lane F's reserved slot
  // above): the 16-bit TIFF module is lazy-only in the boot set too.
  'src/lib/export/tiff16.',
  // Canvas Reply byte-runway lane (2026-09-03, north star §14 B1): the
  // GIMPshop and OpenRaster project codecs were reached by static imports in
  // `useDocumentIO.ts` and became `await import()` at their five call sites,
  // on the pattern the PSD path already used. That eviction — ~11.9 kB gzip —
  // IS the boot headroom the whole Canvas Reply program spends, and boot is
  // this program's binding fence (entry and precache are not; no precache
  // eviction helps boot). The boot set sits only ~14 kB under its cap, so one
  // re-added static edge would swallow the runway while every byte fence
  // stayed green — precisely the regression a byte budget cannot see and a
  // shape guard can. Prefix-matched, not directory-banned (playbook §4).
  //
  // `src/lib/project/projectFileKinds.ts` is deliberately NOT listed: it is
  // the synchronous predicate/MIME module the codecs re-export from, it is
  // tiny, and the boot graph keeps it on purpose so a file can be classified
  // before deciding whether to fetch a codec at all.
  'src/lib/project/gimpshop.',
  'src/lib/project/openRaster.',
  // CS3a-1 bundle repair: the 22 whole-layer CPU filters (CLAHE, non-local
  // means, SLIC, low-poly, anisotropic Kuwahara, …) moved behind the first-use
  // `await import()` in wholeLayerFilterActions.ts. The registry is the single
  // door to all 21 exclusively-owned filter modules, so banning it here is what
  // keeps the eviction from being silently undone: CanvasView still imports the
  // module for `WholeLayerFilterSpec`, and turning that `import type` into a
  // value import would put 11.99 kB gzip of pixel math back into every cold
  // boot while staying well under the byte fences.
  'src/ui/canvas/pixelOps/wholeLayerFilterRegistry.',
  // cr-precache-evict (2026-09-05, north-star §11.38): the project automation
  // workspace moved out of install precache into `project-automation-lazy/`.
  // Its single door is `AutomationWorkspaceHost`'s
  // `lazy(() => import('@/ui/automation/projectMission/ProjectAutomationWorkspace'))`,
  // and the whole 40-module graph hangs off that one module — so banning this
  // one source prefix from the boot set is what keeps the eviction from being
  // silently undone. This is the SECOND, independent arm; the first is the
  // chunk-name ban on `project-automation-lazy` below. A static value import
  // from any boot chunk would put the workspace back on the cold path while
  // every byte fence stayed green, which is exactly the regression a byte
  // budget cannot see and a shape guard can.
  //
  // The provider seat gets no source prefix here on purpose: its modules live
  // under `src/lib/automation/provider/`, which the ENTRY list already bans
  // wholesale, and their remaining static consumers are on-demand chunks that
  // are allowed to reach them. The chunk-name ban on `agent-provider-lazy` is
  // its arm.
  'src/ui/automation/projectMission/ProjectAutomationWorkspace.',
] as const;

export interface SourcePathPin {
  readonly configuredAt: 'scripts/check-bundle-budget.ts' | 'vite.config.ts';
  readonly label: string;
  readonly match: 'exact' | 'prefix';
  readonly path: `src/${string}`;
}

export const SOURCE_PATH_PINS = [
  ...ENTRY_FORBIDDEN_SOURCE_PREFIXES.map((path) => ({
    configuredAt: 'scripts/check-bundle-budget.ts' as const,
    label: 'ENTRY_FORBIDDEN_SOURCE_PREFIXES',
    match: 'prefix' as const,
    path,
  })),
  ...BOOT_FORBIDDEN_SOURCE_PREFIXES.map((path) => ({
    configuredAt: 'scripts/check-bundle-budget.ts' as const,
    label: 'BOOT_FORBIDDEN_SOURCE_PREFIXES',
    match: 'prefix' as const,
    path,
  })),
  ...MANUAL_CHUNK_SOURCE_PINS.map((pin) => ({
    configuredAt: 'vite.config.ts' as const,
    label: `manualChunks “${pin.chunk}”`,
    match: pin.match,
    path: pin.path,
  })),
] satisfies readonly SourcePathPin[];

function sourceFilesUnder(repoRoot: string): string[] {
  const srcRoot = resolve(repoRoot, 'src');
  const files: string[] = [];
  const visit = (directory: string): void => {
    for (const entry of readdirSync(directory, { withFileTypes: true })) {
      const absolute = resolve(directory, entry.name);
      if (entry.isDirectory()) visit(absolute);
      else if (entry.isFile()) {
        const sourcePath = relative(repoRoot, absolute).replace(/\\/g, '/');
        const isJavaScriptSource = /\.[cm]?[jt]sx?$/.test(sourcePath);
        const isTestSource = sourcePath.includes('.test.') || sourcePath.includes('.spec.');
        if (isJavaScriptSource && !isTestSource) files.push(sourcePath);
      }
    }
  };
  if (existsSync(srcRoot)) visit(srcRoot);
  return files;
}

export function evaluateSourcePathPinExistence(
  repoRoot: string,
  pins: readonly SourcePathPin[],
): string[] {
  const sourceFiles = sourceFilesUnder(repoRoot);
  const sourceFileSet = new Set(sourceFiles);
  const errors: string[] = [];
  for (const pin of pins) {
    const found = pin.match === 'exact'
      ? sourceFileSet.has(pin.path)
      : sourceFiles.some((sourcePath) => sourcePath.startsWith(pin.path));
    if (!found) {
      errors.push(
        `${pin.label} has a dead ${pin.match} source pin: ${pin.path} matches nothing. `
        + `Restore the source or update/remove the pin in ${pin.configuredAt}.`,
      );
    }
  }
  return errors;
}

// IMP19 Lane F (F4) — the mechanical form of the reachability policy's
// promise: the `-lazy` cache chunks exist precisely because nothing on the
// eager path imports them, so they must never appear in the modulepreload
// (boot) list. If one does, the predicate in scripts/chunk-policy.ts has
// regressed; fix it rather than accepting the preload.
// ── 4. Chunk and Precache Routing ─────────────────────────────────────────────

export const BOOT_FORBIDDEN_CHUNK_NAME_PREFIXES = [
  'icons-lazy',
  'radix-lazy',
  'raw-wasm',
  'litert-wasm',
  'agent-lazy',
  'lut-lazy',
  'provenance-lazy',
  'performance-lazy',
  'cull-lazy',
  'history-recorder-lazy',
  'creative-studio-lazy',
  'segmentation-lazy',
  'project-mission-lazy',
  'design-grammar-lazy',
  'design-council-lazy',
  'design-evaluators-lazy',
  'design-substrate-lazy',
  'design-delivery-lazy',
  'agent-brief-lazy',
  'agent-review-lazy',
  'agent-project-lazy',
  'agent-learn-lazy',
  // Canvas Reply (north star §11 item 8): registry hygiene, so a reserved root
  // can never be modulepreloaded even before a lane emits into it.
  'agent-look-lazy',
  'editor-coach-lazy',
  // The whole-layer CPU filters. This one is not hygiene: the registry is
  // ALREADY banned from the boot set by source prefix
  // (BOOT_FORBIDDEN_SOURCE_PREFIXES, below), and this chunk-name ban is the
  // second, independent arm — a preload of the emitted directory would put the
  // graph back on the cold path without any source moving.
  'whole-layer-filters-lazy',
  // The project automation workspace and the provider seat, evicted from
  // install precache 2026-09-05 (north-star §11.38). Registry hygiene here, as
  // for `whole-layer-filters-lazy` above: both roots are already banned from
  // the boot set by source prefix, and this chunk-name ban is the second,
  // independent arm — a preload of either emitted directory would put the graph
  // back on the cold path without any source moving.
  'project-automation-lazy',
  'agent-provider-lazy',
  // Vite's separate worker build. Registry hygiene, reserved before any worker
  // exists: worker output is fetched by `new Worker(url)` and can never
  // legitimately appear as a `<link rel=modulepreload>` in index.html.
  'worker-lazy',
] as const;

// Install-precache membership guard for the standalone/PWA artifact.
//
// Byte budgets above measure what the build *emits*; they cannot see what the
// service worker warms into Cache Storage at install time, which is a separate
// and much larger cost. `CACHE_VERSION` is per-deploy and sw.js requests every
// manifest URL with `{cache:'reload'}`, so anything listed in
// dist/precache-manifest.json is re-downloaded by every client on every deploy
// whether or not that client ever uses the feature.
//
// These asset classes are therefore on-demand by decision, not by accident:
//   • `raw-wasm/` — the specialist RAW decoder (ADR 0011).
//   • `litert-wasm/` + the `.tflite` model — the LiteRT local-segmentation
//     payload, ~35.6 MB raw in the shipped static set behind Local Region Treatment, which
//     the shipped docs already describe as downloaded on first use.
//   • `agent-lazy/` — Agent Run's provider-free local planner (ADR 0024),
//     shipped but downloaded only after a visitor opens it.
//   • `lut-lazy/` — the local `.cube` parser behind a human file-picker
//     gesture. Existing LUT documents use the normal offline renderer.
//   • `provenance-lazy/` — the explicit Pixel Provenance inspector/evaluator.
//   • `segmentation-lazy/` — the local candidate host and LiteRT JavaScript
//     runtime; model and WASM already have their own reviewed paths.
//   • `project-mission-lazy/` — the local Batch Treatment matcher, loaded only
//     after the operator chooses Start Batch Treatment.
// The worker's stale-while-revalidate fetch handler still caches each root after
// their first real use, so offline-after-first-use is preserved.
// `scripts/sw-build.ts` does the filtering; this gate proves it stayed done.
export const PRECACHE_ON_DEMAND_PATH_SEGMENTS = [
  'raw-wasm/',
  'litert-wasm/',
  'agent-lazy/',
  'lut-lazy/',
  'provenance-lazy/',
  'performance-lazy/',
  'cull-lazy/',
  'history-recorder-lazy/',
  // Reserved rather than inferred: Creative Studio must opt into this root
  // before it can avoid the offline install surface.
  'creative-studio-lazy/',
  'segmentation-lazy/',
  'project-mission-lazy/',
  // Designer Team (DT0). Reserved before the lanes emit anything, so a
  // lane's first heavy module cannot reach install precache by default.
  'design-grammar-lazy/',
  'design-council-lazy/',
  'design-evaluators-lazy/',
  'design-substrate-lazy/',
  'design-delivery-lazy/',
  // Agent Experience (AX3). Reserved before the lanes emit anything, so a
  // lane's first heavy module cannot reach install precache by default.
  // Unlike the Designer Team roots these are charged to the Agent on-demand
  // fence, not the non-Agent aggregate — see AGENT_ON_DEMAND_JS_ROOTS below.
  'agent-brief-lazy/',
  'agent-review-lazy/',
  'agent-project-lazy/',
  'agent-learn-lazy/',
  // Canvas Reply (north star §11 item 8). Reserved before CR6 and CR8 emit
  // anything, on the same reasoning: `agent-look-lazy/` is fetched by a human
  // Look gesture inside an already-open Agent Run workspace and is charged to
  // the Agent family below; `editor-coach-lazy/` is reached from an ordinary
  // editor commit with no workspace open, so it joins the non-Agent aggregate.
  'agent-look-lazy/',
  'editor-coach-lazy/',
  // The 22 whole-layer CPU filters (Image > Filters), reserved 2026-09-03 with
  // the non-Agent reprice below. The one root here whose bytes already shipped:
  // CS3a-1's first-use `await import()` moved parse time, and with no on-demand
  // route the chunk still landed in `assets/` and was warmed into every
  // install. Charged to NON_AGENT_ON_DEMAND_JS_ROOTS — the fetcher is a person
  // picking a filter from the editor menu, not an Agent Run workspace.
  'whole-layer-filters-lazy/',
  // The project automation workspace (AI Treatment, Full Project Request,
  // Local Region Cleanup) and the OpenAI-shaped provider seat, evicted
  // 2026-09-05 with the non-Agent reprice below. Both are the
  // `whole-layer-filters-lazy/` shape: code already behind an `await import()`
  // that still emitted into `assets/` for want of a route, so every install
  // warmed it. Charged to NON_AGENT_ON_DEMAND_JS_ROOTS — the fetchers are the
  // editor's own Jobs launcher and the Automation panel's provider harness,
  // not an open Agent Run workspace.
  'project-automation-lazy/',
  'agent-provider-lazy/',
  // Everything Vite's SEPARATE worker build emits, reserved 2026-09-11 ahead
  // of the CPU-kernel Worker migration. Unlike every root above it, this one
  // is not reached by an `await import()` at all: a worker entry is fetched by
  // `new Worker(url)`, and Vite bundles it through
  // `config.worker.rollupOptions.output` — a second, independent output config
  // that none of the main build's chunk routing governs, whose default is
  // `assets/`. Before this reservation a worker's bytes were mandatory install
  // cost by construction. Charged to NON_AGENT_ON_DEMAND_JS_ROOTS: the planned
  // fetcher is a person picking a filter from the editor's own menu.
  'worker-lazy/',
] as const;

/**
 * Every root charged to the 430 kB Agent on-demand fence, as ONE family with
 * one budget. The number does not move when a root is added here; the set of
 * directories summed against it grows, so an AX root's growth can red-gate a
 * lane that only touched agent-lazy. That contention is by design — it is the
 * mechanism that forces the Agent Experience program to spend its measured
 * headroom deliberately instead of first-come-first-served, and the per-root
 * report below is what lets the failure name the family that spent the bytes.
 *
 * The four AX roots are reserved before the lanes emit anything (the DT0
 * precedent at PRECACHE_ON_DEMAND_PATH_SEGMENTS). Keep this exact and
 * reviewable: `findUnmeasuredJavaScriptOutputs` rejects any emitted `*-lazy/`
 * directory that is in neither this list nor the non-Agent one.
 */
export const AGENT_ON_DEMAND_JS_ROOTS = [
  'agent-lazy',
  'agent-brief-lazy',
  'agent-review-lazy',
  'agent-project-lazy',
  'agent-learn-lazy',
  // Canvas Reply CR6's Look surface. It is Agent-family because only an
  // already-open Agent Run workspace fetches it, so its bytes are part of
  // "what a visitor downloads because they opened Agent Run" — the sentence
  // this fence has always meant. The fence number does not move.
  'agent-look-lazy',
] as const;

/**
 * Every non-Agent first-use root that may emit JavaScript. Keep this exact and
 * reviewable: `readBundleReport` rejects an unknown `*-lazy/` directory so a
 * manual-chunk typo cannot quietly create an unmeasured exemption.
 */
export const NON_AGENT_ON_DEMAND_JS_ROOTS = [
  'raw-wasm',
  'litert-wasm',
  'lut-lazy',
  'provenance-lazy',
  'performance-lazy',
  'cull-lazy',
  'history-recorder-lazy',
  'creative-studio-lazy',
  'segmentation-lazy',
  'project-mission-lazy',
  'design-grammar-lazy',
  'design-council-lazy',
  'design-evaluators-lazy',
  'design-substrate-lazy',
  'design-delivery-lazy',
  // Canvas Reply CR8's Guard coach: reached from a committed editor edit or an
  // explicit Guard interaction, with no Agent Run workspace involved, so it is
  // charged here rather than to the Agent family. The fence number does not
  // move; the set of directories summed against it grows by one.
  'editor-coach-lazy',
  // The 22 whole-layer CPU filters. Unlike every root above, this one arrives
  // carrying weight rather than reserving space for it: ~12 kB gzip moves OUT
  // of install-precache and INTO this aggregate on the day it is pinned, which
  // is why NON_AGENT_ON_DEMAND_JS_GZIP_BUDGET_BYTES is repriced alongside it.
  // A relocation from install cost to first-use cost, not a size win.
  'whole-layer-filters-lazy',
  // The two 2026-09-05 evictions, both arriving carrying weight rather than
  // reserving space for it, exactly like the filters above.
  //
  // `project-automation-lazy` is the workspace `AutomationWorkspaceHost` has
  // always fetched with `await import()`; `agent-provider-lazy` is the
  // OpenAI-shaped protocol and mock harness the Automation panel and the
  // automation bridge now reach the same way. Neither belongs to the Agent
  // family: the fetcher is an editor user opening Jobs or the panel's harness.
  // `agentProviderTurn.ts` under `agent-lazy/` is a second, stated fetcher of
  // the provider seat — see the reprice comment on
  // NON_AGENT_ON_DEMAND_JS_GZIP_BUDGET_BYTES.
  'project-automation-lazy',
  'agent-provider-lazy',
  // Vite's separate worker build (see PRECACHE_ON_DEMAND_PATH_SEGMENTS above).
  // Reserved empty: no worker ships yet. Charged here rather than to the Agent
  // family because the only planned worker is the whole-layer CPU kernel
  // worker behind Image > Filters. An Agent-Run-only worker would need its own
  // reserved root — the worker build's file names are ONE policy for every
  // worker in the repo, so a second family cannot be expressed by adding a
  // chunk name the way every other root here can.
  //
  // Note for whoever lands the first worker: a worker bundle is a separate
  // Rollup pass that shares no chunk with the main graph, so a kernel reached
  // from BOTH the worker and a main-thread fallback ships TWICE. That is the
  // one case where this root's growth is not matched by a fall in
  // 'whole-layer-filters-lazy', and with the aggregate's measured headroom it
  // is the difference between neutral and red.
  'worker-lazy',
] as const;
export const PRECACHE_ON_DEMAND_EXTENSIONS = ['.tflite'] as const;

/**
 * A dynamic-import root the FIRST RENDER PASS reaches unconditionally.
 *
 * `lazy()` plus an unconditional render is a chunk boundary, not a deferral.
 * The chunk leaves the entry graph and leaves index.html's modulepreload list,
 * so it leaves ENTRY and it leaves BOOT — but the browser still fetches it on
 * every cold load, because the tree that mounts it has no condition to fail.
 * The source says so itself at `src/ui/layout/AppShell.tsx:94-101`: "They mount
 * unconditionally and immediately … the deferral is a chunk boundary, not a
 * behaviour change." That is a true statement about behaviour and a silent one
 * about accounting: BOOT stops counting bytes the user still waits for.
 *
 * These entries are what closes that gap. They are an INVENTORY, not a fence —
 * `summarizeStartupResidency` walks each root's transitive static-import
 * closure and the gate reports the total on every run, so the difference
 * between "what index.html preloads" and "what a cold load actually fetches"
 * is a printed number instead of an exercise for the reader.
 *
 * Why this list is hand-declared and cannot be derived. Nothing in dist can
 * tell a `lazy()` root the tree always mounts from one it mounts behind a
 * predicate; both emit the same `import("./X-hash.js")`. The classification is
 * a source fact, so it is written down here with the file:line that makes it
 * true, and `evaluateStartupResidency` holds the declaration itself to account:
 * a root that stops matching an emitted chunk, or that has become a static
 * import, fails rather than quietly dropping out of the total.
 *
 * The limit of that, stated because a declaration-driven inventory must state
 * one: a NEW unconditionally-mounted root that nobody declares is invisible
 * here, exactly as it is invisible to BOOT today. This list does not detect
 * that; it makes the omission a reviewable, documented one instead of an
 * unstated one, and it makes the honest figure available the moment someone
 * does declare it.
 */
export interface StartupResidentDynamicRoot {
  /**
   * Dist-relative chunk-path prefix, hash excluded (`assets/AutomationRoot-`).
   * Rollup names these chunks after the module, so the prefix survives content
   * changes; a source rename breaks it, which is what the staleness arm is for.
   */
  readonly chunkPathPrefix: string;
  /** The unconditional mount site, with the file:line that proves it. */
  readonly reason: string;
}

export const STARTUP_RESIDENT_DYNAMIC_ROOTS: readonly StartupResidentDynamicRoot[] = [
  {
    chunkPathPrefix: 'assets/AutomationRoot-',
    reason:
      'AppShell.tsx:102 defines it with lazy(); AppShell.tsx:642 renders <AutomationRoot /> inside <Suspense fallback={null}> with no gate, so the first render pass fetches it and its static closure — the automation bridge and job coordinator must exist before any user interaction.',
  },
  {
    chunkPathPrefix: 'assets/EditorChrome-',
    reason:
      'AppShell.tsx:461 calls prefetchEditorChrome() from a bare useEffect(..., []), which warms the barrel through requestIdleCallback with a 2000 ms timeout fallback (AppShell.tsx:121-128). Idle is a scheduling choice, not a condition: every cold load fetches it whether or not the visitor leaves the hub.',
  },
];

/**
 * ADR 0024: the shipped Agent Run is local-planner-only. The companion's
 * route, provider endpoint, and model identity must not survive production
 * tree-shaking in any emitted JavaScript artifact — and neither may any other
 * dev-only provider endpoint the repo learns to speak.
 */
// Built from parts on purpose, exactly as scripts/gemini-model-literal.test.ts
// does: a gate that spelled the model out would itself be an offender against
// the single-source-registry invariant it exists to protect.
// ── 5. Agent Artifact Fence ───────────────────────────────────────────────────

const AGENT_RUN_MODEL_LITERAL = ['gemini', '3.6', 'flash'].join('-');

export const AGENT_COMPANION_FORBIDDEN_ARTIFACT_LITERALS = [
  '/__gimpshop/local-ai/agent',
  'generativelanguage.googleapis.com',
  AGENT_RUN_MODEL_LITERAL,
  // DT5: the Anthropic Messages transport is a Node/loopback concern like the
  // Gemini one, so its endpoint must not survive tree-shaking either. Listing
  // it here makes "the council transport is not reachable from the shipped
  // build" a build failure rather than a claim someone has to re-verify by
  // reading imports.
  'api.anthropic.com',
] as const;

// ADR 0046 admits only the two browser provider origins named by the agentic
// CSP. The OpenAI origin is not currently one of this evaluator's literals;
// retain the separate list so adding it cannot accidentally broaden this
// exception to a companion route, model, or another provider.
const AGENTIC_ALLOWED_PROVIDER_ENDPOINT_LITERALS = [
  'generativelanguage.googleapis.com',
] as const;

// The four reserved AX family roots (AGENT_ON_DEMAND_JS_ROOTS minus
// agent-lazy itself), as path prefixes, for the model-literal fence below. A
// chunk emitted at agent-brief-lazy/agent-brief-*.js matches no /AgentRun/i
// pattern, so without this the reserved roots would sit outside that fence.
// Derived from the registry rather than re-typed so the spellings cannot
// drift. agent-lazy/ keeps its existing /AgentRun/i-scoped behaviour: the
// model identifier is also data for the separate project planning contract,
// and this tightening must not re-fence that reviewed carve-out.
const AGENT_EXPERIENCE_RESERVED_ROOT_PREFIXES = AGENT_ON_DEMAND_JS_ROOTS
  .filter((root) => root !== 'agent-lazy')
  .map((root) => `${root}/`);

export function evaluateAgentCompanionArtifactAbsence(
  artifacts: Readonly<Record<string, string>>,
  mode: CspBuildMode = 'standalone',
): string[] {
  const errors: string[] = [];
  for (const [path, source] of Object.entries(artifacts)) {
    const normalizedPath = path.replace(/\\/g, '/').replace(/^\.?\/+/, '');
    const inReservedAgentFamilyRoot = AGENT_EXPERIENCE_RESERVED_ROOT_PREFIXES
      .some((prefix) => normalizedPath.startsWith(prefix));
    for (const literal of AGENT_COMPANION_FORBIDDEN_ARTIFACT_LITERALS) {
      if (mode === 'agentic' && (AGENTIC_ALLOWED_PROVIDER_ENDPOINT_LITERALS as readonly string[]).includes(literal)) continue;
      // The model identifier is also data for the separate, existing project
      // planning contract. It is not a companion route. Fence it where this
      // lane adds reachability: Agent Run's own lazy artifact — and, since
      // AX3, every reserved Agent Experience family root.
      if (literal === AGENT_RUN_MODEL_LITERAL && !/AgentRun/i.test(path) && !inReservedAgentFamilyRoot) continue;
      if (source.includes(literal)) {
        errors.push(
          `Production artifact ${path} contains the dev-only Agent Run companion literal "${literal}". Gate the companion import with __LOCAL_AI_COMPANION__ instead of shipping its provider path.`,
        );
      }
    }
  }
  return errors;
}

// ── 6. Report Contracts and Policy Evaluation ─────────────────────────────────

export interface BundleReport {
  /** File name of the entry chunk referenced by index.html's module `<script>`. */
  entryChunk: string;
  /** gzip byte size of every install-precached `dist/assets/*.js` chunk. */
  chunkGzipBytes: Record<string, number>;
  /**
   * gzip byte sizes grouped by every Agent-family on-demand root
   * (AGENT_ON_DEMAND_JS_ROOTS): `agent-lazy` plus the four reserved AX family
   * roots, keyed root → file name → bytes. The whole family is summed against
   * the one 430 kB Agent fence; the grouping exists so an over-budget failure
   * can name WHICH family spent the bytes. Empty roots are retained so a
   * missing segment is distinguishable from an unmeasured root, mirroring the
   * non-Agent field below.
   */
  onDemandChunkGzipBytes: Record<string, Record<string, number>>;
  /**
   * gzip byte sizes grouped by every reviewed non-Agent first-use root. Empty
   * roots are retained so a missing recorder segment is distinguishable from
   * an unmeasured root.
   */
  nonAgentOnDemandChunkGzipBytes: Record<string, Record<string, number>>;
  /** First-use-looking output roots not admitted by the reviewed registry. */
  unknownOnDemandRoots: string[];
  /**
   * The boot-critical chunk set: the entry chunk plus every JS chunk
   * index.html eagerly references via `<link rel="modulepreload">`.
   */
  bootChunks: string[];
  /**
   * Repo-relative source paths from the entry chunk's sourcemap, for the
   * shape guard. Empty when the sourcemap is missing (which is itself an
   * error — the guard must not silently stop guarding).
   */
  entrySources: string[];
  /**
   * Repo-relative source paths from EVERY boot chunk's sourcemap, keyed by
   * chunk file name (the entry chunk included), for the boot-set shape
   * guard. `null` records a missing sourcemap, which is itself an error —
   * mirroring the entry behavior above (IMP19 Lane F).
   */
  bootChunkSources: Record<string, string[] | null>;
  /** Repo-relative sources for every emitted Rollup chunk in every measured JS root. */
  allChunkSources?: Record<string, string[] | null>;
}

export interface OptionalAggregateBudget {
  onDemandGzipBytes: number;
  nonAgentOnDemandGzipBytes: number;
}

/**
 * The strict artifact classifier supplies this mode; ambient build variables
 * must not change what an already-emitted artifact is allowed to contain.
 */
export function optionalAggregateBudgetForMode(mode: CspBuildMode): OptionalAggregateBudget {
  if (mode === 'agentic') {
    return {
      onDemandGzipBytes: AGENTIC_ON_DEMAND_JS_GZIP_BUDGET_BYTES,
      nonAgentOnDemandGzipBytes: AGENTIC_NON_AGENT_ON_DEMAND_JS_GZIP_BUDGET_BYTES,
    };
  }
  return {
    onDemandGzipBytes: ON_DEMAND_JS_GZIP_BUDGET_BYTES,
    nonAgentOnDemandGzipBytes: NON_AGENT_ON_DEMAND_JS_GZIP_BUDGET_BYTES,
  };
}

export function formatBundleBudgetLimits(budget: BundleBudget): string {
  return `entry <= ${kb(budget.entryGzipBytes)}, boot <= ${kb(budget.bootGzipBytes)}, install-precached <= ${kb(budget.precachedGzipBytes)}, on-demand Agent Run <= ${kb(budget.onDemandGzipBytes)}, non-Agent on-demand <= ${kb(budget.nonAgentOnDemandGzipBytes)} gzip`;
}

export interface BundleBudget {
  entryGzipBytes: number;
  bootGzipBytes: number;
  precachedGzipBytes: number;
  onDemandGzipBytes: number;
  nonAgentOnDemandGzipBytes: number;
  /** Directory prefixes that must not appear among the entry chunk's sources. */
  forbiddenEntrySourcePrefixes: readonly string[];
  /**
   * Source prefixes that must not appear in ANY boot chunk (entry included).
   * The entry list above is additionally evaluated against the preloaded
   * chunks, so an IMP13-evicted graph cannot re-enter boot through the
   * keymap → editor-core graph without touching the entry chunk.
   */
  forbiddenBootSourcePrefixes: readonly string[];
  /** Chunk-name prefixes that must never appear in the modulepreload list. */
  forbiddenBootChunkNamePrefixes: readonly string[];
  /** Test-and-harness-only source prefixes forbidden from every emitted chunk. */
  forbiddenShippedSourcePrefixes?: readonly string[];
}

export interface WasmArtifactSize {
  rawBytes: number;
  gzipBytes: number;
  sha256: string;
}

export interface WasmReport {
  /** Paths relative to dist/, using forward slashes. */
  files: Record<string, WasmArtifactSize>;
}

export interface WasmBudget {
  totalRawBytes: number;
  totalGzipBytes: number;
  rawDecoderRawBytes: number;
  rawDecoderGzipBytes: number;
  approvedArtifacts: Readonly<Record<string, string>>;
}

/** SHA-256 values keyed by paths relative to dist/. */
export type HashedArtifactReport = Readonly<Record<string, string>>;

export interface PrecacheReport {
  /**
   * True when this dist is the standalone/PWA artifact. The hosted build
   * deletes `manifest.webmanifest` and replaces sw.js with a self-unregistering
   * kill switch, so it has no install precache to guard.
   */
  offlineArtifact: boolean;
  /**
   * Scope-relative URLs parsed from dist/precache-manifest.json, or null when
   * the file is absent or unreadable.
   */
  urls: string[] | null;
}

export interface PrecachePolicy {
  /** Path segments whose assets must be fetched on first use, never warmed. */
  onDemandPathSegments: readonly string[];
  /** File extensions (lower-case, dot-prefixed) held to the same rule. */
  onDemandExtensions: readonly string[];
}

const kb = (bytes: number): string => `${(bytes / KB).toFixed(2)} kB`;

/** RAW decoder artifacts use a dedicated root so precache and budget policy do not depend on hashes. */
export function isRawDecoderWasmPath(path: string): boolean {
  const normalized = path.replace(/\\/g, '/').replace(/^\.\//, '');
  return normalized.startsWith('raw-wasm/') || normalized.includes('/raw-wasm/');
}

/** Pure WASM budget evaluation, independent from the JavaScript chunk graph. */
export function evaluateWasmBudget(report: WasmReport, budget: WasmBudget): string[] {
  const entries = Object.entries(report.files);
  if (entries.length === 0) {
    return ['No WebAssembly artifacts were found in dist — did the complete production build run?'];
  }

  const totalRaw = entries.reduce((sum, [, size]) => sum + size.rawBytes, 0);
  const totalGzip = entries.reduce((sum, [, size]) => sum + size.gzipBytes, 0);
  const rawDecoderEntries = entries.filter(([path]) => isRawDecoderWasmPath(path));
  const rawDecoderRaw = rawDecoderEntries.reduce((sum, [, size]) => sum + size.rawBytes, 0);
  const rawDecoderGzip = rawDecoderEntries.reduce((sum, [, size]) => sum + size.gzipBytes, 0);
  const errors: string[] = [];

  for (const [path, size] of entries) {
    const expectedDigest = budget.approvedArtifacts[path];
    if (expectedDigest === undefined) {
      errors.push(
        `Unapproved WebAssembly artifact ${path} (${kb(size.rawBytes)} raw, SHA-256 ${size.sha256}).`,
      );
    } else if (size.sha256 !== expectedDigest) {
      errors.push(
        `Approved WebAssembly path ${path} has SHA-256 ${size.sha256}, expected ${expectedDigest}.`,
      );
    }
  }
  for (const path of Object.keys(budget.approvedArtifacts)) {
    if (report.files[path] === undefined) {
      errors.push(`Approved WebAssembly artifact ${path} is missing from dist.`);
    }
  }

  if (totalRaw > budget.totalRawBytes) {
    errors.push(
      `Total WebAssembly is ${kb(totalRaw)} raw across ${entries.length.toString()} files, over the ${kb(
        budget.totalRawBytes,
      )} budget by ${kb(totalRaw - budget.totalRawBytes)}.`,
    );
  }
  if (totalGzip > budget.totalGzipBytes) {
    errors.push(
      `Total WebAssembly is ${kb(totalGzip)} gzip across ${entries.length.toString()} files, over the ${kb(
        budget.totalGzipBytes,
      )} budget by ${kb(totalGzip - budget.totalGzipBytes)}.`,
    );
  }
  if (rawDecoderRaw > budget.rawDecoderRawBytes) {
    errors.push(
      `RAW decoder WebAssembly is ${kb(rawDecoderRaw)} raw across ${rawDecoderEntries.length.toString()} files, over the ${kb(
        budget.rawDecoderRawBytes,
      )} budget. First: ${rawDecoderEntries[0]?.[0] ?? 'unknown'}.`,
    );
  }
  if (rawDecoderGzip > budget.rawDecoderGzipBytes) {
    errors.push(
      `RAW decoder WebAssembly is ${kb(rawDecoderGzip)} gzip across ${rawDecoderEntries.length.toString()} files, over the ${kb(
        budget.rawDecoderGzipBytes,
      )} budget.`,
    );
  }

  return errors;
}

/** The LiteRT directory is an exact reviewed set, including loader JavaScript. */
export function evaluateLiteRtRuntimeArtifacts(
  report: HashedArtifactReport,
  approved: Readonly<Record<string, string>> = APPROVED_LITERT_RUNTIME_ARTIFACTS,
): string[] {
  const errors: string[] = [];
  for (const [path, digest] of Object.entries(report)) {
    const expected = approved[path];
    if (expected === undefined) errors.push(`Unapproved LiteRT runtime artifact ${path}.`);
    else if (digest !== expected) errors.push(`LiteRT runtime artifact ${path} has SHA-256 ${digest}, expected ${expected}.`);
  }
  for (const path of Object.keys(approved)) {
    if (report[path] === undefined) errors.push(`Approved LiteRT runtime artifact ${path} is missing from dist.`);
  }
  return errors;
}

/**
 * Pure install-precache membership evaluation. Returns human-readable
 * violations (empty when the manifest is clean, or when this artifact has no
 * offline worker at all).
 */
export function evaluatePrecacheManifest(
  report: PrecacheReport,
  policy: PrecachePolicy,
): string[] {
  // Hosted artifacts ship the cache-clearing kill switch instead of the offline
  // worker; there is no install precache to police.
  if (!report.offlineArtifact) return [];

  if (report.urls === null) {
    return [
      'The standalone build emitted no readable dist/precache-manifest.json — the install-precache guard cannot run. Did vite.config.ts stop writing it?',
    ];
  }
  if (report.urls.length === 0) {
    return ['dist/precache-manifest.json is empty — the offline shell would not be cached at all.'];
  }

  const errors: string[] = [];
  for (const shell of ['./', './index.html']) {
    if (!report.urls.includes(shell)) {
      errors.push(`dist/precache-manifest.json is missing the shell entry "${shell}".`);
    }
  }

  for (const url of report.urls) {
    const normalized = url.replace(/\\/g, '/').replace(/^\.?\/+/, '');
    const segment = policy.onDemandPathSegments.find((candidate) => normalized.startsWith(candidate));
    if (segment !== undefined) {
      errors.push(
        `Install precache lists ${url}, but ${segment} is fetched on first use (every client re-downloads the whole manifest on every deploy). Filter it in scripts/sw-build.ts.`,
      );
      continue;
    }
    const extension = policy.onDemandExtensions.find((candidate) =>
      normalized.toLowerCase().endsWith(candidate),
    );
    if (extension !== undefined) {
      errors.push(
        `Install precache lists ${url}, but ${extension} assets are fetched on first use (every client re-downloads the whole manifest on every deploy). Filter it in scripts/sw-build.ts.`,
      );
    }
  }

  return errors;
}

/**
 * STATIC import specifiers only — `import ... from "x"`, bare `import "x"`, and
 * `export ... from "x"`. Deliberately NOT `import("x")`: a dynamic import of a
 * first-use root is the whole point of that root existing.
 */
export function parseStaticImportSpecifiers(source: string): string[] {
  const specifiers: string[] = [];
  // `from"x"` / `from 'x'` covers `import{a}from"x"`, `import*as n from"x"`,
  // and `export{a}from"x"`. `import"x"` covers the side-effect-only form.
  // Neither can match `import("x")`, which has a parenthesis where these
  // patterns require a quote.
  for (const match of source.matchAll(/\bfrom\s*["']([^"']+)["']/g)) specifiers.push(match[1]);
  for (const match of source.matchAll(/\bimport\s*["']([^"']+)["']/g)) specifiers.push(match[1]);
  return specifiers;
}

/**
 * The install-precache DEPENDENCY guard.
 *
 * `evaluatePrecacheManifest` above proves no first-use root is *listed* in the
 * manifest. That is necessary but not sufficient: it cannot see a precached
 * chunk that hard-depends on one. If an install-precached chunk STATICALLY
 * imports `agent-lazy/…` (or any other on-demand root), the service worker
 * warms the importer but deliberately never warms the import — so the first
 * offline use of that surface fails to resolve its own module graph and the
 * whole precached chunk fails to evaluate. The visitor does not lose one
 * optional row; they lose the feature that chunk implements.
 *
 * Every byte fence stays green through that regression, and so does the
 * boot-set shape guard, which reads only the entry chunk and the modulepreload
 * list — a dynamically-imported precached chunk such as CommandPalette-*.js is
 * in neither set. This guard is the one that sees it. It was written after
 * turning `commandPaletteAgentOffer.ts`'s debounced `await import()` into a
 * static import produced exactly this shape with a fully green gate.
 *
 * The rule is one-directional and matches how these roots are built: precached
 * → on-demand static edges are banned; dynamic edges are the intended
 * mechanism, and on-demand → precached edges are fine (the importer is only
 * ever fetched after the shell it depends on is already cached).
 */
export function evaluatePrecacheStaticImportBoundary(
  artifacts: Record<string, string>,
  report: PrecacheReport,
  policy: PrecachePolicy,
): string[] {
  if (!report.offlineArtifact || report.urls === null) return [];

  const normalize = (url: string): string => url.replace(/\\/g, '/').replace(/^\.?\/+/, '');
  const precached = new Set(report.urls.map(normalize));
  const errors: string[] = [];

  for (const [path, source] of Object.entries(artifacts)) {
    if (!precached.has(path)) continue;
    const directory = path.includes('/') ? path.slice(0, path.lastIndexOf('/')) : '';
    for (const specifier of parseStaticImportSpecifiers(source)) {
      if (!specifier.startsWith('.')) continue;
      // Resolve the relative specifier against the importer's directory.
      const segments = directory === '' ? [] : directory.split('/');
      for (const part of specifier.split('/')) {
        if (part === '.' || part === '') continue;
        if (part === '..') segments.pop();
        else segments.push(part);
      }
      const resolved = segments.join('/');
      const root = policy.onDemandPathSegments.find((candidate) => resolved.startsWith(candidate));
      if (root !== undefined) {
        errors.push(
          `Install-precached ${path} STATICALLY imports ${resolved}, but ${root} is never warmed at install — the first offline use of that surface would fail to resolve this chunk's module graph. Reach it with await import() instead, or the root has stopped being first-use.`,
        );
      }
    }
  }

  return errors;
}


/**
 * Resolve one emitted-artifact reference against the directory of the file that
 * contains it, producing a dist-relative path.
 *
 * Extracted unchanged from `evaluatePrecacheStaticImportBoundary` so the worker
 * routing guard below resolves references exactly the way the static-import
 * boundary does. A leading slash is an absolute reference from the dist root —
 * a form Rollup never emits under a relative base, but one a hand-written
 * worker URL can use, and resolving it relatively would classify it into
 * whatever directory happened to contain the reference.
 */
function resolveEmittedReference(directory: string, specifier: string): string {
  const segments = specifier.startsWith('/') || directory === '' ? [] : directory.split('/');
  for (const part of specifier.split('/')) {
    if (part === '.' || part === '') continue;
    if (part === '..') segments.pop();
    else segments.push(part);
  }
  return segments.join('/');
}

/**
 * The worker-output routing guard, arm 1: the configured file-name patterns.
 *
 * Vite builds Workers in a SEPARATE Rollup pass whose output file names come
 * from `config.worker.rollupOptions.output` and never from
 * `build.rollupOptions` — `bundleWorkerEntry` in the installed Vite 6.4.3
 * (`node_modules/vite/dist/node/chunks/dep-Dm0c1Wj2.js`) calls
 * `bundle.generate()` with its own assets-rooted defaults for all three kinds
 * and spreads the repo's output config over them. So a kind that is dropped,
 * renamed, or misspelled does not fail loudly; it silently reverts to the
 * install-precached root, and every byte fence here stays green while the
 * install cost of an optional heavy graph becomes mandatory. Measured with a
 * throwaway probe on 2026-09-11, before this guard existed: a Worker importing
 * the whole-layer CPU kernels added 14.30 kB gzip to install precache
 * (1108.70 to 1123.01 kB) and one precache URL, and the gate printed OK.
 *
 * This arm re-derives the three patterns `vite.config.ts` builds its worker
 * output from and fails if any stops resolving under a reviewed on-demand root.
 * It is deliberately independent of whether a worker exists — arm 2 below reads
 * real artifacts and is therefore vacuous until the first worker ships, while
 * this arm holds the policy from the day it is written. That the config
 * actually USES these patterns is the fourth registration test's job
 * (`scripts/vite.config.chunk-policy.test.ts`).
 */
export function evaluateWorkerOutputRouting(
  fileNames: Readonly<Record<WorkerOutputFileKind, string>>,
  policy: PrecachePolicy,
): string[] {
  const errors: string[] = [];
  for (const kind of WORKER_OUTPUT_FILE_KINDS) {
    const pattern = (fileNames[kind] ?? '').replace(/\\/g, '/').replace(/^\.?\/+/, '');
    if (pattern === '') {
      errors.push(
        `Worker ${kind} output has no configured file name, so Vite's own install-precached assets/ default applies. Route it through workerOutputFileName('${kind}') in scripts/chunk-policy.ts.`,
      );
      continue;
    }
    if (!policy.onDemandPathSegments.some((segment) => pattern.startsWith(segment))) {
      errors.push(
        `Worker ${kind} output is routed to "${pattern}", which is under no PRECACHE_ON_DEMAND_PATH_SEGMENTS root — the service worker would warm it into every install. A Worker is the heavy, optional, off-main-thread half of a feature; route it to a reserved first-use root instead (AGENTS.md, the heavy-optional-code guardrail).`,
      );
    }
  }
  return errors;
}

/**
 * The worker-output routing guard, arm 2: real emitted artifacts.
 *
 * Config that looks right and emits wrong is the entire failure mode here, so
 * this arm never reads the config. It walks every emitted JavaScript file for
 * `new Worker(...)` and `new SharedWorker(...)`, resolves the URL literal each
 * construction is handed against the EMITTING chunk's own directory, and fails
 * if the result is not under a reviewed on-demand root. Resolving relatively is
 * not optional: Vite writes worker URLs relative to the chunk that constructs
 * them, so a worker sitting beside its importer in `assets/` is referenced by
 * bare file name, with no directory in the literal at all.
 *
 * Scope, stated because a scan must state one. It classifies a construction
 * whose URL is a literal — Vite's own `new URL(..., import.meta.url)` form and
 * a hand-written string both qualify. A construction handed a blob:, data:, or
 * computed URL carries no emitted path to classify and is skipped; it also
 * cannot put bytes in a precached root, because it emits no separate file.
 */
export function evaluateWorkerArtifactRouting(
  artifacts: Record<string, string>,
  policy: PrecachePolicy,
): string[] {
  const errors: string[] = [];
  for (const [path, source] of Object.entries(artifacts)) {
    const directory = path.includes('/') ? path.slice(0, path.lastIndexOf('/')) : '';
    const constructions = /\bnew\s+(?:Shared)?Worker\s*\(/g;
    for (let match = constructions.exec(source); match; match = constructions.exec(source)) {
      // The URL is the first argument, so the first path-shaped literal after
      // the opening parenthesis is it. The window is wide enough for Vite's
      // `"" + new URL(..., import.meta.url).href` wrapper and narrow enough
      // that a later, unrelated literal cannot be mistaken for one.
      const reference = /["'`]([^"'`]*\.js)["'`]/.exec(source.slice(match.index, match.index + 240));
      if (!reference) continue;
      const resolved = resolveEmittedReference(directory, reference[1]);
      if (policy.onDemandPathSegments.some((segment) => resolved.startsWith(segment))) continue;
      errors.push(
        `${path} constructs a Worker from "${reference[1]}" (dist/${resolved}), which is under no PRECACHE_ON_DEMAND_PATH_SEGMENTS root — the service worker warms it into every install, making an optional off-main-thread graph a mandatory download for everyone. Vite routes worker output through config.worker.rollupOptions.output, whose default is the install-precached assets/ root; see workerOutputFileName in scripts/chunk-policy.ts.`,
      );
    }
  }
  return errors;
}

/** One declared root's contribution to the startup-residency inventory. */
export interface StartupResidentRootMeasurement {
  chunkPathPrefix: string;
  /** Emitted chunks the prefix matched. Empty means the declaration is stale. */
  matchedChunkPaths: string[];
  /** Chunks this root adds that nothing measured before it already pulled. */
  addedChunkPaths: string[];
  addedGzipBytes: number;
}

/**
 * What a cold load actually fetches, measured rather than assumed.
 *
 * Three sets, each strictly containing the last:
 *   bootChunkPaths   — what index.html lists (the figure BOOT fences).
 *   bootClosurePaths — plus anything those chunks statically import.
 *   residentChunkPaths — plus every declared startup-resident root's closure.
 */
export interface StartupResidencySummary {
  bootChunkPaths: string[];
  bootGzipBytes: number;
  bootClosurePaths: string[];
  bootClosureGzipBytes: number;
  roots: StartupResidentRootMeasurement[];
  residentChunkPaths: string[];
  residentGzipBytes: number;
}

/**
 * The startup-residency inventory.
 *
 * Walks the emitted chunk graph the same way `evaluatePrecacheStaticImportBoundary`
 * does — `parseStaticImportSpecifiers` (static edges only; a dynamic import is
 * the thing a first-use root exists for) resolved with `resolveEmittedReference`
 * against the importing chunk's own directory — and takes the transitive closure
 * from two seeds: the boot set index.html names, and every declared
 * unconditionally-mounted dynamic root.
 *
 * Bytes come from the report's own per-chunk gzip figures rather than being
 * recomputed, so the total is summed from exactly the numbers ENTRY, BOOT,
 * PRECACHED and the on-demand aggregates are summed from. An unmeasured chunk
 * contributes zero and is listed, never silently skipped.
 */
export function summarizeStartupResidency(
  report: BundleReport,
  artifacts: Record<string, string>,
  roots: readonly StartupResidentDynamicRoot[],
): StartupResidencySummary {
  const gzipByPath = new Map<string, number>();
  for (const [name, bytes] of Object.entries(report.chunkGzipBytes)) {
    gzipByPath.set(`assets/${name}`, bytes);
  }
  for (const grouped of [report.onDemandChunkGzipBytes, report.nonAgentOnDemandChunkGzipBytes]) {
    for (const [root, chunks] of Object.entries(grouped)) {
      for (const [name, bytes] of Object.entries(chunks)) gzipByPath.set(`${root}/${name}`, bytes);
    }
  }

  const staticEdges = new Map<string, string[]>();
  for (const [path, source] of Object.entries(artifacts)) {
    const directory = path.includes('/') ? path.slice(0, path.lastIndexOf('/')) : '';
    const edges = new Set<string>();
    for (const specifier of parseStaticImportSpecifiers(source)) {
      if (!specifier.startsWith('.') && !specifier.startsWith('/')) continue;
      const resolved = resolveEmittedReference(directory, specifier);
      if (resolved in artifacts) edges.add(resolved);
    }
    staticEdges.set(path, [...edges]);
  }

  const closure = (seeds: readonly string[], seen: Set<string>): Set<string> => {
    const pending = [...seeds];
    while (pending.length > 0) {
      const next = pending.pop();
      if (next === undefined || seen.has(next)) continue;
      seen.add(next);
      for (const edge of staticEdges.get(next) ?? []) if (!seen.has(edge)) pending.push(edge);
    }
    return seen;
  };
  const bytesOf = (paths: Iterable<string>): number => {
    let sum = 0;
    for (const path of paths) sum += gzipByPath.get(path) ?? 0;
    return sum;
  };

  const bootChunkPaths = report.bootChunks.map((name) => `assets/${name}`);
  const resident = closure(bootChunkPaths, new Set<string>());
  const bootClosurePaths = [...resident].sort();

  const measurements: StartupResidentRootMeasurement[] = [];
  for (const root of roots) {
    const matchedChunkPaths = Object.keys(artifacts)
      .filter((path) => path.startsWith(root.chunkPathPrefix))
      .sort();
    const before = new Set(resident);
    closure(matchedChunkPaths, resident);
    const addedChunkPaths = [...resident].filter((path) => !before.has(path)).sort();
    measurements.push({
      chunkPathPrefix: root.chunkPathPrefix,
      matchedChunkPaths,
      addedChunkPaths,
      addedGzipBytes: bytesOf(addedChunkPaths),
    });
  }

  const residentChunkPaths = [...resident].sort();
  return {
    bootChunkPaths,
    bootGzipBytes: bytesOf(bootChunkPaths),
    bootClosurePaths,
    bootClosureGzipBytes: bytesOf(bootClosurePaths),
    roots: measurements,
    residentChunkPaths,
    residentGzipBytes: bytesOf(residentChunkPaths),
  };
}

/**
 * Four arms that keep the inventory above honest. None of them is a byte fence
 * and none of them can be satisfied by raising a number.
 *
 * NO STARTUP BYTE BUDGET IS DEFINED, deliberately. Every startup-resident chunk
 * today is under `assets/`, so startup residency is a subset of install
 * precache, and PRECACHED bounds it with far less headroom than any startup
 * fence would have. A fence that can never fire before an existing one is
 * decoration that still demands a reprice argument on every merge. Arm 2 is
 * what makes that containment a proven invariant instead of a lucky fact, and
 * it is the arm that matters: it is the one hole neither BOOT nor PRECACHED nor
 * the on-demand aggregates can see.
 *
 *   1. STALE DECLARATION — a declared root matching no emitted chunk. The
 *      failure mode this catches is a rename: the mount site is unchanged, the
 *      bytes are unchanged, and the reported total silently improves.
 *   2. RESIDENCY ESCAPE — a startup-resident chunk under a first-use root.
 *      Those roots are excluded from install precache and charged to an
 *      on-demand aggregate documented as "a visitor who never opens it pays
 *      zero". A chunk the first render pass fetches unconditionally makes that
 *      sentence false. BOOT cannot see it (not preloaded), PRECACHED cannot see
 *      it (not precached), and the on-demand aggregate counts it while
 *      mis-describing who pays. `evaluatePrecacheStaticImportBoundary` does not
 *      reach it either: that guard bans a precached chunk STATICALLY importing
 *      a first-use root, and this shape is a dynamic import, which is exactly
 *      what it deliberately permits.
 *   3. DECLARATION OBSOLETE — a declared root all of whose chunks are already
 *      in the boot closure. It is a static import now, BOOT already counts it,
 *      and the declaration describes a boundary that no longer exists.
 *   4. BOOT SET INCOMPLETE — a chunk the boot set statically imports that
 *      index.html does not preload. The browser must fetch it before the boot
 *      graph can evaluate, so BOOT would be under-reporting its own figure.
 *      Zero on every build measured so far; it holds the property that makes
 *      the reported BOOT number complete for static edges.
 */
export function evaluateStartupResidency(
  summary: StartupResidencySummary,
  roots: readonly StartupResidentDynamicRoot[],
  policy: PrecachePolicy,
): string[] {
  const errors: string[] = [];
  const bootClosure = new Set(summary.bootClosurePaths);

  for (const root of roots) {
    const measured = summary.roots.find(
      (candidate) => candidate.chunkPathPrefix === root.chunkPathPrefix,
    );
    if (!measured || measured.matchedChunkPaths.length === 0) {
      errors.push(
        `Startup-resident root "${root.chunkPathPrefix}" matched no emitted chunk, so its bytes have dropped out of the startup-residency inventory while nothing proved they stopped being fetched. Re-point the prefix at the chunk Rollup now emits, or delete the entry if the mount really did become conditional. Declared because: ${root.reason}`,
      );
      continue;
    }
    if (measured.matchedChunkPaths.every((path) => bootClosure.has(path))) {
      errors.push(
        `Startup-resident root "${root.chunkPathPrefix}" resolves entirely inside the boot closure (${measured.matchedChunkPaths.join(', ')}), so it is a static import now and BOOT already counts it. Remove the entry — a declaration describing a chunk boundary that no longer exists makes the inventory harder to trust, not easier.`,
      );
    }
  }

  for (const path of summary.residentChunkPaths) {
    const root = policy.onDemandPathSegments.find((segment) => path.startsWith(segment));
    if (root === undefined) continue;
    errors.push(
      `${path} is fetched on every cold load (the first render pass reaches it unconditionally) but lives under the first-use root ${root}, which is excluded from install precache and charged to an on-demand aggregate that prices it as a surface the visitor chose to open. Those two things cannot both be true. Make the mount conditional, or move the chunk back to assets/ and pay for it where the install and boot fences can see it.`,
    );
  }

  const listed = new Set(summary.bootChunkPaths);
  const unlisted = summary.bootClosurePaths.filter((path) => !listed.has(path));
  if (unlisted.length > 0) {
    errors.push(
      `The boot set statically imports ${unlisted.length.toString()} chunk(s) index.html does not modulepreload (${unlisted.join(', ')}). The browser must fetch them before the boot graph evaluates, so the BOOT figure is under-reporting the bytes it exists to fence.`,
    );
  }

  return errors;
}

/**
 * Pure budget evaluation: given the gzip sizes of each JS chunk and which one
 * is the entry, return a list of human-readable budget violations (empty when
 * everything is within budget).
 */
// ── 7. JavaScript Bundle Evaluation ───────────────────────────────────────────

export function evaluateBundleBudget(
  report: BundleReport,
  budget: BundleBudget,
  mode: CspBuildMode = 'standalone',
): string[] {
  const errors: string[] = [];
  const chunks = Object.entries(report.chunkGzipBytes);

  if (chunks.length === 0) {
    errors.push('No JavaScript chunks were found in dist/assets — did the build run?');
    return errors;
  }

  const entryBytes = report.chunkGzipBytes[report.entryChunk];
  if (entryBytes === undefined) {
    errors.push(
      `Entry chunk "${report.entryChunk}" (from index.html) is missing from dist/assets.`,
    );
  } else if (entryBytes > budget.entryGzipBytes) {
    errors.push(
      `Entry chunk ${report.entryChunk} is ${kb(entryBytes)} gzip, over the ${kb(
        budget.entryGzipBytes,
      )} budget by ${kb(entryBytes - budget.entryGzipBytes)}.`,
    );
  }

  const bootBytes = report.bootChunks.reduce(
    (sum, name) => sum + (report.chunkGzipBytes[name] ?? 0),
    0,
  );
  if (bootBytes > budget.bootGzipBytes) {
    errors.push(
      `Boot-critical JavaScript (entry + ${(report.bootChunks.length - 1).toString()} preloads) is ${kb(
        bootBytes,
      )} gzip, over the ${kb(budget.bootGzipBytes)} budget by ${kb(bootBytes - budget.bootGzipBytes)}.`,
    );
  }

  const precachedBytes = chunks.reduce((sum, [, bytes]) => sum + bytes, 0);
  if (mode !== 'hosted' && precachedBytes > budget.precachedGzipBytes) {
    errors.push(
      `Install-precached JavaScript is ${kb(precachedBytes)} gzip across ${chunks.length.toString()} chunks, over the ${kb(
        budget.precachedGzipBytes,
      )} budget by ${kb(precachedBytes - budget.precachedGzipBytes)}.`,
    );
  }
  const onDemandRootEntries = Object.entries(report.onDemandChunkGzipBytes);
  const onDemandEntries = onDemandRootEntries
    .flatMap(([root, rootChunks]) => Object.entries(rootChunks).map(([name, bytes]) => [`${root}/${name}`, bytes] as const));
  const onDemandBytes = onDemandEntries.reduce((sum, [, bytes]) => sum + bytes, 0);
  if (onDemandBytes > budget.onDemandGzipBytes) {
    // Name the per-root (per-family) breakdown so the failure answers "which
    // family spent the bytes?" without a second command.
    const onDemandBreakdown = onDemandRootEntries
      .map(([root, rootChunks]) => [root, Object.values(rootChunks).reduce((sum, bytes) => sum + bytes, 0)] as const)
      .filter(([, bytes]) => bytes > 0)
      .map(([root, bytes]) => `${root} ${kb(bytes)}`)
      .join(', ');
    errors.push(
      `On-demand Agent Run JavaScript is ${kb(onDemandBytes)} gzip across ${onDemandEntries.length.toString()} chunks (${onDemandBreakdown}), over the ${kb(
        budget.onDemandGzipBytes,
      )} budget by ${kb(onDemandBytes - budget.onDemandGzipBytes)}.`,
    );
  }
  const nonAgentOnDemandEntries = Object.entries(report.nonAgentOnDemandChunkGzipBytes)
    .flatMap(([root, chunks]) => Object.entries(chunks).map(([name, bytes]) => [`${root}/${name}`, bytes] as const));
  const nonAgentOnDemandBytes = nonAgentOnDemandEntries.reduce((sum, [, bytes]) => sum + bytes, 0);
  if (nonAgentOnDemandBytes > budget.nonAgentOnDemandGzipBytes) {
    errors.push(
      `Non-Agent on-demand JavaScript is ${kb(nonAgentOnDemandBytes)} gzip across ${nonAgentOnDemandEntries.length.toString()} chunks, over the ${kb(
        budget.nonAgentOnDemandGzipBytes,
      )} aggregate budget by ${kb(nonAgentOnDemandBytes - budget.nonAgentOnDemandGzipBytes)}.`,
    );
  }
  if (report.unknownOnDemandRoots.length > 0) {
    errors.push(
      `Unreviewed on-demand output root(s): ${report.unknownOnDemandRoots.join(', ')}. Register each root in NON_AGENT_ON_DEMAND_JS_ROOTS and its matching precache policy before excluding it from install.`
    );
  }

  // Shape guard: byte budgets cannot see a careless import re-pinning a split
  // subsystem into entry while staying under the cap.
  if (report.entrySources.length === 0) {
    errors.push(
      `Entry chunk ${report.entryChunk} has no sourcemap sources — the shape guard cannot run. Is the .js.map missing?`,
    );
  } else {
    for (const prefix of budget.forbiddenEntrySourcePrefixes) {
      const offenders = report.entrySources.filter((source) => source.startsWith(prefix));
      if (offenders.length > 0) {
        errors.push(
          `Entry chunk ${report.entryChunk} reaches ${offenders.length.toString()} source file(s) under ${prefix} (split out in IMP13 — a static import has re-pinned it). First: ${offenders[0]}.`,
        );
      }
    }
  }

  // Boot-set shape guard (IMP19 Lane F): the same idea, held against every
  // preloaded chunk. Both prefix lists are evaluated per boot chunk; the
  // entry list skips the entry chunk here because the entry guard above
  // already reports it (no double error for one offense).
  for (const name of report.bootChunks) {
    const sources = report.bootChunkSources[name];
    if (sources === null || sources === undefined) {
      errors.push(
        `Boot chunk ${name} has no sourcemap sources — the boot-set shape guard cannot run. Is the .js.map missing?`,
      );
      continue;
    }
    for (const prefix of budget.forbiddenBootSourcePrefixes) {
      const offenders = sources.filter((source) => source.startsWith(prefix));
      if (offenders.length > 0) {
        errors.push(
          `Boot chunk ${name} reaches ${offenders.length.toString()} source file(s) under ${prefix} (kept out of the boot set by IMP19 Lane F — a static import has re-pinned it). First: ${offenders[0]}.`,
        );
      }
    }
    if (name === report.entryChunk) {
      continue;
    }
    for (const prefix of budget.forbiddenEntrySourcePrefixes) {
      const offenders = sources.filter((source) => source.startsWith(prefix));
      if (offenders.length > 0) {
        errors.push(
          `Boot chunk ${name} reaches ${offenders.length.toString()} source file(s) under ${prefix} (split out in IMP13 — the graph has re-entered the preloaded boot set). First: ${offenders[0]}.`,
        );
      }
    }
  }

  if (budget.forbiddenShippedSourcePrefixes?.length) {
    const chunksAndSources = Object.entries(report.allChunkSources ?? {});
    if (chunksAndSources.length === 0) {
      errors.push(
        'No all-chunk sourcemap inventory was supplied — the shipped-source exclusion cannot run.',
      );
    }
    for (const [name, sources] of chunksAndSources) {
      const generatedCommonJsHelper = sources?.length === 0
        && /^assets\/_commonjsHelpers-[A-Za-z0-9_-]+\.js$/u.test(name);
      if (generatedCommonJsHelper) continue;
      if (sources === null || sources.length === 0) {
        errors.push(
          `Emitted chunk ${name} has no sourcemap sources — the shipped-source exclusion cannot run. Is the .js.map missing?`,
        );
        continue;
      }
      for (const prefix of budget.forbiddenShippedSourcePrefixes) {
        const offenders = sources.filter((source) => source.startsWith(prefix));
        if (offenders.length > 0) {
          errors.push(
            `Emitted chunk ${name} reaches ${offenders.length.toString()} test-and-harness-only source file(s) under ${prefix}. First: ${offenders[0]}.`,
          );
        }
      }
    }
  }

  // The -lazy cache chunks exist precisely because nothing eager imports
  // them; a preload for one means the reachability policy regressed.
  for (const name of report.bootChunks) {
    const banned = budget.forbiddenBootChunkNamePrefixes.find((prefix) => name.startsWith(prefix));
    if (banned !== undefined) {
      errors.push(
        `Preloaded chunk ${name} matches the lazy-only chunk-name prefix "${banned}" — scripts/chunk-policy.ts must keep -lazy chunks out of the modulepreload list.`,
      );
    }
  }

  return errors;
}

/**
 * Classifies a built artifact from the exact mode markers Vite emits. The
 * checker must inspect the artifact rather than trust the current shell
 * environment: a caller can point it at a previously built dist directory.
 */
export function classifyBundleArtifactMode(indexHtml: string): CspBuildMode {
  const hostedMarker = '<meta name="gimpshop-hosted-build" content="true">';
  const modes = (['standalone', 'hosted', 'agentic'] as const).flatMap((mode) => {
    const cspMarker = `<meta http-equiv="Content-Security-Policy" content="${buildCspMetaValue(mode)}" />`;
    const count = indexHtml.split(cspMarker).length - 1;
    return Array.from({ length: count }, () => mode);
  });
  const hostedMarkerCount = indexHtml.split(hostedMarker).length - 1;
  if (modes.length !== 1 || (modes[0] === 'hosted' ? hostedMarkerCount !== 1 : hostedMarkerCount !== 0)) {
    throw new Error(
      'Could not classify dist/index.html as exactly one standalone, hosted, or agentic artifact from its CSP and hosted-build markers.',
    );
  }
  return modes[0];
}

/** Formats the install-time measurement only where the artifact has a precache. */
export function formatInstallPrecacheMeasurement(mode: CspBuildMode, bytes: number): string {
  return mode === 'hosted' ? 'N/A' : kb(bytes);
}

/**
 * Every shipped JavaScript file must belong to a measured root. `sw.js` is a
 * reviewed worker, not a Rollup chunk; a future top-level chunk fails closed.
 */
// ── 8. Distribution Readers and CLI ───────────────────────────────────────────

export function findUnmeasuredJavaScriptOutputs(dist: string): string[] {
  const rootEntries = readdirSync(dist, { withFileTypes: true });
  const rootsWithJavaScript = rootEntries
    .filter((entry) => entry.isDirectory())
    .map((entry) => entry.name)
    .filter((root) => {
      const visit = (directory: string): boolean => readdirSync(directory, { withFileTypes: true })
        .some((child) => child.isDirectory() ? visit(resolve(directory, child.name)) : child.isFile() && child.name.endsWith('.js'));
      return visit(resolve(dist, root));
    });
  const measuredRoots = new Set([
    'assets',
    ...(AGENT_ON_DEMAND_JS_ROOTS as readonly string[]),
    ...(NON_AGENT_ON_DEMAND_JS_ROOTS as readonly string[]),
  ]);
  const unknownRoots = rootsWithJavaScript.filter((root) => !measuredRoots.has(root));
  const unknownTopLevelFiles = rootEntries
    .filter((entry) => entry.isFile() && entry.name.endsWith('.js') && entry.name !== 'sw.js')
    .map((entry) => entry.name);
  return [...unknownRoots, ...unknownTopLevelFiles].sort();
}

function readBundleReport(dist: string): BundleReport {
  const indexHtml = readFileSync(resolve(dist, 'index.html'), 'utf8');
  const entryMatch = /<script\b[^>]*\bsrc=["']([^"']+\.js)["']/i.exec(indexHtml);
  if (!entryMatch) {
    throw new Error('Could not find the entry module <script> tag in dist/index.html.');
  }
  const entryChunk = basename(entryMatch[1]);

  const bootChunks = [entryChunk];
  const preloadPattern = /<link\b[^>]*\brel=["']modulepreload["'][^>]*\bhref=["']([^"']+\.js)["']/gi;
  for (let match = preloadPattern.exec(indexHtml); match; match = preloadPattern.exec(indexHtml)) {
    bootChunks.push(basename(match[1]));
  }

  const assetsDir = resolve(dist, 'assets');
  const readChunkGzipBytes = (directory: string): Record<string, number> => {
    const chunks: Record<string, number> = {};
    if (!existsSync(directory)) return chunks;
    const visit = (current: string, prefix = ''): void => {
      for (const entry of readdirSync(current, { withFileTypes: true })) {
        const name = `${prefix}${entry.name}`;
        if (entry.isDirectory()) visit(resolve(current, entry.name), `${name}/`);
        else if (entry.isFile() && entry.name.endsWith('.js')) chunks[name] = gzipSync(readFileSync(resolve(current, entry.name))).length;
      }
    };
    visit(directory);
    return chunks;
  };
  const chunkGzipBytes = readChunkGzipBytes(assetsDir);
  const onDemandChunkGzipBytes = Object.fromEntries(
    AGENT_ON_DEMAND_JS_ROOTS.map((root) => [root, readChunkGzipBytes(resolve(dist, root))]),
  );
  const nonAgentOnDemandChunkGzipBytes = Object.fromEntries(
    NON_AGENT_ON_DEMAND_JS_ROOTS.map((root) => [root, readChunkGzipBytes(resolve(dist, root))]),
  );
  // Every emitted JavaScript directory belongs to exactly one measured class.
  // Do not rely on a `-lazy` spelling convention here: an accidental manual
  // chunk root without that suffix must fail rather than escape both the
  // install and optional budgets.
  const unknownOnDemandRoots = findUnmeasuredJavaScriptOutputs(dist);

  const allChunkSources: Record<string, string[] | null> = {};
  const readSources = (root: string, chunks: Record<string, number>): void => {
    for (const name of Object.keys(chunks)) {
      const mapPath = resolve(dist, root, name + '.map');
      const outputPath = `${root}/${name}`;
      if (!existsSync(mapPath)) {
        allChunkSources[outputPath] = null;
        continue;
      }
      const map = JSON.parse(readFileSync(mapPath, 'utf8')) as {
        file?: unknown;
        mappings?: unknown;
        names?: unknown;
        sources?: unknown;
        version?: unknown;
      };
      const generatedCommonJsHelper = root === 'assets'
        && /^_commonjsHelpers-[A-Za-z0-9_-]+\.js$/u.test(name)
        && map.version === 3
        && map.file === name
        && map.mappings === ''
        && Array.isArray(map.names)
        && map.names.length === 0
        && Array.isArray(map.sources)
        && map.sources.length === 0;
      if (generatedCommonJsHelper) {
        // Rollup synthesizes this 116-byte interop helper without a source
        // module. Its exact empty-map shape is the only source-less exception.
        allChunkSources[outputPath] = [];
        continue;
      }
      if (!Array.isArray(map.sources) || map.sources.length === 0
        || map.sources.some((source) => typeof source !== 'string')) {
        allChunkSources[outputPath] = null;
        continue;
      }
      allChunkSources[outputPath] = map.sources
        .map((source) => source.replace(/^(\.\.\/)+/, ''));
    }
  };
  readSources('assets', chunkGzipBytes);
  for (const root of AGENT_ON_DEMAND_JS_ROOTS) {
    readSources(root, onDemandChunkGzipBytes[root] ?? {});
  }
  for (const root of NON_AGENT_ON_DEMAND_JS_ROOTS) {
    // These roots contain reviewed prebuilt runtime/decoder scripts, not
    // Rollup chunks; their exact artifacts are guarded by the WASM allowlists.
    if (root === 'raw-wasm' || root === 'litert-wasm') continue;
    readSources(root, nonAgentOnDemandChunkGzipBytes[root] ?? {});
  }

  let entrySources: string[] = [];
  const entryMapPath = resolve(assetsDir, entryChunk + '.map');
  if (existsSync(entryMapPath)) {
    const map = JSON.parse(readFileSync(entryMapPath, 'utf8')) as { sources?: string[] };
    entrySources = (map.sources ?? []).map((source) => source.replace(/^(\.\.\/)+/, ''));
  }

  // Every boot chunk's sources, for the boot-set shape guard (IMP19 Lane F).
  // A missing map records null so the evaluator can fail loudly.
  const bootChunkSources: Record<string, string[] | null> = {};
  for (const name of bootChunks) {
    const mapPath = resolve(assetsDir, name + '.map');
    if (existsSync(mapPath)) {
      const map = JSON.parse(readFileSync(mapPath, 'utf8')) as { sources?: string[] };
      bootChunkSources[name] = (map.sources ?? []).map((source) => source.replace(/^(\.\.\/)+/, ''));
    } else {
      bootChunkSources[name] = null;
    }
  }

  return { entryChunk, chunkGzipBytes, onDemandChunkGzipBytes, nonAgentOnDemandChunkGzipBytes, unknownOnDemandRoots, bootChunks, entrySources, bootChunkSources, allChunkSources };
}

function readBundleArtifactMode(dist: string): CspBuildMode {
  return classifyBundleArtifactMode(readFileSync(resolve(dist, 'index.html'), 'utf8'));
}

function readPrecacheReport(dist: string): PrecacheReport {
  // The hosted build deletes the web manifest and overwrites sw.js with the
  // kill switch, so its presence is the artifact-kind discriminator.
  const offlineArtifact = existsSync(resolve(dist, 'manifest.webmanifest'));
  let urls: string[] | null = null;
  const manifestPath = resolve(dist, 'precache-manifest.json');
  if (existsSync(manifestPath)) {
    try {
      const parsed: unknown = JSON.parse(readFileSync(manifestPath, 'utf8'));
      if (Array.isArray(parsed)) {
        urls = parsed.filter((entry): entry is string => typeof entry === 'string');
      }
    } catch {
      urls = null;
    }
  }
  return { offlineArtifact, urls };
}

function readJavaScriptArtifacts(dist: string): Record<string, string> {
  const artifacts: Record<string, string> = {};
  const visit = (directory: string): void => {
    for (const entry of readdirSync(directory, { withFileTypes: true })) {
      const absolute = resolve(directory, entry.name);
      if (entry.isDirectory()) visit(absolute);
      else if (entry.isFile() && entry.name.endsWith('.js')) {
        artifacts[relative(dist, absolute).replace(/\\/g, '/')] = readFileSync(absolute, 'utf8');
      }
    }
  };
  if (existsSync(dist)) visit(dist);
  return artifacts;
}

function readWasmReport(dist: string): WasmReport {
  const files: Record<string, WasmArtifactSize> = {};
  const visit = (directory: string): void => {
    for (const entry of readdirSync(directory, { withFileTypes: true })) {
      const absolute = resolve(directory, entry.name);
      if (entry.isDirectory()) {
        visit(absolute);
      } else if (entry.isFile() && entry.name.endsWith('.wasm')) {
        const bytes = readFileSync(absolute);
        files[relative(dist, absolute).replace(/\\/g, '/')] = {
          rawBytes: bytes.byteLength,
          gzipBytes: gzipSync(bytes).byteLength,
          sha256: createHash('sha256').update(bytes).digest('hex'),
        };
      }
    }
  };
  visit(dist);
  return { files };
}

function readLiteRtRuntimeArtifacts(dist: string): HashedArtifactReport {
  const root = resolve(dist, 'litert-wasm');
  const files: Record<string, string> = {};
  if (!existsSync(root)) return files;
  const visit = (directory: string): void => {
    for (const entry of readdirSync(directory, { withFileTypes: true })) {
      const absolute = resolve(directory, entry.name);
      if (entry.isDirectory()) visit(absolute);
      else if (entry.isFile()) {
        const path = relative(dist, absolute).replace(/\\/g, '/');
        files[path] = createHash('sha256').update(readFileSync(absolute)).digest('hex');
      }
    }
  };
  visit(root);
  return files;
}

function run(): void {
  const repoRoot = resolve(import.meta.dirname, '..');
  const sourcePinErrors = evaluateSourcePathPinExistence(repoRoot, SOURCE_PATH_PINS);
  if (sourcePinErrors.length > 0) {
    console.error('Bundle source-path pin check failed:');
    for (const error of sourcePinErrors) console.error(`- ${error}`);
    process.exitCode = 1;
    return;
  }

  const dist = resolve(repoRoot, 'dist');
  if (!existsSync(dist)) {
    console.error('dist/ not found — run `npm run build` before checking the bundle budget.');
    process.exitCode = 1;
  } else {
    const artifactMode = readBundleArtifactMode(dist);
    const report = readBundleReport(dist);
    const optionalAggregateBudget = optionalAggregateBudgetForMode(artifactMode);
    const budget: BundleBudget = {
      entryGzipBytes: ENTRY_GZIP_BUDGET_BYTES,
      bootGzipBytes: BOOT_GZIP_BUDGET_BYTES,
      precachedGzipBytes: PRECACHED_JS_GZIP_BUDGET_BYTES,
      ...optionalAggregateBudget,
      forbiddenEntrySourcePrefixes: ENTRY_FORBIDDEN_SOURCE_PREFIXES,
      forbiddenBootSourcePrefixes: BOOT_FORBIDDEN_SOURCE_PREFIXES,
      forbiddenBootChunkNamePrefixes: BOOT_FORBIDDEN_CHUNK_NAME_PREFIXES,
      forbiddenShippedSourcePrefixes: SHIPPED_FORBIDDEN_SOURCE_PREFIXES,
    };
    const wasmReport = readWasmReport(dist);
    const wasmBudget: WasmBudget = {
      totalRawBytes: TOTAL_WASM_RAW_BUDGET_BYTES,
      totalGzipBytes: TOTAL_WASM_GZIP_BUDGET_BYTES,
      rawDecoderRawBytes: RAW_WASM_RAW_BUDGET_BYTES,
      rawDecoderGzipBytes: RAW_WASM_GZIP_BUDGET_BYTES,
      approvedArtifacts: APPROVED_WASM_ARTIFACTS,
    };
    const precacheReport = readPrecacheReport(dist);
    const javaScriptArtifacts = readJavaScriptArtifacts(dist);
    const precachePolicy: PrecachePolicy = {
      onDemandPathSegments: PRECACHE_ON_DEMAND_PATH_SEGMENTS,
      onDemandExtensions: PRECACHE_ON_DEMAND_EXTENSIONS,
    };
    const startupResidency = summarizeStartupResidency(
      report,
      javaScriptArtifacts,
      STARTUP_RESIDENT_DYNAMIC_ROOTS,
    );
    const errors = [
      ...evaluateBundleBudget(report, budget, artifactMode),
      ...evaluateStartupResidency(startupResidency, STARTUP_RESIDENT_DYNAMIC_ROOTS, precachePolicy),
      ...evaluateWasmBudget(wasmReport, wasmBudget),
      ...evaluateLiteRtRuntimeArtifacts(readLiteRtRuntimeArtifacts(dist)),
      ...evaluatePrecacheManifest(precacheReport, precachePolicy),
      ...evaluatePrecacheStaticImportBoundary(javaScriptArtifacts, precacheReport, precachePolicy),
      // Vite's separate worker build: the configured routes, then the real
      // emitted references. Arm 1 holds even with no worker in the tree.
      ...evaluateWorkerOutputRouting(
        Object.fromEntries(
          WORKER_OUTPUT_FILE_KINDS.map((kind) => [kind, workerOutputFileName(kind)]),
        ) as Record<WorkerOutputFileKind, string>,
        precachePolicy,
      ),
      ...evaluateWorkerArtifactRouting(javaScriptArtifacts, precachePolicy),
      ...evaluateAgentCompanionArtifactAbsence(javaScriptArtifacts, artifactMode),
      ...evaluateCommandPaletteArtifact(dist),
      ...evaluateSegmentationLazyArtifact(dist),
      ...evaluateProjectMissionLazyArtifact(dist),
    ];
    const precached = formatInstallPrecacheMeasurement(
      artifactMode,
      Object.values(report.chunkGzipBytes).reduce((sum, bytes) => sum + bytes, 0),
    );
    const onDemandRootTotals = Object.entries(report.onDemandChunkGzipBytes)
      .map(([root, chunks]) => [root, Object.values(chunks).reduce((sum, bytes) => sum + bytes, 0)] as const);
    const onDemand = onDemandRootTotals.reduce((sum, [, bytes]) => sum + bytes, 0);
    // Attribution for the Agent family: name each non-empty root so a PLAN.md
    // entry can quote one line and still say which family holds the bytes.
    // With a single non-empty root the sum IS the attribution, so the line
    // keeps its long-quoted single-figure shape.
    const nonEmptyOnDemandRoots = onDemandRootTotals.filter(([, bytes]) => bytes > 0);
    const onDemandDetail = nonEmptyOnDemandRoots.length > 1
      ? ` [${nonEmptyOnDemandRoots.map(([root, bytes]) => `${root} ${kb(bytes)}`).join(', ')}]`
      : '';
    const nonAgentOnDemand = Object.values(report.nonAgentOnDemandChunkGzipBytes)
      .flatMap((chunks) => Object.values(chunks))
      .reduce((sum, bytes) => sum + bytes, 0);
    const boot = report.bootChunks.reduce(
      (sum, name) => sum + (report.chunkGzipBytes[name] ?? 0),
      0,
    );
    const wasmEntries = Object.entries(wasmReport.files);
    const wasmRaw = wasmEntries.reduce((sum, [, size]) => sum + size.rawBytes, 0);
    const wasmGzip = wasmEntries.reduce((sum, [, size]) => sum + size.gzipBytes, 0);

    if (errors.length > 0) {
      console.error('Bundle-size budget exceeded:');
      for (const error of errors) console.error(`- ${error}`);
      console.error(
        `\nBudgets: ${formatBundleBudgetLimits(budget)}; entry must not reach ${ENTRY_FORBIDDEN_SOURCE_PREFIXES.join(
          ' or ',
        )}. Split code or, if intentional, change the constants in scripts/check-bundle-budget.ts with justification.`,
      );
      console.error(
        `Boot-set shape guard: no boot chunk (entry + modulepreloads) may reach ${BOOT_FORBIDDEN_SOURCE_PREFIXES.join(
          ' or ',
        )} (nor the entry list above), and no ${BOOT_FORBIDDEN_CHUNK_NAME_PREFIXES.join(
          ' / ',
        )} chunk may be modulepreloaded.`,
      );
      console.error(
        `WASM budgets: total <= ${kb(TOTAL_WASM_RAW_BUDGET_BYTES)} raw / ${kb(
          TOTAL_WASM_GZIP_BUDGET_BYTES,
        )} gzip; raw-wasm <= ${kb(RAW_WASM_RAW_BUDGET_BYTES)} raw / ${kb(
          RAW_WASM_GZIP_BUDGET_BYTES,
        )} gzip; every WASM path and SHA-256 must match APPROVED_WASM_ARTIFACTS.`,
      );
      console.error(
        `Install precache: dist/precache-manifest.json must not list ${[
          ...PRECACHE_ON_DEMAND_PATH_SEGMENTS,
          ...PRECACHE_ON_DEMAND_EXTENSIONS,
        ].join(
          ' or ',
        )} assets — they are fetched on first use and runtime-cached by sw.js, and no install-precached chunk may STATICALLY import one.`,
      );
      process.exitCode = 1;
    } else {
      console.log(
        `Bundle-size budget OK: entry ${report.entryChunk} ${kb(
          report.chunkGzipBytes[report.entryChunk] ?? 0,
        )}, boot ${kb(boot)}, install-precached ${precached}, on-demand Agent Run ${kb(onDemand)}${onDemandDetail}, non-Agent on-demand ${kb(nonAgentOnDemand)} gzip (budgets: ${formatBundleBudgetLimits(budget)}); shape guard clean.`,
      );
      // Not a budget line: no number here is an acceptance limit. It is the
      // accounting BOOT does not do — what a cold load fetches before the
      // visitor has asked for anything, `lazy()` roots the tree mounts
      // unconditionally included.
      console.log(
        `Startup residency (inventory, not a fence): ${kb(startupResidency.residentGzipBytes)} gzip across ${startupResidency.residentChunkPaths.length.toString()} chunks — boot ${kb(
          startupResidency.bootGzipBytes,
        )} across ${startupResidency.bootChunkPaths.length.toString()}, plus ${startupResidency.roots
          .map(
            (root) =>
              `${root.chunkPathPrefix}* +${kb(root.addedGzipBytes)}/${root.addedChunkPaths.length.toString()}`,
          )
          .join(', ')}. Bounded by install-precache (every startup-resident chunk is under assets/); BOOT fences ${kb(
          startupResidency.bootGzipBytes,
        )} of it.`,
      );
      console.log(
        `WASM budget OK: ${kb(wasmRaw)} raw / ${kb(wasmGzip)} gzip across ${wasmEntries.length.toString()} files (budgets ${kb(
          TOTAL_WASM_RAW_BUDGET_BYTES,
        )} raw / ${kb(TOTAL_WASM_GZIP_BUDGET_BYTES)} gzip); approved path/hash allowlist clean; raw-wasm 0 files / 0.00 kB.`,
      );
      console.log(
        precacheReport.offlineArtifact
          ? `Install precache OK: ${(precacheReport.urls ?? []).length.toString()} URLs, no ${[
              ...PRECACHE_ON_DEMAND_PATH_SEGMENTS,
              ...PRECACHE_ON_DEMAND_EXTENSIONS,
            ].join(' / ')} assets warmed at install, no precached chunk statically importing one.`
          : 'Install precache: not applicable — hosted artifact ships the service-worker kill switch.',
      );
    }
  }
}

// CLI entrypoint (vite-node scripts/check-bundle-budget.ts). Vitest imports the
// pure evaluator without touching dist/ on disk.
if (!process.env.VITEST) run();
