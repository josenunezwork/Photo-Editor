# IMP rounds 1–47, the Project Hub, and Agent Run

> Originally archived from `PLAN.md` on 2026-09-02.
>
> Historical record, editorially revised on 2026-09-12 from the `PLAN.md` content at
> `ecf9920c7af20e19a1ec2885aa25741a86d1c656`. The entries remain oldest first and retain their
> original milestone headings, dates, measured evidence, acceptance criteria, status markers, and
> explicit deferred work. Relative terms such as “now”, “today”, and “next” describe the period
> recorded by the entry; they are not present-day product claims. The live plan is
> [`PLAN.md`](../../PLAN.md), which also indexes these archives.

Breadth rounds, the PM-first shell, deployment, and the Agent Run harness, from its first legible
run through the Outcome Editor and Sighted Agent programs. This historical sequence opens with the
Procedure M automation milestone, which appeared near the top of the source plan.

---

## Current automation milestone — Procedure M and evidence ladder  ✅

Literal `agent-procedure-v3` imports retain their closed audit/compiler boundary
and now have a dedicated local Procedure M execution lane. Its default policy is
review after every mutation and an at-most-four-mutation cap. A qualifying
checked-local import can instead show a separately approved schedule. The
acknowledgement permits an exact preview, not execution; the reviewed preview
mints the one-use activation that running consumes. That path can run a milestone
of at most four mutations and admits at most 16 in the procedure. Every mutation is
checkpointed. Milestone boundaries, trailing reads, postconditions, and any
document/History/publication uncertainty require exact local recovery or final
human review. This lane is in-tab only: it sends no provider request and creates
no Jobs/Library record, file access, project-scale, or spatial-treatment
authority.

The default `npm run automation:agent-eval-ladder` CLI is deterministic and
provider-free R1–R5 evidence only. The separate provider-free mounted wrapper,
`npx vite-node scripts/run-agent-ladder-mounted-evidence.ts`, validates a
transient unique-temp source/spec-bound artifact for its exact local browser
scenario and emits only `{ "status", "digest" }`, never its path. Live-provider
canaries are separate commands and remain excluded from the ladder; deployment
is unavailable unless separately evidenced. The deterministic ladder has no
browser credit. These are reporting boundaries, not quality benchmarks or a way
to upgrade evidence into provider, hosted, or deployment proof.


## IMP1 — Autonomous breadth-improvement round  ✅

- **Audit sweep (2026-07-16):** a 10-dimension parallel audit (deferred backlog, lib correctness, engine fidelity,
  state/history, a11y, perf, test gaps, docs drift, hosted code, UX polish, dead code) was launched; the
  deferred-backlog dimension completed and confirmed only three genuinely-open items: Properties reorder
  drop-indicator, large-σ Gaussian blur (FIR capped at σ40), and structural blend modes (Erase). Remaining
  dimensions re-run in the next window.
- **Properties drag-reorder drop indicator** ✅ — effect rows and layer-style rows now show the LayersPanel-style
  2px accent insertion line (above/below by pointer half) while dragging, and drops honor that placement:
  `reorderEffect`/`reorderLayerStyle` accept an optional `EffectDropPosition` and skip history when the placed
  drop would not change the order. Placement covered by new editorStore unit tests (both directions + no-op).
- **PLAN.md deferred markers refreshed** ✅ — M2/M3 "Deferred:" parentheticals and the UXP3 deferred backlog now
  annotate the nine since-implemented items with where they landed, and record two explicit won't-fixes
  (exact GEGL noise RNG, Retinex transparent-RGB surround).
- **Erase structural blend mode** ✅ — added GIMP's family-independent Erase mode (`result.a = base_a *
  (1 - layer_a*opacity)`, color passes through from the backdrop). One `BLEND_F.ERASE` shader branch in
  `blend.ts` (intercepts before any blend-space/legacy mixing), a single registry entry in the Normal group
  (no legacy twin), UI dropdown + `.gimpshop` serialization pick it up from the table automatically, opacity/
  mask/clip scale the erase strength via the shared `opacity` uniform, and OpenRaster round-trips it as the
  exact Porter-Duff `svg:dst-out` operator (PSD has no equivalent → existing exported-as-Normal warning).
- **Large-σ pyramid Gaussian blur** ✅ — removed the σ40 FIR cap: `applyGaussianBlur` now plans an image
  pyramid (`src/engine/ops/gaussianPyramid.ts`) that downsamples per-axis by powers of two until the residual
  σ ≤ 40, runs the existing separable FIR at that reduced res, then bilinear-upsamples back — all on the GPU in
  the ping-pong FBO framework, staying premultiplied across every level (premult on first downsample,
  un-premult on final upsample) so alpha edges keep no dark fringe. σ ≤ 40 takes the unchanged direct path
  (bit-stable); gaussian-blur Size X/Y UI max raised 40 → 300. Pure level/dimension math is unit-tested
  (`gaussianPyramid.test.ts`, incl. anisotropic + extent caps); GLSL downsample/upsample passes verified
  in-browser (σ150 isotropic, σ250/0 anisotropic — no blockiness, no alpha fringes, clean console).
- The audit-dimension re-run became the IMP2 discovery sweep below; both known-open items landed here, so
  this round is complete.

## IMP2 — Massively parallel breadth round (2026-07-16)  ✅

Orchestration: a 12-dimension parallel discovery workflow (engine fidelity, filters/tools parity, perf, UX,
a11y, code health, test gaps, docs drift, robustness, interchange, state/history — 60 raw candidates) fed a
synthesis judge that deduped, vetted against source, and partitioned 18 winners into 12 file-disjoint buckets;
18 implementation agents then ran in parallel worktree lanes (serial within a lane), one commit per item.
All 12 branches merged into main with zero conflicts; typecheck + full suite gated every merge.

- **Selective Color adjustment** ✅ — Photoshop-style per-hue-range CMYK balance (`selective-color`, Color):
  four length-9 delta arrays (Reds…Blacks) + Relative/Absolute method; HSL range-membership partition of unity
  in the fragment shader (saturation-weighted hue sextants + desaturation-weighted tonal split); alpha
  untouched. `SELECTIVE_COLOR_RANGES` labels make ArraySliderControl render named ranges. Verified in-browser
  (Reds→Cyan shifts only reds; transparency preserved).
- **Lens Distortion filter** ✅ — GIMP `gegl:lens-distortion` subset (`lens-distortion`, Distort): aspect-corrected
  radial polynomial r′ = r(1 + main·r² + edge·r⁴), zoom as guarded pre-sample scale, transparent abyss matching
  twirl/pinch. Verified in-browser (barrel bulge at main=0.8, clean console).
- **Layer-thumbnail preview throttle** ✅ — effect-param/opacity drags now stamp transient negative render
  revisions (`withTransientRevision`) while a draft is active; the CanvasView thumbnail effect keys off
  `document.id + revision` and skips transient revisions, eliminating per-frame sync GPU readbacks during the
  app's most common interaction. Commit restores a positive monotonic revision (4 new store tests).
- **Dirty-rect brush pipeline** ✅ — stroke coverage encode/upload/composite now scoped to `stroke.bounds`:
  bounded `coverageToTextureBytesRegion`, persistent per-stroke coverage texture updated via `texSubImage2D`,
  scissored restore/composite. Full-canvas path kept as degenerate-bounds fallback (8 new brush tests).
- **Healing Brush tool** ✅ — new `heal` ToolId (J): clone's source-capture/aligned/sample-merged plumbing +
  per-dab hole-mask Poisson blend via `solveLaplaceFill`, so texture comes from the source while tone blends
  into the destination seam. Toolbar Bandage icon, options, keymap/hints/status, Essentials More-tools
  (7 new heal tests).
- **Paste/drop error surfacing** ✅ — canvas paste failures now toast instead of dying as unhandled rejections;
  unsupported file drops explain the supported types.
- **Draft-input undo batching** ✅ — Properties text-content textarea and offset/rotation/effect-opacity number
  inputs commit on blur/Enter via shared `draftInput.ts` helpers (one undo entry per edit, Escape reverts;
  10 new tests).
- **Effect/style stack keyboard reorder** ✅ — Move Up/Down icon buttons on every effect and layer-style row
  (boundary-disabled, LayersPanel pattern) driving existing reorder actions (6 new tests). Visible in-browser.
- **AVIF export** ✅ — `avif` ExportFormat with cached `isAvifExportSupported()` blob-type probe (canvases
  silently fall back to PNG for unsupported MIMEs); Export for Web lists AVIF only when encodable. Probe
  fallback confirmed in-browser (correctly hides AVIF where unsupported); 9 new encode/summary tests.
- **Shared saveTextFile** ✅ — MenuBar/AutomationPanel sync-revoke download helpers replaced by a shared
  `encode.ts` helper over `downloadBlob` (deferred revoke — Safari truncation fix; 2 new tests).
- **Light-theme muted-text AA fix** ✅ — `--text-muted` light value #83868e → #63666e; measured 5.50:1 against
  `--bg-panel-raised` in-browser (was ~2.6–3.6:1, below AA).
- **Document tab strip keyboard contract** ✅ — roving tabIndex + ArrowLeft/Right/Home/End automatic activation,
  Delete/Backspace close (5 new tests). Verified live (arrow activation + tabIndex swap).
- **Navigator minimap keyboard pan** ✅ — focusable minimap with arrow nudge / Shift large-step / Home recenter,
  aria-label from `navigatorViewSummary`, visible focus ring (8 new tests).
- **Cyclic parentId hang guard** ✅ — `normalizeLayerParentage` (seen-Set ancestor walk mirroring
  `buildExportHierarchy`) runs beside `normalizeLayerClipping` for all importers; `getLayerDepth`/
  `flattenLayerTreeTopDown` bounded defense-in-depth. A hostile `.gimpshop` self-parent/mutual-cycle no longer
  freezes the tab (10 new tests).
- **Lazy hosted Supabase SDK** ✅ — dynamic-import seam (`HostedAccessGateImpl`) + `hosted-vendor` manualChunk;
  offline builds no longer ship the SDK in entry chunks (verified: `GoTrueClient` only in hosted-vendor; main
  chunk retains only env-var name strings). `hosted:check` passes (19 artifacts).
- **USER_GUIDE drift fixes** ✅ — new Document Tabs section (8-tab cap, independent state, dirty-dot confirm,
  middle-click close, 8-bit recovery caveat) + four missing shortcut rows (Clone S, Liquify Shift+L, Cmd+R
  rulers, Cmd+' pixel grid), table cross-checked against keymap HELP_SECTIONS.
- **Op-preset malformed-data tests** ✅ — 25 cases: localStorage junk tolerance, round-trip equality, seed
  preservation vs deterministic injection, opacity clamping, button-meta branches.
- **IndexedDB open stall protection** ✅ — `onblocked` + 5–10s timeout race on `openTileDb`/`openDb` so a
  version-upgrade blocked by an old tab can no longer wedge the recovery mutation queue; late success closes
  the stray db (3 new fake-idb tests).

Verification: every lane green in isolation; after each of 12 serial merges `tsc --noEmit` + full Vitest re-run
green; final **176 files / 2,226 tests** (2,113 baseline → +113), production build clean, hosted readiness
passes, and in-browser QA covered both new shaders, Erase, pyramid Gaussian (incl. anisotropic), effect-reorder
buttons, tab-strip keyboard nav, AVIF capability gating, and the light-theme contrast token — zero console
errors throughout.

## IMP3 — Second parallel breadth round (2026-07-17)  ✅

Implemented the pre-vetted IMP2-synthesis backlog with the same orchestration (10 worktree lanes, 18 opus
implementers serial-within-lane, one commit per item, zero merge conflicts across all 10 serial merges).

- **Luma Darken / Luma Lighten blend modes** ✅ — whole-pixel luma comparison (shared `lumY` weights) selecting
  the darker/lighter full RGB triple per GIMP §1.4; Default-family only (no legacy twin), Darken/Lighten
  dropdown groups; GIMP-only → existing exported-as-Normal interchange warning. In-browser verified.
- **Merge / Split / Anti-erase structural modes** ✅ — the remaining structural family on the Erase pattern
  (family-independent early branches, fIndex 35–37): Merge = clamped-union src-over
  (`out.a = min(base.a, 1−layerA) + layerA`, color lerped by contribution), Split = alpha difference
  (`out.a = max(base.a − layer.a·opacity, 0)`, backdrop color), Anti-erase = alpha restore
  (`out.a = base.a + (1−base.a)·layer.a·opacity`, backdrop color). All three verified in-browser with offset
  duplicate layers (subtractive strip, union composite, backdrop-colored alpha restore). 59-mode registry.
- **Radial Blur (spin/zoom)** ✅ — 24-tap accumulation around an adjustable center, aspect-corrected spin arc,
  premultiplied-per-tap alpha like motion-blur. In-browser verified (rotational streaks).
- **Waves + Spread ops** ✅ — concentric radial sine displacement (GIMP Distorts>Waves) and seeded per-pixel
  random displacement (GIMP Noise>Spread, `hash12` white noise + SEED_INJECTED_OPS). Both in-browser verified
  (ripple rings; unmistakable white-noise scatter at amount 40).
- **Tool Options scrub parity** ✅ — ScrubValue readouts (drag-to-scrub, double-click reset, Shift/Alt steps)
  across SliderField + CompactNumber call sites, with per-field store defaults in toolStatus metadata.
- **Fixed Size marquee** ✅ — marquee style toggle + exact W/H fields; single click drops a clamped exact-size
  selection through the existing feather/mode logic (`fixedSizeRect` unit-tested).
- **Brush stroke smoothing** ✅ — GIMP-style catch-up/lag filter on the pointer sample stream (0–100 slider),
  pointer-up flush, identity at 0; feeds brush/pencil/eraser/clone/heal before coverage accumulation
  (12 unit tests).
- **Symmetry painting** ✅ — off/vertical/horizontal/both mirroring of smoothed samples about canvas center
  with a dashed axis overlay; mirrored dabs share one stroke command and grow the dirty rect (11 unit tests).
- **Layers panel file drop** ✅ — OS file drags onto the layer list place-as-layer (or open with no doc) via
  the existing CanvasActions open path, with accent drop highlight and unsupported-type toast.
- **Layer-style controls on-system + reset** ✅ — themed Slider/ScrubValue rows replace bare range inputs;
  new `resetLayerStyleParams` store action + RotateCcw header button (one undoable command, no-op-aware).
- **Effect-opacity undo label fix** ✅ — draft records opacity-vs-param kind; slider drags now commit
  'Change effect opacity' like the number field.
- **FontBrowser listbox keyboard contract** ✅ — roving tabindex + Arrow/Home/End across grouped options
  (`fontBrowserListKeyboardAction`, 4 tests).
- **TIFF export** ✅ — pure-TS little-endian baseline writer (10-tag IFD, RGBA8 + extrasamples, per-row
  PackBits) wired through ExportFormat/dialog/summary; 7 tests incl. full encode→decode round-trip.
- **encode.ts pure-fn tests** ✅ — 7 deferred cases (mask/pixel clamping incl. NaN, round-trip, detached-copy).
- **Toolbar roving tabindex** ✅ — radiogroup semantics, single tab stop, Arrow/Home/End automatic activation
  (`toolbarNav`, 8 tests), Essentials More-tools trigger as final focus-only stop.
- **isRecord consolidation** ✅ — 15 duplicate guards → shared `src/lib/guards.ts`; strengthens the weak
  hosted/api.ts copy (arrays no longer accepted as records). hosted:check green.
- **ARCHITECTURE/README drift** ✅ — look/solo preview-family paragraphs, groupCompositing bullet,
  automation-agent-kit/ + scripts/ structure fixes; docs:check green.
- **Oversized-command eviction guard** ✅ — trimUndoStack never evicts the newest entry for memory; store
  surfaces a one-time toast when a single edit exceeds the cap (3 history tests).

Verification: typecheck + full suite after each of 10 serial merges; final **181 files / 2,312 tests**
(2,226 → +86), production build + hosted readiness green, and in-browser QA of every new GLSL surface
(radial blur, waves, spread, Merge/Split/Anti-erase, Luma pair) with zero new console errors.

Remaining pre-vetted backlog for a future round: wand tolerance preview; tile-based paint undo snapshots;
layers-panel multi-select (L); perspective/skew transform (L, AGENTS.md scope change); PDF/BMP export;
export copyright metadata; copy-clipboard scale; radial-N symmetry; Color-erase structural mode.
(Clamp-helper consolidation landed in IMP4 below.)

## IMP4 — Architecture-quality round (2026-07-17)  ✅

Behavior-preserving refactor round via the fleet pipeline: 13-agent discovery (74 candidates) → synthesis
into an 18-item bucketed slate → two implementation waves (bucket 0 alone first, then 9 parallel lanes,
18 opus agents total). Zero merge conflicts across all 10 serial merges; typecheck + full vitest gated each,
production build + hosted readiness + all 15 Playwright canaries green after, plus in-browser smoke of every
runtime-sensitive surface. God-file shrinkage: executor.ts 3359→1397, MenuBar.tsx 5800→3998,
PropertiesPanel.tsx 4155→3520, CanvasView.tsx 9297→8729, editorStore.ts 4676→4367 (**−5,276 lines
relocated into focused modules**). Suite grew 2,312 → **2,340 tests / 183 files**.

- **Shared helpers (bucket 0, ran alone first)** ✅ — `src/lib/mathUtils.ts` (clampNumber/clampFinite/clamp01,
  replacing 12 byte-identical copies; NaN-divergent layerCss/gradient copies deliberately untouched) and
  `src/lib/errors.ts` (`errorMessage(error, fallback)`, replacing all 47 inline ternaries + folding four
  private near-duplicates; exact semantics, no .trim()).
- **CanvasView lane** ✅ — pure geometry (15 fns + CropGeometryInput → `geometry/rectTransform.tsx`),
  coverage/fill pixel math (fillSelectionRegion core → `pixelOps/coverage.ts`), and the 21 whole-layer
  filter wrappers table-driven via `pixelOps/wholeLayerFilterRegistry.ts` (named useCallbacks kept so the
  CanvasActions fan-out is untouched). CLAHE smoke-verified via the table end-to-end.
- **MenuBar lane** ✅ — new `src/ui/dialogs/` with nine entity-setup dialogs + the 893-line ExportDialog
  extracted verbatim; DialogButtons relocated into the dialogLayout primitive. New Document dialog
  smoke-verified from its new home.
- **editorStore lane** ✅ — `model/EditorValueTypes.ts` (ToolId/PanelId/Viewport/… value types; 14 lib/
  files now import from model/, fixing the lib→state layering violation; store re-exports keep every other
  consumer compiling) and `lib/layerAlign.ts` (~420 lines of pure align/anchor/fit/fill/crop helpers).
- **PropertiesPanel lane** ✅ — `properties/ToneWidgets.tsx` (Levels/Curves/Histogram widget cluster) and
  `properties/ParamControl.tsx` (registry-spec-driven param renderer).
- **Executor lane** ✅ — ~1,800 lines of GLSL relocated to `engine/shaders/ops/{tone,color,blur,stylize,
  distort,noise,pixel,composite}.ts` per the AGENTS.md target layout (one op per family exercised in-browser
  post-merge: levels, hue-saturation, box-blur, oil-paint, twirl, film-grain, pixelize, glow — all clean),
  plus `curveMath.ts` extraction with a new 21-test suite for the previously untested spline/param math.
- **Compositor lane** ✅ — FBO/Framebuffer leak-on-exception fixes (try/finally parity with the file's own
  pattern in drawGroup, rotateLayerResources, and three readback sites) and `engine/histogram.ts` extraction
  with its first unit tests (7).
- **Type safety** ✅ — OP_DEFINITIONS now compile-time exhaustive over AdjustmentOpType
  (`Record`-derived, order-preserving); dead hasOp pre-cast removed.
- **Test infra** ✅ — `src/test/factories.ts` fixture builders; 7 highest-duplication suites migrated.
- **Dead exports** ✅ — four re-verified zero-reference exports deleted.

Deferred by the synthesis judge with reasons (next architecture round): executor uniform-table dispatch
(runtime-only verification risk), remaining CanvasView seams (clone/heal sampling, export/clipboard region,
ruler/guide overlays, keymap hook split), MenuBar recent-files/preferences/help dialogs + menu-item factories,
editorStore layer-tree/effect-stack extraction + workspace-UI slice pilot, PropertiesPanel section moves,
shared browser-storage accessor family, active-layer selector consolidation, HSL GLSL dedupe.

## IMP5 — Deployment round (2026-07-17)  ✅

Deployment plan + implementation via the fleet pipeline: 11-dimension sonnet discovery (48 candidates) →
synthesis into a 20-item / 8-bucket slate (8 rejected with reasons) → two implementation waves (7 parallel
worktree lanes, then the docs lane against post-merge main; 20 opus agents). Zero merge conflicts across all
8 serial merges; typecheck + full vitest gated each; build + bundle budget + hosted:check + docs:check +
15/15 Playwright canaries green after; built-artifact verified in-browser (SW precache/version, CSP meta with
zero violations, lazy chunk, About version stamp). Suite grew 2,340 → **2,412 tests / 189 files**.

- **PWA/service-worker overhaul (b1)** ✅ — build-derived `CACHE_VERSION` (`gimpshop-<git-sha>` stamped into
  dist/sw.js by the vite plugin; the hand-typed `gimpshop-v2` literal was the stale-shell root cause),
  install-time precache of the full emitted asset list (`dist/precache-manifest.json` + `scripts/sw-build.ts`),
  fixed dead `./index.html` nav-fallback key (real navigations cache under `./`), and an
  "Update available — Reload" banner (`src/lib/swUpdate.ts` + tiny store + AppShell banner; no silent reload).
- **Build identity + CSP (b1)** ✅ — `__APP_VERSION__`/`__BUILD_SHA__` defines (About dialog + startup log),
  `build.sourcemap: 'hidden'`; single-sourced CSP (`src/lib/security/cspPolicy.ts`) byte-locked to
  `public/_headers` by test, meta-CSP injected into both build modes (build-only, dev excluded for
  fast-refresh), COOP + non-hashed-asset Cache-Control added to `_headers`.
- **Local error observability (b1)** ✅ — `src/lib/errorLog.ts` ring buffer (never pixels), window
  error/unhandledrejection handlers, `AppErrorBoundary` with copy-diagnostics fallback, NotificationCenter
  "Export diagnostics".
- **Database (b2)** ✅ — two new migrations: advisory-lock scope narrowing (paid claims/heartbeats and pure
  renewals no longer serialize through the free-capacity lock; advisory-before-row ordering preserved;
  fail-closed 40001 retry on the pre-read race; cleanup holds the lock only for access_leases) and schema
  hardening (revoke service_role DELETE on audit_log, heartbeat range CHECK via NOT VALID+VALIDATE, drop
  unused subscriptions_event_order_idx). pgTAP suite extended (plan 102); executes in CI's hosted-database
  job (no local Docker).
- **Edge functions (b3)** ✅ — config-error CORS echo (APP_URL misconfig now debuggable from the client),
  all five entry points' logic extracted to tested `logic.ts` modules (+39 tests; deno test scope widened
  from _shared to all dirs — 61 tests), smoke test now asserts unauthenticated POSTs get 401.
- **CI/CD (b4)** ✅ — `deploy-static.yml` (manual publish path for the free standalone build, fail-closed
  kill-switch guard) + `netlify.toml`; `scripts/check-bundle-budget.ts` CI gate (entry ≤420 KB gzip, total
  ≤720 KB; current 375.15/660.17); deploy.yml gains sourcemap strip, post-publish live smoke
  (`scripts/smoke-hosted-deployment.ts`), and `release-YYYYMMDD-<sha>` tag push (job-level contents:write);
  ci.yml gains concurrency cancellation, least-privilege permissions, Playwright browser cache.
- **Bundle (b5)** ✅ — AutomationPanel lazy-loaded (entry chunk 1,463→1,401 kB raw, 383.5→373.0 kB gzip;
  chunk loads on first open, Suspense fallback preserves layout).
- **Database-choice ADR (b6)** ✅ — `docs/adr/0001-hosted-control-plane-database.md`: Supabase Postgres vs
  Firebase/Turso/PlanetScale/self-hosted, grounded in advisory locks, RLS, SECURITY DEFINER + pinned
  search_path, column grants, and the pgTAP/CI harness.
- **Secrets hygiene (b7)** ✅ — `.env`/`.env.*` gitignored (examples excepted), secret scanner learns `sbp_`.
- **Docs (b8)** ✅ — `docs/DEPLOYMENT.md` two-track entry point (static-only vs hosted; honest _headers
  portability caveats), seven HOSTED_DEPLOYMENT.md gaps filled (environment bootstrap, required checks
  build-and-test/hosted-database, local hosted dev loop, log access, dump/restore drill, rollback tags,
  style-src follow-up), `CHANGELOG.md` seeded + release/canonical-host policy in AGENTS.md.

Operator follow-ups (live accounts; documented in the runbooks): watch the first real CD run (smoke/tag/strip
steps), create the `production` environment + branch protection after first push, create the
STATIC_PAGES_PROJECT Cloudflare project (or connect Netlify), schedule cleanup via Supabase Cron, observe the
advisory-lock change under real load, and the deferred manual pass to drop `style-src 'unsafe-inline'`.
Rejected by the judge with reasons: opt-in remote error reporting (control-plane scope change — owner
decision), runtime config.json (fail-closed build-time config is intentional), op-registry chunk splitting
(load-bearing, runtime risk).

## IMP6 — Home & Projects round (2026-07-17)  ✅

**Goal (owner):** "very good at single-task editing — Pro should be for big projects; Essentials gets a
dashboard to load files, enter folders, manage projects." Delivered as one coherent local-first layer:
**Home** (Essentials + Pro empty state) and **Projects** (Pro-only durable document collections).
Orchestration: 11-dimension sonnet discovery (12 surveys, 2 dud placeholders absorbed) → fable design
judge (17-item slate, 11 recorded rejections) → three opus implementation waves in bucket worktrees
(6 foundation / 9 feature / 2 verification+docs items), serial gated merges, zero conflicts across 7 lanes.

**Shipped:**
- **Library data layer (wave 1):** third IndexedDB database `gimpshop-library` v1 (`projects` +
  `recentAssets` stores; sessionRecovery-style open-timeout, serialized mutations, byte budgets, 24-asset
  cap) — `src/lib/library/{types,libraryDb}.ts`. Durable document snapshots via parameterized
  `IndexedDbTileStore` (`gimpshop-library-tiles`; default database name unchanged for sessionRecovery) —
  `projectDocuments.ts` (save/load/delete + PNG materialization). Dedicated `useLibraryStore` zustand slice
  (editorStore untouched all round). Feature-detected `src/lib/fsAccess.ts` (typeof-guards; pickers,
  directory enumeration with depth/count caps, permission re-grant, drop-handle capture) + ambient typings.
  `recent.ts`: stable ids + cap 8→12 with in-place v1 migration. Multi-file open into tabs (`multiple`
  input, `openFileList`/`openFolderPicker`/`openDocumentInTab` on CanvasActions).
- **Home (wave 2):** empty-state card extracted into `src/ui/home/HomeDashboard.tsx` inside the
  always-mounted `#canvas-workspace` (the e2e-safe contract; every accessible name preserved verbatim);
  recents card grid (≤12, composite thumbnails, one-click handle reopen on Chromium, Pick-again fallback
  elsewhere), Import-folder card, multi-file drag-drop with handle capture; themed promise-based
  `CloseDocumentDialog` replacing the last native `window.confirm`.
- **Projects (wave 2):** Pro-only `project` dock panel (`PanelDockPanelId` union + PRO_ONLY set; Window-menu
  toggle/focus commands auto-generated), project CRUD + per-document rows (add-current-as-snapshot,
  open-into-tab under the 8-tab cap, remove-with-cascade, rename/delete), `batchExport.ts` export-all
  (pure, name-de-collision, per-doc error summary). File menu: `editor.file.open-folder`,
  `editor.file.close-document` (no Cmd/Ctrl+W by design). `RecentFilesDialog` extracted from MenuBar
  (clears the IMP5-deferred debt) with thumbnail rows + handle Reopen.
- **Automation (wave 2):** Batch source selector gains "Project documents" (handle refs lossless via
  getFile, snapshots flattened PNG — limitation stated in UI); `gimpshop.run_project_batch` agent tool;
  bridge methods `listRecentFiles`/`listProjects`/`createProject`/`openProjectDocument` (sanitized — no
  handles exposed).
- **Verification + docs (wave 3, branched post-merge):** `tests/e2e/home-library.spec.ts` (Home yield/return
  canary; Pro project persistence across reload) + `expectHomeDashboard` helper; USER_GUIDE "Home And
  Projects" section with explicit browser matrix, ARCHITECTURE library-data-layer + File IO subsections,
  AGENTS.md guardrail naming the two library databases and FS handles local-only, README + CHANGELOG.

**State after IMP6:** 196 test files / 2,518 unit tests green; typecheck/build clean; bundle budget
382.23 / 671.99 kB gzip (vs 420/720); hosted:check + docs:check green; Playwright 17/17 (15 existing
runnable + 2 new). Orchestrator browser pass on the dev build verified Home sections/ids, project
create→add→reopen→reload persistence in `gimpshop-library`, batch source, bridge methods, close dialog.

**Fixes found by verification:** same-millisecond `updatedAt` flake in the library sort test (pinned
Date.now, e3b8be9); close-dialog empty-title flash during Radix exit (title retained via ref, 507a63e);
wave-2's dialog change had broken the editor-canary dirty-close spec (still asserted `window.confirm`) —
repaired by the wave-3 e2e agent (b143db2). Verify learnings: the browser pane reports
`visibilityState: hidden`, so Radix exit animations never fire there and closed dialogs linger in the DOM —
an environment artifact, not an app bug; Radix swallows the first synthetic click while a dialog animates
in — drive dialog buttons via focus+Enter in Playwright; `runEditorCommand` takes `{id, allowUi, confirmed}`
(an object, not a string id).

**Judge-rejected (recorded reasons, not started):** raising the 8-tab residency cap (real memory budget);
full-screen dashboard route (breaks 13 openFreshEditor specs); paywall/entitlement gating of Pro features
(owner-level product call); e2e-mode runtime flag; zustand persist adoption; zip batch-export dependency;
storage meter UI; project-scoped preset libraries; save-in-place via showSaveFilePicker (fsAccess.ts lands
the foundation); Cmd/Ctrl+W shortcut; wholesale recents migration to IndexedDB.

---
## IMP7 — Projects Round 2: browser, metadata, cloud backup (2026-07-17)  ✅

Sixth autonomous fleet round (discovery → judge/designer → 3 waves / 8 lanes → gated merges), zero
merge conflicts. 16 items: a full Projects browser, richer project records (notes/color/honest local
analytics), and owner-authorized opt-in **Cloud backup** of projects to the hosted Supabase deployment.

- **Foundations (wave 1):** `gimpshop-library` IDB v2 (backward-compatible: optional
  `notes`/`colorTag`/`lastOpenedAt`/`openCount`/`sync` meta on projects, `revisionAtAdd`/`storageBytes`/
  open-tracking on refs, `placeholder` source kind; `MAX_LIBRARY_PROJECT_NOTES_CHARS` 10,000; corrupt
  values still drop-on-load). `useLibraryStore` v2: five persisted mutators (notes/color/open-tracking/
  sync-meta/remote-upsert), ephemeral browser view + sync state, and the `registerProjectSyncBackend`
  seam (null in standalone). Honest-local analytics modules `projectStats.ts` (rollups, edits-since-added)
  + `storageUsage.ts` (feature-detected `navigator.storage.estimate`); `saveProjectDocumentSnapshotDetailed`
  + `snapshotBytesForRefs`. Cloud artifact codec: `.gimpshop` ZIP extended with optional flattened
  `composite.png`, snapshot⇄archive CPU-only (`syncArchive.ts`). Supabase migration
  `20260718000100_project_sync.sql` (owner-scoped `public.projects` with LWW `updated_at_ms` + server
  `rev` touch-trigger, private `project-files` bucket with 50 MiB `file_size_limit`, per-user-folder RLS,
  100-project insert cap) + 339-line pgTAP suite + delete-account storage cascade. `projectSync.ts`
  client API over a narrow structural `SyncClient` interface (no SDK in unit tests);
  `userId`/`getSyncClient` exposed on HostedAccessContext. AGENTS.md guardrail amended (control plane is
  identity/admission/billing-only EXCEPT explicit per-project opt-in Cloud backup) + ADR 0002.
- **Projects browser (wave 2):** lazy overlay `#projects-browser` inside always-mounted
  `#canvas-workspace` (own 7 kB gzip chunk; e2e-safe, canvas never unmounts), card grid with cover
  thumbnails/color dots/counts/relative-updated + filter + create dialog; Project detail: inline title
  edit, 8-swatch color row, autosaved capped Notes textarea, metadata rows, analytics strip
  (`data-project-analytics`, "On this device": docs/layers/MP/size-here + storage meter), documents grid
  with source badges (File/Snapshot/On another device), Open (8-tab-cap aware, bumps open-tracking),
  Export, Remove-with-cascade, Add-current-document (captures `revisionAtAdd`/`storageBytes`). Cloud
  controls (`SyncControls.tsx` + pure `syncModel.ts`): per-project backup toggle, states Local only /
  Backing up (count progress) / Backed up · relative / Error + Retry / Cloud copy replaced; remote-only
  grayed "In cloud" cards with Download / Delete-from-cloud; delete dialog "Also delete cloud backup"
  checkbox. Entry points: Window ▸ "Projects…" (`editor.window.projects-browser`, palette-fanned) + Home
  "Browse your projects" tile. Sync engine (`syncEngine.ts`, lazy hosted chunk): all backend methods with
  LWW reconcile at project granularity (remote-newer adopts metadata, refs reconciled by id,
  remote-only→placeholder; local-newer overwrites + "Cloud copy replaced" notice), debounced ~3 s pushes,
  pull on mount/open/refresh, handle-source docs never uploaded; `ProjectSyncController` registered from
  HostedAccessGateImpl only (standalone renders zero cloud UI). ProjectPanel v2 (color dot,
  notes-presence icon, open-in-browser button); bridge methods `updateProjectMetadata` +
  `getProjectAnalytics` (sanitized, joins `listProjects`/`createProject`/`openProjectDocument`).
- **Verification + docs (wave 3, branched post-merge):** `projects-browser.home-library.spec.ts`
  (3 desktop tests: empty-state open/Esc, notes persistence across reload, metadata + baseline
  analytics; named to ride the existing testMatch regex) and `hosted-projects-sync.spec.ts` (3
  chromium-hosted tests over route-mocked Supabase REST/Storage with the REAL supabase-js + sync engine:
  privacy-contract upsert-body assertion — no analytics counters, no handles, no pixels in the row;
  error→Retry→recover; remote-only card affordances). vitest coverage include widened to `src/state/**`
  + `src/lib/hosted/**` (floors still pass untouched). Docs: USER_GUIDE Projects-browser + Cloud-backup
  sections ("never uploaded" promises re-scoped precisely), ARCHITECTURE, DATABASE_ARCHITECTURE (v2
  schema + projects table + bucket), DEPLOYMENT/HOSTED_DEPLOYMENT (migration + bucket rollout), README,
  CHANGELOG.

**State after IMP7:** 205 test files / 2,674 unit tests green; typecheck/build clean; bundle budget
384.15 / 689.11 kB gzip (vs 420/720 — the whole round cost ~2 kB entry; browser + sync ride lazy
chunks); hosted:check + docs:check green; Playwright 23/23 (17 existing + 6 new). Orchestrator browser
pass verified: Home tile + Window-menu + palette command, overlay grid/filter/create over live canvas,
notes + color surviving full reload, honest analytics strip incl. storage meter, add-current-document →
snapshot tile → reopen-into-tab, cover thumbnail, zero cloud-UI leakage in the standalone build, five
sanitized bridge methods.

**Verify learnings:** worktree lanes must not preview via MCP `preview_start` (serves MAIN checkout, lazy
chunks 404 → overlay silently never mounts — run `npx vite --port <p>` from the worktree instead); the
sync-archive 50 MiB cap test exceeds the 5 s vitest default only under v8 coverage in the full suite
(testTimeout raised to 30 s); remote-list mocks must be scripted BEFORE `page.goto` (controller pulls on
mount); a bare `projects-browser.spec.ts` filename matches NO Playwright project and silently never runs.

**Judge-rejected (recorded reasons, not started):** active-project auto-add capture mode (surprising,
rides hot open paths); bulk import-into-project via transient tabs + drag-drop onto project cards (decoder
coupled to live GL compositor); in-browser sign-in surface (hosted builds already gate the editor);
free-form tags (colorTag covers it without tag-input/filter-chip weight); edge-function signed-upload
transport & chunked/resumable uploads (direct supabase-js + 50 MiB cap suffice); per-user aggregate
storage-quota trigger (flaky at insert time); uploading handle-source bytes verbatim (duplicates the
user's filesystem); IDB indexes for v2 (getAll+JS filter is the house pattern at this scale);
runtime_config quota keys; syncing analytics counters/recents (telemetry-shaped — analytics stay local);
re-affirmed: 8-tab cap, zustand persist.

---
## IMP8 — PM-first shell: the Project Hub (2026-07-17)  ✅

Seventh autonomous fleet round, run on the owner's direction that project management was getting
embedded in the editor when it should be the primary entry point. The shell inverted: the app opened into a
full-screen **Project Hub** (Figma-file-browser / Lightroom Library→Develop model), and the editor was a
space entered per document and left again with tabs preserved. 13 items / 7 lanes / 3 waves; one
predicted merge conflict (MenuBar, resolved as pre-planned by the flagging agent) — the first in seven
rounds.

- **Shell inversion (wave 1, serial lane):** `hubOpen` on editorStore (initial true; `setHubOpen(false)`
  guarded no-op with no document) + `hubSection`/`hubProjectId` on libraryStore + `openProjectHub`
  facade (`src/lib/projectHub.ts`); `src/ui/hub/` — ProjectHub full-bleed layer (`#project-hub`,
  left rail Projects/Recents/Start with `data-hub-nav`, panes `data-hub-section`, h-12 header with
  New/Open/Import quick actions, sub-`sm` segmented-row collapse), StartSection + RecentsSection
  (HomeDashboard content ported, accessible names verbatim), ContinueStrip (`data-hub-tab-card` per
  live tab), pure `hubModel.ts` (adaptive landing: projects if any exist, else start). ProjectsBrowser
  became ProjectsSection (overlay chrome stripped, all `data-project-*` byte-identical, ProjectDetail
  split to its own lazy chunk). CanvasView renders the hub as a full-bleed SIBLING of the always-mounted
  GL canvas; every document-opening path funnels through `runAsNewDocumentTab` → `setHubOpen(false)`;
  close-last-tab returns to the hub; AppShell hides Toolbar/ToolOptions/TabStrip/StatusBar/PanelDock in
  hub mode (zenMode-pattern, `data-hub-open` on `.app-chrome`). HomeDashboard.tsx and the
  `#projects-browser` overlay deleted.
- **Entry points + alignment (wave 2, 4 parallel lanes):** MenuBar wordmark → "Open the Project Hub"
  button (aria-disabled while open); Window ▸ "Project Hub" (`editor.window.project-hub`, old
  `editor.window.projects-browser` retired with NO alias); shortcut **Cmd+Shift+P** (brief suggested
  Cmd+Shift+H — collides with copyEditorHandoffPack; implementer detected and re-chose);
  DocumentTabStrip leading Home button "Back to the Project Hub"; ProjectPanel deep-links via
  `openProjectHub({section:'projects', projectId})`; wave-1 deprecated shims deleted; canonical
  `projectColor.ts` consolidates the 8-swatch map (Panel/Card/Detail); hub polish (roving-tabindex rail
  nav with Arrow/Home/End wrap, first-focus on active rail item, narrow-width hardening,
  `data-recents-empty` state).
- **E2E contract migration + docs (wave 3):** helpers `expectHomeDashboard` → `expectProjectHub`;
  `openFreshEditor` asserts hub landing; all six affected specs migrated preserving intent (home-library
  Pro-panel test now enters the editor before toggling the dock — PanelDock is hidden in hub mode;
  responsive-canary gained an editor|hub mode parameter + segmented-rail collapse assertion; hosted
  specs land on the hub post-auth). Docs: USER_GUIDE "The Project Hub", ARCHITECTURE hub composition +
  state split, README, CHANGELOG.

**Fixes found by wave-3 verification (both real product bugs, fixed by orchestrator on main):**
(1) `b876710` — the bottom-right canvas view-controls bar (Compare effects/rulers/zoom) lacked the
`onPointerDown` stopPropagation its sibling overlays have; with the Move tool active the canvas section
captured the pointer and real mouse clicks never fired (editor-canary test 1 caught it; synthetic
`.click()` masks it). (2) `e9a84cd` — same class: with a live document, real pointerdowns inside the
hub bubbled to the canvas section's capture path and swallowed Continue-strip card clicks; the hub root
now seals itself with stopPropagation. Verified with a throwaway real-click Playwright probe (passed,
then deleted).

**State after IMP8:** 207 test files / 2,693 unit tests green; typecheck/build clean; bundle
389.67 / 691.05 kB gzip (vs 420/720); hosted:check + docs:check green; Playwright 23/23 on the NEW hub
contract. Orchestrator browser pass verified: boot lands on hub (adaptive section), all four leave
paths (wordmark, command, tab-strip Home, close-last-tab), Continue strip, Esc semantics, chrome
hiding, GL canvas never unmounts, IMP7 projects/notes/analytics/cloud surfaces intact inside the hub.

**Verify learnings:** synthetic `element.click()` CANNOT detect pointer-capture swallowing — any
overlay button rendered inside the canvas section needs a real-click (Playwright/CDP) check;
`read_page` returning "0x0 viewport" means the browser pane's accessibility snapshot is degraded — fall
back to Playwright probes for real-input verification.

**Judge-rejected (recorded reasons, not started):** URL router (third rejection); command-id alias for
the retired overlay command; skipping the hub on recovered boots; keeping DocumentTabStrip visible in
hub mode; persisting hubSection; eager ProjectDetail; icon-only collapsible rail; renaming spec files
(testMatch silently drops them); bridge openProjectHub method (command registry suffices); folding the
Pro dock panel into the hub; unified Card component this round (cross-lane coupling); hub-level cloud
status banner.

---
## IMP9 — PM as the moat: ingest, culling, versions, search, portability (2026-07-18)  ✅

Eighth fleet round, on the owner's direction that project management should be a central product
strength. Six pillars support one workflow: drop a shoot on
a project → cull it keyboard-first → edit the picks. 18 items / 11 lanes / 3 waves. The discovery pass
**overturned IMP7's bulk-import rejection** with evidence: `openImageFile()` is pure decode and the
PSD/.ora/.gimpshop parsers are GL-free, so ingest never needs a tab or the compositor.

- **Foundations (wave 1):** `rating` (1–5) + `flag` ('pick'|'reject') + LOCAL-ONLY `versions[]` on
  LibraryDocumentRef (all optional, drop-on-load guards, NO DB_VERSION bump per the v2 precedent;
  `MAX_DOCUMENT_VERSIONS` 5 with oldest-savedAt LRU eviction); store mutators (setDocumentRating/Flag,
  pushDocumentVersion archives the outgoing head + repoints, restoreDocumentVersion swaps
  non-destructively, duplicateProject ref-shares sources with sync meta stripped); **shared-tile
  refcount fix** — cascadeSnapshotDeletions now skips tiles a surviving ref (incl. versions and
  duplicates) still references; `bulkIngest.ts` (CPU-only file→ref: handle refs get thumbnail-only
  ingest that scales to hundreds of files, snapshot fallback carries REAL per-layer pixels for
  PSD/.ora/.gimpshop, sequential with per-file try/catch); `hubSearch.ts` (fuzzy, ranked
  name>title>notes with snippets); `projectArchive.ts` (.gimpshoproj zip: manifest + full-fidelity
  .gimpshop archives + original bytes for handle docs; versions deliberately excluded); pure
  sort/filter helpers.
- **Surfaces (wave 2):** ProjectDetail documents grid gains star/flag badges + interactive controls,
  cull filter row (All/Picks/Rejects/★1–5), Added/Rating/Title sort, batch bar (Export picks / Remove
  rejects); **CullMode** overlay (own lazy chunk, keyboard-first: arrows/Space advance, 1–5 rate,
  0 clear, P/X/U flags, Esc; sealed against canvas pointer capture); Versions popover per snapshot tile
  (Open copy → new tab, Restore behind confirm, "stored on this device only"); Add files…/Add folder…
  + whole-pane drop ingest; Export project…; hub header search (combobox, grouped results, <mark>
  highlighting, Enter jumps + tile flash); Projects grid sort Select + color-tag filter chips +
  Duplicate project (card kebab menu); drag-drop onto project cards (per-card affordance + progress);
  .gimpshoproj routed through the editor open path into a Library import (never a tab, jumps hub to
  the imported project); Pro ProjectPanel "Save version" for project-linked documents; rating/flag
  ADDED to the cloud-backup allowlist (editorial metadata like notes — culling decisions survive
  device moves; AGENTS.md amended in the same commit) while versions stay local-only.
- **Verification + docs (wave 3):** `projects-culling.home-library.spec.ts` — 6 journeys (culling with
  real clicks + reload persistence; cull overlay REAL-click close over a live document — the mandated
  pointer-capture check; versions save/open-copy/restore; search with notes snippet; real-PNG drop
  ingest asserting no tab opens; portable export→reimport with preserved rating). Docs: USER_GUIDE
  Project Hub subsections (ingest, culling keyboard table, versions, search, portable archives),
  ARCHITECTURE module boundaries + version storage model, CHANGELOG, README count true-up
  (2113→2798 badge) + an honest "Why GIMPshop for project work" positioning section.

**Fixes found by verification (orchestrator, on main):** (1) `39fcd15` — both ingest drop zones called
preventDefault but not stopPropagation, so drops bubbled to the canvas section's onDrop and ALSO
opened every file as a tab while closing the hub (found in the orchestrator browser pass; the e2e lane
independently found and fixed the same bug in its worktree — the two fixes merged as the round's only
conflict, resolved ours). (2) `6c9947f` — ProjectHub set hubSearchHitRefId but no consumer rendered
it; the target tile now flashes an accent ring + scrolls into view (gap found by the e2e lane).

**State after IMP9:** 212 test files / 2,798 unit tests green; typecheck/build clean; bundle
395.35 / 710.48 kB gzip (vs 420/720 — total headroom now ~9.5 kB; next round adding runtime code
should expect to confront the total budget, an owner decision); hosted:check + docs:check green;
Playwright **29/29** (23 prior + 6 new). Orchestrator browser pass verified: rating/flag + filters +
batch bar, notes-aware search + Enter jump + flash, post-fix drop ingest (hub stays open, zero tabs),
keyboard cull overlay, Duplicate project via card menu, versions button on snapshot tiles.

**Verify learnings:** hidden Browser-pane tabs clamp setTimeout to ~1s — sample-loop timing labels lie
(the search-flash "cleared early" was a measurement artifact); hub search results activate on
onMouseDown/Enter, not synthetic .click(); synthetic DataTransfer + DragEvent drops DO exercise React
onDrop handlers end-to-end (incl. the real ingest pipeline) in Chromium.

**Post-round polish (owner UX direction, 2026-07-18):** in hub mode the menu bar rendered only
File + Help (plus wordmark/search/account/palette) and hid the document-status chip — the seven
document-scoped menus re-asserted editor framing on the landing surface. Render-only filter:
paletteCommands still registers every command, so palette/shortcuts/bridge work unchanged in hub mode
(all 29 Playwright green).

**Judge-rejected (recorded reasons, not started):** palette omnisearch (duplicative with hub search);
cloud share-links via signed URLs (no single-artifact object; new server surface); syncing versions
(history-class data stays local); per-version thumbnails (blows the 4 MiB metadata cap); snapshot-by-
default bulk ingest (512 MiB tile budget ≈ 5 full-res photos); pre-import contact sheet (superseded by
ingest+cull); move/copy doc between projects (cheap but below the line — good future S item); grid
multi-select (cull filters already give set-based batch); pinned/archive/list-view (out of owner
scope); search MRU; grid virtualization dep; RAW ingest (needs WASM toolchain — future owner
decision); re-affirmed: 8-tab cap, 720 kB budget raise (owner call).

---
## IMP10 — Whole-app UX polish: coherence pass (2026-07-18)  ✅

Ninth fleet round, on the owner's ask to “look through the entire project and put a lot of thought
into the UI and UX”. The orchestration began with a visual tour (screenshots
of every major surface on a fresh profile) and injected its findings as ground truth into the
designer-judge alongside 9 code-level surveys (tokens, a11y, states, copy, responsive, overlay
layering, hub IA, keyboard, first-run). 16 items / 12 lanes / 3 waves; zero lane conflicts (slate
linted for cross-lane file overlaps before baking — the IMP9 learning, now automated).

- **Cull lightbox rebuild (wave 1):** CullMode left ProjectDetail's scroll pane (where
  detail content bled around a floating preview) and became a propless full-bleed sibling of
  ProjectHub under #canvas-workspace (opaque bg-app, z-40; `cullRequest`/openCull/closeCull on
  libraryStore): h-12 control bar (Close, title, counter, rating/flag readout, key legend), flex-1
  letterboxed preview, never-clipped filmstrip with listbox/roving-tabindex semantics + focus ring.
  Input integrity: focus restore to the trigger, Escape yields to stacked Radix dialogs, digits 6–9
  sealed, editable-target guard.
- **Hub IA (wave 1):** projects-grid toolbar is grid-scoped (never above detail, never on the empty
  state, gated on hydration to kill the boot flash); the redundant "Filter projects…" input REMOVED
  (header search is the single surface); color-filter dots render only tags in use; New project is
  shrink-0 (never truncates again). ProjectDetail reordered documents-FIRST: header with compact
  color chips → documents grid → one-row metadata+analytics strip → collapsible Notes (open iff
  non-empty). Source badges only for notable sources (File / On another device); star rows reveal on
  hover/focus. Hub header: quick actions hide on Start (they duplicate its tiles); search hides until
  the library has content.
- **Wave 2 (8 parallel lanes):** Start balance (sm:grid-cols-3, orphan tile fixed) + honest "Open the
  sample document" label + empty-library "Create a project" footer CTA; corner-widget ownership rules
  (bell stacks above the zoom bar, suggestion-strip offset fix, tooltips carry full labels for
  truncating buttons, engineError gains Reload); hub-scoped File menu (New/Open/Recent/Folder only)
  + explicit opensDialog field + Unicode-ellipsis sweep (23 labels); editor keymap gated in hub mode
  (only Cmd+K/Cmd+N/Cmd+Shift+P/?/F1 pass) + Project Hub & Cull sections in the shortcuts dialog;
  a11y gaps (aria-current rail unification, active-layer aria-current, color-tag text equivalents,
  last two focus rings); error-state parity (mutator .catch toasts, sync badge title carries real
  lastError, ingest toasts name up to two skip reasons); copy ruleset (casing/curly quotes/canonical
  labels/Delete-vs-Remove); token drift (dialog chrome, gate card, rounded-md sweep).
- **Wave 3:** e2e contract true-up (notes disclosure, ellipsis labels, mobile-rail selector, NEW
  full-bleed regression guard asserting cull covers #canvas-workspace on all edges) + docs (AGENTS.md
  copy-conventions section + tokens.css sync + shadow/radius rules; ARCHITECTURE overlay z-scale
  table + cull mount; USER_GUIDE true-up; CHANGELOG).

**Fix found by verification (orchestrator, on main, 23a9aa2):** the wave-1 editable guard used
keymap's isEditableTarget, whose shortcut-boundary selector counts [role=dialog]/[role=listbox] as
editable — matching cull's own self-focused root and filmstrip, so EVERY cull key died. Caught by the
e2e lane's real-keyboard run (synthetic dispatch masked it — event.target was document, not the
focused overlay). New strict `isTextEntryTarget` (form fields + contenteditable only) guards the cull
key model; keymap.ts export documented.

**State after IMP10:** 213 test files / 2,839 unit tests green; typecheck/build clean; bundle
396.60 / 712.52 kB gzip (vs 420/720 — the whole polish round cost ~1.2/2 kB; total headroom now
~7.5 kB, next runtime-code round needs the owner's budget call); hosted:check + docs:check green;
Playwright **29/29**. Orchestrator before/after visual passes confirmed every tour finding landed
(cull lightbox opaque full-bleed with legend + filmstrip badges; toolbar scoped + pruned; detail
documents-first with collapsible notes; Start deduped/balanced; keymap gated).

**Verification learning:** a self-focused overlay that is a dialog or listbox must not reuse
isEditableTarget for its own key guard (role-based boundary selectors match the overlay itself) —
use isTextEntryTarget; real-keyboard e2e caught this where synthetic window-dispatch could not
(third instance of the synthetic-input blind spot: pointer capture, drop bubble-through, now
focused-element key targeting).

**Automation provider boundary (post-IMP10):** Browser automation is now deterministic and provider-free: it never
accepts provider credentials or sends pixels, projects, or image context to a provider. Live OpenAI planning runs only
through the external Node CLI after explicit `--live --allow-remote-content` consent, and returns validated Agent
Command JSON for local review. Standalone CSP permits only same-origin connections; hosted CSP adds only the hosted
control-plane endpoints. Build privacy inspection and generated-artifact parity are CI gates.

**Judge-rejected (recorded reasons, not started):** dirty-close save-to-project option (save-flow
redesign); roving arrows for all hub grids (L, new interaction model); panel-primitive consolidation
(out of scope); mechanical shadow sweep (legit per-context variance); ingest skip-details dialog
(budget); default-open sample-tour disclosure (cross-lane state); PM-ifying sample-tour copy (tour is
an editing demo; S4 CTA covers the funnel); merging grid filter INTO header search (different
behaviors); Radix-Dialog cull conversion (deliberate non-Radix architecture).

## IMP11 — Legible Agent Runs: harness & UI parity with coding agents (2026-08-03)  ✅

**Goal:** close the legibility/steerability gap between the Agent Run harness and best-in-class coding
agents (streaming, visible narration, preview-before-apply, self-verification, real trust graduation,
run history) without relaxing any consent/witness/receipt safety machinery. Design assessment → 7
features → 3 waves (6 parallel wave-1 lanes in `.claude/worktrees/imp11-{a–f}`, solo wave-2
integration lane `g`, wave-3 e2e/docs lanes `h`/`i`). Zero merge conflicts across 9 lanes / 16 agents.

**Shipped (all behind `__LOCAL_AGENT_RUNS__`; ADRs 0009/0010 landed first per session-hygiene rule):**
- ✅ **ADR 0009 wire additions** — sanitized 280-char display-only `intent` ("Agent says"), opaque
  ≤1 KiB `expectation`, consented 500-char operator-feedback turns; narration rejected inside
  executable args; receipt-redaction proven at every level (`agentRunProtocol/ProviderTurn/
  ExecutionPolicy/Conversation`, companion tests).
- ✅ **Bounded NDJSON streaming** — closed 64-event grammar (status/intent-delta/proposal/terminal),
  malformed streams fail closed into sent-or-may-have-been-sent; blocking JSON remains fallback.
- ✅ **Visual diff** — alpha-aware changed-pixel mask + heatmap rasters (`agentCheckpointDiffImage`,
  `canvasPort.checkpointDiffImage`) and `AgentDiffViewer` (side-by-side/wipe/onion/heatmap, keyboard
  wipe, humanized parameter-delta captions) replacing the static two-up in result reviews.
- ✅ **Outcome assertions** — closed expectation grammar over the existing inspection/diff metric
  vocabulary + zero-authority evaluator (`agentOutcomeAssertion`); advisory Matched/Did-not-match/
  Not-verifiable badges; failed expectation on a milestone-deferred mutation auto-undoes through the
  checked path and surfaces for attention.
- ✅ **Preview-before-apply + strength variants** — `proposalPreviewCoordinator` renders uncommitted
  disposable-branch previews for the closed non-destructive families; 50/100/150% variants via the
  contact-sheet surface; selection only swaps the reviewed proposal (goal proofs unchanged —
  a scaled value that no longer proves against the goal text is rejected fail-closed at Approve).
- ✅ **ADR 0010 session operation allowlists** — session/document-scoped grants for exactly two
  non-destructive classes make the trust dial's Review-At-Milestones reachable; per-mutation
  checkpoints/witnesses unchanged; batched Keep/Undo milestone review; destructive/selection/
  spatial/export always review-every-change; grants never persisted, never in receipts.
- ✅ **Run history + telemetry** — `gimpshop-agent-run-history` IndexedDB (LRU 50, redacted receipt +
  local-only goal text, delete/clear), `AgentRunHistoryPanel` with Use-as-New-Goal (drafts only);
  live budget meter (turns/edits/observations/elapsed) + provider-latency in journal view; no cost claims.
- ✅ **Steering without teardown** — Reject-with-feedback rides an ordinary consented turn; teardown
  action renamed **Start Over**; segment-consent disclosure names the typed-feedback clause.
- ✅ **Wave 3** — +9 real-browser agent-run specs (43 passing, mocked companion, real clicks/keys);
  AUTOMATION/ARCHITECTURE/CAPABILITY_MATRIX/CHANGELOG updated; manifests regenerated.

**Real-browser defects caught by the e2e lane and fixed on main (invisible to jsdom):** (1) preview's
transient reverted branch tripped the document-identity watcher and cleared the live run — fixed with
a workspace-owned transient-branch suppression ref + fail-closed post-settle identity recheck;
(2) diff-viewer arrow keys leaked to the canvas nudge handler — fixed by adding the
`data-automation-workspace-host` keyboard boundary to the Agent Run root section. Both former
`test.fixme` contract specs now run.

**Bundle budget (pre-existing, ⚠️ owner call — resolved by IMP13 below):** `check-bundle-budget.ts` fails on main —
but the overage predates this session: at `6b087f7` (pre-session baseline) entry was already
457.87/420 kB and total 937.02/720 kB gzip. The inherited commit `0524193` added ~1.4 kB and the
entire IMP11 round added ~1.0 kB (entry 460.14, total 939.42) — `__LOCAL_AGENT_RUNS__` flag-gating
held; IMP11 is not the driver. The ~220 kB total overage comes from earlier feature commits
(`4a7e6ec` era). Owner decision required: raise the budget constants with justification, or schedule
a chunk-splitting round (the op-registry chunk split deferred in IMP5 is the standing candidate).

**Quality pass (2026-08-04, ✅):** five-reviewer /simplify sweep (reuse/simplification/efficiency/
altitude/tests) over the round diff → ~45 findings applied across 3 fix lanes, all behavior-preserving
and fingerprint-pinned (digest domains proven byte-identical before/after the hoist). Highlights: the
response-correlation digest now lives once in the protocol; run-boundary/preview ladders extracted;
the transient-branch suppression ref replaced by the store's `automationDocumentIsolationActive`
predicate (now also covers the candidate path); nudge guard honors `defaultPrevented`; receipt builds
memoized off the stream/tick render path; unused mask raster opt-in; decode-free LRU eviction; shared
`agentProposalHumanization`; ~160 lines of test boilerplate consolidated + boundary tests added.
Deferred with a task chip: consolidating the triplicated IndexedDB envelope (cross-subsystem).
Post-pass state: 479 test files / 5,813 tests, 76+45 Playwright, build green.

**Known deliberate limits (owner calls for a later round):** diff-metric-only expectations read
Not-verifiable on the immediate result card (result review does not consume the one-use
checkpoint-diff wire capability); non-100% strength variants of goal-bound values are rejected at
Approve by the literal goal proof (would need copy nudging a goal edit); streaming is transport-only
legibility (live-evaluation turns stay blocking).

## IMP12 — Agent-harness friction reduction (2026-08-04)  ✅

**Goal:** reduce the friction of working *on* the agent harness — duplicated command registries,
accidental bridge lifecycle, title-inferred command semantics, sleep-and-scrape agent snippets, and a
6,758-line workspace component. Five plans across three worktree lanes (`harness-abc` serial A→B→C,
`harness-d`, `harness-e` + follow-on `harness-e2`). One predicted merge conflict (`AutomationBridge.tsx`,
lane D vs lanes A+B), resolved by re-applying lane D's five semantic edits onto the new structure rather
than taking either side of the interleaved text.

**Shipped:**
- ✅ **A — single-source command manifest.** `src/lib/automation/recipe/commandManifest.ts` is now the
  sole source for the transport surface. Derived from it: `AUTOMATION_BROWSER_API_METHODS`,
  `AUTOMATION_EVENT_COMMANDS`, the runtime dispatch (a table replacing a 25-branch `if/else`), and
  `parseAutomationCommand`'s payload switch. The bridge health check is now **identity-based**, not
  count-based. The TS interface and capability prose stay hand-written but are compile-locked. A
  *seventh* duplicate was found in `AutomationPanel.tsx` and locked the same way. The four orphaned
  project commands (`listProjects`, `createProject`, `updateProjectMetadata`, `getProjectAnalytics`)
  gained full three-transport coverage; `listRecentFiles`/`openProjectDocument` are now **explicitly**
  declared window-API-only (they need transient user activation for file handles).
- ✅ **B — stable bridge facade.** `window.gimpshopAutomation` is installed **once** with a stable
  identity; logic lives in a swappable instance behind it. Effect 1 rebuilds the instance on dependency
  change; effect 2 installs the global, manifest element, ready attribute, and listener once. The
  listener reads the current instance per event. Both undeclared captures (`actions`, and
  `submitProjectBatch`, which the accidental `useAutomationRuntime` memo coupling never covered) are now
  declared. Readiness is a closed enum exposed as a **getter** (a method would register as undeclared
  window-API drift). `EditorCommandRegistry` became a token-keyed stack whose `registerCommands` returns
  `release()`, killing the identity-guard foot-gun; `listEditorCommands` additively reports
  `catalogState` + `surfaceScope`. **Hub scoping unchanged** (375 commands in both modes, verified live).
  New `AutomationBridge.test.tsx` (16 tests) closes the "no test ever mounted the bridge" gap.
- ✅ **C — declared command metadata.** `editorCommandCatalogPin.ts` pins **376 commands** (id, group,
  title, sideEffect, gates), derived by rendering the real MenuBar — not transcribed. All 61
  destructive/external commands now declare their class at the definition site; `requiresConfirmation`
  is an exhaustive closed-enum switch; a guard test fails if any gated command reaches its gate by
  inference alone. All eight `stableCommandTitle` special cases retired with ids proven byte-identical.
- ✅ **D — return-value agent kit.** All four emitted 50 ms sleeps removed with **nothing** in their
  place: snippets read results from the resolved value via an additive `browserRun` payload instead of
  scraping panel DOM. Kit generation now **rejects** a bare `setTimeout` sleep or bridge access without
  awaiting readiness. Readiness is three MutationObserver helpers (15 s bounded, resolve-if-ready).
  Every e2e sleep became a condition wait; the 1100 ms mirror now imports
  `AGENT_RUN_DISPATCH_MIN_INTERVAL_MS` and waits only the interval remainder.
- ✅ **E — workspace decomposition (2 passes).** `AgentRunWorkspace.tsx` **6,758 → 5,325 lines** (−21%)
  across 14 new `runWorkspace/` modules. All 15 focus-only refs and all 7 `requestAnimationFrame` focus
  closures replaced by a unit-tested focus registry (closed target union; `focus.bind/now/peek/
  afterFrame`). Every extraction verified verbatim by script. `AgentSaysLiveStream`'s ref-published
  delta subscription and `ElapsedMeter`'s own interval preserved.

**Real defects found and fixed:**
- **`Sort Saved Palette by Hue` was ungated.** It calls `persistSavedColors()` — permanently reorders
  the user's palette in localStorage with no undo entry — but inferred as `reversible-edit` because its
  title says "Sort", so an agent could rewrite the saved palette without `confirmed: true`. Every
  sibling of that store is gated. **Now `external`; this is the round's one added confirmation
  requirement.** Nine further misclassifications fixed with no gate change (layer visibility toggles and
  Fit-layer/text commands claiming `view` while bumping document revision; `Close Document` `external` →
  `destructive`).
- **`openai-mock-ai-edit-smoke.js` always reported `ok: false` on successful runs.** It asserted a tool
  name (`gimpshop_apply_photo_action`) the mock responder never emits — responses go through the generic
  `gimpshop_invoke_tool` dispatcher. Predates IMP12; only visible once snippet output could be trusted.

**Post-IMP12 state:** 485 vitest files / **5,893 tests**, agent Playwright **69 passed** (baseline
parity), default Playwright **85/87** (up from 76/87 — see the canvas-gateway fix below), build green,
`automation:check` + `automation:artifacts:check` + `docs:check` green. Bundle unchanged
(entry 460.49 kB / total 939.62 kB gzip) — the pre-existing owner-acknowledged overage is untouched.

**Default-suite investigation (prompted by IMP12, causes all predating it):** the 11 long-standing
failures had three unrelated causes, and the suspected `7f99406` IndexedDB-envelope refactor was
**exonerated** — failure sets at its parent `e622687` and at `7f99406` are byte-identical.
- ✅ **Real product regression, from `8e03623` (2026-07-31 canvas extraction)** — 4 failures.
  `useAgentCanvasGateway` registered **one** Proxy authority for CanvasView's lifetime. Its property
  reads are live, so automation and `getStatus()` stayed correct, but **React context propagates by
  identity**, so `useCanvasActions()` consumers were never notified of tab-state changes and
  `DocumentTabStrip` froze mid-transition — tabs stuck `disabled`, pending titles, `0 KB` retained.
  Before the extraction, a fresh object was published on every derived change. Fixed by publishing a
  fresh authority via `useMemo` keyed on the derived tab/render state; command churn still does not
  republish, so the "one registered authority across rerenders" contract holds.
- ✅ **Stale test fixture, from `4a7e6ec`** — 5 `automation-jobs` failures. The spec pinned
  `indexedDB.open("gimpshop-automation-jobs", 3)` one day before `AUTOMATION_JOBS_DB_VERSION` went
  3→4, so the fixture lost a boot race with `VersionError`. Fixtures now attach to whatever version
  the app created. (The "V3" in `seedV3Jobs` means the job envelope, not the schema.)
- ✅ **`canvasArtifact` presentation race, introduced by IMP12's own Plan D** — caught by this suite.
  Plan D replaced `settleRender`'s 350 ms sleep with DOM condition waits (rAF, fonts, finite CSS
  animations), which prove the DOM is settled but **not that the WebGL canvas has presented**. The
  sleep had covered that incidentally. `canvasArtifact` now re-captures until the composited crop is
  byte-identical across consecutive frames — the signal that actually covers presentation. Restoring
  a sleep would have reintroduced exactly the friction Plan D removed.

**⚠️ Open owner calls (all three resolved same-day in IMP12.1 below):**
- **`editor.window.reset-workspace` infers `view`** but calls `persistPanelDockWidth` /
  `persistPanelLayout` / `resetPanelDockAuxiliaryPrefs`, irreversibly discarding workspace
  customization across reloads. Its only agent gate is `requiresInput: true`, so `allowUi: true`
  reaches it without `confirmed`. Left as-is deliberately: every other Window/View panel command
  persists layout the same way, so promoting only this one is inconsistent — the whole class needs a
  decision.
- **Two `ai-treatment` specs have never been green** (`:5016`, `:5342`). They assert copy that has
  never existed in `src` at any commit (`"approved selected target"` vs the rendered `"Approved AI
  treatment job queued."`; `/Outcome: 1 processed/` vs `"Succeeded: 1 processed"`). Fixing them is a
  product-copy decision, so the assertions were left untouched. This is the whole of the remaining
  default-suite redness: **85/87**.
- **`src/ui/automation` tests are order-dependent flakes.** A rotating subset
  (`ProcedureSkillLibraryPanel`, `ReviewedProcedureWorkspaceV3.outcome`, `ReviewedProcedureWorkspace`,
  `spatialTreatmentV3`) times out under load and passes in isolation; `ProcedureSkillLibraryPanel`
  fails even under `--no-file-parallelism` at some orderings, so a single green serial run is **not**
  proof of health. Reproduces at baseline — pre-existing pollution, not an IMP12 regression.

**Deliberately not done:** the `run` turn loop (~1,200 lines) and `executeProposal` (~600 lines) remain
in `AgentRunWorkspace.tsx` — splitting them needs a coordinator in `src/app` and a real state contract;
both passes independently reached that conclusion. `readiness` is not declared in the command manifest
or `docs/AUTOMATION.md` (would force an artifacts regeneration mid-round). Three declared-but-unused
bindings (`AgentTrustDial`, `documentTabs`, `activeTabId`) left in place — dropping the store
subscriptions would change re-render behavior; invisible to `tsc` because `noUnusedLocals` is off.

**Process learnings:** (1) a lane that restructures a file and a lane that edits it produce *interleaved*
textual conflicts git aligns wrongly — resolve by re-applying the smaller lane's semantic edits onto the
new structure, never by untangling hunks; (2) Playwright's `webServer` is `npm run dev`, so **editing the
tree while the suite runs lets HMR reload mid-suite** and manufactures phantom failures — one lane
correctly discarded a contaminated baseline; (3) agents reporting "known flake" must reproduce it at
baseline before the claim is trustworthy — one lane's flake report proved unreproducible on its own
commit, another's proved genuine order-dependent pollution; (4) **worktrees must not share
`node_modules` by symlink while agents run dev servers concurrently** — they share
`node_modules/.vite/deps`, and one server re-optimizing hands in-flight pages a second React instance,
killing the app at boot with `Cannot read properties of null (reading 'useRef')` and failing an entire
run at ~10 s per test. Clone instead: `cp -Rc` on APFS takes ~2 s; (5) replacing a sleep is only safe
once you know **which** signal the sleep stood in for — the `canvasArtifact` regression above passed
every DOM-level condition wait while the canvas itself was still a frame behind.

## IMP12.1 — Closeout of the IMP12 owner calls (2026-08-04)  ✅

**`editor.window.reset-workspace` → declared `sideEffect: 'destructive'`.** The class rule that
resolves the inconsistency: **incremental** layout persistence (panel toggles, dock width — each
trivially re-toggleable) stays `view`; **wholesale discard of persisted preferences** declares
`destructive` at the definition site. Reset Workspace is the only command in the wholesale class
(`reset-layer-transform` is undo-tracked and correctly `reversible-edit`). Automation gating now
matches the confirm dialog the UI already showed; this is the round's only pin change
(`requiresConfirmation: false → true`).

**The two never-green `ai-treatment` specs were spec-invented copy, not a product decision.** The
polls expected an `Outcome:` prefix where `automationJobsViewModel.ts` has always rendered
`` `${statusLabel}:` `` (the unit suite even pins `Succeeded:`), and `"approved selected target"`
where the workspace announces `"Approved AI treatment job queued."`. Both specs aligned to the real
copy — asserting `Succeeded:` is *stronger* than the original intent (verdict + metrics). Spec
`:5016` had both defects stacked, which is why it stayed red after the first fix. Default suite:
**87/87** for the first time in the file's history.

**The "order-dependent pollution" was neither order-dependent nor pollution.** Ten seeded shuffle
runs of `src/ui/automation` showed exactly-one-file failures rotating across seeds — the signature of
**worker-contention timing**, not shared state (the forks pool isolates files; nothing leaks). Three
distinct mechanisms, all in tests, none in products:
1. **Disabled-click swallow** (`LocalRegionSuggestionPanel`, `ReviewedProcedureWorkspaceV3.outcome`):
   controls render `disabled={busy || …}` while an async flow's tail work settles; `findBy*` proves
   presence, not actionability, and userEvent silently no-ops on disabled elements. On a starved
   worker the click lands inside the busy window → "spy called 0 times" at any timeout. In V3 the
   primary action's *label* flips to "Accept Final Result" one commit before `canRun` goes true.
   Fix: `clickWhenEnabled` helpers — wait `disabled === false` before every busy-gated click (the
   file's own `makePreparedRequest` already did this for one button; the discipline is now uniform).
2. **aria-hidden spurious pass** (`ProcedureSkillLibraryPanel`): while the Radix confirm dialog is
   open it aria-hides the panel, so `queryByRole("Load for Review") → null` passed *before* the
   async delete landed, and the next synchronous assert raced it. Fix: wait on the terminal message
   (ByText ignores `aria-hidden`), then assert the list state.
3. **1 s `waitFor` ceiling**: testing-library's default `asyncUtilTimeout` expires under contention
   even for healthy waits. Raised to 5 s in `src/test/setup.ts` — free when green (`waitFor` resolves
   on condition), headroom when starved; vitest's 30 s testTimeout still bounds real hangs.

Verified: 10/10 seeded shuffle runs green (previously 6/6 red with rotating victims). Learning for
the flake catalog: **"passes alone, fails in the suite" does not imply shared state** — on an
isolated pool the remaining suspects are deadlines and actionability windows, and a DOM dump showing
a still-open dialog or a disabled control names the mechanism directly.

## IMP13 — Bundle-budget round (2026-08-04)  ✅ (A ✅ · B ✅ · C ✅ · D ✅)

**Trigger:** the last remaining red gate on `main`. `check-bundle-budget.ts` fails at entry
463.67/420.00 kB gzip and total 942.99/720.00 kB — the standing owner call recorded in the IMP12
section above.

**Finding that scoped the round:** a sourcemap breakdown of the entry chunk says the IMP5
op-registry split — the candidate PLAN.md has carried since IMP5 — is *not* the driver. Grouping
`dist/assets/index-*.js.map` sources by directory (raw bytes): `src/lib/automation` **1189.2 kB**,
`src/ui/canvas` 586.5 kB, `src/ui/panels` 377.8 kB, `src/engine/ops` 70.9 kB. The two largest
occupants are code that never runs on the screen the app actually boots to.

**Lanes** (specs committed under `.codex/`, one worktree each):
- ✅ **A — `imp13-a-automation-unpin.md`.** 68 files of `src/lib/automation` sat in entry because
  `AppShell` statically mounts `AutomationBridge` + `AutomationJobCoordinatorProvider`. The UI half
  already splits (`ProjectAutomationWorkspace` is its own 122 kB chunk); the library under it does
  not follow. **Result: entry 463.67 → 361.82 kB gzip, from 43.66 kB over budget to 58 kB under it;
  `src/lib/automation` in entry 1189.2 → 328.9 kB raw.** Both mounts moved into a lazy
  `AutomationRoot`, so the coordinator's context object, publication channel, and hook moved to an
  entry-safe `automationJobCoordinatorStore` (context for consumers inside the provider, channel for
  those outside). Total rose 942.99 → 949.11 kB on splitting overhead — Lane B's target.

  Two spec claims proved wrong in implementation and are corrected in the spec file: (1) e2e does
  **not** read `window.gimpshopAutomation` without polling — every path is gated by an `expect.poll`,
  and the eager-shim design the spec called for was impossible anyway because the API has a
  synchronous surface; (2) the missing-coordinator hazard was not the lazily-published global but
  `AutomationWorkspaceHost`, the one consumer that mounts at boot rather than on user action. It
  raced `AutomationRoot`, threw, and took the tree down through `AppErrorBoundary` — which is *why*
  the global never appeared. **Caught by `scripts/ai-treatment-run.test.ts`, not by either Playwright
  project**: a CLI runner was the only caller exercising a cold boot without a UI wait. Worth
  remembering that the e2e suites are not the whole caller surface.
- ✅ **B — `imp13-b-editor-behind-hub.md`.** Since IMP8 `hubOpen` initialises `true` and gates the
  entire editor out of the first paint, yet it is all statically imported. **Result: entry
  361.96 → 269.05 kB gzip (−92.9); total 949.26 → 953.51 kB on splitting overhead (31 chunks).**

  **The spec's suggested boundary was infeasible and the deviation is recorded in the spec file:**
  `ProjectHub` renders *inside* `CanvasView` (a full-bleed sibling of the always-mounted canvas,
  wired to ~14 `useDocumentIO`/tab callbacks and a hidden file input that needs user activation), so
  "one `EditorSurface` holding chrome + canvas" would have moved the hub's own host behind the
  boundary it was meant to render without. The boundary drawn instead: an `EditorChrome` barrel
  (`Toolbar`, `ToolOptionsBar`, `StatusBar`, `DocumentTabStrip`, `PanelDock` + the whole panel
  graph — every component `AppShell` already gates on `!hubOpen`) as one lazy chunk with an idle
  prefetch; `ExportDialog` mounts on first open; MenuBar's `recipes.ts` pull (105 kB, the pack-copy/
  LLM-prompt callbacks' only data) became dynamic imports inside the callbacks. `CanvasView` and the
  engine stay in entry deliberately — they host the hub and own the GL lifecycle (constraint #2).
  Verified on the built output: chrome chunk fetched at t=161 ms via idle callback (entry t=14,
  `AutomationRoot` t=29); doc → hub → doc and zen round-trips keep the same canvas element and the
  same un-lost WebGL2 context; export chunk loads only on first open; console clean.

  Two e2e findings, both instructive: (1) `hosted-access.spec.ts` failed **on clean main too** —
  it boots outside `openFreshEditor`'s bridge gate and `getStatus` throws through `expect.poll`
  (which does not retry throws), a latent Lane A race. Fixed by gating in `openLayeredSample`.
  (2) The first version of that gate polled *after* the click and cost **1.4 m → 3.3 m per agent
  file run** (~6 s × 17 serial specs: evaluate round-trips queueing behind document-open work plus
  poll backoff) — and that load shift alone flaked the drift-sensitive `reviewed-procedure-v3:1115`.
  Isolated by a three-way stash A/B (main / chrome-lazy only / chrome-lazy + gate). Gate moved
  before the click, where the hub is idle: file run back to 1.4 m. Rule worth keeping: **in a
  serial suite, a "cheap" poll inserted into a saturated window is not cheap — gate on quiet
  ground, before the action that loads the main thread.**
- ✅ **C — `imp13-c-retinex-surround.md`.** Closed the PT-phase deferral at line ~3954 (Gaussian
  surround blurred transparent RGB) via normalised convolution with an opaque fast path.
  Independent of A/B/D. Opaque 4000×3000 stays 2868 ms vs 2877 ms baseline (noise) and byte-identical
  under a pinned test; the alpha path costs 1.28× (3499 vs 2738 ms) for one extra blur per scale,
  after hoisting the channel-independent weight blur out of the per-channel loop.
- ✅ **D — `imp13-d-budget-reconciliation.md`.** Serial closeout. Final measurement (script units,
  kB = 1000): **entry 269.05 kB gzip · boot-critical 455.46 kB (entry + 4 modulepreloads:
  vendor 67.10, editor-core 76.78, radix 32.33, icons 10.22) · total 953.51 kB across 31 chunks.**
  Constants reconciled in `scripts/check-bundle-budget.ts`, each with an inline justification:
  - **entry 420 → 340 kB** (~26% above measured). Lowered so the A+B win cannot silently erode —
    the 420 fence was sized for the pre-split monolith.
  - **boot 520 kB — new gate.** "Total JavaScript" stopped describing boot cost the moment the app
    got real chunk boundaries; the figure a user actually waits for is the entry `<script>` plus
    every `modulepreload`. Implemented as a real gate, not a comment (spec item 2c).
  - **total 720 → 1050 kB — the honest raise.** A and B proved splitting moves bytes but cannot
    shrink their sum (943 → 954 across both lanes). 953 kB is what the shipped feature set weighs;
    the boot cost the 720 figure was really guarding is now guarded directly and more tightly.
    TOTAL remains only to catch runaway dependency growth.
  - **Shape guard** (spec item 6, implemented): the entry sourcemap must not contain sources under
    `provider/`, `procedure/`, `project/`, `recipe/recipes.`, or `src/ui/panels/`. Byte budgets
    can't see a single careless import re-pinning a split graph under the cap. First dry run
    caught its own author: a blanket `src/lib/automation/` ban contradicted Lane A's shipped shape
    (18 `agent/core/spatial` files legitimately serve canvas ops from entry) — the guard bans the
    evicted graphs, not the directory.
  **The round's verdict, stated plainly: solved for boot, relocated for total — deliberately.**
  The user-facing problem (a 463 kB entry chunk for a screen that renders none of it) is solved,
  −42% and fenced. The total overage was never a user-facing cost; it is now priced honestly
  instead of standing as a permanently red gate nobody acted on. Gate green on `main` for the
  first time since before IMP11. Verified: budget script green, 12/12 script tests (5,899 total),
  typecheck/build, automation + docs checks; Playwright 87/87 + 69/69 ran green on this tree at
  Lane B's commit and Lane D touches no served code.

**Ordering:** A ∥ C, then B (rebased on A — both touch `AppShell.tsx`, A owns its import/provider
region and `vite.config.ts`, B owns its render body), then D.

## IMP14 — Feature-backlog round (planned 2026-08-04, landed 2026-08-04)  ✅ (A ✅ · B ✅ · C ✅ · D ✅ · E ✅ no-ship)

**Trigger:** owner asked to plan the whole standing feature backlog, and authorized amending the
no-WASM guardrail "if it improves the project".

**Re-verification before planning (the backlog is from IMP2/IMP3, six rounds old).** Every item
was re-checked against `main` rather than trusted:
- ❌ **Tile-based paint undo snapshots — already shipped, removed from the backlog.**
  `useCanvasInteraction.ts:1069-1107` captures before/after tiles over the stroke's dirty rects
  via `bridge.captureDrawableTiles` and restores through `restoreDrawableTilesChecked`. The
  backlog entry outlived its implementation.
- ⚠️ **Copy-clipboard scale is smaller than recorded.** `encode.ts` already carries a `scale`
  option (used by the Export dialog's size targets); the two `CanvasView` clipboard paths simply
  never pass it. Demoted from a feature to a wiring chunk inside Lane D.
- ✅ Confirmed genuinely absent: wand tolerance preview (wand computes only on click), layers
  multi-select (store has `activeLayerId` only), BMP + PDF (`ExportFormat` is
  png/jpeg/webp/avif/tiff), export copyright metadata (no exif/iptc/xmp anywhere in `src/lib`),
  radial-N symmetry (`symmetry.ts` says so in its own doc comment), Color erase (absent from the
  64-entry `blendModes.ts`, though `GIMP_ALGORITHMS.md:325` already lists its composite spaces).

**WASM decision (owner-authorized, deliberately narrow).** A general lift of the guardrail does
not improve the project: the GPU owns compositing and filters, and the CPU ops are typed-array hot
paths with no profile showing pain — porting them would buy little and tax every handoff with a
second toolchain. One item is genuinely blocked by it: **RAW ingest**, which has no viable pure-JS
path and directly serves the PM-first positioning. So the amendment is scoped to *decoding formats
the browser cannot decode natively*, lazy-loaded, from a **prebuilt artifact** (no Rust/C toolchain
in the repo's build). ADR 0011 lands before any of it. Rejected in the same breath, so the
amendment is not read as an opening: porting existing CPU ops to WASM.

**Lanes** (specs committed under `.codex/`, one worktree each):
- ✅ **A — `imp14-a-export-formats.md`** (2026-08-04, commits `8fcab92`/`476021b`/`4ba9c41`).
  BMP 24-bit matte-flattened; dependency-free PDF 1.7 with `/SMask` alpha + single-pass
  `/DCTDecode` matte path (qpdf + Ghostscript clean); metadata as PNG `iTXt` / JPEG XMP APP1 /
  TIFF 315+33432+XMP-700 / PDF `/Info`, fail-closed limits, human-export-only (automation's
  `ExportRequest` unchanged). Three dated DEVIATIONs in the spec (preset/summary/filename seams,
  no pre-encoded JPEG source exists, `EncodeOptions` naming). Codex ran the full gate set (5,940
  vitest + 87 e2e green); orchestrator re-verified typecheck/build/export-suite/docs/automation.
  BMP → PDF → copyright metadata, serial (all three touch
  `encode.ts` + `ExportDialog.tsx`). All pure TS byte assembly on the `tiff.ts`/PackBits pattern —
  **PDF needs no dependency and no WASM**. Metadata is scoped to author/copyright/description with
  no location or camera data (privacy posture), and formats that cannot carry it must say so
  rather than silently dropping typed input.
- ✅ **B — `imp14-b-tools.md`** (2026-08-04, commits `eee9127`/`05d5b68`). Wand preview:
  trailing-rAF + in-flight skip, presentation-only seam in `CanvasView` (marching-ants renderer is
  private there — recorded DEVIATION), honors sample-merged/contiguous/feather, measured worst
  case 589.7 ms cold at 4000×3000 (8-way checkerboard); toggle is session-state like every other
  tool option. Radial symmetry: 2–16 segments, rotations-only or mirrored mandala, one History
  command per stroke, 21 new math tests + real-pointer raster/undo verification. Codex gates:
  5,960 vitest, 89/89 e2e, 69/69 agent-run; orchestrator re-verified
  typecheck/build/tools-suite/docs. Wand tolerance preview → radial-N symmetry (both touch
  `ToolOptionsBar.tsx`). The preview's risk is perf (flood fill on hover: trailing rAF, in-flight
  skip, measured worst case at 4000×3000) and model purity (presentation only — never touches
  `document.selection` or history).
- ✅ **C — `imp14-c-color-erase.md`** (2026-08-04, commits `365d18e`/`12b70ad`). Formula section
  landed first (linear straight-alpha, ε=1e-6 clamp, all degenerate cases, sourced from GIMP's
  colorerase blend + subtractive compositor); one Default-only `BLEND_F.COLOR_ERASE` entry, early
  family-independent shader branch; interchange verified lossy-with-warning (ORA
  `blend-mode-fallback`, PSD exported-Normal) with regression tests; counts synced to 61 modes
  (40+21) everywhere `check-docs` asserts. Permanent WebGL canary
  (`color-erase.editor-canary.spec.ts`) proves color/transparency/mask/opacity in-browser —
  re-run green by the orchestrator alongside typecheck/build/82 blend+interchange tests/docs.
  Fully isolated. Writes the missing `GIMP_ALGORITHMS.md`
  formula section **first**, then one family-independent registry entry + shader branch modelled
  on `erase` (no legacy twin). Dropdown, `.gimpshop`, and interchange mapping derive from the
  registry; the "exported as Normal" warning path must cover it.
- ✅ **D — `imp14-d-layer-multiselect.md`** (2026-08-04; D2 commit `a61a1ff`, D1 commit
  `ec03d03`). D2 landed first and preserves the native clipboard commands
  while adding consistent 75%/50%/25% subcommands for both flattened composite and Cut Pixels
  PNGs. Each action validates the exact rounded scaled target and names a non-native scale in its
  success toast. The dated spec DEVIATION records the remaining producer constraint honestly:
  both compositor paths and the shared encoder still require a source-sized CPU readback, so a
  source above the RGBA8 cap cannot yet succeed merely because its target would fit.

  D1 keeps `activeLayerId` and adds a canonical selected-ID set beside it; every nonempty document
  has an active selected member. One aggregate document/resource command owns each batch action,
  and direct tests prove exact apply/Undo/Redo document, active-layer, and selection round trips.
  Delete, duplicate, visibility, lock, Group Selected Layers, native drag reorder, opacity, and
  compatible blend changes are set-aware. Rename, Merge Down, Ungroup, Move
  Up/Down/Top/Bottom, clipping/scope/masks/effects/styles/text/transforms/color labels, collapse,
  handoff, and Show Only This Layer remain explicitly single-target; Merge Down and Ungroup map a
  replaced active layer without dropping unrelated selected members. Property normalization
  writes every explicitly selected valid layer once. Structural normalization drops descendants
  already owned by a selected ancestor, preserves explicit clipping-run membership, and duplicates
  each root after its own subtree/full clipping-run anchor.

  The stable singular editor-command IDs retain active-only recipe behavior; additive plural IDs
  are pinned for the batch surface. The command manifest's existing generic
  `list/preview/run-editor-command` contract remains the single transport authority—no new
  selection or mutation verb was added—and both manifest and catalog-pin checks are green. The
  mounted canary uses real Shift-click, Meta-click, Ctrl+Space, Shift+Arrow, Radix-thumb keyboard
  opacity, and native multi-layer drag input; it also checks plural batch copy, mixed opacity,
  context preservation, and collapsed/filtered roving focus. The root integration necessarily
  touched the existing keymap boundary, Slider thumb semantics, completed-resource selection
  publication, Merge Down mapping, and session-isolation tests in addition to the lane-owned files.
  Touch/coarse-pointer selection, a non-drag batch-reorder UI, and a complete APG cell-navigation
  model were not part of the committed D1 scope; the existing Move buttons intentionally remain
  active-layer-only as the published command table states. Final tree: typecheck/build,
  automation + generated artifacts, docs, and catalog pin green; 490 Vitest files / 6,007 tests
  and 91/91 Playwright tests green, including the 14.8 s real-input D1 canary.
- ✅ **E — `imp14-e-raw-ingest.md`** (2026-08-04, commits `1a91c5d`/`91a482e`) — closed as the
  spec's explicitly permitted **licence-gated no-ship**. E0 (ADR 0011 + narrow AGENTS.md
  amendment: decoder-only WASM, lazy, prebuilt, no toolchain) landed first and alone. The
  candidate `@colorhythm/libraw-wasm@1.1.1` (MIT wrapper over LibRaw 0.22.1 under its CDDL-1.0
  option) **passed technical qualification** in an isolated spike — 325 kB gzip WASM, real
  Chromium Worker without COOP/COEP, DNG + CR2 preview-then-full RGB16 decode — but **failed
  distribution clearance**: its build appends substantive functions to LibRaw source without the
  CDDL §3.3 contributor notice, and the npm tarball omits that modified source form. Resumption
  gates (corrected upstream release or notice-corrected external rebuild with immutable
  source/binary provenance) are recorded in ADR 0011 — **owner call when a compliant artifact
  exists**. The independently safe E2 guard shipped anyway: `check-bundle-budget.ts` now measures
  every emitted `.wasm` raw+gzip against an exact path+SHA-256 allowlist (unknown/changed WASM
  fails regardless of size; `raw-wasm/` budget zero), the SW precache excludes any future
  `raw-wasm/` artifact (on-demand per ADR), and README/USER_GUIDE/CHANGELOG say plainly that RAW
  remains unsupported. Codex: 6,018 vitest green, both deploy workflows re-gate WASM;
  orchestrator re-verified typecheck/build/bundle+WASM gate/docs/341 scripts tests.

**Ordering:** A ∥ B ∥ C in parallel worktrees (no file overlap). D alone (it owns `editorStore`,
`LayersPanel`, `MenuBar`, and CanvasView's clipboard region). E last and independently gated —
E0 must survive review before E1/E2 are worth starting, and a well-argued "not worth shipping"
after E0 is an acceptable outcome.

**Still owner-gated, deliberately not planned here:** perspective/skew transform (the layer model
is offset/scale/rotation per AGENTS.md — extending it is a scope change on the same footing as the
WASM one, and was not authorized). *(Authorization granted 2026-08-05 — see IMP16 Lane D.)*

## IMP15 — Agent Run workbench round (landed 2026-08-04; section backfilled 2026-08-05)  ✅

**Goal:** deepen the Agent Run harness from "legible" (IMP11) to "workbench-grade": rollback,
replay, comparison, budgeting, a provider-free turn source, procedure capture, goal preflight,
keyboard operation, per-step explanations, and local analytics. Ten parallel lanes A–J in
`.claude`-managed worktrees, shared contract in `.codex/imp15-common.md` (specs committed first,
`660cce4`), merged serially into `imp15-agent-harness` and fast-forwarded onto `main` (`dad63e4`;
post-merge layout fix `b91f46c`). All behind `__LOCAL_AGENT_RUNS__`; every lane pairs a pure,
fail-closed projection module with a thin UI shell.

- ✅ **A — Run rollback** (`1bacf3b`): `agentRunRollback` proves a terminal run's committed
  mutations revert exactly via one native Undo per proven mutation, refusing on any
  identity/epoch/generation/revision/journal/history drift; two-step confirm control.
- ✅ **B — Run replay** (`67f2cb5`): `agentRunReplay` projects a stored receipt into a frozen
  film (one frame per journal entry, unknown codes refuse); scrubber dialog with keyboard nav,
  auto-advance off by default and withheld under reduced-motion.
- ✅ **C — Run compare** (`077e781`): `agentRunComparison` builds a direction-encoded A/B axis
  table over two history entries with deterministic LCS journal alignment and a `not-comparable`
  refusal path; sticky-axis compare dialog.
- ✅ **D — Budget HUD** (`f8429bf`): `agentRunBurndown` projects bounded burndown axes
  (integer basis-point math, closed pressure enum, pessimistic clamping); progressbar-role HUD
  replaces the text meter row.
- ✅ **E — Local planner** (`ef3d536`): deterministic observe→act→verify→complete turn source
  emitting real `AgentTurnResponseV1` envelopes with zero network calls, over a closed
  5-adjustment + 3-layer-property lexicon; run-source selector (50 new tests).
- ✅ **F — Procedure recorder** (`a5a1613`): accepted Interactive runs export as literal
  `agent-procedure-v3` documents (symbolic role-N targets only, closed 8-code refusal
  vocabulary); Download/Copy terminal card.
- ✅ **G — Goal composer** (`403bc13`): zero-network goal preflight classifier against the
  capability catalog; debounced admissibility badge, starter chips, recent-goals recall.
- ✅ **H — Keyboard a11y** (`b63af6f`): frozen Agent Run keymap + resolver (fails closed for
  text-entry/modal/IME/auto-repeat targets), Alt+K cheat sheet, always-mounted polite
  narration live region.
- ✅ **I — Step explanation** (`fe35846`): derived "Why this step?" card.
- ✅ **J — Insights dashboard** (`ed16e32`): DOM-free aggregation of the local history ledger
  (status distribution, per-tool outcomes, stop reasons, effort/latency stats, sparklines;
  refused entries counted, never repaired); collapsed-by-default panel in its own lazy chunk,
  hand-written SVG, no charting dependency.

**Working-agreement deviation, recorded deliberately:** the owner asked for parallel
implementation, so this round was implemented by a **Claude fleet** rather than by the serial Codex
handoffs `CLAUDE.md` prescribes. The specs are committed in the usual `.codex/` place, so any lane
remains Codex-handoffable.

**Verified absent before building** (this codebase is far more complete than it looks): whole-run
rollback, run replay, run comparison, budget burndown, a provider-free planner, a run→procedure
recorder, goal preflight, a surface keymap, a derived step explanation, and history aggregation.
The ADR 0009 expectation *grammar* was checked and found **already shipped**
(`agentOutcomeAssertion.ts`) — no lane was spent on it.

**Integration issues found and fixed after the merge** (both real, neither fixed by weakening a
test):
1. **First-screen regression** — the `b91f46c` layout fix above. Lanes E and G both inserted chrome
   between the goal box and "Prepare Exact Preview", pushing the primary action below the fold in
   the 390 × 720 drawer; the `agent-run.browser.spec.ts` first-screen canary caught it. The product
   rule is that nothing sits between the goal and the current next action, so both moved below it as
   collapsed disclosures, and `GoalComposerHelpers` was split out of `GoalComposer` to allow that.
2. **Cross-lane contradiction** (`6629e36`), found only by driving the merged tree in a browser.
   With no Gemini credential the run source correctly auto-selected the local planner, but typing
   "Brighten the photo" showed *"Not Specific Enough Yet"* while the planner's lexicon returned
   `matched`. The preflight (lane G) ranks capability **titles**; the planner (lane E) matches
   outcome **words**. The badge was talking people out of goals the default run source executes.
   `agentGoalPreflight.ts` now consults the lexicon before reporting `no-capability-match`, under a
   new `local-planner-match` reason mapped to `likely-supported`. The bridge is narrow — only a
   definite `matched` counts, so ambiguous and unsafe-shape goals refuse exactly as before — and two
   tests pin the cross-lane invariant.

**Verification.** 519 Vitest files / **6,616 tests** green (6,018 at IMP14 → **+598**); Playwright
**91/91** and agent-run **69/69** green; typecheck, build, `docs:check`, `automation:check`,
`automation:artifacts:check`, and `privacy:inspect:dist` green. Bundle gate green and
**byte-identical to baseline** — entry 272.19 / boot 462.32 / total 967.63 kB gzip — because Agent
Run is `serve`-only (`__LOCAL_AGENT_RUNS__` is `command === 'serve'`), so ~21.9k added lines ship
**zero bytes** to production.

**Live in-browser evidence (local planner, no credential).** With `automation:agent-companion` and
no Gemini key: the source auto-resolved to `Local planner (no provider, offline) · chosen
automatically`; the primary action read **"Ask Local Planner For A Proposal"**; consent copy was
local-specific; a proposal was produced with a **patched `window.fetch` recording zero calls**; and
the budget HUD, step-explanation disclosure, and the distinct local-planner block all rendered.
**Not established this way:** a complete multi-turn local run with a committed mutation — the
browser pane tore run state down under scripted input (the repo's recorded synthetic-input blind
spot). That path is covered by the 69/69 agent-run canaries and lane E's mounted end-to-end offline
test, not by a live operator demonstration.

**Merge ordering used:** J, B, C (history panel) → D (net deletion at the meter row) → E → G → I →
A → F → H. Conflicts were confined to the shared import block, one additive copy record, and one
hook-block adjacency; a targeted auto-resolver handled the import hunks and the rest were resolved
by hand with typecheck green at each step.

**Closeout note:** the `imp15-common.md` rule that lanes leave `PLAN.md`/`CHANGELOG.md`/`README.md`
to the orchestrator was honored, but the orchestrator pass did not run before IMP16 planning — the
lane list, the CHANGELOG entry, and the README test-count refresh were backfilled then. The
orchestrator's own notes (the deviation, verification, evidence, and integration-issue blocks above)
arrived afterwards on a stale branch and were folded into this section when that branch was rebased
onto IMP18; its duplicate IMP15 section and CHANGELOG bullet were dropped in favor of these. The
README count regenerates from the next full-suite run (IMP16 Lane A gate).

## IMP16 — Editor feature round: brushes, selection, transform, vector, photo merges (2026-08-05)  ✅ ALL SIX LANES

**Round closeout note:** mid-round owner directives reshaped execution — Codex was retired after
Lane B (Opus agents implemented C/F/D), Lanes C∥F∥D ran in parallel (F/D in worktrees, merged
serially with two trivial append conflicts and one dependency-array union), and test/server runs
were halted mid-Lane-C ("dont test anymore", "dont start servers either"; owner runs suites and
browser checks end-of-day). Final tree: typecheck + build green, pin/artifacts regenerated
(catalog 397 commands), bundle green at last measurement. **Owner's end-of-day checklist:**
(1) `npx vitest run` — expect the known-environmental set only (keymap ×4 / toolHints ×2 Cmd-vs-
Ctrl, presets `Storage`, Compositor.agentTextResource CRLF, sw-build, the prototype-pollution
serializer worker crash, agent-eval VITEST-set tests); (2) `npm run test:e2e` with fresh servers —
91-passing pre-round baseline plus ~7 new canaries (tonal brushes, brush tips, magnetic lasso,
Color Range, lens correction, exposure fusion, 2 perspective) — canaries from C/F/D were written
but have NEVER executed; selector drift is possible and fixable; (3) in-browser checks: Lens
Correction extremes + transparent layer + under selection (gpu-op-recipe Step 5), perspective
quad + mask + drop-shadow + clipping run + selection clip, null-quad visual byte-identity;
(4) `npm run docs:og-image` to refresh the stale social-card render; (5) `npm run test:e2e:agent-run`
needs the documented Windows workaround.

**Trigger:** owner asked for a plan covering all six recommended feature families and authorized
implementation — including the perspective/skew layer-model scope change IMP14 had left owner-gated
(authorization 2026-08-05; ADR 0012 lands first inside Lane D as chunk D0).

**Re-verification before planning** (six parallel research agents over the live tree; full reports
informed the specs): the originally-scoped "stroke stabilizer" **already shipped**
(`src/tools/paint/strokeSmoothing.ts` + `brushSmoothing`, wired into brush/pencil/eraser/clone/heal)
— Lane B re-scoped to custom image brush tips only. Also found and folded in: three declared tool
shortcuts that never fire (Clone `S`, Heal `J`, Liquify `Shift+L` — `TOOL_SHORTCUTS` and the Help
dialog document them but `toolForKey()` has no branches; Lane A fixes this), and creative
`lens-distortion`/`vignette`/`chromatic-aberration` ops that force the corrective op in Lane F to
take a distinct name and disambiguated synonyms.

**Lanes** (specs committed under `.codex/`, serial Codex handoffs in the main checkout, verify
between lanes; order A → B → C → F → D → E):
- ✅ **A — `imp16-a-tonal-brushes.md`** (2026-08-05, commits `48ea988` formulas-first /
  `7bb93de` implementation / `4376c00` gate fix). Shipped as specced: Dodge/Burn + Sponge as GPU
  coverage modes 3/4 (formulas applied in non-linear R'G'B' with linear↔sRGB conversion in-shader,
  native-precision, tile-diff undo preserved), Blur/Sharpen from pristine stroke-start pixels
  (`convolve.ts`), Smudge with a per-stroke pickup accumulator (`smudge.ts`), four ToolIds on
  O/Shift+O/U/Shift+U with the full silent-spot wiring, and the dead-shortcut fix (Clone S,
  Heal J, Liquify Shift+L now dispatch; keymap test extended to cover all 22 tools). One recorded
  DEVIATION: the pin-regeneration updater assumed LF and corrupted the CRLF pin on Windows —
  fixed to be line-ending-independent and fail-closed. Orchestrator found and fixed two more
  Windows-only gate bugs in `check-automation-artifacts.ts` (backslash sweep, unspawnable npm).
  Verified: typecheck/build green; targeted vitest green (only the known macOS-assuming Cmd/Ctrl
  platform failures on this Windows machine); automation:check, artifacts:check, docs:check
  green; bundle gate green (entry 276.30 / boot 466.87 / total 974.07 kB gzip); default
  Playwright **91 passed + 1 hosted-lease flake that passes in isolation**, including the new
  real-input tonal-brush canary (PSD fixture, real shortcuts, per-tool pixel assertions, exact
  Undo). Agent-run Playwright not run on this machine (known Windows webServer limitation).
  The Codex MCP session outlived a client-side 1800s abort and committed autonomously —
  timeout raised to 2 h for later lanes.
- ✅ **B — `imp16-b-brush-engine.md`** (2026-08-05, commits `365ffe9` core / `893c0a1` library+UI;
  the round's last Codex lane — owner directed mid-round that remaining lanes be implemented by
  Claude directly). Shipped: `brushTip.ts` pure stamping core (bilinear sampled grayscale tips,
  aspect-preserving footprint, UV rotation + follow-direction, pencil excluded), `stampDab` branch
  with a byte-identical analytic-path pin, persisted tip library (`brushTipLibrary.ts` +
  `brushTipSlice.ts` — two recorded DEVIATIONs: preset-slice separation matches reality, and Brush/
  Eraser carry independent tip/angle/follow fields), Tool Options picker with deterministic
  procedural starter tips, real-input canary (picker click → stroke → pixels → exact Undo).
  Verified: typecheck/build green; targeted vitest 113/113; automation/artifacts/docs gates green;
  bundle entry +0.50 kB (276.80/340). Playwright verification uncovered an infrastructure trap,
  not a code defect: killed e2e runs orphan their webServer processes, later runs silently reuse
  the stale servers (`reuseExistingServer`), and after checkouts churn under them a stable set of
  8 specs fails identically on every commit — defeating A/B attribution (both sides hit the same
  server). With fresh servers all 8 pass (16/16 in the affected files; 85/93 had already passed in
  the stale-server run, so the union covers the suite). On Windows the hosted webServer cannot be
  spawned by Playwright at all (POSIX env prefix) — resident manually-started servers on
  4179/4187 are load-bearing infrastructure on this machine.
- ✅ **C — `imp16-c-smart-selection.md`** (2026-08-05, Opus-implemented — first post-Codex lane;
  commits `c2358ff` §5.9 formulas / `208ce2b` livewire core / `021e8f0` Magnetic Lasso on Shift+W /
  `751ba80` Color Range dialog / `eed60bd`+`70f6e42`+`797cf86`+`5529a2f` docs, canaries,
  deviations). Landmark recorded DEVIATION: both specced rasterization options were wrong —
  measured `rasterizePolygon` at **21.4 s** for a decimated 116-vertex boundary at 4000×3000, so
  it was rewritten as an even-odd scanline fill, bit-identical (13 equivalence tests), **133 ms**
  (161×) — every existing lasso/polygon commit inherits the speedup. Windowed Dijkstra with a
  straight-segment fallback for very long anchor hops; Color Range generalizes `selectByColor` to
  an explicit reference color with a live provisional outline. Lane-time targeted tests were green
  during implementation; the final verification sweep was **waived by owner directive** ("dont
  test anymore") — the agent was stopped as it began full suites, after all work was committed.
- ✅ **F — `imp16-f-photo-merge-lens.md`** (2026-08-05, Opus-implemented in worktree `imp16-f`,
  merged `25ee34c`; commits `e785d1f` §7/§8 formulas / `69caf96` Lens Correction op /
  `e1c4f73` fusion+stacking / `c1a0b32` doc correction). The round's most-verified lane (its
  verification predated the owner's stop-testing directive): 70 new tests green, broad sweeps
  green with all failures baseline-reproduced, bundle gate green with the fusion modules proven
  OUT of entry (own 0.4–1.9 kB chunks, now shape-guard-enforced), op count 59→60 pinned in six
  locations including `check-docs.ts` (a pin the spec missed). Seven DEVIATIONs incl. a real
  memory fence (`MULTI_LAYER_MERGE_MAX_WORKING_SET_BYTES` 1.5 GiB — the N≤8 cap alone passes the
  RGBA8 check while 3×12 MP inputs already peak 870 MB RSS) and alpha-after-smoothing ordering in
  §8.2. Measured: fusion 3×4000×3000 ≈ 2.7–3.2 s; focus stack ≈ 8.6–9.9 s. **Browser-unverified**
  (owner directive — no servers): lens-correction GLSL has never linked; CPU-mirror tests + GLSL
  source pins substitute until the owner's gpu-op-recipe Step 5 pass. `public/og-image.jpg`
  render still says 59 (regen needs Chromium). Owner call recorded: an 8-input 12 MP stack is a
  ~25 s uninterruptible freeze — cancel/progress or a harder cap is a future-round decision.
- ✅ **D — `imp16-d-perspective-transform.md`** (2026-08-05, Opus-implemented in worktree
  `imp16-d`, merged `c30c7ac`; 7 commits, `9e5e076` ADR 0012 + AGENTS.md amendment first).
  Shipped: `Layer.quad`, closed-form DLT homography (`homography.ts`, 22 solver tests incl.
  degeneracy/winding/horizon cases), inverse-homography branches in **both** transform shaders —
  the spec's "masks/styles/clipping follow for free" held, but the adjustment-effect
  `selectionClipFragmentShader` is a second independent shader that needed its own branch
  (DEVIATION; its pre-existing affine misalignment for scaled layers is noted, untouched) —
  quad-aware transform tool (corner=perspective, edge=skew, rotate-about-centroid, quad-move),
  offset-writing commands translate the quad (`layerMovedToOffset`), additive `.gimpshop` field,
  ORA/PSD lossy warnings, agent rule `set-position translates / everything else refuses with the
  existing handle-invalid code` enforced at plan AND apply time. 770 targeted tests green and
  bundle green at its main commits (pre-directive); last three commits typecheck-only; null-quad
  byte-identity pinned via exact uniform-sequence + exact-equality math tests. **Homography GLSL
  browser-unverified** (owner directive) — the owner's visual pass covers quad + mask + style +
  clipping + selection.
- ✅ **E — `imp16-e-vector-paths.md`** (2026-08-05, resumed by owner request and fast-tracked as
  TWO PARALLEL Opus agents against a pinned interface contract — core half in worktree `imp16-e1`
  (model/rasterizer/store/serialization, 22 min), UI half in `imp16-e2` (both tools + panels/
  menus/docs/canaries) with compile-sufficient stubs; merged `92a9995` under the ownership rule
  "core files: core wins wholesale; UI files: UI wins", with a hand-combined `editorStore.ts`
  (core's five validated actions + UI's tool-option defaults; optional-layerId adapted; duplicate
  stub helpers excised). Shipped: `Layer.vector` sidecar, `VectorContent` model with
  all-or-nothing validation, Path2D rasterizer + adaptive bezier flattening, Shape tool
  (`Shift+P`: rect/ellipse/line/polygon 3-12, Shift-constrain, fill-only default) and Pen tool
  (`P`: corner/smooth anchors, close-at-first-anchor, Enter/Escape/Backspace), Properties
  VectorSection, Rasterize Vector Layer + Vector Path to Selection commands, additive `.gimpshop`
  field, ORA/PSD `vector-rasterized-on-export` warnings, +4 pin rows (catalog 401). Recorded
  E2-floor deviation: committed-path anchor EDITING (move/Alt-drag) and append-subpath did not
  ship — pen creates, overlays render read-only. All lane tests + 2 canaries written but
  NEVER EXECUTED and both GLSL-free halves never browser-run (owner no-test/no-server
  directives); typecheck-only verification at every step. The owner's end-of-day checklist
  above now also covers the two vector canaries and the vector unit suites.

**Ordering rationale:** A→B→C share the paint/keymap/toolbar surface (each rebases on the last);
F is independent but serialized to honor the one-checkout rule; D rewrites the transform
interaction layer; E depends on D's quad math and is the largest lane, so it goes last.

---
---
### Algorithm portfolio (PT7–PT39 summary)
**Twenty-six** famous image algorithms/techniques implemented from scratch this phase, each pure / deterministic /
unit-tested / in-browser-verified / adversarially audited: **seam carving** (content-aware scale),
**PatchMatch** (content-aware fill), **CLAHE** (adaptive equalize), **Poisson/Laplace** (smooth fill),
**Dark Channel Prior** (dehaze), **Reinhard lαβ** (match color), **bilateral** (surface blur),
**pixel sort** (glitch), **median-cut** (quantize colors), **Floyd–Steinberg** (dither), **SLIC superpixels**
(mosaic), **Bowyer–Watson Delaunay** (low poly), **XDoG** (ink sketch), **Non-Local Means** (denoise),
**MSRCR Retinex**, **Perona–Malik anisotropic diffusion** (edge-preserving smooth),
**weighted Voronoi / Lloyd CVT** (stipple), **anisotropic Kuwahara** (painterly),
**rotated-screen CMYK halftone** (offset print), **Canny** (edge detection), **Sobel height-to-normal** (normal map),
**Rudin–Osher–Fatemi total variation** (TV denoise), **tonal crosshatching** (pencil sketch), and the
**median rank filter** (impulse denoise), **downscale + median-cut pixel art**, and **global histogram
equalization**. Shared, tested integration helpers:
`fillSelectionRegion`/`runSelectionFill` (selection fills) and `runWholeLayerPixelOp` (whole-layer
pixel ops). All on branch `pt7-pt8-content-aware`.

## IMP17 — Sweep-remediation round: loop trust, byte discipline, hot-path waste, output fidelity (planned + opened 2026-08-05)

**Trigger:** 12-dimension adversarially-verified improvement sweep (2026-08-05; 25 read-only
agents — 12 finders, 12 adversarial verifiers, 1 synthesis. Workflow accounting: 52 raw
findings → 2 refuted and dropped in verification, 50 survived, roughly half narrowed to
PARTIAL; synthesis then declined ten more with reasons in the brief's §D). Owner folded the
sweep's DO-NOW tier into this round, directed **parallel execution by as many agents as
possible**, and **waived suite verification for the round** (owner runs tests/builds after
close; `npm run typecheck` is the only in-round gate). Source artifact:
`.codex/imp17-sweep-brief.md`; per-lane work orders `.codex/imp17-{a..i}-*.md` +
`imp17-common.md` (shared contract).

**Superseded planning notes:** the round was first planned mid-IMP16 with "land before Lane
C/F/E" carry-forwards (keymap guard, bundle-gate prefixes, check-docs literal, vectorSlice spec
amendment). IMP16 closed before any could apply — all are OBE: the keymap guard is Lane A
item 1; gate/count work is Lane A items 3/5; the Color Range entry-delta check moved into Lane
A's re-verification; editorStore leaf-slice hygiene (including any Lane-E inline growth)
remains IMP18 backlog.

**Standing rule:** brief anchors were verified against the pre-IMP16-Lane-C tree (`b320c21`);
IMP16 C/F/D/E have since rewritten several cited files. Every lane's first task is
re-verification of its anchors against the current tree (spec-then-falsify), with drift
recorded in the spec's DEVIATIONS section.

**Owner-call defaults taken at open (each overridable later):** erase-local-data does NOT
destroy `gimpshop-library`/`-tiles` (Lane G reconciles the contradictory copy to match); the
history depth/memory preference rider is skipped; optional EXIF lane runs (Lane I); Lane H
ships coverage *visibility* but defers numeric floors to the owner's first measured run
(verification waived ⇒ no coverage numbers exist to pin).

**Execution model (as run):** with suite verification waived, Lane A lost its serial-preflight
rationale — **all nine lanes fan out concurrently**, one Opus agent per git worktree under
`C:\Users\jnunez\.gimpshop-worktrees\imp17-*` (outside OneDrive; `node_modules` junction-shared
read-only — no dev servers or vitest run in worktrees, consistent with the waiver; AGENTS.md's
no-symlink-share rule is scoped to concurrent dev servers). B∥C run in parallel under a
function-level ownership contract in their shared files (the IMP16-E two-agent precedent),
recorded in both specs. No lane touches PLAN.md/CHANGELOG.md — each reports its entry text;
the orchestrator applies both at merge. Merge train on main, one conflict surface at a time:
**A → B → C → D → F → E → I → H → G**, typecheck after the risky merges and at the end; then
the integration-only **G-sweep** (~47-site non-icon `text-accent` normalization, 10 surviving
`rounded-md` → `rounded`, new `check-ui-contract.ts` landing after the sweep it checks); then
closeout, commit, push.

**Lanes** (work orders in `.codex/`; sweep mapping in each):
- ✅ **A — green-loop & gates** (S/M): keymap Node ≥21 `navigator` guard + platform-pinned
  tests; CI `node-version` 20→24 + AGENTS.md Node-line truth; vitest-serializer ×
  poisoned-prototype interaction fix attempted harness-side only; LiteRT precache removal
  (54.1 MB raw / 27.9 MB gzip per client per deploy) + precache-membership gate + ADR 0011
  note; Playwright `webServer.env` + three additive `:win` companion siblings; check-docs
  derived op/blend counts + globbed allowlist; README badge/coverage truth + `stats -- --check`
  in ci.yml; AGENTS.md "Lint" line; `.gitignore` `.codex/*.tmp.*`.
- ✅ **B — interaction hot-path** (M/L): markLayerStale stale≠free (~96 MB FBO alloc+free per
  pointermove frame at 4000×3000); eyedropper tile readback via `captureCompositeRectSample`
  (kills the ≥11,585 px hard-fail); MenuBar/ToolOptionsBar `.zoom`-only selectors; MenuBar
  menus/paletteCommands memoization (full dep audit); merging rAF `previewDocument` scheduler
  with synchronous flush before `commitEffectParamChange`; ResizeObserver rect cache;
  LayersPanel lazy context menu + childrenByParent maps; HistoryPanel/effectsHash riders;
  redoCommand retired-command disposal.
- ✅ **C — byte-bounded undo & GPU caches** (L, flagship): tile-diff undo in verified order —
  clone/heal drop-in, then `applyImageRegion` seam before blur/sharpen/smudge (8-bit
  quantization hazard), then bucket/selection fills; gradient + liquify skipped, documented;
  `OpExecutor.layerCache` byte/LRU cap + `cacheUnits` into `estimateDocumentSessionBytes`;
  checkpoint riders (indexed `tileFingerprint`, `sourceRevisionFor` change filter,
  revision-gated `captureResourceSnapshot`).
- ✅ **D — CPU filter bounds** (M): `workingEdge` on `WholeLayerFilterSpec` + shared-runner
  downsample/resample (CARVE_CAP pattern) for NLM/oilPaint/surfaceBlur/tvDenoise/anisotropic/
  superpixel; NLM Float32 accumulators (disclosed); byte-identical Kuwahara hoist. Workers
  explicitly out (synchronous transaction contract; brief §D4).
- ✅ **E — print/metadata exit** (M): `resolution` through `EncodeOptions` — PDF page geometry
  from dpi (Print preset currently exports 35×46 in), TIFF 282/283/296 + `TYPE_RATIONAL`, BMP
  real pelsPerMeter, PNG pHYs; import density read; TIFF ICC 34675 + PDF ICCBased sRGB tags;
  import-side ICC stays out (documented boundary).
- ✅ **F — saved selections** (M): Save/Load named selections + composition (add/subtract/
  intersect, inverted application) via `combineSelections`; Alpha to Selection; bounds-cropped
  RLE-or-8-bit storage + count cap (binding — a Float32 full-doc mask is 33.7 MB at the Print
  preset); new state slice on the presetSlices pattern, not inline editorStore; catalog pin +
  sideEffect at definition site + regenerated artifacts; additive `.gimpshop` field.
- ✅ **G — protection & feedback** (M): theme-aware `--danger` + 4.5:1/3:1 appearance clamps +
  contrast test grid + token-mirror sync (base `:root` scope only); localPrivacy three missing
  DBs + dead `clearRecentAssets()` wired into erase and Clear Recent Files + strengthened
  pinned test + copy reconciliation (erase keeps saved projects — default above); autosave
  failure surfacing (once-per-transition + persistent indicator + quota narrowing, catch stays
  non-blocking); root LazyBoundary + `vite:preloadError` → errorLog + AppShell comment fix;
  reduced-motion frozen marching ants via promoted `usePrefersReducedMotion`.
- ✅ **H — test truth** (M): `src/engine|tools|app` into `coverage.include` (floors deferred —
  TODO(owner) markers, no invented numbers, nothing lowered); CPU blend references promoted to
  `blendReference.ts` + GPU↔CPU parity canary for multiply/screen/darken/lighten with
  documented epsilon design.
- ✅ **I — EXIF capture metadata** (M): bounded untrusted-input parser (JPEG APP1/TIFF IFD;
  capture time, make/model, orientation only) in the lazy ingest chunk; local-only
  display/sort; library capture-time sort/filter; additive DB field.

**Deferred to IMP18+ (from the same sweep):** human-path GPU byte admission → incremental
compositing ADR → color-managed output ADR (16-bit TIFF first deliverable); boot-set tuning;
structure/hygiene lane (editorStore leaf-slices incl. any Lane-E inline growth,
AiTreatment/FullProject model extraction ~2,200 lines, 4 dead exports, `useAgentCanvasCommands`
factory); quick mask; numeric coverage floors (owner's first measured run). Declined outright
with reasons in the brief §D: PLAN.md era-split, further CanvasView splitting, worker-ized
filters, autosave max-wait cap, index.html skeleton, TOTAL-budget re-litigation, pixelSort
rewrite as specified, Kuwahara GC framing, AgentRunWorkspace regression lane, standalone
16-bit export.

**IMP17 closeout (2026-08-05, same day).** All nine lanes landed via nine parallel Opus worktree
agents (junction-shared read-only `node_modules`, no dev servers) and an orchestrated merge train
on main: D `39be7e0` → H `3da7789` → A `7fbd6ec` → I `bbe1030` (+ orchestrator shape-guard
follow-up for the EXIF parser prefix) → E `4655fc8` → C `751601d` → G `7447e6b` → B `9faedb9` →
F `d280759`. The B∥C shared-file ownership contract held: one textual conflict in the whole round
(an import block in `useCanvasInteraction.ts`), plus one planned structural graft (F's Select-menu
block re-applied inside B's memoized `menus` literal — F's handlers read `getState()` at click
time, so B's 192-name memo dep array needed no additions; `MenuBar.memoDeps.test.ts` verifies
mechanically). Integration G-sweep: `rounded-md` normalized to `rounded` (10 sites → 0) and the
new `scripts/check-ui-contract.ts` gate (4 exact-match rules) added as `ui:contract:check` + a
ci.yml step, validated clean against the merged tree; the planned ~47-site `text-accent` sweep
was **OBE** — Lane G's `appearance.ts` clamps floor accent contrast at the token level.

**Verification posture (owner directive):** suite verification was waived for the round.
Green at close: `npm run typecheck` (run at every merge and after the sweep), `npm run
docs:check` (28 files, 16 derived counts), `npm run automation:check`, `ui:contract:check`.
**Unrun:** all new/extended unit tests (~15 files across the nine lanes) ship written-but-unrun;
no vitest/Playwright/build was executed. **Owner first-run checklist:** (1) full
`npx vitest run --no-file-parallelism` on Node 24 — watch the keymap platform tests,
`MenuBar.memoDeps`, the 407-row catalog pin, and whether the serializer×poisoned-prototype crash
class reproduces in CI (Lane A could not reproduce it statically; every sampled poison site
already uninstalls in `finally`); (2) coverage run → set Lane H's TODO(owner) floors and refresh
the README badge; (3) `npm run build` → bundle gates, including the new precache-membership gate
(LiteRT must be absent from the install set) and Lane E's ~2 kB eager addition; (4) Playwright —
the agent suite now starts natively on Windows via `webServer.env`.

**Recorded drops/deviations of note** (full detail in each spec's DEVIATIONS): A-8a Color Range
gate prefix unlandable (the dialog is a static MenuBar import in the entry chunk by IMP16-C
design — pairs with the IMP18 lazy-MenuBar-dialogs item); C dropped the `sourceRevisionFor`
retention rider with proof the signal is unsound (delete/recreate, snapshot-restore, and dispose
paths break monotonicity — needs a monotone counter + `sessionRecovery` work, IMP18); B dropped
the `effectsHash` half of its rider (only keyable off Lane C's cache entry — now mergeable,
IMP18) and left the single-layer eyedropper path for a layer-scoped Compositor sample method; D
declined a "reduced working resolution" disclosure toast (no existing bounded path discloses —
owner call); G left `--danger`-fill vs `--danger-text` splitting to IMP18 with a joint-optimum
proof (3.88:1) that one dark value cannot serve both. **Pre-existing defect discovered** (Lane C
re-verification, not introduced this round): undo of a brush stroke on a layer mask throws on the
shipped tile-diff paint path (RGBA8 mask vs RGBA16F `copyMask` backup); recorded in
`.codex/imp17-c-undo-bytes.md` §D9, surfaced as a follow-up task. Worktrees `imp17-{a..i}` remain
under `C:\Users\jnunez\.gimpshop-worktrees` with their branches for archaeology; safe to delete.

## IMP18 — Agent-harness parity round: plan mode, policy, structured params, MCP, trust gates (opened 2026-08-05)

**Trigger:** owner asked what to add to the agentic harness after IMP16/17 and approved the
vetted candidate list for parallel multi-agent execution ("implementation only — I'll run
tests/servers later"). Candidates came from two workflow passes: a 3-lens proposal sweep with
adversarial vetting (24 proposals → 16 keeps; 1 killed as already-shipped — Optional Local
Outcome Memory — 5 duplicates folded, 2 low-value), then an 8-verifier re-check of every kept
gap against the post-IMP16/17 tree (HEAD `6853b11`). Headline evidence: **10 of the 11 catalog
ids added by IMP16-D/E/F + IMP17-F are agent-unreachable by omission** (the eleventh,
`lens-correction`, is reachable only incidentally via the registry-derived effect filter);
the Agent Run wire protocol still has no plan kind; rollback is all-or-nothing and unpersisted;
`run-editor-command` cannot carry parameters; no persisted permission policy; zero MCP surface;
zero provider-response cassettes; ~61 scattered `gemini-3.6-flash` literals against a
one-consumer route registry. Work orders: `.codex/imp18-{a..g}-*.md` + `imp18-common.md`
(shared contract, owns the cross-lane rules: parity-decisions module contract, predicted
conflicts, subsystem boundaries).

**Standing rule:** spec anchors were re-verified at authoring time (7 spec-writer agents, each
falsifying its own brief — Lane D's "reload-surviving rewind" premise was falsified and
redesigned around persisted identity fences with explicitly weaker rehydrated proofs; Lane A
discovered the Automation-bridge `run-editor-command` reachability trap and pinned reachability
to the 16-tool Agent Run surface). Every implementing lane's first task is nonetheless
re-verification against its branch point (spec-then-falsify), drift recorded in the spec's
DEVIATIONS section.

**Execution model:** six parallel tracks, one Opus agent per git worktree under
`C:\Users\jnunez\.gimpshop-worktrees\imp18-*` (outside OneDrive; `node_modules`
junction-shared read-only; no dev servers, no vitest — suite verification waived by owner
directive, `npm run typecheck` is the only in-worktree gate). T1=A, T2=B, T3=F→C serial on one
branch (shared execution-policy seam + `AgentRunWorkspace.tsx`; C branches from F's tip),
T4=D, T5=E, T6=G. No lane touches PLAN.md/CHANGELOG.md or Lane A's parity-decisions module —
lanes report entry text and parity deltas; the orchestrator applies both at merge. Merge train
into `imp18-integration`: **A → B → E → D → T3(F+C) → G**, orchestrator runs
typecheck + docs:check + automation:check + ui:contract:check after each merge, then
CHANGELOG/PLAN closeout. Owner verification (full vitest, Playwright, builds, cassette
recording with a live key) happens after close.

**Lanes** (work orders in `.codex/`):
- ✅ **A — agent-parity gate** (S; landed 2026-08-05, merge `7646e9e`, Opus implementor):
  407 decisions shipped — **138 agent-run / 185 reviewed-local / 84 manual-only, zero
  unclassified** — over 138 hand-audited reachability rows validated by a bidirectional
  registry-closure rule the implementer added beyond the spec's three (recorded deviation);
  that reverse direction caught two of its own initial misclassifications (`hue-saturation`
  and `selective-color` default params via `numberArray(...)`, so `AGENT_EFFECT_OPS_V1` holds
  49 ops not 51 — both now `reviewed-local`). `lens-correction` resolved to an explicit
  `agent-run` decision with a named regression test. Optional `docs/generated/agent-parity.md`
  dropped (a generated doc unprovable under the waiver would land in `check-docs`' link walk);
  counts live in the gate's stdout. Both test files ship UNRUN. Lane E's four `editor.select.*`
  flip rows sit at `agentCommandParityDecisions.ts:630-639`. Original work order follows:
  `agentCommandParityDecisions.ts` (every one of the 407
  pinned command ids → tier + rationale; mechanical sideEffect-derived defaults, hand-audited
  reversible-edit remainder), `scripts/check-agent-parity.ts` (three rules: no undecided id, no
  agent-run without a typed reachability row, no reachable id tiered below agent-run — the
  lens-correction incidental mapping becomes an explicit decision), `agent:parity:check` in
  package.json + ci.yml beside `ui:contract:check`, required "Agent parity" section in
  `docs/agents/spec-authoring.md`. Reachability = the 16-tool Agent Run surface, explicitly
  NOT the Automation-panel bridge (else all 407 ids are vacuously "reachable").
- ✅ **B — cassette corpus + evidence ladder + literal consolidation** (M; landed 2026-08-05, merge `a3b2df7`): `--record`/
  `--replay` at the **fetcher seam** (so replay exercises the full transport normalizer) for
  the five Gemini canaries; committed redacted cassettes with a loud skip-when-empty state
  (recording needs the owner's live key — the lane ships mechanism only, no faked cassettes);
  wire the mounted-evidence correlator (its parser already accepts `mountedArtifact` /
  `mountedCorrelation`; `main()` never passes them) into package.json + CI; consolidate all
  non-test `gemini-3.6-flash` literals (9 sites) onto `providerDefaults.ts` + a bare-string
  ban test scoped to non-test files.
- ✅ **C — Agent Run Plan Mode** (L, flagship; T3 after F; landed 2026-08-06, merge `f73a4b9`): ADR 0013 first; sixth closed
  proposal kind `plan-proposal` (2–4 fully closed-enum steps: tool + operation class +
  predicted-effect + target kind — no free text); one new API-safe function
  `gimpshop_propose_plan` declared only on the operator-armed plan turn so every other turn's
  declaration math stays byte-identical; approve-once is review-*timing* relief strictly inside
  ADR 0010's envelope (only inspection/allowlistable-intersection classes + Lane F policy pass
  are deferrable; everything else refuses at plan review before any mutation turn); drift =
  coded teardown to review-every-change, never auto-abort/auto-undo; plan mints no budget.
- ✅ **D — checkpoint rewind** (M; landed 2026-08-06, merge `8d5802a`): every proven mutation is a checkpoint (≤5 per run);
  `planAgentRunRewindV1(input, index)` generalizes the whole-run planner (rollback =
  rewind-to-0, one code path); persisted checkpoint ledger as an optional field on
  `AgentRunHistoryEntryV1` (page-session nonce fenced first; document identity as generation
  NUMBER; undo-command identity minted via WeakMap, empty-after-reload → coded refusal;
  rehydrated contexts carry `origin: 'rehydrated'` and are strictly weaker than witnessed).
  Module doc's "deliberately out of scope" list updated to match the new truth.
- ✅ **E — structured parameters + selection agent ops** (M; landed 2026-08-06, merge `98540c5`): closed scalar-only `parameters`
  descriptor on editor commands (undeclared commands byte-identical to today); validated
  `params` completes the command without UI, input-gate only — never the confirmation gate;
  `editor.select.color-range` first participant (declared commandId proven slug-identical so
  the pin row doesn't move); typed `manage_selection` saved-selection ops with ORDINAL SLOT
  addressing (1…8, never names/ids — saved-selection names never travel to a provider);
  `delete` deliberately omitted; parity deltas reported for the orchestrator to apply to Lane
  A's module. Flagged risk: agent-side `color-range` needs a new injected composite-pixel port
  — the spec's escape hatch allows shipping the local params path without the provider op.
- ✅ **F — tighten-only agent policy** (M; T3 before C; landed 2026-08-06, merge `77834f3`): ADR 0014 first; per-class
  allow/ask/block over the 21-class vocabulary, strictly monotone-tightening ("allow" = no
  opinion, never a grant); `localStorage` under `gimpshop:agentOperationPolicy` (auto-covered
  by the existing `localPrivacy` erase path); malformed policy → `policy-unreadable-forces-review`
  (nothing blocked, deferral suppressed, stored value untouched); ask-beats-grant by
  composition order at the one call site; zero edits to `agentOperationAllowlist.ts`; receipt
  gets NOTHING (policy digest declined — 3^21 preimages are brute-forceable, and a stable
  digest is a tracking surface).
- ✅ **G — MCP companion endpoint** (L, merges last; landed 2026-08-06, merge `35552ca`): ADR 0015 first (threat model: loopback
  socket + loopback Host + reject-any-Origin; browser remains sole executor); hand-rolled
  JSON-RPC 2.0 subset (initialize/tools-list/tools-call/ping, MCP 2025-03-26) at
  `/__gimpshop/mcp` behind `GIMPSHOP_MCP=1` + `GIMPSHOP_LOCAL_AI=1`, serve-only; tool list
  generated mechanically from the command manifest (33 rows incl. 2 transport rows) with a
  staleness check in the `automation:artifacts:check` family; tools/call only bound-checks,
  parses, and enqueues into a bounded companion queue that the browser polls into the EXISTING
  visible Agent Command inbox — every external command needs the same human gesture as a
  pasted one; consent-class calls return structured pending-review results.

**Owner-level calls left open at round open** (each spec flags rather than decides; resolve at
merge or after): C — whether the two static content-free provider-request additions (function
declaration + fixed instruction sentences) pass the "no new outbound content" rule (ADR 0013
must argue it; refuse-and-report if it can't); C — plan `{digest, drift}` receipt block vs
nothing; E — whether widening the provider-visible selection-operation enum counts as new
outbound content (spec argues vocabulary-widening ≠ content and requires the ADR-quality note
in the module doc); E — saved-selection count in the status observation; G — poll-only-while-
panel-mounted arrival semantics (external commands expire unseen if the panel never opens);
A — any ids left "unclassified pending owner call" must be individually listed in the lane
report.

**Verification posture:** waived by owner directive at open ("no tests or servers —
implementation only"). Lanes write their unit tests; they ship unrun and labeled. The owner's
post-round checklist: full vitest, both Playwright suites, bundle gates, cassette recording
(`--record` with a live key) to seed Lane B's corpus, and the still-outstanding IMP17
first-run checklist above — run it once for both rounds.

## IMP19 — Engine/color + harness-dogfood round: incremental compositing, managed 16-bit output, byte admission, quick mask, hygiene, boot set, cassette tier (opened 2026-08-06)

**Trigger:** owner combined the two post-remediation candidates (the IMP17 sweep's "Deferred to
IMP18+" engine/color list + IMP18-surface dogfood) into one round after closing IMP18 and
remediating. Spec-then-falsify authoring: one workflow, 7 spec agents + 1 cross-lane contract
agent (2026-08-06); falsification overturned premises in five of seven lanes — headline: TIFF
export already ships (8-bit + generated sRGB ICC, IMP17-E) and profile pass-through is unsound
(import normalizes pixels to sRGB before the GPU sees them), so Lane B became a lazy 16-bit
variant + ADR 0017 arguing sRGB tagging as the *correct* policy; Lane E dropped 3 of 5 items as
rewrites-not-moves (useAgentCanvasCommands factory, IndexedDB envelope, uniform-table dispatch)
and grew the audited dead-export list 4 → 28; Lane G's sixth ladder rung would break the pinned
closed-set assertions → opt-in `cassetteEvidence` report block (mountedEvidence precedent)
instead. Work orders: `.codex/imp19-{a..g}-*.md` + `imp19-common.md` (ownership map, graft
rules, ADR registry 0016=A / 0017=B, 18 consolidated owner calls — every one carries a spec
default; none block launch).

**Lanes:** ✅ **A** incremental compositing (L, flagship; ADR 0016; region-carrying invalidation
beside `invalidate()` + scissored replay into the cached FBO, zero new persistent GPU memory,
256-px undo tile grid shared) · ✅ **B** color-managed 16-bit TIFF (M; ADR 0017; lazy `tiff16.ts`
behind an `ENTRY_FORBIDDEN_SOURCE_PREFIXES` fence) · ✅ **C** human-path byte admission (M;
extends the documentTabs byte policy to the 8 unguarded creation/geometry entry points; T1 after
A) · ✅ **D** quick mask (M; Shift+Q; selection-is-the-mask identity round trip; brush/pencil/
eraser routed, others refuse-before-side-effect; parity delta `editor.select.toggle-quick-mask`
→ reviewed-local) · ✅ **E1** hygiene moves (M; ~2,300-line AiTreatment/FullProject prelude
extraction + 28 audited-dead deletions; **E2** editorStore leaf-slice extraction runs as an
orchestrator-executed serial tail) · ✅ **F** boot-set tuning (M; lazy MenuBar dialog barrel,
dynamic codec imports, reachability-aware chunk membership; boot headroom ~20 kB is the binding
constraint — F owns the 15 kB boot / 10 kB total reserve contract that B/D must fit at CP1) ·
✅ **G** cassette evidence tier (M; opt-in report block, loud-skip while `tests/cassettes/` is
empty; zero cassettes committed).

**Execution:** six parallel worktrees `~/.gimpshop-worktrees/imp19-*` (macOS; symlink-shared
read-only `node_modules`; scoped vitest on own tests allowed, `npm run typecheck` mandatory, no
dev servers, no `npm install`; Lane F may build for measurement), T1 = A→C serial (C branches
from A's tip). Merge train **G → F → B → D → CP1 → A → C → CP2 → E1 → E2 → CP3**; five-gate set
at every stop (typecheck, docs:check, automation:check, ui:contract:check, agent:parity:check);
parity deltas + catalog-pin regeneration applied atomically with the owning lane's merge (no
red windows — supersedes the IMP18 precedent); full vitest + build + bundle gate at the three
checkpoints. Concurrent dogfood on main: **H** MCP companion driven by the orchestrator as a
real external agent (loopback JSON-RPC probes incl. reject-any-Origin and fail-closed tool
names, then inbox-gesture semantics); **I** plan-mode/policy → parity-promotion candidates.
**Verification NOT waived this round** — the round closes green. Owner-gated: one cassette
`--record` run with a live key.

**IMP19 closeout (2026-08-07, same session as the fleet).** All seven lanes + the E2 tail landed
through the planned train on `imp19-integration`: G `176511c` → F `1267ef8` → B `404fa69`
(+ orchestrator boot-fence graft `0b0b03a`) → D `e18797c` (parity row applied atomically in the
merge commit, 407 → 408 decisions) → CP1 → A `ec890d9` (the round's ONLY textual conflict — the
Compositor import block both lanes predicted — resolved keep-both) → C (clean; editorStore reset
literals merged line-additively as designed) → CP2 → E1 (clean, zero deletion collisions) → E2
`c431b87..b5e447c` (five clusters, editorStore 6,121 → 5,811 lines; cluster 6 vectorSlice DECLINED
by the spec's own condition — seven injected ports > ~6 — recorded as next round's candidate).
**Checkpoints:** CP1 full suite 7,765✓/2 GPU-skips + build + bundle; CP2 7,897✓ after one fix;
CP3 final. Both checkpoint failures were exactly the class checkpoints exist for, neither
reachable by any lane's scoped runs: (1) pre-existing case-brittle `vectorToolWiring` assertion,
baseline-reproduced at `c5e7ff4`, fixed on main `340ad9f`; (2) the agent-run rollback isolation
guard's raw-text scan tripped by a PROSE mention of its filename in Lane C's wiring-test header —
reworded `d53588f`, allowlist kept tight. **Bundle:** boot 499.64 → 493.61 kB gzip (−6.03 net
with quick mask, 16-bit TIFF, byte admission, and incremental compositing aboard); entry 295.15;
total 1030.19; F6 headroom contract satisfied at CP1 with 15.4 kB to spare (owner call F-2 never
triggered). **Workstream H (MCP dogfood):** all ADR 0015 boundaries verified from outside
(handshake, fail-closed unknown tool, 403 any-Origin, 405 GET, nonce-gated inbox unreadable
externally) and all three browser behaviors proven by the new `mcp-inbox.agent-run.browser.spec.ts`
(main `13ffd73`, 4 tests green twice): panel-mounted arrival labeled External·MCP, mandatory
operator gesture with state-level execution proof, panel-gated polling + expiry. Finding for an
owner call: MCP enqueue validates the envelope but not the editor-command id — never-runnable ids
park as pending-human-review (companion holds the manifest; enqueue-time validation is cheap).
**Workstream I:** blocked on the live-key cassette recording, carried forward. **Infra note:**
the fleet survived two session-limit windows and two transient API drops (resume-from-transcript
via SendMessage, worktree git state as the re-orientation anchor); intermittent PreToolUse hook
timeouts pushed most lanes to sanctioned python3-through-Bash edits — environmental, worth a host
look. **Owner checklist (the only remaining items):** (1) in-browser pass on the GPU halves no
harness can execute — 16-bit deep readback + a real TIFF16 download, incremental-compositing
paint parity (A-2 screenshot canary remains your call), byte-admission toasts on a big photo;
(2) the live-key `--record` run to seed the cassette corpus (activates Lane G's tier + unblocks
workstream I); (3) owner calls still open: B-1 stage-2 tagging, B-2 preset bitDepth, C-2
open-time admission, C-3 disclosure toast, D-1/D-2/D-3 quick-mask variants, E-1 mcpInbox trio
re-audit, G-2 canary extension, H's enqueue-id validation. Worktrees `imp19-{a..g,integration}`
kept for archaeology; two owner-local dirty files on main (`package.json` test:fast,
`scripts/ai-treatment-run.test.ts` pngjs) were deliberately left untouched.

**IMP18 closeout (2026-08-06).** All seven lanes landed on `imp18-integration` in the planned
train order **A → B → E → D → F → C → G**. A was implemented and merged first (`7646e9e`); B
serially by the orchestrator (`a3b2df7`); C/D/E/F/G by a five-agent Claude fleet in parallel git
worktrees, each with a read-only recon agent ahead of it and an adversarial reviewer behind it.

**The waiver was partly reversed, deliberately.** Lanes still shipped their tests unrun — the
directive bound them and they were right to follow it — but the orchestrator ran every suite
afterwards rather than deferring to the owner, because two lanes' tests turned out to be red and
neither lane could have known. Final state on the integration branch: **7,674 tests / 587 of 588
files green**, all six gates (`typecheck`, `docs:check`, `automation:check`,
`automation:artifacts:check`, `ui:contract:check`, `agent:parity:check`) green after every merge.
The single red file, `src/lib/vectorToolWiring.test.ts`, is **pre-existing and unrelated**: it
asserts `toContain('drag')` against a hint reading "Drag to draw…", was reproduced failing at the
round base `a3b2df7` in a clean worktree, and is untouched by every IMP18 branch. It most likely
dates to IMP16, whose suite verification was also waived — this was the first full-suite run since.
One `ERR_INVALID_ARG_TYPE` appeared in a single full run and did not reproduce across three
subsequent ones; recorded here as observed-once and unattributed rather than dismissed as a flake.

**Adversarial review earned its cost.** Fifteen agents produced two blocker findings that the
implementers' own manual checks had reported as working. D's live rewind path wrote `null` over the
checkpoint ledger instead of truncating it — deleting checkpoints that were still provably undoable,
with `truncateAgentRunRewindLedgerV1` unreachable from the primary path. G's MCP result effect was
armed by `mcpLoadedId` and fired on any later result, POSTing an unrelated feature's output — with
provider response ids, model name, and the operator's document name — back to an external client and
marking it `completed`. Both were fixed and independently re-verified against their original failure
scenarios. Standing lesson, consistent with the repo's synthetic-input blind-spot catalog: a lane's
own manual check is not evidence, and "this function is unreachable from the live path" is never
proven by a unit test of that function.

**Two deviations worth carrying forward.** (1) Lane E could not land green alone: adding an eighth
member to `AGENT_SELECTION_OPERATIONS_V1` trips Lane A's R4 registry-closure rule, and the fix lives
in a module no lane but A may edit. E reported the deltas; the orchestrator applied them at merge
(`da952fc`), moving tier and reachability row together because R3 fires in reverse if only one does.
Any future lane that widens an op registry inherits this: the parity module is an orchestrator
surface. (2) Lane C's arming gesture reaches the turn builder as a loopback request header
(`x-gimpshop-agent-plan-armed`), not a request field. `AgentTurnRequestV1` gained nothing, the header
terminates at the local companion and appears nowhere in `geminiNodeTransport.ts`, and an un-armed
POST is byte-identical — but it is a widening of the companion POST and is recorded as an
owner-visible call in ADR 0013 and the lane spec.

**Deferred, explicitly.** Lane E dropped the agent-side `color-range` operation through its own
escape hatch — `AutomationCanvasActions` has no composite-pixel read, and inventing that port was out
of scope; the local params path shipped without it. Saved-selection slots remain positional, so a
delete renumbers later entries and an ordinal remembered across sessions can be stale; the dialog now
states this next to the number. Lane C's Plan Mode is inert on a local-planner run (the toggle is not
disabled there), and no workspace-level test fences the `planArmed` wire itself — if a future edit
drops it, Plan Mode goes silently dead again with every suite still green. Lane F's capability
gallery still shows an unqualified "Blocked by Your Policy" badge for the ten classes no agent tool
can propose; only the editor carries the qualifier.

**Still outstanding for the owner:** both Playwright suites, the production build and bundle gates,
and cassette recording (`npm run automation:agent-gemini-canary -- --record` with a live key) to seed
Lane B's corpus — until then the new `automation:cassette-replay` CI step skips loudly by design.

## IMP20 — Agentic reach + friction round: layer masks, agent-proposed export, color-range selection, run continuation, workspace split, carried debt (opened 2026-08-08, landed 2026-08-09)  ✅

**Trigger:** owner direction — "add more agentic capability while improving UX and reducing
friction." Scoping measured the gap rather than guessing at it. `agent:parity:check` at the
round base (`f35f0b3`) reported **408 decisions · 139 agent-run · 185 reviewed-local · 84
manual-only**; tallied by command group the holes are structural, not scattered: `layer` 45 /
47 / 24, `file` **0** / 0 / 21, `edit` **0** / 12 / 33, `tool`+`tool-options` **0** / 32 / 0.
Three of those are real ceilings. (1) **Masks are entirely agent-unreachable** — no mask
registry exists under `src/lib/automation/agent/`, so the harness can compute a selection (8
agent-run ops) and add an adjustment but cannot connect them, which is why every spatial
request deflects to human Local Region Treatment. (2) **The agent cannot deliver** — all 21
`editor.file.*` commands are manual-only, while `agentExportAuthority.ts` already implements
grants, review tokens, pre-reservation, and receipts, and the catalog already carries
`reviewed-bounded-export` at `human-gesture-required`. The machinery was built and never given
a tool. (3) **`color-range` was dropped by IMP18-E** for want of a composite-pixel read — but
the op never needed a pixel *read*, only a pixel *computation*, which can run browser-local.
Friction, separately: `AgentRunWorkspace.tsx` is **6,590 lines** (larger than `editorStore.ts`
was before IMP19-E2 split it), a `budget-exhausted` run has no continuation path and forces a
retype from an empty box, and five IMP18/IMP19 owner calls are still open.

**Lanes:** ✅ **A** layer-mask authoring (L, flagship; ADR 0018; new `gimpshop.manage_layer_mask`
with four ops — the three creation commands plus an explicit-boolean `set-mask-enabled`;
splits a new `layer-mask-authoring` capability class out of `masks-and-merge` rather than
promoting it, because the pin already classifies creation as `reversible-edit` and
application/deletion as `destructive`, contradicting the blanket class rationale; `apply` and
`delete` stay manual-only) · ✅ **B** agent-proposed export (M; `gimpshop.request_export`
proposes a bounded `LocalExportDeclaration` into the *existing, unmodified* human approval
path; `sideEffect: 'none'`, count capped at 1, tier moves to **reviewed-local not agent-run**
because with a mandatory human grant the tool surface cannot cause the effect) · ✅ **C**
browser-local `color-range` selection (M; 9th `AGENT_SELECTION_OPERATIONS_V1` member; the agent
picks *which* human-established colour source — foreground / background / last-picked — never
*what* colour, mirroring `load-saved-selection`'s "ordinal, never a name or an id" precedent;
computation via the existing `selectByColor`, no sample crosses any boundary) · ✅ **D** run
continuation (M; a terminal `budget-exhausted` / `needs-user-input` run offers one gesture to a
**new** run with a full fresh budget and fresh consent, seeded with the prior goal plus a
code-only bounded summary carrying no handles, coordinates, revisions, or provider prose; no
budget constant moves) · ✅ **E** `AgentRunWorkspace.tsx` split (M; **serial tail**, not
parallel — B/D/F each insert a mount point and splitting underneath them would convert five
clean merges into five reconstructions, exactly the reason IMP19 moved E2 behind its train;
adopts E2's ≤6-injected-port declination rule verbatim) · ✅ **F** carried debt (S; MCP
enqueue-time editor-command-id validation, the unqualified "Blocked by Your Policy" badge,
Plan Mode's inert local-planner toggle plus a workspace-level fence for the `planArmed` wire,
and the IMP19 C-3 disclosure toast).

**Execution:** five parallel worktrees `~/.gimpshop-worktrees/imp20-{a,b,c,d,f}` (symlinked
read-only `node_modules`; no `npm install`, no dev servers, no builds; scoped vitest on own
tests only), implemented by **Codex `gpt-5.6-terra` at medium effort**. Specs are committed as
`.codex/imp20-{a..f}-*.md` + `imp20-common.md`, whose §2 defines a file-ownership map and a
**line-additive-only** rule for the shared registries so the merge strategy can be keep-both.
Lane E follows the merge train. Per owner direction the round runs **gates-only per lane** —
typecheck, docs:check, automation:check, automation:artifacts:check, ui:contract:check,
agent:parity:check — with the full suite, build, and bundle gate deferred to a single
end-of-round checkpoint. That is a deliberate acceptance of IMP18's late-red risk, recorded
here as a choice rather than an oversight.

**Deliberately out of scope:** stable saved-selection slots. IMP18 recorded that "a delete
renumbers later entries and an ordinal remembered across sessions can be stale"; that is a
persistence and data-model change, not a copy fix, and it is carried rather than smuggled into
a closeout lane.

**IMP20 closeout (2026-08-09).** All six lanes landed on `imp20-integration`. A–D and F were
implemented as **five concurrent `codex exec` runs** (gpt-5.6-terra, medium) in parallel
worktrees; E followed as the serial tail. Merge train **F → D → C → B → A → E**, keep-both by
design. **Final state: 611/611 test files, 7,949 passing / 2 skipped, 0 failures; six gates
green; build green; bundle entry 295.41 / boot 493.87 / total 1030.65 kB gzip** — the whole
round cost **under half a kilobyte** against budgets of 340 / 520 / 1050.

**Parity moved exactly as scoped:** 408 · 139 → **143 agent-run** · 185 → 186 reviewed-local ·
84 → **79 manual-only**, over 8 registries (was 7). Four of five lanes hit their spec-predicted
counts to the digit. Lane A reported **142/81 against a predicted 143/80 and explained why** —
`editor.layer.toggle-layer-mask` was already agent-run through the layer-stack tool, so a
second reachability row would be a duplicate claim on one command rather than new reach; it
excused the member instead (2 → 3 excused). That is the table working as designed.

**The merge was cheap because the spec made it cheap.** The common brief's §2 named every
shared registry and mandated line-additive, one-entry-per-line edits, so five lanes produced
**one** conflict needing judgment: lane A carried an *unmodified* copy of the capability-catalog
line lane B had rewritten, where blind keep-both would have duplicated the entry and restored
the stale description. One mechanical trap is worth recording: a keep-both splice across a hunk
boundary silently dropped a closing brace in `agentExecutionPolicy.ts` — typecheck caught it
instantly, so typecheck **between** merges, not only at the end.

**The gates-only call landed exactly where it was flagged.** Every lane was green on its own
scoped tests; the end-of-round suite showed **17 failures across 8 files**. Sixteen were pinned
closed-set or derived-count assertions the widening legitimately changed (`AGENT_TOOL_NAMES`
16 → 18, capability classes 21 → 22, `AGENT_SELECTION_OPERATIONS_V1` 8 → 9, plus UI copy
deriving those counts); they were updated as exact literals, never relaxed to `toContain` or a
self-comparison. **The seventeenth was a real defect**, and only the checkpoint could have found
it: lane C added Color Range's `combine`/`criterion`/`feather` to
`AGENT_PROVIDER_PHOTO_ACTION_SCHEMA` instead of `AGENT_MANAGE_SELECTION_SCHEMA`, so
`apply_photo_action` advertised three parameters its own parser rejects **and Color Range's
combine mode, criterion, and feather were unreachable through the provider surface** — the
feature shipped half-wired with every lane gate green. Production code was fixed; the test was
left untouched because it was right. Standing lesson, consistent with IMP18's: a lane's own
scoped suite cannot see a cross-lane surface, and a pinned closed-set assertion is the only
thing that notices a parameter landing on the wrong tool.

**Lane detail.** **A** shipped `gimpshop.manage_layer_mask` + ADR 0018 + the new
`layer-mask-authoring` class split out of `masks-and-merge` (creation is `reversible-edit` per
the pin; `apply`/`delete` stay manual-only), with fail-closed tests asserting history *identity*
is unchanged — proof through the real store that no command was pushed. **B** went beyond spec
with **two** human gestures (approve encoding, then request browser download) and a spy test
proving the tool never reaches mint/consume. **C** added the 9th selection op with no pixel port.
**D** moved no authority at all — the parity gate confirms it. **E** extracted 5 clusters,
6,639 → 6,531 lines, and **declined** a sixth at 13 injected ports under the ≤6 rule inherited
from IMP19-E2; under-delivery with a recorded port count is the correct outcome. **F** closed
all four carried items, deriving "no tool can propose this class" from
`AGENT_TOOL_NAMES × AGENT_STEP_TOOL_CLASS_V1` rather than a hardcoded ten, so it already
accounts for A's new class.

**Not verified, explicitly:** nothing in this round has been exercised in a browser. The GPU
halves — C's composite readback for Color Range and A's mask allocation through the resource
bridge — are unreachable from any Node harness, and lane C said so in its own report. Playwright
was not run. Both remain owner checklist items, alongside the IMP19 carry-overs (live-key
cassette recording, workstream I) and the deliberately deferred stable saved-selection slots.

## IMP21 — Agentic depth round: layer authoring, core photo ops, preset breadth, mutation economics, tool-surface integrity, keyless coverage (opened + landed 2026-08-10)  ✅

**Trigger:** owner direction to keep improving the agent, scoped by measurement rather than
guesswork. Three findings set the round. (1) **IMP20 gave the agent masks but nothing to mask** —
the parity table said so in its own rationale: *"Stack authoring with no typed verb;
manage_layer_stack creates groups only."* (2) The agent had **49 effect ops including a long tail
of stylize filters but could not do levels, curves, color-balance, or hue-saturation** — the four
most fundamental tonal/colour tools — excluded not by a safety judgment but by a scalar-only
`defaultValue` filter in `agentEffect.ts`. (3) The editor ships **24 look presets and the agent
carried 3**, for a portable-plan reason rather than a safety one.

**A pre-round fix, and the reason lane E existed.** Scoping found a live defect in IMP20's
flagship lane: `gimpshop.manage_layer_mask` was wired through the parser, execution policy,
provider catalog, capability catalog, and parity table but was **missing from
`proposalSideEffectV1`**, so mask proposals classified as `'none'` — consuming no mutation budget
and never triggering the post-mutation visual-evidence requirement. All six gates and 7,949 tests
were green over it; it was found by reading. Fixed on main (`495c966`) with a closed-surface guard
pinning every tool's side effect, verified to fail without the fix. That made **two** IMP20
defects of the identical shape — a lane wiring N of N+1 spots in a hand-maintained parallel list —
and the round's common brief turned both into binding RULE 1 (mandatory scoped runs of
`agentRunProtocol.test.ts` + `agentProviderTurn.test.ts` for any tool change) and RULE 2 (an
explicit surface walk in every final message).

**Lanes:** ✅ **A** layer authoring (`add-layer`, `add-adjustment-layer`; op ids validated against
`AGENT_EFFECT_OPS_V1`, not `AdjustmentOpType` at large, so an op the agent may not apply as an
effect cannot become applicable by wrapping it in a layer) · ✅ **B** core photo ops (bounded
fixed-length numeric-array parameter encoding; **49 → 53 ops**, admitting levels, color-balance and
hue-saturation, and **declining curves** by the spec's own condition — an unbounded spline is not a
shape the provider may author) · ✅ **C** look-preset breadth (3 → **all 24**, pinned by a
*derivation* `AI_TREATMENT_PORTABLE_LOOK_IDS === OP_PRESETS.map(p => p.id)` so a new preset is
carried automatically or a test tells someone to decide) · ✅ **D** mutation economics (ADR 0020 +
a regression pinning the measured costs; parity provably unchanged) · ✅ **E** tool-surface
integrity (`agentToolSurface.ts`: one `Readonly<Record<AgentToolNameV1, …>>` carrying side effect,
args parser, provider schema, step copy, capability class and policy branch) · ✅ **F** keyless
agent coverage (local-planner canary with zero provider dispatches).

**Execution:** six concurrent `codex exec` runs (gpt-5.6-terra, medium) in parallel worktrees
`~/.gimpshop-worktrees/imp21-{a..f}`. Merge train **D → F → A → B → C → E**, with **E last by
design** — it restructures the shared registries every other lane writes against, so merging it
first would have left five lanes editing a structure that no longer existed. Owner chose
gates-only per lane again, with the suite at the end.

**Final state: 615/615 test files, 7,963 passing / 2 skipped, 0 failures; six gates green; build
green; bundle entry 295.41 / boot 493.87 / total 1032.12 kB gzip** against budgets 340 / 520 /
1050. **Parity 408 · 139 → 170 agent-run · 159 reviewed-local · 79 manual-only** — across IMP20 and
IMP21 the agent went from 139 to 170 reachable commands.

**Two merges needed judgment, both cross-lane and both invisible to any single lane.** (1) Lanes A
and B *together* made `editor.layer.new-levels-adjustment-layer` reachable though neither did
alone; A had excused the op with "both remain outside the scalar-safe effect vocabulary," true at
its branch point and false once B admitted `levels`. Resolved by promoting the command, adding the
reachability row, removing the now-false excusal, and rewriting the curves rationale to record B's
declination. (2) The capability catalog hit IMP20's exact stale-copy pattern again — B and C each
carried the other's line unmodified, so blind keep-both would have reverted one.

**The end-of-round suite found 3 failures, and one was not a stale literal.** Lane C's widening
made `clarity-pop` a legitimately carried look, so a fixture previously refused *by id* is now
refused by the *snapshot vs. audited policy* check — the guard held by a stronger mechanism. But
that fixture had been carrying **the only end-to-end proof that an unsupported look id is
refused**, and the widening silently removed it. The checkpoint restored it with a
`not-a-portable-look` case rejected before preflight, rather than merely updating the message.
This is the second round running in which the only real finding came from reading a failure
instead of bulk-updating it.

**Lane E's guarantee was verified, not accepted.** Deleting a tool's entry from
`AGENT_TOOL_SURFACE_V1` now fails the build with `TS2741`. IMP20's Lane A defect class is
structurally impossible going forward; the Lane C class (a parameter landing on the wrong tool's
schema) remains test-detected rather than compile-prevented.

**Tooling:** `~/.claude/bin/codex-handoff.sh` gained **`-o DIR`**, writing a predictable
`<name>.last-message.md` plus a `<name>.receipt` carrying `exit`, `branch`, `commits_since_base`,
`dirty_files` and **`produced_work=yes|NO`**. This exists because an IMP20 lane exited 0 with a
thoughtful final message and zero commits; "finished" and "did work" are different questions and
the receipt answers both without scraping stdout.

**Not verified, explicitly:** nothing in this round has been exercised in a browser, and
Playwright was not run. Curves remains outside the agent vocabulary by deliberate declination.
The IMP19 carry-overs stand: live-key cassette recording and workstream I — though lane F's
keyless canary is the first real step toward unblocking the latter without a credential.

## IMP22 — Agentic breadth + browser truth: anchors, document geometry, geometry selection, continuation carry, schema binding, the first browser run in three rounds (opened + landed 2026-08-10)  ✅

**Trigger:** owner direction to keep improving the agent. Scoping measured the remaining
reviewed-local mass and found it clustered: 16 anchor snaps ("the transform vocabulary has no
anchor operation"), 8 geometry selections ("not one of the eight selection operations" — a stale
count), 6 document-geometry commands, plus three structural debts carried on the record: the
IMP20 Lane-C defect class still only test-detected, ADR 0020's continuation "loses run-local
context," and two consecutive rounds closing with *"nothing has been exercised in a browser."*
Scoping also found the agent-run browser specs matched **no project in the primary Playwright
config** — `--list` returned "No tests found" (they live under the separate
`playwright.agent.config.ts`, which simply had not been run in rounds).

**Lanes (six concurrent `codex exec` runs, gpt-5.6-terra medium, worktrees
`~/.gimpshop-worktrees/imp22-{a..f}`, merge train D → F → B → C → A → E, E last by design):**
✅ **A** anchor vocabulary (`transform_layer` gains a closed 8-anchor × canvas/selection
operation; 16 promotions; no-selection refusal matched to the editor) · ✅ **B** document
geometry (`resize_canvas` gains flip-horizontal/vertical + rotate-90-cw/ccw; 4 promotions;
**image-size resample declined** — lossy, method choice is aesthetic; two-flips/four-rotations
identity tests) · ✅ **C** selection from geometry (`manage_selection` gains
`selection-from-geometry` with layer-bounds/text-outline sources × the existing combine enum;
8 promotions; followed the editor's real commands rather than the spec's `layer-alpha` guess —
Alpha-to-Selection is a separate canvas-readback command and stays reviewed-local) · ✅ **D**
continuation carry (seed v2: ordered closed-code mutation digest + final revision, threaded into
the next segment's first turn as information-not-authority; parity provably unchanged) · ✅ **E**
schema binding (provider schemas now defined **at** `AGENT_TOOL_SURFACE_V1` entries;
`agentProviderTurn` exports are derived readers; byte-identical wire proven by a committed
serialized snapshot; moved-parameter experiment run and reverted honestly — the Lane-C class is
now single-ownership + whole-wire-snapshot detected, not type-level prevented) · ✅ **F** browser
truth (restored a runnable keyless agent-run project, repaired the drifted specs, extended over
the IMP20/21 surface, and **ran it**).

**Every lane hit its predicted parity exactly. Final: 408 decisions · 198 agent-run ·
131 reviewed-local · 79 manual-only** (170 → 198; across IMP20–22 the agent went 139 → 198).
All six receipts: `produced_work=yes`, clean trees — the `-o` receipt mechanism from IMP21
caught the zsh `${lane^^}` launcher failure immediately on the first attempt.

**The browser run was the round's real story — four genuine findings, none visible to any Node
test:**

1. **Color Range never worked through the companion wire — since IMP20.** `parseAgentManageSelectionV1`
   capped the args record at 5 keys while its own canonical output carries 6 (defaults for
   feather/criterion/combine). The wire carries the canonical form; admission re-parses the
   wire; every color-range turn — mocked or live — died as `invalid-response` before a proposal
   card rendered. Fixed (cap → 6) with a **wire-idempotency guard**: every representative
   proposal's canonical form must re-parse to itself; verified to fail at cap 5. Third
   consecutive round in which a shipped defect sat under green gates.
2. **Lane C's replace-combine goal proof was dead code**: `/\\b(?:select|make)\b/` matches a
   literal backslash-b, so the most common phrasing was always refused (fail-closed, so safety
   held). Fixed + the missing `classifyAgentExecutionCall` geometry tests added.
3. **Adjustment-layer authoring stops the run**: `manage_layer_stack add-adjustment-layer`
   executes, the layer renders in the Layers panel, then the run stops itself with
   `document-changed-during-action`. First browser exercise of IMP21-A's path tripping the
   run's document-identity guard after its own committed mutation. Recorded as `test.fail()`
   with a repro comment; follow-up task spawned.
4. **Mobile first screen regressed (IMP21-era)**: on 390×720 the composer's accreted blocks
   (Plan Mode explainer, continuation card, budget HUD) push the primary action below the
   drawer fold — exactly what the first-screen spec protects. Reproduces at the IMP22 branch
   point. `test.fail()` + a design-decision task spawned (IMP18-C placed the toggle with the
   goal deliberately; the mobile layout is an owner call).

**And one deep product truth, learned by making the flagship spec pass honestly:** the
canonical select → mask → adjust composition **cannot ride one goal**. The execution policy
refuses any effect/adjustment while a selection is active (it would silently re-scope the node),
the mask executor deliberately keeps the selection, the clear proof literally requires the word
"selection," and any goal containing "selection"/"mask" alongside an effect is a spatial request
routed to human region review. The composition is therefore **three narrow reviewed goals** —
select+mask, clear, effect — which is the designed UX, and the flagship spec now proves exactly
that end to end in a real browser: admission, policy, execution, GPU compositing, journal, and
receipts, 7 provider round-trips, green in 11s. The e2e suite also surfaced that the v3
reviewed-procedure family's zero-companion invariant predated IMP19-H's local inbox poll — one
exemption comment brought all 17 back green.

**Merge notes:** the stale-copy pattern appeared again (CAPABILITY_MATRIX row carried by two
lanes; A's transform stepCopy vs E's table), resolved by splicing true edits; generated
artifacts were regenerated, never hand-merged; E's `LEGACY_*` constant shims (16 dead copies
that had silently absorbed A/B/C's live schema edits in the auto-merge) were deleted and the
lane edits ported into the table-owned schemas — the wire snapshot then pinned exactly the
three intended additions. One stale closed-set literal (selection vocabulary 9 → 10) updated
per its own "frozen and additive" contract.

**Final state:** full suite **615/615 files, 7,974 passing / 2 skipped, 0 failures**; six gates
green; build green; bundle
**entry 295.41 / boot 493.87 / total 1032.71 kB gzip** against 340 / 520 / 1050 with WASM and
install-precache clean; keyless agent-run browser suite **75 passed** (incl. the two
`test.fail()`-recorded defects) under `playwright.agent.config.ts`; `chromium-desktop`
**92 passed, 0 failed**. The end-of-round suite surfaced 4 UI-test failures, all one cause —
lane B retitled the `canvas-size` policy class to "Document Geometry" and four accessible-name
literals lagged; updated, no production change.

**Not verified, explicitly:** live-provider behaviour (no key, unchanged), the two recorded
defects above, real pointer gestures in the synthetic-input blind-spot catalog, deployment.
IMP19 carry-overs stand: live-key cassette recording, workstream I.

## IMP23 — One rich goal: plan-scoped authority, plan budgets, standing consent, and the first click-free plan run (opened + landed 2026-08-10)  ✅

Six parallel Codex lanes off `a21a0ee`, merged A → C → B → E → D → F, driven by three new ADRs
written before any lane launched: **ADR 0021** (plan step vocabulary v2 with a closed `operation`
slot; deferrable classes widened by `selection-algebra`, `layer-mask-authoring`, `text-creation`;
plan-scoped proof — a matched approved step waives goal-text parameter proof inside parser
clamps), **ADR 0022** (plan-derived budgets: 8-step plans, mutations = mutating steps ≤ 8,
observations = mutations + 1 ≤ 9, turns ≤ 16, journal 48; flat no-plan defaults 8/4/5 unchanged),
**ADR 0023** (plan-scoped standing preview consent: default-unchecked checkbox on the plan card,
persistent chip, one-click revoke, dies with the plan).

- ✅ **A — plan step vocabulary v2**: `operation?` on the wire (required iff the tool's closed
  vocabulary is non-empty), `AGENT_PLAN_STEP_OPERATIONS_V1` importing parser-owned vocabularies by
  identity, `unknown-operation` refusal, operation-aware drift, operation-bearing plan cards.
- ✅ **C — plan budgets**: derivation at approval, `AGENT_RUN_DEFAULT_BUDGET_V1` split from the
  raised wire ceilings, burndown HUD shows the live plan budget, plan segment restarts at turn 0.
- ✅ **B — widening + plan-scoped proof**: five-class deferrable literal, `approvedPlanStep`
  option in `classifyAgentExecutionCall`, pending-step projection liveness-gated, negation
  refusals intact under a matched step.
- ✅ **E — local planner composite recipes**: "warm vintage look" (R1) and "select the
  background, mask it, and add a vignette" (R2) as closed lexicon recipes that propose v2 plans
  and follow them keylessly.
- ✅ **D — standing preview consent**: extractable state machine, checkbox + chip, five death
  paths, receipts byte-identical.
- ✅ **F — browser truth**: six merged-contract probes; all shipped green after integration.

**Integration findings (the round's real value — all invisible to green Node suites):**

1. **Plan Mode was structurally unreachable since ADR 0013 shipped.** Admission required the
   trust dial at Review At Milestones; the dial needs a live ADR 0010 grant or Procedure M
   schedule evidence; `milestoneEvidence` is wired to no caller; grants need a live run id; run
   ids mint at dispatch; grants expire when a new run mints; a plan must arrive on turn 1. No
   operator on a fresh document could traverse the chain, and no e2e had ever approved a plan
   card. **ADR 0021 §Decision 4** (integration amendment): the approved plan card is itself the
   re-timing consent — admission and step evaluation no longer read the dial;
   `plan-dial-unavailable` retired. The ADR 0014 policy term stays the leading guard.
2. **R2 could never complete**: the exact effect command refuses `selection-active`; the recipe
   now clears its mask-captured selection before the effect (4 steps).
3. **Reviewed procedures silently widened 4 → 8** by riding `MAX_AGENT_MUTATIONS` as the raised
   wire ceiling; rebound to `AGENT_RUN_DEFAULT_BUDGET_V1` per ADR 0022's own boundary.
4. **Click-free completion needed three seams closed**: the standing grant now survives through
   the completed plan's terminal verification; a plan-consented deferral pause auto-continues
   (one-shot, revocation clears it); a clean `finish` after a completed plan skips the
   acknowledgement click — the milestone Keep/Undo review still follows and still blocks the
   next run. A matched plan step also satisfies the goal-derived spatial guard for its own
   whole-document effect.
5. **ADR 0022 ceiling fallout**: 15 stale downstream tests (histograms 1..16, rewind/rollback
   ledgers at 8/9, out-of-range fixtures) re-derived from constants.

**The headline behaviour, browser-proven keylessly:** type "Select the background, mask it, and
add a vignette." → plan card with four operation-named steps → one approval (checkbox ticked) →
four mutations + terminal verification execute click-free in ~13 s → run finishes at the
milestone review with four Keep/Undo cards, all undoable. With the checkbox unticked, every
preview still asks per-generation, exactly as before.

**Verified at the tip (`4341c61` on `imp23-integration`):** vitest 616 files · 7,993 passed ·
2 skipped; six gates green; parity unchanged 408 · 198 · 131 · 79 (delta zero as predicted by
all six lanes); build green; bundle entry 295.41 / boot 493.86 / total 1032.75 kB gzip
(budgets 340/520/1050), WASM + install-precache clean; keyless agent-run browser suite
**81 passed**; `chromium-desktop` **102 passed**.

**Recorded gaps:** browser-level drift teardown (`test.fail()` probe — the scripted-companion
harness fails the post-approval preflight; task chip spawned), the two IMP22 defects
(adjustment-layer stop, mobile composer), live-provider behaviour (no key), IMP19 carry-overs.

## IMP24 — Keyless Agent Run ships: the feature becomes reachable (opened + landed 2026-08-10)  ✅

Six parallel Codex lanes off `57f8663`, merged A → B → C → E → D → F, driven by **ADR 0024**
written after a measurement, not a hunch: `vite.config.ts` defined the agent gate as
`command === 'serve' && …`, so **every production build tree-shook Agent Run away**. Four
improvement rounds (IMP20–23: 198 commands, plan mode, click-free runs) sat behind a switch only a
developer with two environment variables could flip — the same "wired, tested, unreachable" defect
class IMP23 found *inside* Plan Mode, one level up.

- ✅ **A — flag split**: `__AGENT_RUNS__` (build-time, default on) gates the UI;
  `__LOCAL_AI_COMPANION__` (serve-only) gates every provider transport, which is now behind a
  compile-time dynamic import. A permanent bundle-gate scan proves the companion route, provider
  endpoint, and model identity are absent from build output.
- ✅ **B — on-demand segment**: agent chunks emit under a stable `agent-lazy/` root, excluded from
  the install precache exactly as `raw-wasm/` and `litert-wasm/` already were; the budget split
  into precached vs on-demand with a named guard.
- ✅ **C — shrink**: secondary workspace surfaces (capability browser, policy editor, conversation
  thread, output workspace, milestone review, checkpoint list, shortcuts) deferred behind honest
  Suspense fallbacks.
- ✅ **E — lexicon breadth**: new keyless composite recipes, each with a test that runs **every
  step through the real executors** against a real document (IMP23's lesson, applied).
- ✅ **D — keyless-first UX**: the shipped presentation describes an on-device engine instead of
  an offline Gemini; starters and capability counts derive from the planner's own constants; the
  refusal teaches an alternative instead of listing forbidden verbs.
- ✅ **F — shipped-artifact truth**: a new Playwright project (`playwright.shipped-agent-run.config.ts`,
  port 4294) that runs against `npm run build` + preview, not the dev server.

**Integration findings — the shipped-artifact suite justified the whole round:**

1. **The round's core promise was broken.** `LocalAgentRunShortcut` — a ~1 kB top-bar button with
   no agent imports, rendered whenever the Project Hub is closed — had been assigned to the
   `agent-run` manual chunk, so opening **any document** pulled the entire ~202 kB segment. Every
   visitor would have downloaded the whole feature body on first use of the editor. Notably the
   guarding spec had been *green*: it asserted `lazyRequests.length > 0` after opening, which
   cannot distinguish "on open" from "long before open". Making the assertion match its title is
   what exposed the defect.
2. **Offline was a blank page.** `public/sw.js` matched the cache with `Vary` honoured; precache
   entries are stored from worker-issued requests (no `Origin`) while page module-script requests
   carry one, so on any host answering assets with `Vary: Origin` every entry was rejected.
   One line: `{ ignoreVary: true }`. Pre-existing, but it defeats the offline half of this round.
3. **An existing invariant caught lane A** spelling the model literal in two files
   (`gemini-model-literal.test.ts`); the workspace now imports it from the registry and the new
   gate builds its needle from parts, the same device the invariant test uses on itself.
4. **Lane C's shrink made the precached number worse** (1071 → 1086.6) because its newly deferred
   surfaces escaped B's `agent-lazy/` rule. Widened the rule to the `Agent*` family after verifying
   every one of those components is reachable only from the workspace.
5. **The keyless path named a provider** in its status copy ("approve the next Gemini turn").

**The measured install cost, recorded honestly (ADR 0024 §Measured outcome).** ADR 0024 as written
promised non-users **zero** additional bytes. That was wrong and the ADR now says so: shipping
Agent Run costs every visitor **+30.23 kB gzip** (1032.76 → 1062.99) — ~7 kB of protocol/policy
code a precached non-agent consumer also imports, and ~23 kB of chunk-fragmentation from carving a
190 kB feature out of Rollup's automatic chunking pool. Two alternatives were measured and
rejected: content-based `agent-lazy` routing (**1246 kB precached**, far worse — without the
`manualChunks` force Rollup merges agent modules into chunks shared with precached consumers) and
further splitting (~0.34 kB overhead per new chunk). 5.8 kB was recovered by deferring
`procedureSkillInstantiation`. `PRECACHED_JS_GZIP_BUDGET_BYTES` repriced 1050 → **1080 kB** with
the derivation at the constant and the pin updated deliberately.

**Verified at the tip:** vitest **618 files · 8015 passed · 2 skipped**; six gates green; parity
unchanged **408 · 198 · 131 · 79** (delta zero as all six lanes predicted); build green; budgets
entry **296.71**/340, boot **499.11**/520, install-precached **1062.99**/1080, on-demand
**201.77**/300, WASM + install-precache clean; **shipped-artifact suite 6/6 with no expected-fail
markers**; dev-server `chromium-agent-run` **81 passed**; `chromium-desktop` **102 passed**.

**What this means:** Agent Run is reachable by every user of a production build — keylessly, with
no backend, no credential, and no network request. The provider path's exposure is unchanged:
still dev-server-only, still absent from build output.

**Carry-overs:** the live-key cassette recording (`npm run automation:agent-gemini-canary --
--record`) still blocks IMP19 workstream I after five rounds; browser-level plan-drift teardown
(harness gap, task chip); the two IMP22 defects; live-provider behaviour remains unproven.

## IMP25 — Agent cost budgets are not authority budgets (landed 2026-08-11) ✅

**Acceptance/result:** ADR 0025 separates the frozen Agent Run cost projection
(`20` turns / `12` visual observations) from the frozen authority projection
(`4` mutations) before their unchanged three-key wire grant is composed. Wire
ceilings admit `32` turns and `24` observations while `MAX_AGENT_MUTATIONS = 8`,
confirmation, UI gates, allowlists, receipt version, and receipt exact-key
grammar remain unchanged. Dispatch is 30 ms (2,000 RPM, retaining headroom
below the 4,000 RPM provider capacity); Fast/Detailed planning routes are
3/2,048 and 6/8,192 respectively. Phase A moves Plan Mode teaching from the
system instruction to the first user payload and proves byte-identical
Gemini-compatible system instructions across successive turns. Phase B
explicit caching is intentionally not shipped: current official Gemini
documentation describes the GenerateContent cache field and TTL lifecycle but
does not publish the minimum cacheable-input token value for both active
models, so its required contract check cannot be completed.

## IMP26 — Visual history scrubber (2026-08-11) ✅

History now has a bounded, panel-local visual cache: each row has a compact 112 px composite thumbnail when an
exact retained state is available, otherwise a neutral placeholder. Hover and keyboard focus use the same cached
render-only preview over the canvas; leaving restores the live composite without a document mutation, revision bump,
history action, or dirty-state change. Composite readback is lazy and never runs in the synchronous history-push path.
The LRU holds at most 1 MiB of retained image-string bytes, cancels on panel close/document change, and contributes to
the existing History Memory meter while respecting the remaining history byte headroom. Tests cover no capture on
push, LRU accounting, renderer-unavailable placeholders, cancellation, revision/history non-mutation, and focus/hover
parity. Bundle measurement and final verification are recorded with the IMP26 handoff.

## IMP27 — Canvas-anchored annotations (2026-08-11) ✅

Native `.gimpshop` documents now carry optional, version-1-compatible document-space annotations: concise review
notes with an image-pixel anchor, text, and timestamp. A human-only View/command-palette placement flow opens a
constant-screen-size, keyboard-operable DOM pin over the WebGL canvas; notes can be edited, dragged, nudged, deleted,
or hidden without treating the overlay as image content. Add, move, edit, and delete are reversible history commands;
uninterrupted text edits or drag frames for one note coalesce to one undo step. Empty annotation lists stay omitted
from project manifests so legacy project bytes retain their prior shape, and old version-1 archives load with `[]`.

Acceptance coverage proves metadata persistence, legacy loading, undo/redo/coalescing, accessibility/viewport
anchoring, no-dirty visibility toggling, and the annotation-free pixel boundary for export, flatten, library flattened
snapshots, bounded composite snapshots, history thumbnails, and agent observation previews. PSD and OpenRaster remain
intentionally unchanged.

## IMP28 — Pixel Provenance Inspector (2026-08-11) ✅

**Acceptance/result:** View > Inspect Pixel Provenance… arms a human-only, one-shot crosshair. The next primary
canvas click dynamically loads a read-only inspector and evaluates bounded GPU checkpoints through the normal
compositor and `CompositorReadback`; pointer movement never evaluates, and the document revision, history, and dirty
state remain unchanged. The inspector presents source, enabled/disabled adjustment nodes in order, layer styles in
their real below/above placement, mask, opacity, and actual backdrop blend for every visible layer, retaining the
renderer's group and clipping traversal rather than duplicating shader math on the CPU.

Rows remain in pipeline order but are ranked by CIE76 ΔE. Consecutive sub-ΔE-1 adjustment/style rows collapse into an
expandable summary, while source, mask, opacity, blend, and the largest evaluated contributor stay visible. The
headline names that largest contributor. A 64-checkpoint cap bounds work and explicitly reports unranked omissions.
Pointwise stacks use a one-pixel canonical readback; any spatial, style, mask, opacity, or blend checkpoint declares
that it came from the full-resolution renderer. If WebGL is unavailable, the dialog reports that state without retrying.

Focused coverage proves perceptual collapsing, cap/read-only semantics, strict GPU caller-state restoration for 8- and
16-bit one-pixel readback, no pointer-move invocation, and keyboard/screen-reader navigation with numeric color values.
The final typecheck, build, bundle, and suite evidence is recorded with the IMP28 handoff.

## IMP29 — Outcome-driven repair loop (specified 2026-08-11; delivered inside IMP30 Round 0) ✅

*Status note (2026-09-02): delivered inside IMP30 Round 0; the gate evidence this entry was waiting on has been recorded by every round since.*

**Spec:** `.codex/imp29-outcome-repair-loop.md`. **Decision:** ADR 0026, an amendment to ADR 0020 and
ADR 0025.

**The thesis.** Agent Run already measured whether an edit achieved its stated goal and then did
nothing with the answer: `agentOutcomeAssertion.ts` evaluates sixteen outcome metrics in basis points,
and the only consumers were two badge components. The agent checked its own work, found it wrong,
reported it, and stopped. The mechanical blocker was that mutation authority is monotonic — a revert
never returned the unit its attempt consumed — so with `maxMutations: 4` three failed attempts at one
target exhausted the budget before a success could land.

**Decision:** a repair attempt that reverts its checkpoint refunds the mutation-authority unit it
consumed, under proof and under a cap. Only a proven `AgentMutationRevertReceipt` refunds, because the
refund rests entirely on the document being byte-identical to its pre-attempt state; a failed, partial,
or unproven revert refunds nothing and ends the loop. `MAX_AGENT_REFUNDED_ATTEMPTS = 8` per run and
`MAX_AGENT_REPAIR_ATTEMPTS_PER_TARGET = 3` bound it. Turns and visual observations are spent per attempt
and never refunded, so after ADR 0025 provider capacity — not document authority — is what limits
iteration, which is the intended outcome. Six terminal outcomes stay distinct: `repaired`,
`non-converging`, `retry-budget-exhausted`, `refund-cap-reached`, `revert-failed`, `not-retry-eligible`.
The convergence guard, not the attempt cap, is the load-bearing one: an attempt that does not move the
governing metric strictly closer to its target ends the loop.

**Reachability was decided in the ADR, not left to the wiring.** The automatic revert → refund →
re-attempt path runs only under milestone-deferred review, which already auto-reverted a failed deferred
edit; extending it adds no reach. Under the default **Review Every Change** posture nothing is reverted
automatically — an `AgentRepairOfferCard` presents the measured per-metric shortfall with **Undo & Try
Again** / **Keep Reviewing**, and the operator's click both performs and proves the revert. Reverting
for them would delete a decision point they hold today, which is new authority; making that posture
automatic needs its own ADR.

**Two spec claims turned out to be wrong about the code, and the ADR overrides the spec on both.**
The spec called for bumping `AGENT_RUN_RECEIPT_VERSION` to v2 with a retained v1 reader; the receipt
version does **not** change, because the reverted-attempt and refunded-unit counts are derived from the
journal rather than carried on the wire, exactly as `provenMutations` and `mutationAuthorityConsumed`
already were. A count computed from the record cannot drift from the record, which is the stronger form
of "a refund never erases evidence"; pre-ADR-0026 receipts carry zero reverted attempts and parse
identically, so no migration exists. The spec also placed predicate targeting in IMP30; IMP30 is instead
the harness UX overhaul, and predicate targeting remains unscheduled.

**Status.** The library layer (`agentRepairLoop.ts`, `agentRepairLedger.ts`), the receipt accounting,
the workspace wiring, and the operator-facing offer card all landed as part of IMP30's Round 0 rather
than as a standalone milestone, so this entry stays 🔵 until IMP30's own typecheck, build, and suite
evidence is recorded. `maxMutations`, `MAX_AGENT_MUTATIONS`, and `AgentRunBudgetV1`'s three-key shape
are untouched.

## IMP30 — Agent Run harness UX overhaul (opened 2026-08-11) ⚪

*Status note (2026-09-02): Round 0 landed. Rounds 1–3 were never opened under this heading; the harness-UX work continued as IMP34, IMP35 and the IMP37–47 programs.*

Four rounds, run serially, each round's lanes in parallel. Only **R0 is underway**; R1–R3 have not
started.

- 🔵 **R0 — foundation**: the receipt-audit fix below, the ADR 0026 repair loop (IMP29 above), and four
  library lanes (preflight, outcome record, budget library, vocabulary) that the later rounds build on.
- ⬜ **R1 — workspace decomposition**: break `AgentRunWorkspace.tsx` apart so R2's lanes can edit it in
  parallel without a merge slate. **Partially done by IMP58** (9,203 → 8,744 lines, five
  presentational regions extracted, behaviour-neutral and proven so). Still ⬜ because the remainder
  is blocked on something R1 did not know about: `AgentRunWorkspace.regions.test.ts` reads the file
  as **text** and lexically pins primary actions, plan/proposal review, rollback and ledger mounts
  inside it, and `providerRecipientCopy.test.ts` scans the same file for consent copy. Moving those
  regions out would silently weaken two safety guards, so R1 is now a milestone about **rewriting
  those source-scanning tests to follow the code**, and only then moving the code. See IMP58.
- ⬜ **R2 — six parallel UX lanes**.
- ⬜ **R3 — navigation shell**.

**R0 measured evidence.** `npm run typecheck` clean · `npx vitest run --no-file-parallelism` 639 files
/ 8,183 passed / 2 skipped, zero failures · `npm run build` clean · `docs:check`, `ui:contract:check`,
`automation:check`, `automation:artifacts:check` all pass.

Bundle at R0 tip: entry **300.63** / 340 · boot **504.80** / 520 · install-precached **1074.78** / 1080 ·
on-demand Agent Run **205.82** / 300 kB gzip; shape guard clean.

**Corrected baseline — read this before attributing any future bundle growth.** The last figures
recorded here were IMP24's (1062.99 precached). Commit `7e0eab1` shipped four editor features and
recorded no budget line, so it silently carried precached from 1063.04 to **1074.70** (+11.66) and boot
from 499.12 to **504.78** (+5.66). Measured per-chunk, that growth is entirely IMP25–27 editor surface —
`pixelProvenance` +3.00, `PixelProvenanceInspector` +2.40, entry +3.90, `cullKeys` +1.72 — and **none of
it is Agent Run**. Against that true baseline IMP30 R0 cost **+0.08 kB precached** and +4.00 kB
on-demand. Baselines from before `7e0eab1` will overstate IMP30 by ~11.7 kB.

> **Headroom figures in this block are a dated snapshot, not a live budget.** They were measured at
> IMP30 R0 and every line below is historical. The `5.22` precached figure in particular went stale
> and was later planned against as though current — it caused one design to declare itself infeasible
> on budget grounds that did not exist. **Measure with `npx vite-node scripts/check-bundle-budget.ts`
> against your own build before sizing anything.** Most recent measurement (2026-08-12, post-J1
> fixes): precached **12.70** · boot **14.25** · entry 38.60 · on-demand 74.37 kB free.

Remaining headroom *(as measured at IMP30 R0 — see the note above)*: precached **5.22** · boot
**15.20** · entry 39.37 · on-demand 94.18 kB. R1 fits —
every file it creates under `src/ui/automation/runWorkspace/` is force-assigned to the lazy `agent-run`
chunk by `vite.config.ts:237`, so decomposition relocates bytes already in the on-demand segment. **Boot
is the budget at risk for R3**, not precached: a navigation shell is boot-path work and boot has 15.20 kB
left. Measure at each lane's tip, not at round end.

**A chunking fragility to know about.** `agentRepairLoop.ts`, `agentRepairLedger.ts`, and
`agentOutcomeRecord.ts` live under `src/lib/automation/agent/` and so match neither `manualChunks`
predicate at `vite.config.ts:235-238`. They stay out of precached weight only because
`onlyExplicitManualChunks` (`vite.config.ts:199`) drops them to Rollup's automatic chunking, which groups
them into the Agent Run graph's private chunk — and that chunk reaches `agent-lazy/` because its
*fallback* name is taken from its last ordered module, `agentRunReplay.ts`, which happens to satisfy
`chunk.name.startsWith('agentRun')` at `vite.config.ts:206`. The module order is stable across builds,
and the gate fails loudly rather than silently if it changes, but it is a naming accident rather than a
rule. Do not "fix" it by widening the predicate to `src/lib/automation/agent/`: that was measured and
costs **+19.05 kB precached and +46.30 kB boot**, because 27 modules under that path are genuinely
dual-use on the entry path, and it emits a boot-critical chunk that the install precache excludes —
breaking the offline shell.

**Two pre-existing failures fixed to clear the way.** `main` had been red since `0eab14c`, before IMP30
opened. (1) `scripts/agent-run-gemini-canary.ts` read the real repository corpus with no injection seam,
so committing one cassette in `0eab14c` made the `cassette-corpus-empty` branch unreachable and its
network-abstinence test stopped testing abstinence; a `cassetteRoot` dependency now lets the test own an
empty corpus. (2) `AppShell.tsx`'s narrow-drawer initial-focus loop focused unconditionally on its first
frame, taking focus back from wherever it had legitimately moved — a ~16% flake (4/25 runs) and a real
one-frame accessibility fault for anyone who Tabs while the drawer opens. The first attempt now carries
the same "focus has not gone somewhere deliberate" precondition as the rest: 12/12 clean after.

**A receipt-parser security fix landed in R0 (`agentRunReceipt.ts`).** Two predicates were too loose,
and only together did they matter. `hasValidSuccessfulSemantics` returned `true` immediately for any
journal entry whose `outcome` was not `ok`, so a rejected, failed, or skipped entry skipped every
remaining semantic check; and the ADR 0026 refund count matched on `summaryCode` alone. A receipt could
therefore carry forged non-`ok` entries bearing `repair-attempt-reverted`, each subtracting from the
mutation-authority ceiling the parser checks the journal against — so a receipt declaring zero mutations
could carry four proven ones, and then render its refund evidence as though it were proof. Both
predicates are now tightened: the summary code is rejected outright unless the entry is an `ok`
mutation performed by `gimpshop.revert_last_agent_change`, and the count that widens the ceiling
applies the same four conditions itself rather than relying on a later loop that runs after the
comparison. Regression coverage is in `agentRunReceipt.repair.test.ts`, describe block "Agent Run
receipt refund forgery".

---

## J1 review response — persona-driven defect pass (2026-08-12) ✅

`docs/comments/project-manager-sr-graphic-designer-J1.md` is a documentation-only evaluation written
in the voice of a 20-year Photoshop user who also runs a team's schedule. It produced ten ranked
complaints. A six-lane design workflow answered each one with a grounded design, adversarially
reviewed; the resulting sequence lives in `.codex/j1-response-plan.md`. This entry records what
**shipped** from it.

**Landed here (the XS/S items, plus one correction that was blocking estimates):**

- **Tab ceiling 8 → 24** (J1 #7). `MAX_DOCUMENT_TABS` was a bare constant; the 512 MiB per-tab and
  1 GiB per-session byte caps are the real guards and still bind. **The value was never the
  constant** — two other caps were silently pinned to the same literal `8`, and raising the tab cap
  alone would have shipped two silent data-loss bugs: `MAX_RECOVERY_SESSION_RECORDS`
  (tabs past it get no crash checkpoint and report "Not protected") and
  `MAX_SAVED_SELECTION_DOCUMENTS` (the eviction in `selectionSlices` *deletes* the oldest
  document's stored selections, which live beside History and are not undoable). All three moved
  together; `MAX_SAVED_SELECTIONS_PER_DOCUMENT` is a different cap and deliberately stayed at 8.
  `documentTabs.capCoupling.test.ts` pins the three-way relationship. Note the plan's claim that
  `documentTabs.test.ts` "self-updates" was **half wrong** — it derives the fixture length from the
  constant but hardcoded `tab-7`; running it caught that, and the ids are now derived too.
- **Light-theme status contrast** (J1 #6). The accessibility manual documented this as live; half of
  it was already fixed (the Tailwind token-alpha defect, guarded by `check-ui-contract` rule 5) and
  half was real. Five fixed-palette classes — the "Planning Canceled" card's `yellow-400`, and the
  star ratings' `amber-400` in `CullMode` and `ProjectDetail` — moved to the theme-aware `warn`
  token (light 6.17:1, dark 7.01:1 on panel). Two `text-amber-300`-over-`bg-black/55` scrims stayed:
  fixed-over-fixed is theme-independent by construction. **`check-ui-contract` rule 6** now bans
  fixed palette hues in colour utilities unless the same line carries such a scrim; it was verified
  by reintroducing the defect and watching it fire, then reverting. `accessibility.md`'s known-gaps
  entry is rewritten to describe the closed state and to name the *remaining* exposure honestly
  (`--accent` / `--danger` as text sit below 4.5:1; 158 sites, its own piece of work).
- **Print Tier 0** (J1 #10). J1 wrote that the capability matrix "says it plainly." **It did not** —
  `docs/CAPABILITY_MATRIX.md` contained zero mentions of `cmyk`, `soft proof`, or `print`. A new
  **Deliver For Print** section states the boundary where a buyer decides fit; the Export dialog
  carries one line beside the format list; and the CMYK Halftone success toast now says "a print
  look, not a color separation", pinned by `wholeLayerFilterRegistry.test.ts` so a copy pass cannot
  shorten it away. The menu command was deliberately **not** renamed: the proposed title collides
  with the shipped GPU `halftone` op that `filters.md` already sets beside it.
- **CMYK output moved from "future work" to declined** in ADR 0017, with the arithmetic on record: a
  `B2A0` CLUT at 33 nodes is ~287 kB and `A2B0` is ~7.1 MB against a **1,080 kB** install budget,
  real press profiles are licensed, and an invented separation (`K = 1 − max(R,G,B)`, no black
  generation, no ink limit) would be worse than none because it ships as a *file*. Soft proofing
  stays open but unfunded.
- **A stale bundle figure corrected.** `PLAN.md`'s IMP30 R0 block recorded `precached 5.22` free.
  It is a dated snapshot, was read as current, and caused one design to declare itself infeasible on
  budget grounds that did not exist. The block now says so and carries the measured figure.

**Verified.** `tsc --noEmit` clean · `vite build` clean · bundle gate green (entry 301.40/340, boot
505.75/520, install-precached **1067.30/1080**, on-demand 225.63/300; this pass cost +0.10 kB
precached) · WASM allowlist clean · `ui:contract:check` clean at 6 rules · `docs:check` clean at 69
files.

**Not shipped, and why.** Pen anchors (J1 #1) and photo-action parameters (J1 #3) are both **L** and
are the two items that would change J1's deployment answer — they need specs before code, and the
working agreement is one milestone at a time. Character/paragraph runs (#2) is **XL**: its
no-regression proof cannot run here (`vitest` is `environment: 'node'`, there is no `canvas` package,
and `renderTextToPixels` calls `document.createElement('canvas')` — which is why `src/lib/text.ts`
has no test today), and its baseline change shifts every glyph on any layer that gains a run.
Straighten (#5) is **deferred on an owner call**: it sets non-zero rotation on every raster layer,
and both the ORA and PSD writers warn-and-drop rotation, so every straightened document would export
un-straightened. Mask unlink (#8) is **blocked on ADR 0027**: `maskLinked` is persisted and
search-indexed but read by nothing, and `compositeDirtyRegion.ts` maps both layer and mask edits
through the *layer* transform, so an unlinked mask would repaint the wrong rect under ADR 0016.

---

## IMP32 — Parameterised photo actions (specified 2026-08-12, shipped 2026-08-12) ✅

Spec: `.codex/imp32-photo-action-parameters.md`. Answers J1 #3. **L**, first in sequence.

21 of the 22 `WHOLE_LAYER_FILTERS` gain a descriptor-driven parameter dialog with live canvas
preview. Reuses the existing `EditorCommandParamSpec` union and `EDITOR_COMMAND_PARAMETERS_V1`
rather than inventing a descriptor type — that table is already the audited headless-parameter path
(Color Range is its precedent), and reusing it makes the automation surface free.

Four constraints the spec exists to carry: the commit transaction is **not** restructured (clip the
pixels, keep the whole-layer verified transaction); parameters **never** reach the
`apply-photo-action` recipe step schema, because `agentExecutionPolicy` vets `step.action` alone and
that would be an unADR'd authority expansion; autosave must be suppressed while a preview is live, or
preview pixels enter `resourceCheckpointRef` and become the document after context loss; and
no-regression is proved by asserting defaults are byte-identical to the current literals rather than
by 22 stored fixtures. Budget ≤ 4.0 kB precached.

**Closeout (2026-08-12, landed in the `j1-response-pass` merge `f4523a9`).** 21 filters gained the
descriptor-driven dialog (`wholeLayerFilterParams.ts` table + one `PhotoActionDialog`, no
per-filter components); History rows record non-default parameters via `photoActionHistoryLabel`,
and the dialog previews the exact string the History entry will carry. **Live canvas preview was
DEFERRED** (recorded in the spec): the autosave-suppression prerequisite is real but the preview's
value is mostly carried by the deterministic parameter labels, and the precached budget was better
spent on IMP33. Action signature is `(options?, params?)` — options first is the agent-gateway
structural-compatibility boundary and must not be reordered.

## IMP33 — Editable Pen anchors (specified 2026-08-12, shipped 2026-08-13) ✅

Spec: `.codex/imp33-editable-pen-anchors.md`. Answers J1 #1, their highest-ranked fix. **L**, serial
after IMP32 (both touch `CanvasView.tsx` and `MenuBar.tsx`; together they consume the precached
headroom).

The read path and the single commit door already exist — `updateVectorContent` validates
all-or-nothing, refuses locked layers, and re-rasterizes on both the do and undo hooks — so undo
correctness is solved. What is missing is a hit test, transient drag state, and pure edit operations
in a new `src/lib/vectorPathEdit.ts`.

**Scope-reduced from XL to L by deferring insert-anchor**: recovering a `(subpath, segment, t)` triple
is impossible from `flattenVectorPath`, whose `FlattenedSubpath` is `{ points, closed }` with no
segment index, and whose `appendCubic` subdivides adaptively so vertex index is not monotone in `t`.
That needs a real `closestPointOnCubic` solver — new math against a 6 kB allowance.

Three further corrections the spec carries: the overlay gate stays true during a `vectorEdit` drag,
so a live preview path is required and the interaction must carry derived content recomputed from
`startContent` each frame; `drawPenAnchors` cannot gain an argument because
`vectorLayerAnchorsInDocumentSpace` flatMaps the `(shape, subpath, anchor)` triple away before it is
called; and drags must map the current pointer with a fixed grab offset, never accumulate a delta,
because `documentToLayerPoint` returns a `-1e9` sentinel that `validateVectorContent` accepts as
finite. Budget ≤ 6.0 kB precached, measured after IMP32.

**Closeout (2026-08-13, two parts).** Part 1 (in `f4523a9`): pure edit module
`src/lib/vectorPathEdit.ts` (+24 tests; `MAX_REASONABLE_COORDINATE` sentinel guard; nearest-wins
hit test with handle tie-break — a handle never beats an anchor on a direct click) and the real
**Direct Selection tool on A** (not a penMode). Part 2 (worktree lane `imp33p2`, commit `6ac2576`):
the drag/commit interaction layer — anchor and handle drags as one History entry each through the
single `updateVectorContent` door, Alt breaks a tangent, arrow-key nudges coalesce into one entry,
Escape abandons with no entry, Inspector gains the anchor row with Convert/Delete, and the
endpoint-convert zero-tangent bug (before/after resolving to the same neighbour) was fixed by using
the anchor itself as the missing end. In-browser verified from the lane's own worktree build.
**+2.47 kB of the ≤6.0 kB precached allowance.** Both "not editable in this version" doc claims are
gone; the shortcuts table gained the `Direct Selection | A` row. J1's #1 request is closed.
Insert-anchor stays deferred as specced (needs `closestPointOnCubic`).

---

## IMP34 — the run surface tells the truth (2026-08-12) ✅

Four independent Fable design critiques — first-run UX, live-run information design, harness
capability, trust calibration — audited the Agent Run area; every load-bearing claim was
re-verified against the tree before implementation. The full collided slate is
`.codex/agent-ux-slate.md`; this entry records what shipped from its first tranche (tier 1, plus
slate items 2.1, 2.3-part, 3.3).

**Tier 1 — shipped copy and layout that later changes had silently invalidated:**

- The keyless build's mode tab said **"Gemini Run"** (hard-coded, predating ADR 0024's keyless
  pivot) — the first named concept a user met was a provider that is not there, beside an
  "On-device" pill saying the opposite. Renamed **Interactive Run** in every build; element ids,
  focus names, and the internal mode value stay as wire/test identity. ADR 0005 carries a dated
  naming note rather than a rewrite.
- The mid-run primary button said **"Approve Proposal Above"** while IMP30's regionization had
  moved the proposal *below* it, disabled at 45% opacity during the run's most decision-critical
  state. Now an enabled **"Go to Proposal Review ↓"** that hands focus to the card via the
  existing registry idiom.
- **Basis points left decision copy.** Expectation lines and the repair card speak percent and
  humanized metrics ("median brightness expected +1% to +5%"; "2.4% short of the expected
  change") via a compile-locked 16-metric display map; raw bp stays in `data-*`, receipts, and a
  collapsed "Measurement details" disclosure. The repair card also stopped explaining refund
  economics to the person deciding.
- **Viewport breakpoints inside a container-sized column**: the diff viewer and candidate rails
  rendered two-up at ~166px/cell at the workspace's 380px floor. Hand-rolled `@container` helpers
  (`.cq-inline`, `.cq-grid-pair`, `.cq-grid-thumbs`) in `index.css` — the plugin was not added
  because the manifest was shared with a live fleet. `ProjectAutomationWorkspace` was correctly
  LEFT on viewport breakpoints: it mounts as a viewport-sized dialog, so the slate's claim about
  it was wrong and the implementing agent proved it by reading the mount site.
- Mutating plan steps carry a visible `· edits the image` marker (was a test-only attribute);
  value+unit pairs can no longer wrap mid-number; the stale accessibility.md budget-narration
  entry now records the gap as closed.

**Capability — the plan card finds the user (ADR 0013 amended 2026-08-12):**

A matched composite goal ("Give this a warm vintage look." — the manual's own starter) refused in
the shipped build unless the operator had pre-armed a checkbox the starters never mention, and the
refusal code was a wrong diagnosis (`goal-unsafe-for-local-planner` for a *matched* goal). Two
halves, both landed: the planner now emits the plan-proposal for a matched composite regardless of
arming (the offer is inert by protocol — consumes no budget, executes nothing), and the workspace
admits it for local-planner runs (`armed` remains the provider path's outbound pre-authorization;
keyless offers have nothing outbound). Declines keep their exact semantics — never sequential
execution — under two new honest refusal codes. A/B-proven by test: the unarmed plan-card test
fails against the pre-fix admission line.

**A live Insights bug found during implementation, same family as `03a5c51`:** the insights
reader's exact-shape top level listed no optional fields, so every history row carrying a `rewind`
ledger (IMP18) or an `outcome` verdict (IMP30) was rejected as corrupt — the runs most worth
analyzing were exactly the excluded ones. Fixed with `optional: ['rewind','outcome']`, regression
proven (52 vs 56 pre/post), and a new `expectations` section aggregates verdicts **as counts,
never a percentage** — the interface doc carries the anchoring argument and the placement rule
(never adjacent to Approve).

**Trust:** the milestone-deferral grant now discloses the one fact it omitted — while review is
deferred, an edit missing its stated expectation is undone automatically (the advisory badge
becomes an actor). Pinned by test as deliberately-kept copy.

**Verified:** tsc clean · 8,540 tests pass (+30) · four byte gates green (install-precached
1070.95/1080; on-demand 226.76/300) · ui:contract clean · docs:check clean. The two e2e browser
suites carry updated locators and need a browser-env run before the next release.

**Remaining slate, awaiting owner picks:** partition-not-veto (ADR 0024 amendment), plan synthesis
for multi-clause goals (new ADR), the Jobs bridge for "apply this to more images" (new ADR),
streak-aware deferral offers (wants the new funnel data first), repair reachability for composites
(expectation templates + Compare Strengths wiring), HUD summarize-until-pressure, and the
progressive-disclosure pass on the first-run concept surface.

---

## IMP35 — light the dark machinery (2026-08-13) ✅

Second tranche of `.codex/agent-ux-slate.md`, executed under delegated owner picks (recorded in the
slate's "Owner decisions" section). Three agents on disjoint lanes plus an orchestrator wave.

**Plan synthesis (new ADR 0027).** "Warm it up and sharpen." is now one ordered, reviewable plan:
a closed clause grammar (`.!?,` except between digits; whole-word `and`/`then`), per-clause matching
that reuses the unchanged single-intent matcher, exactly-one-unique-top-score or the WHOLE synthesis
refuses (partition remains future work under an ADR 0024 amendment), 7 clauses + 1 observe = the
8-step plan bound. Values stay operator-authored at act time; a test pins that a synthesized act is
rejected without the ADR 0021 channel and admitted through it. New honest refusal codes
(`goal-clause-ambiguous` quotes the operator's own clause back; `goal-too-many-steps`).

**The repair loop is reachable keylessly (slate 2.2a).** Composite and synthesized steps carry
closed `{metric, sign}` expectation templates — with vibrance/black-white/selection/mask/clear
pinned EMPTY rather than inventing unfalsifiable predictions — and every multi-step plan prepends
one `inspect_image` baseline (cost, not authority, per ADR 0025). Bands are `[1, headroom]` against
a same-revision baseline and direction-only mid-plan, so overshoot can never false-fail.

**First-run UX.** Cmd/Ctrl+Enter now performs the current primary pipeline action (keymap gains
layered chords with disjoint gates; cheat sheet derives correctly); refusals carry a
"Show What It Can Do" redirect into the starters; starters auto-open once on a true first run
(session-only); one teaching line under Prepare, retired after the session's first preview;
"Expects:" became **"Agent predicts:"** everywhere, with the one-sentence three-voice explainer;
fail cards in milestone review state "Undo is the recommended answer for this card" in words — the
salience flip was REJECTED (recorded in the slate) and a comment plus test keep Keep accent-primary.

**Funnel instrumentation (slate 2.3, journaling half).** A stored keyless refusal's terminal status
now carries the planner's own reason code (`local-planner-goal-unmatched`, …) — zero schema change,
Insights aggregates it automatically, tone classifies as a deliberate stop. Combined with IMP34's
expectation counts, the roadmap can now see both why users bounce and how often predictions hold.

**Latent drift fixed / disproved.** The armed single-intent descriptive plan declared target kinds
admission derives differently (inspect 'document'→'none'; keyless adjustment →'document'); aligned,
old pins updated as deliberate. The reported second drift ("isolate-and-adjust-background uses
plan-ineligible tools") was DISPROVED by an empirical probe — `manage_selection` and
`manage_layer_mask` are plan-eligible; the report conflated eligibility with milestone-deferrable
classes. No working code was "fixed".

**Slate 2.2b (operator-picked repair values) STOPPED correctly.** The dispatched agent verified no
legal channel admits an operator-picked value on a re-attempt — the strength-variant path executes
through the unchanged policy and is pinned by the test "the goal proof is never widened by a variant
choice", and a swapped proposal drops its expectation, making a picked attempt invisible to the
ADR 0026 ledger. Implementing anyway would have shipped a button that always dead-ends. The full
ADR 0028 requirements are seeded in `.codex/imp36-repair-picked-value.md`; superseding load-bearing
safety invariants is an owner-visible decision for a fresh session, not a tail-end judgment call.

**Verified:** tsc clean · 8,585 tests pass (+45) · four byte gates green (on-demand 228.30/300
absorbing the new planner logic; install-precached 1070.93/1080) · ui:contract clean · docs:check
clean at 70 files (ADR 0027 indexed). E2e browser locators updated across tranches; suites still
need one browser-env run before release.

---

## IMP37–41 — the Outcome Editor program (2026-08-13) ✅ (IMP41 code-complete, deployment an owner decision)

`.codex/north-star-outcome-editor.md` implemented end to end by a five-lane fleet plus orchestrator
integration. One sentence in; the app answers with an exact command, a reviewed plan, or a
partitioned plan plus an honest handoff list.

- **IMP37 partition-not-veto (ADR 0024 amended):** mixed goals plan their supported clauses and
  carry the rest as `unservedClauses` — an envelope-sibling like `localIntent`, no wire bump, no
  new refusal codes; unsafe clauses structurally cannot become steps; zero-supported keeps old
  refusals byte-identical. The plan card renders the remainder with per-clause honest reasons and
  "Approving runs only the listed steps." **Receipt carriage of the remainder is recorded as owed**
  (closed-grammar change; deliberately not rushed).
- **IMP38 lexicon 9 → 15** (+`warmth` term): vignette/clarity/posterize/solarize/invert/sepia, each
  policy-proven with pinned exampleGoals; expectation templates only where honest. A closed
  `declinedSingleIntents` table records why blur/noise/hue-saturation/threshold/black-white/
  layer-lock/text are structurally out (unsafe-term collisions, ties, non-deferrable class,
  unprovable args) — the unsafe table was NOT weakened. Collision-regression suite pins every
  pre-widening goal byte-identical. Found a pre-existing shipped defect: starter "Sharpen with
  scale 1." refused as unsafe (`scale`); starter re-phrased to std-dev form.
- **IMP39 front door:** the command palette appends "Plan this with the agent…" for outcome-shaped
  queries the goal preflight marks likely-supported — debounced, lazily chunked (preflight is its
  own non-precached 20.9 kB chunk), hidden in the hub and for manual-only verdicts, draft-only.
  New one-shot goal-draft mailbox (`agentWorkspaceGoalDraft.ts`); the workspace consumes it through
  the ordinary updateGoal path, honouring goalLocked (draft waits, never replaces a live run).
- **IMP40 Jobs bridge (new ADR 0028):** settled runs with recipe-expressible mutations offer
  "Apply This Result to More Images" — a pure mint (journal → AutomationRecipe or a refusal naming
  each blocking edit) into the existing project-batch lane via the custom-recipe library; every
  Jobs consent intact; provenance rides `tags` (the durable decoder rejects new fields). Honest
  grammar gap recorded: effects/adjustments/layer-properties have NO recipe step types, so those
  runs refuse with named blockers — extending the recipe grammar is the follow-up, and it is
  ADR-sized because that grammar is the provider-plan wire.
- **IMP41 hosted provider proxy (new ADR 0029), CODE-ONLY:** `agent-provider-turn` Edge Function
  reusing the hosted auth idiom, executing the same vendored turn core the dev companion runs
  (esbuild bundle, drift-tested under Deno); quota-before-dispatch (missing RPC = refusal, so
  unmetered dispatch is impossible); body/request caps; counts-only logs; key never in responses.
  Client transport double-gated (hosted flag AND session), same parsers, key-absence pinned.
  **Deployment + billing enablement is explicitly an owner/ops decision** (runbook + quota SQL in
  HOSTED_DEPLOYMENT.md; kill-path = disabled function ≙ absent companion). Workspace wiring to
  offer the transport is the recorded follow-up.

**Verified:** tsc clean · **8,682 tests pass** (+97) · gates green (entry 305.00/340, boot
509.40/520, precached 1072.65/1080, on-demand 235.16/300) · ui:contract, docs:check (72 files,
ADRs 0028/0029 indexed) clean · deno `hosted:functions:verify` 76/76. Two agent stash incidents in
the shared checkout were recovered with diff-verified supersets; fleet briefs now must ban stash.
**Follow-ups:** receipt remainder carriage; recipe-grammar step types; workspace proxy-transport
wiring; runSource-aware preflight in the palette; contextual-action-bar affordance; e2e browser run.

---

## IMP42 — the follow-through wave (2026-08-13) ✅

Three parallel branch lanes off `f4523a9`, each in its **own git worktree**, closing the three
"recorded as owed" follow-ups from IMP37–41 plus IMP33 part 2. Merge train on landing:
**recipe-mint-steps → imp33p2 → wsp-proxy-receipt** (receipt last; its reader changes are the most
cross-cutting). Zero merge conflicts.

- **Mint-only recipe steps (new ADR 0030, `25cabb9`).** The IMP40 grammar gap is closed: settled
  runs whose journals contain effect / adjustment / layer-property edits now mint. New `minted-*`
  step-type namespace in `recipe/mintedSteps.ts`, valid **only** under the `agent-run-recipe-mint-v1`
  tag from trusted stores; every provider/import ingestion path rejects them unconditionally
  (`minted-step-not-ingestible`) — the refusal is never tag-dependent, so the provider-plan wire
  gained nothing. Two exhaustive-switch label files were the lane's only cross-lane edits
  (authorized narrow exception, "ADR 0030 deliberate change" comments in place).
- **IMP33 part 2 (`6ac2576`).** Closed out in the IMP33 entry above.
- **Hosted transport wiring + receipt remainder (`705e9fd`).** (a) ADR 0029's follow-up: a new
  `hostedProviderTransport.ts` seam resolves a transport binding from `HostedAccessContext`
  (token re-read per turn, never stored; gate-off ⇒ `null`); the workspace probes it only when the
  dev companion is absent, offers "Gemini (hosted service)" with the **verbose provider-grade**
  consent copy, dispatches the same strict-parsed `AgentTurnRequestV1`, and tears the offer down to
  byte-identical keyless behaviour on `companion-unavailable`. Provider receipts now stamp the real
  model id. (b) ADR 0024 amendment follow-up: `AgentRunReceiptV1` optionally carries
  `unservedClauses` under a closed grammar (exact `{text, reason}` records, closed reason pattern,
  goal-cap length bound; present-but-invalid refuses the whole receipt). **All five receipt readers
  admit the optional field** (parser, Replay, Compare, Insights `optional: [...]`, history-store
  plainness check — the complete list, verified by grep over all 22 `readExactDataRecord` call
  sites), with the required `unservedClausesReceiptParity.test.ts` modeled on the journal-summary
  parity test. Run-scoped sticky carriage cleared at all 7 reset sites; rendered in the receipt
  tail and history detail; Markdown export gains "Not Included (Unserved Clauses)".

**Fleet rule (recorded alongside the stash ban): branches do not isolate working trees.** Two lanes
sharing the main checkout collided mid-wave (one lane's commit briefly landed on local `main`;
repaired and ref-verified). Every concurrent lane gets `git worktree add` from the start — a branch
name is an address, not a sandbox. Standing rules for fleet briefs in this repo: **no `git stash`
in shared checkouts, one worktree per concurrent lane.**

**Verified on the merged tree:** tsc clean · **8,738 tests pass** (674 files, +56) · four byte
gates green (entry 305.99/340, boot 511.56/520, install-precached 1075.84/1080, on-demand
241.24/300; shape guard clean) · WASM + install-precache gates green · ui:contract clean ·
docs:check clean at 73 files (ADR 0030 indexed). **Still owed before the next release:** one
browser-env e2e run (renamed locators from the Interactive Run sweep; the hosted-offer e2e
additionally needs a hosted-configured Playwright project, per ADR 0029). **HELD for explicit
owner review:** IMP36 operator-picked repair values — its ADR must supersede "a value the operator
never typed can never execute"; requirements seeded in `.codex/imp36-repair-picked-value.md`.

---

## IMP43–47 — the Sighted Agent (2026-08-13) ✅

`.codex/north-star-agent-perception.md` implemented end to end: five research lanes (VLM
mechanics, SOTA harnesses, editing-agent prior art, a file:line perception map, a model's-seat
audit) distilled into ten binding principles, then a foundation lane + three parallel worktree
lanes + integration + docs/e2e. New ADRs 0031–0034. Thesis delivered: the harness's own
measurements now reach the model — per-action feedback is the loop JarvisArt couldn't close.

- **IMP43 foundation (`13dae93`)**: optional turn-request fields `outcomeFeedback` /
  `policyFeedback` / `baselineReadResults` / `previewManifest` admitted in every exact reader with
  wire-parity tests; new inspection metrics (16-bin luminance histogram, zone-stats, gray-world
  white balance, saturation, selection coverage); CIEDE2000 validated against 22 Sharma vectors;
  documentGraph `effectParams`; 12-hint closed policy-feedback vocabulary.
- **IMP44 provider surface (`f005cb1`)**: keyword-gated declarations DEAD — one fixed
  goal-independent 17-tool set every turn (cap 14→20, ADR 0032), declared==taught pinned both
  directions; system instruction teaches bp units, journal semantics, the expectation grammar
  VERBATIM, the fallback ranking, and the policy-hint legend; corrective retry rounds for every
  call-shape rejection family (a wrong property name gets a fix-it round, not a dead run);
  narration failures strip-and-accept; schema hygiene (unified handles, export defaults, XOR
  resize); latent `manage_layer_mask` collapse-allowlist bug fixed.
- **IMP45 loop wiring (`4a14496`)**: signed shortfalls, per-assertion deltas, and policy hints
  ride the next turn (A/B-proven); pre-mutation reads preserved as baselines instead of wiped;
  verify turns carry labeled before/after/diff-heatmap parts + optional 1:1 crop under ONE visual
  observation with consent copy that enumerates exactly what rides; previews 768→1024 at high
  detail; 3-strike policy grace (operator Block stays 2 — tighten-only).
- **IMP46 shipped-preset plan steps (`c2b6cfc`, ADR 0034)**: 23 presets byte-pinned to the
  lexicon's shipped values make qualitative goals ("warm this up") plannable; the plan card shows
  the concrete values, execution flows only through the ADR 0021 channel, and drift act-pinning
  tears down a plan whose act deviates from the displayed values. The never-typed-never-executes
  invariant is routed through, not superseded.
- **Integration + finish (`47f3ecc`, `720b2f6`)**: presetId end-to-end; previewParts→labeled
  provider image parts (dimension-mismatch skips, never mislabels); vendored hosted core
  regenerated (76/76) — required, since previewParts postdated B1's regen; a REAL pre-existing
  precached overage (B1+B2 union 1080.63) fixed by evicting three inspection/checkpoint modules
  to the on-demand chunk via the memoized-dynamic-import pattern.
- **IMP47 docs + e2e (`0570f04`)**: manual/CAPABILITY_MATRIX/AUTOMATION truth pass; baseline e2e
  was **6/75 (agent) and 88/17 (desktop)** — repaired to **81/0 and 105/0** with signal-based
  fixes (held-turn fixtures, quiet-ground digest gates, derived budget copy), clearing the
  release-blocking debt from IMP34/41.

**Verified on the merged tree:** tsc clean · full vitest **8,807 pass** (685 files) · gates green
(entry 305.25/340, boot 511.28/520, precached **1078.66/1080**, agent on-demand 250.85/300) ·
hosted verify 76/76 · ui:contract, docs:check clean · both browser suites green.

**Product defects found by the e2e lane (recorded expected-fail, product untouched — cycle-2
queue):** (1) **un-undoable quad transforms, data-loss class** — `commitQuadTransform` commits
against the drag-start document so the predecessor fence silently drops the command
(`useCanvasInteraction.ts:3324`, `editorStore.ts:2532`); (2) composite lexicon matching runs
before the partitioner, so "…but do not touch the sky" gets no remainder; (3)
`focus-automation-panel` targets `#agent-run-goal`, which no longer mounts in the dock; (4)
closing the Agent workspace unmounts a live paused run without confirmation; (5) Plan Mode copy
promises re-timed reads the deferral guard doesn't deliver. Also: the static Gemini Transfer
Details disclosure understates the ADR 0031/0033 wire.

### Cycle-2 defect wave (2026-08-13) ✅

The IMP47 browser queue is closed before IMP48 starts. Transform previews now carry exact
drag-start/owned-preview lineage: move, rotation, and quad commits re-establish the precise History
predecessor, while cancellation and unchanged gestures refuse to overwrite a concurrently replaced
document. The compositor keys same-revision immutable layer/selection graphs (including comparison
snapshots and descendant quads), and establishes every texture filter before final sampler bindings;
this fixes both frozen live perspective previews and the linked-mask backdrop corruption exposed by
Warp → Reset → Undo.

Agent Run now refuses negated fixed-composite requests instead of silently truncating the recipe,
routes **Focus Automation Panel** to the dedicated goal field, keeps the workspace mounted across
Hub/Zen presentation changes, and confirms before every nonterminal workspace close. Plan Mode copy
matches its actual read-review behavior, and Gemini transfer disclosure derives its two-request
per-turn ceiling from the provider runner's shared bound.

**Verified:** focused Vitest **373/373**; real Chromium **3/3** transform/WebGL journeys and **3/3**
Agent Run journeys; permission-enabled full Vitest **8,830 pass / 2 skipped**; typecheck, build,
automation manifest/artifact checks, docs, UI contract, hosted readiness, bundle shape/byte budgets,
and install-precache/WASM gates green. The standalone privacy-dist inspector remains a pre-existing
release audit mismatch with the intentionally shipped Agent Run surface; this wave does not claim
that release gate green. Next unstarted lane: **IMP48 — save in place**.

---

## Agent Run → local Procedure Skill bridge (2026-08-14) ✅

A fully finished, settled Agent Run can now promote its parser-admitted Procedure V3 recording into
the existing device-only Skill Library. The person supplies the lineage name; IndexedDB allocates
the next immutable version atomically across tabs, deduplicates an exact verified artifact, never
overwrites, and refuses the schema ceiling. Proven partial runs retain Copy/Download but cannot use
the primary Library save path.

The stored row contains only symbolic V3 source and declared scalar slots. The run ledger, goal and
provider text, document/layer/run identities, pixels, bindings, preview, consent, and execution
authority never cross the persistence boundary. Saving stops there. A separate **Review Saved
Skill** gesture sends one opaque process-local locator; the always-mounted Reviewed Procedure
receiver reloads and digest-verifies the durable row before fresh admission with empty role
bindings, schedule acknowledgement where required, an exact preview, one-use activation, and human
review. This is a source-reuse bridge, not IMP53's broader History-range recipe recorder.

**Verified:** full serial Vitest **8,892 pass / 2 skipped across 690 files**; typecheck and production
build clean; privacy-dist, automation-artifact, UI-contract, docs, bundle-shape, WASM, and install-
precache gates green. Bundle measurements: entry **305.30/340**, boot **511.79/520**, install-
precached **1102.44/1115**, Agent Run on-demand **243.75/300 kB gzip**. The focused real Chromium
journey passed **1/1** at its final 390×720 save/review state, asserting explicit naming, 44 px
targets, no overflow, no mutation on save, selected-tab focus, empty binding, and disabled preview/
execution. Independent correctness and UX reviews found no remaining blocker.

---

## Theme contrast and canvas presentation (2026-08-15) ✅

`e9ca1a4`. A contrast and presentation pass over the shell and canvas, with the manual, user
guide, accessibility and colour-management pages, and the shipped screenshots re-taken to match.
`AGENTS.md` design tokens updated in the same commit, so the token table stays authoritative.

## Agent Run wire hardening — the P0 pair (2026-08-17) ✅

Two source-level defects raised by the harness audit, closed on `main` before any further authority
was added.

- **Mask and preview wire policy (`2c180c4`).** `gimpshop.manage_layer_mask` no longer reaches
  auto-execution on parse, revision, and target state alone; the policy now proves the goal
  requires it and that it matches an approved plan step. Alongside it, one shared **aggregate**
  outbound wire budget in `agentTurnWireBudget.ts`: individually valid preview images could each
  pass their own 1 MiB cap and still exceed the 2,621,440-byte transport ceiling in combination,
  so a detailed verify turn could pass protocol validation and fail before dispatch. The budget is
  now computed across the whole body, with deterministic prioritization.
- **Multipart preview evidence (`0d902b9`).** A manifest must state exactly one primary part
  (`current` or `after`) whose dimensions match the attached preview, and every extra part must
  arrive at exactly its stated dimensions. Both ambiguities now refuse the turn. The prior
  behaviour — skip the part that cannot be bound — is gone, because skipping is how a mislabel
  happens. `omittedParts` was removed from the manifest grammar.
- **Cassette replay (`60501e2`, `74f20f0`).** The stale `flip-horizontal` cassette that had drifted
  from the transport contract was removed, and the canary test now permits future recordings
  instead of pinning to a recorded past.

**Test debt from the pair, closed same day.** The hardening landed without updating the suite that
asserted the old behaviour, so `agentProviderTurn.test.ts` — "labels extra previewParts in manifest
order…" — was red on `main`. It now asserts the refusals instead of the removed skip, and its name
no longer promises skipping. `main` verifies green: **8,937 passing across 693 files**.
