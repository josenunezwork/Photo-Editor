# MKT2 — Marketplace-ready batch inside the editor: pick, run, review failures first, export (2026-11-06)

**Current integration status (2026-11-06):** the two focused Phase 1 browser cases and the
five-context census pass on the approved CX1/DG2 + MKT2 combined source at `fe2ce813e`.
The final combined receipt at the end of this file supersedes the earlier pending-browser
statements. MKT1b's rejected candidate and Phase 2 remain excluded. This follow-up changes
only the focused test, one earned marketplace census counter, and this receipt; product
source is unchanged.

**READ FIRST:** `AGENTS.md` (Directory layout, Session hygiene, Guardrails), then `PLAN.md`. Then
`.codex/mkt1-marketplace-ready-batch.md` in full, **including every DEVIATION block at the end**:
the code no longer matches MKT1's "Suggested design" in several places, and the deviations are the
truth. Then `docs/agents/bundle-audit.md` §5 (rules 2–7), `docs/agents/e2e-discipline.md` §1a–§1c
and §2, `docs/agents/ui-census.md`, and `docs/agents/spec-authoring.md`.

Base: `main` at `db40beebd` (MKT1 merged). This spec is self-contained: you are expected to work
from it, the code it cites, and nothing else. Every file:line below was read on `db40beebd`; treat
each one as a hypothesis (spec-authoring §2). If a cited fact is false, record a dated
`> **DEVIATION (implementation, YYYY-MM-DD): …**` blockquote at the end of this file and build the
honest alternative.

## Why this round exists

MKT1 shipped a deterministic marketplace pipeline (profiles, layout, single resample, white
composite, checker that reads the exported bytes, set consistency, report schema) but it is only
reachable from a terminal: `npm run marketplace:batch` (`package.json:71`,
`scripts/marketplace-batch.ts`). MKT1 deferred editor integration on purpose
(`.codex/mkt1-marketplace-ready-batch.md`, section "Editor integration — deferred (decision)"):
segmentation and the matte/defringe stage need host Python and SAM, which only a separate local
process has.

What the code says today:

- The whole checker side is pure TypeScript with no DOM, GL or I/O: `src/lib/marketplace/index.ts:1-16`
  re-exports `checker`, `layout`, `morphology`, `profiles`, `report`, `resample`, `setSummary`,
  `shadowPresets`, `subject`, `types`. `docs/ARCHITECTURE.md:1131-1139` states it "is not imported
  by the editor bundle" — that sentence becomes false in this round and must be updated.
- The per-profile render step is orchestration over those pure functions, but it lives in the CLI:
  `renderProfile` in `scripts/marketplaceBatch/pipeline.ts:396-450` (choose canvas → plan layout →
  `resampleComposite` → `resampleSourceOpaque` → optional shadow through the Python child → encode →
  **re-decode** → `checkMarketplaceImage`). Alpha inputs are flattened over white first
  (`flattenOverWhite`, `pipeline.ts:88-98`) and their source evidence drops `borderContact`
  (`pipeline.ts:376-378`).
- Only two steps truly need the host: the cutout child (segmentation retries and the matte,
  `pipeline.ts:330-372`) and the shadow op (`pipeline.ts:412-421`, which calls
  `add_contact_shadow` in `scripts/generalImageWorker/marketplaceCutoutChild.py`).
- Every default profile exports PNG (`src/lib/marketplace/profiles.ts:131,208,226,244,263`), and the
  editor already has an exact, DOM-free PNG encoder (`encodeRgba8Png`,
  `src/lib/export/pngWriter.ts:197`) and decoder (`decodePngPixels`,
  `src/lib/image/pngDecoder.ts:99`, straight alpha, no colour conversion, gated by
  `canDecodePngWithoutColorConversion`, `pngDecoder.ts:134`).
- The editor reaches the local worker only in the agentic artifact: the transport throws unless
  `__AGENTIC_PROVIDERS__` (`src/lib/automation/generalImage/client.ts:59-62`), pairing is a
  memory-only `http://127.0.0.1:48732/#<64 hex>` address (`client.ts:34-41`), and the SAM dialog
  already follows that pattern with a `type="password"` pairing field
  (`src/ui/canvas/segmentation-lazy/SamSelectionHost.tsx:161`, client
  `src/ui/canvas/segmentation-lazy/samSelectionClient.ts:1-40`).

So an already-cut-out PNG (non-opaque alpha) can go through the **entire** MKT1 render-and-check
path in the browser, offline, with no Python and no worker — as long as the shadow preset is
`none`. Everything else needs the worker.

## Goal

A person can run "Make Marketplace-Ready Images" from the Project Hub on a set of images:

1. **Pick** images from files, a folder (File System Access when supported), or a library project.
2. **Choose** one or more profiles (Amazon main, Shopify, eBay, Walmart with its required minimum)
   and one shadow preset.
3. **Run.** Already-cut-out PNGs run fully in-browser (deterministic, offline). Opaque photos and
   JPEGs need the local image worker; without it they are listed as skipped **with the reason**.
   With the worker paired (agentic build, Phase 2), they are cut out by the worker and then
   rendered and checked in the browser by the same code.
4. **Review** a results grid ordered errors → fail → warn → pass, each card listing its non-pass
   rules with value and limit, plus the set-consistency summary.
5. **Export** passing images (optionally including warnings) and the `marketplace-batch-report-v1`
   JSON.

Honest escape hatch: if the bundle fences, census or e2e cannot be held green with the design
below, ship the largest green subset (Phase 1 without the project picker, say) and report what you
dropped and the measurement that forced it. Do not raise a fence, a census counter or a threshold.

## Constraints

1. **One implementation of render-and-check — reached in two steps.** The browser and the CLI must
   end up calling the same `src/lib/marketplace/render.ts` function for canvas choice, layout,
   resample/composite, encode, re-decode and check. Because `scripts/marketplaceBatch/**` belongs to
   the parallel MKT1b lane this round (see § Parallel lanes), Phase 1 creates `render.ts` by moving
   the *logic* of `pipeline.ts:397-430` into it **without editing `pipeline.ts`**; the CLI keeps its
   own copy until Phase 2's glue step switches `renderProfile` to call `render.ts` and deletes the
   duplicate. Phase 2 is not optional for this constraint: if Phase 2 is blocked, say in the report
   that the duplicate still exists. The CLI's outputs for the same inputs must stay byte-identical
   after the glue step (Acceptance B2, "A3 check").
2. **The checker reads the encoded bytes** (MKT1 constraint 3). In the browser: `encodeRgba8Png` →
   `decodePngPixels` → `checkMarketplaceImage`. Never pass the in-memory composite to the checker.
3. **Offline-first.** The default and standalone artifacts make zero network requests for this
   feature. The worker client exists only under `__AGENTIC_PROVIDERS__` and is dead-code-eliminated
   elsewhere (same as `sam2Client.ts:28`).
4. **No silent widening.** An input the local path cannot treat faithfully is skipped with a
   reason, never "best-effort" processed: opaque PNG, JPEG, colour-managed PNG (iCCP/gAMA/cHRM/cICP/
   eXIf, i.e. `canDecodePngWithoutColorConversion` false), 16-bit PNG, undecodable, over the pixel
   cap. Shadow presets other than `none` are refused on the local path with a reason (the shadow is
   Python-only, `pipeline.ts:412-421`); they are not approximated in TypeScript.
5. **Main thread stays responsive.** Yield to the event loop between images and between profiles
   (`await new Promise(r => setTimeout(r, 0))`), honour Stop at every yield, and do not start a new
   image after Stop. Do not add a Web Worker build in this round (see § Follow-ups).
6. **No new editor command and no new agent reach.** The entry is a Hub button, not an
   `AUTOMATION_COMMAND_MANIFEST` member (`src/lib/automation/recipe/commandManifest.ts:82`), so no
   parity tier, no `agentCommandParityDecisions.ts` row, no Agent Run tool. Nothing in
   `src/lib/automation/**` changes.
7. **Lazy and conditional.** All new UI and every `src/lib/marketplace` import live behind one new
   on-demand root, loaded by `lazy()` **and rendered only after the click** (bundle-audit §5 rule
   on `lazy()` + unconditional render). Measured precache/boot growth from the entry button must be
   ≤ 2 kB (bundle-audit §5 rule 2); otherwise stop (see § Stop conditions).
8. **Determinism of the local path.** The same inputs and options give byte-identical exported PNGs
   and identical report content except `createdAt` and `timingsMs`.
9. **Walmart needs its minimum.** `resolveProfile('walmart', { walmartMin })` refuses without it
   (`profiles.ts:281-283,308`); the dialog requires an integer before Run is enabled and shows the
   `MarketplaceProfileError` message otherwise.

## Parallel lanes (read before touching anything)

Three other specs run in parallel worktrees from the same base this round, and the integration
owner merges them serially. Their ownership overlaps the obvious places to put this work, so this
spec is cut to stay disjoint:

- **MKT1b** (`mkt1b-marketplace-quality-fixes`) owns `src/lib/marketplace/{checker,subject,profiles,report,resample,index}.ts`,
  `src/lib/marketplace/testFixtures.ts`, the existing `src/lib/marketplace/*.test.ts`, the new
  `src/lib/marketplace/subjectQuality.ts`, and **all of `scripts/marketplaceBatch/**`** (it rewires
  `processImage` in `pipeline.ts`). It also adds new `RuleId` members (at least `bakedShadow` and
  `flatGraphic`) and may change verdicts.
- **DG2** (`dg2-browser-hard-checks`) owns the route lists and an early dispatch block in
  `scripts/generalImageWorker/service.ts`, plus files under `src/lib/automation/generalImage/`.
- **CX1** (`cx1-codex-cli-roles`) owns new `scripts/generalImageWorker/codexCli*.ts` files,
  `scripts/generalImageWorker/provider.ts` and `src/lib/automation/generalImage/{modelRouting,types}.ts`.

Consequences for this lane:

- **Phase 1 touches none of those files.** It adds only *new* files under `src/lib/marketplace/`
  (`render.ts`, `render.test.ts`), imports them by path (`@/lib/marketplace/render`), and does
  **not** edit `src/lib/marketplace/index.ts` or anything in `scripts/marketplaceBatch/`.
- **Phase 2 is sequenced after MKT1b and DG2 land on `main`.** It needs `pipeline.ts` and
  `service.ts`. Its precondition check is in § Phase 2.
- The copy map in § Design 4 is `Record<RuleId, string>`, so after MKT1b merges, the integration
  owner gets a typecheck error for each new rule id and adds its label. That is intended. Do not
  add labels for rule ids that do not exist on your base.

## Phases and file ownership

Two phases, in one worktree, **serial**: Phase 1 must be green (all of Acceptance A) before Phase 2
starts. Commit each phase separately. If Phase 1 hits a stop condition, do not start Phase 2.

### Phase 1 (required) — shared render, browser run, dialog, entry, bundle root, tests, census

Owns (create or edit):

| Path | Change |
|---|---|
| `src/lib/marketplace/render.ts` (new) + `src/lib/marketplace/render.test.ts` (new) | Shared render-and-check (§ Design 1) and an exported `flattenOverWhite`. New files only; no existing file in this directory changes |
| `src/ui/projects/marketplace-batch-lazy/**` (new directory) | run module, model, copy, dialog, project-source helper, their tests |
| `src/ui/hub/StartSection.tsx`, `src/ui/hub/startSectionCopy.ts`, `src/ui/hub/StartSection.test.ts` | one new button + lazy, conditionally rendered dialog |
| `scripts/chunk-policy.ts`, `vite.config.ts`, `scripts/sw-build.ts`, `scripts/check-bundle-budget.ts` and their four tests `scripts/chunk-policy.test.ts`, `scripts/sw-build.test.ts`, `scripts/check-bundle-budget.test.ts`, `scripts/vite.config.chunk-policy.test.ts` | reserve the `marketplace-batch-lazy` root (§ Design 6). This spec grants the lane these registration files for this one root only |
| `tests/e2e/marketplace-batch.home-library.spec.ts` (new) | the one Playwright spec |
| `scripts/ui-census.mjs`, `scripts/ui-census-coverage.mjs`, `scripts/ui-census.baseline.darwin.json` | the `hub.marketplace` surface (§ Design 8) |
| `docs/ARCHITECTURE.md` (the "Marketplace main-image batch" section, `:1131-1137`), `docs/CAPABILITY_MATRIX.md` (one new `###` entry), `AGENTS.md` Directory layout (only if `docs:check` asks for the new directory) | documentation of what shipped |

### Phase 2 (after Phase 1 is green AND after MKT1b and DG2 have landed) — CLI glue, worker route, agentic client

**Precondition.** Run `git fetch` if a remote is configured, then check that `main` contains both
lanes: `git cat-file -e main:src/lib/marketplace/subjectQuality.ts` (MKT1b) and
`git cat-file -e main:scripts/generalImageWorker/deliveryGate.ts` (DG2) must both succeed (if a lane
recorded a DEVIATION that renamed its new file, `git log --oneline main | grep -iE 'mkt1b|dg2'`
showing its merge commit also counts). If either is missing, **do not start Phase 2**: finish with Phase 1 and report "Phase 2 blocked: MKT1b/DG2
not on main". If both succeed, rebase your Phase 1 commits onto `main` (resolve only conflicts in
files you own; a conflict in any other file is a stop condition), add a label in
`marketplaceBatchCopy.ts` for each `RuleId` MKT1b added (the typecheck names them; update the
exhaustiveness test's list), re-run Acceptance A1, A2 and A4, and re-pin the § Design 7 fixture verdicts if MKT1b changed them (record the change). Line numbers
in this spec for `pipeline.ts` and `service.ts` were read on `db40beebd` and **will have moved**;
locate each spot by the quoted code, not the number.

| Path | Change |
|---|---|
| `scripts/marketplaceBatch/pipeline.ts` | **glue:** `renderProfile` calls `renderMarketplaceProfile` (§ Design 1, last paragraph) and imports `flattenOverWhite` from `@/lib/marketplace/render`; delete the local copies. Then `processImage` calls `cutoutStage` |
| `scripts/marketplaceBatch/cutoutStage.ts` (new) + test | the segmentation-plus-cutout block extracted from `processImage` (on `db40beebd`, `pipeline.ts:325-378`) |
| `src/lib/marketplace/workerProtocol.ts` (new) + test | wire constants, request/response parsers, 16-bit plane packing — shared by worker and browser |
| `scripts/generalImageWorker/marketplaceRoute.ts` (new) + `marketplaceRoute.test.ts` | the route implementation over `CutoutChild` and the SAM ports |
| `scripts/generalImageWorker/service.ts` | **only** the five wiring spots in § Design 9 |
| `scripts/general-image-worker.ts` | opt-in `--marketplace` flag, construct and close the route |
| `src/ui/projects/marketplace-batch-lazy/marketplaceWorkerClient.ts` (new) + test | agentic-only client |
| `vite.config.ts` pins for the client with `modes: ['agentic']` | like `vite.config.ts:692-694` |

### Do NOT touch

`src/ui/layout/AppShell.tsx`, `CanvasView.tsx`, any eager/boot file; `src/ui/projects/ProjectDetail.tsx`
and `ProjectDocumentSelectionToolbar.tsx` (a selection-toolbar entry is a follow-up — ProjectDetail
is 2,621 lines of reservation logic, `ProjectDetail.tsx:435-523`); `src/lib/automation/**`;
`agentCommandParityDecisions.ts`; any `.py` file; **every existing file** in `src/lib/marketplace/`
(including `index.ts`, `report.ts` and `testFixtures.ts` — MKT1b owns them; import, never edit);
in Phase 1, anything under `scripts/marketplaceBatch/` and `scripts/generalImageWorker/` (Phase 2
gets exactly the spots its table lists); the existing pin
`{ chunk: 'agent-run', … path: 'src/lib/automation/agent/agentColorDifference' }` in `vite.config.ts`
(see § Design 6, step 0); `scripts/generalImageWorker/collateralGate.ts`; `PLAN.md`, `CHANGELOG`, `.codex/README.md` (the
integration owner indexes this spec); the pre-existing `docs:check` failure on
`scripts/generalImageWorker/service.ts` (it lacks the ADR 0068 `// SECTION MAP` header — not yours
to fix). Do not run `npm run gate`. Do not make any network call to a paid API or provider.

## Suggested design

*Suggested. Deviate with justification, recorded as a dated DEVIATION blockquote in this file.*

### 1. Shared render (`src/lib/marketplace/render.ts`)

Copy `flattenOverWhite` from `pipeline.ts:88-97` verbatim and export it (Phase 2's glue deletes the
`pipeline.ts` copy). Import everything else from the barrel `@/lib/marketplace` or the individual
modules; do not edit them. Add:

```ts
export interface MarketplaceCodecPort {
  encodePng(rgba: Uint8Array, width: number, height: number): Uint8Array;
  decode(bytes: Uint8Array, format: 'png' | 'jpeg'): Promise<{ width: number; height: number; rgba: Uint8Array }>;
  /** Absent in the editor: a JPEG profile then throws MarketplaceProfileError('JPEG export is not available here.'). */
  encodeJpeg?(rgba: Uint8Array, width: number, height: number, quality: number): Uint8Array;
}
export interface MarketplaceShadowPort {
  (request: { width: number; height: number; rgba: Uint8Array; alpha: Float32Array; args: ContactShadowArgs }):
    Promise<{ rgba: Uint8Array; darkening: Float32Array }>;
}
export interface RenderProfileInput {
  readonly profile: MarketplaceProfile; readonly preset: ShadowPreset; readonly presetHash: string; readonly layoutMode: LayoutMode;
  readonly sourceSize: Size; readonly sourceRgba: Uint8Array;      // flattened for alpha inputs, as pipeline.ts:326 does
  readonly foreground: Uint8Array;                                 // RGBA, A = 255
  readonly alpha: Float32Array; readonly bbox: Rect;               // bbox = alphaExtent(alpha, size)
  readonly subject: SourceSubjectEvidence;                         // enlargement filled in here from transform.scale
}
export interface RenderedProfile {
  readonly bytes: Uint8Array; readonly format: 'png' | 'jpeg';
  readonly checked: { width: number; height: number; rgba: Uint8Array };   // the RE-DECODED export
  readonly compositeAlpha: Float32Array; readonly resampledSource: Uint8Array; readonly footprint: Uint8Array | null;
  readonly canvasChoice: NonNullable<MarketplaceReportOutput['canvasChoice']>;
  readonly metrics: MarketplaceImageMetrics; readonly verdict: ProfileVerdict;
  /** The JSON-able layout policy pipeline.ts:448-449 hashes; callers hash it (CLI: node sha256, browser: WebCrypto). */
  readonly layoutPolicy: Readonly<Record<string, unknown>>;
  readonly timingsMs: Readonly<Record<string, number>>;            // layout, shadow, export, check (keys as pipeline.ts:398-430)
}
export async function renderMarketplaceProfile(input: RenderProfileInput, codec: MarketplaceCodecPort,
  shadow?: MarketplaceShadowPort): Promise<RenderedProfile>;
```

`Size` and `Rect` are `src/lib/marketplace/types.ts:15,21`; `MarketplaceProfileError` is
`profiles.ts:293`; `shadowFootprintFromDarkening` is `checker.ts:220`.

Body = the logic of `pipeline.ts:397-430` (copied in Phase 1, the CLI's copy removed in Phase 2): `chooseExportCanvas` → `planLayout` → `resampleComposite` →
`resampleSourceOpaque` → `resolveShadowArgs` (throw a clear `Error('shadow preset <id> needs the
local image worker')` when args are non-null and `shadow` is undefined) → encode → `codec.decode` of
those exact bytes → `checkMarketplaceImage({ … subject: { ...input.subject, enlargement:
transform.scale } })`. Keep the shadow footprint derivation `shadowFootprintFromDarkening`
(`pipeline.ts:419`). Use `performance.now()` for timings (exists in Node and browsers).

Codec return shapes differ and must be adapted, not assumed: `decodePngPixels` returns
`Rgba8Pixels` = `{ width, height, data }` (`pngWriter.ts:182`, `pngDecoder.ts:99`), while the port
returns `{ width, height, rgba }`; the CLI's `redecode` already returns `{ width, height, rgba }`
and `encodeOutput` returns `{ format, bytes, encoder }` (`exportImage.ts:23-37`).

**Phase 2 glue only** (not in Phase 1): `pipeline.ts:renderProfile` becomes: call
`renderMarketplaceProfile` with a codec port wrapping
`encodeOutput`/`redecode` (`scripts/marketplaceBatch/exportImage.ts:23-37`) and a shadow port wrapping
the child request at `pipeline.ts:415-419`; keep the file write (it happens between encode and
check today; doing it after `renderMarketplaceProfile` returns changes only timings), `relativePath`, thumbnail, heat
insets and `sha256Hex(JSON.stringify(layoutPolicy))` in the CLI. Key order of `layoutPolicy` must
stay `{ mode, fill, canvasPolicy }` with `canvasPolicy` keys in the order of `pipeline.ts:448` so
the layout hash is unchanged. The glue copies `rendered.timingsMs` into the CLI's shared `timings`
map under `profile.id + '.' + key`, exactly the keys `step()` writes today (`pipeline.ts:398`).

### 2. Browser run (`src/ui/projects/marketplace-batch-lazy/marketplaceRun.ts`, no React)

```ts
export type MarketplaceInputOrigin = 'file' | 'folder' | 'project';
export interface MarketplaceInputItem { readonly id: string; readonly name: string; readonly path: string; readonly origin: MarketplaceInputOrigin;
  /** Raw file bytes, or already-decoded straight-alpha pixels for a library snapshot. */
  load(signal: AbortSignal): Promise<{ kind: 'bytes'; bytes: Uint8Array } | { kind: 'pixels'; width: number; height: number; rgba: Uint8Array }>; }
export type MarketplaceSkipReason = 'opaque' | 'jpeg' | 'colour-managed' | 'high-bit-depth' | 'undecodable' | 'too-large' | 'unavailable';
export type MarketplaceInputRoute = { route: 'local' } | { route: 'worker' } | { route: 'skip'; reason: MarketplaceSkipReason };
export function classifyMarketplaceInput(loaded, workerReady: boolean): Promise<MarketplaceInputRoute>;
export interface MarketplaceRunOptions { profileIds: readonly string[]; walmartMin: number | null; shadow: ShadowPresetId; }
export interface MarketplaceRunResult { report: MarketplaceBatchReportV1; files: ReadonlyMap<string, Blob>; /* key = MarketplaceReportOutput.path */
  skipped: readonly { item: MarketplaceInputItem; reason: MarketplaceSkipReason }[]; stopped: boolean; }
export function runMarketplaceBatchInBrowser(items, options, ports: { worker?: MarketplaceCutoutPort }, control: {
  signal: AbortSignal; progress(done: number, total: number, current: string | null): void }): Promise<MarketplaceRunResult>;
```

- **Classification**, in this order: JPEG signature (`FF D8 FF`) → `jpeg`; not a PNG signature →
  `undecodable`; IHDR bit depth (byte 24, as `scripts/marketplaceBatch/decode.ts:49-53` reads it)
  is 16 → `high-bit-depth` (check this **before** the next step, because
  `canDecodePngWithoutColorConversion` also returns false for 16-bit, `pngDecoder.ts:27-33,140`);
  `canDecodePngWithoutColorConversion(bytes)` false → `colour-managed`; decode with `decodePngPixels`; any alpha byte < 255 → `local`; all opaque →
  `opaque`. A `pixels` load (library snapshot) is classified on its alpha the same way. Cap at
  `MAX_LOCAL_PIXELS = 40_000_000` (`too-large`). When `workerReady`, `opaque` and `jpeg` route to
  `worker` instead of `skip` (Phase 2). Copy for each reason is in § Design 4.
- **Local path per image** (mirror `pipeline.ts:310-378` exactly where it applies):
  `alpha[i] = rgba[i*4+3] / 255` (Float32Array); `foreground` = source RGB with A = 255;
  `sourceRgba = flattenOverWhite(rgba)`; `bbox = alphaExtent(alpha, size)` (null → image error
  `'empty-matte: the cutout found no product pixels (alpha >= 0.5)'`, the CLI's string,
  `pipeline.ts:371`); `subject = { ...measureSourceSubject(alpha, size, 1, { status: 'ok', reason: null },
  sourceRgba), borderContact: null }`; then `renderMarketplaceProfile` per profile with the codec
  port `{ encodePng: (d,w,h) => encodeRgba8Png({ width: w, height: h, data: d }), decode: async
  bytes => { const p = await decodePngPixels(bytes); return { width: p.width, height: p.height,
  rgba: p.data }; } }` (note `data` → `rgba`; a `'jpeg'` format argument throws) and **no** shadow
  port. A `pixels` load (library snapshot) arrives as `{ width, height, data }` from
  `loadProjectDocumentSnapshotResource`; `projectSource.ts` maps it to `{ kind: 'pixels', width,
  height, rgba: data }`.
  Note: the CLI also sends alpha inputs through the Python matte/defringe stage (`pipeline.ts:325-336`);
  the local path does not. Record this in the report: `segmentation = { route: 'alpha-input', status:
  'ok', reason: null }` and `toolRevisions.cutout = 'browser-alpha-as-matte-v1'`.
- **Report.** Build `MarketplaceBatchReportV1` (`src/lib/marketplace/report.ts:70-114`):
  `run = { profiles, shadowPreset, format: 'png', walmartMin, layoutMode: 'centre', sam: 'none',
  concurrency: 1, limit: null }`; `preset = { canonicalJson: canonicalPresetJson(preset), sha256:
  await canonicalPresetHash(preset) }`; `toolRevisions = { app: 'marketplace-editor-v1', decoder:
  'decodePngPixels', pngEncoder: 'encodeRgba8Png', cutout: … }`; `source = { path: item.path,
  sha256: <hex of crypto.subtle.digest('SHA-256', bytes or rgba)>, width, height, orientation: 1 }`;
  output `path = images/<profileId>/<stem>.png` with stems de-collided like `uniqueStems`
  (`pipeline.ts:137-147`); `set[profileId] = summarizeSet(items, { exact255Threshold:
  profile.background.exact255Min })` exactly as `pipeline.ts:251-255`; `summary =
  summarizeReportImages(images)`. Run `validateMarketplaceReport` (`report.ts:163`) before returning;
  a failure is a thrown error, never a half-valid report. Skipped items are **not** in
  `report.images` (the schema has no skip state); they are returned in `skipped` and listed in the UI.
  Decision (verified on `db40beebd`: `validateMarketplaceReport`, `report.ts:163-216`, checks named
  keys only and ignores unknown top-level keys): the downloaded `marketplace-report.json` is the
  validated report plus one extra top-level key `skipped: [{ path, reason }]` (reason = the
  `MarketplaceSkipReason`), added **after** validation. A unit test asserts the downloaded object
  still passes `validateMarketplaceReport`. No sibling file.
- **Stop.** On abort, finish nothing further, return `stopped: true` and a valid report of the
  images that completed.
- **Error isolation.** One image's failure becomes `image.error` (as `pipeline.ts:318-321`) and the
  run continues.

`MarketplaceCutoutPort` (declared here, implemented in Phase 2):

```ts
export interface MarketplaceCutoutPort {
  status(signal: AbortSignal): Promise<{ ready: boolean; sam: 'none' | 'sam2' | 'sam31'; revision: string }>;
  cutout(input: { stem: string; bytes: Uint8Array }, signal: AbortSignal): Promise<{ width: number; height: number;
    sourceRgba: Uint8Array; alpha: Float32Array; foreground: Uint8Array; segmentation: NonNullable<MarketplaceReportImage['segmentation']>; revisions: Record<string, string> }>;
  shadow: MarketplaceShadowPort;
}
```

In Phase 1 the worker branch exists but is exercised only by a fake port in unit tests.

### 3. Model (`marketplaceBatchModel.ts`, pure)

- `orderMarketplaceResults(cards)`: rank `error 0, fail 1, warn 2, pass 3`, then name — the CLI's
  contact-sheet order (`scripts/marketplaceBatch/contactSheet.ts:29-35`). A card is one image ×
  profile; an errored image is one card.
- `ruleReasons(verdict)`: the non-pass `RuleResult`s (`src/lib/marketplace/checker.ts:103-118`),
  drift first when `driftOverride`, each as `{ rule, verdict, label, value, limit }` with the label
  from the copy map; `value` formatted with `Number(v.toPrecision(4))` like `pipeline.ts:123-127`.
- `exportPlan(result, includeWarnings)`: outputs with `verdict.overall === 'pass'` (plus `warn`
  when chosen) → `{ blob, fileName: '<stem>-<profileId>.png' }`, names de-collided with
  `planUniqueExportNames` (`src/lib/library/batchExport.ts:82`) if its signature fits, else a local
  helper with the same `_2` rule.

### 4. Copy (`marketplaceBatchCopy.ts`)

All user-visible strings live here (UI contract rules 14–16: use `×` not `x`, `→` not `->`, and
`countNoun` from `@/lib/shell/copyFormat` for counted nouns). Include:

- Title "Make Marketplace-Ready Images"; Start button label the same (Title Case — the Start
  section test pins Title Case labels, `src/ui/hub/StartSection.test.ts:111-120`).
- One label per `RuleId` (`checker.ts:96-98`, 19 ids): background "Pure white background", fill
  "Product fill", size "Image size", aspect "Aspect ratio", centre "Centred", halo "Edge halo",
  fringe "Edge colour fringe", holes "Filled holes", components "Extra objects", shadow "Shadow",
  drift "Product unchanged", subjectArea "Product size", subjectVisible "Product visible",
  sourceFrame "Cut off at frame edge", enlargement "Enlargement", segmentation "Cutout confidence",
  specks "Specks", subjectContrast "Product/background contrast", backdropLeak "Backdrop showing
  through". Type it `Readonly<Record<RuleId, string>>` (no fallback, no `Partial`) so a new rule
  id from MKT1b is a compile error at merge, and a test asserts the keys equal the 19 ids above.
- Skip reasons: `opaque` "No transparent background. Cutting out a photo needs the local image
  worker."; `jpeg` "JPEG photos have no transparency. Cutting out needs the local image worker.";
  `colour-managed` "This PNG declares a colour profile; only untagged sRGB PNGs are processed
  exactly."; `high-bit-depth` "16-bit PNGs are not supported."; `undecodable`, `too-large`,
  `unavailable` (library source missing or permission refused).
- Worker notice when not agentic: "Photos with a background need the local image worker, which is
  available in the agentic build. Already cut-out PNGs run here, offline."
- Shadow refusal: "Shadows are drawn by the local image worker. Without it, choose No shadow."
- `notChecked` line: "Not checked by machine: text, props, packaging claims." (the report's
  `NOT_CHECKED`, `checker.ts:94`; the UI must say this, never imply a full pass).

### 5. Dialog (`MarketplaceBatchDialog.tsx`)

Use the `Dialog` primitive (`src/ui/primitives/Dialog.tsx:51`) with `surfaceWidthClass` like
`ProjectDetail.tsx:1765-1766`; the dialog must work at 375 px (no horizontal overflow, 44 px touch
targets under `[@media(pointer:coarse)]` like `ProjectDocumentSelectionToolbar.tsx:8`). Sections,
top to bottom (one scrolling body; no wizard state machine is required):

1. **Images.** "Add files…" (hidden `<input type="file" multiple accept="image/png,image/jpeg">`,
   works in every browser); "Add folder…" only when `supportsDirectoryPicker()`
   (`src/lib/platform/fsAccess.ts:81`) → `pickDirectory()` (`:170`) → `listOpenableFilesInDirectory(dir,
   name => /\.(png|jpe?g)$/i.test(name))` (`:196`), stating the scan bound from
   `DIRECTORY_SCAN_MAX_DEPTH`/`DIRECTORY_SCAN_MAX_FILES` (`fsAccess.ts:40-43`); "Add from project"
   — a select over `useLibraryStore.getState().projects` that adds that project's documents through
   `projectSource.ts` (below). The list shows name, size once known, and the route badge
   ("Runs here" / "Needs local worker" / "Skipped: <reason>") with a Remove button. Classification
   runs when an item is added (decode once; keep it cheap — a header read plus one decode).
2. **Profiles.** Checkboxes for `amazon-main` (default on), `shopify`, `ebay`, `walmart`; Walmart
   reveals a required "Minimum longest side (px)" integer input. Show each profile's
   `sourceStatus` honestly ("Rules from a third-party guide, not verified against the marketplace"
   when `'third-party-guide-unverified'`).
3. **Shadow.** Radio over `SHADOW_PRESETS` ids (`src/lib/marketplace/shadowPresets.ts:31-36`);
   `none` default; the others disabled with the shadow-refusal copy unless a worker is ready. Use a
   visible reason, not a tooltip on a disabled control (UI contract rule 12).
4. **Local worker** (render only when `__AGENTIC_PROVIDERS__`; otherwise the one-line worker
   notice). Pairing field `type="password" autoComplete="off" spellCheck={false}` and a "Check
   worker" button — memory-only, never persisted, same as `Sam2SelectionHost.tsx:161`. **Phase 1
   renders only the one-line worker notice in every build** (no pairing field, no disabled
   placeholder); Phase 2 adds the pairing section under `__AGENTIC_PROVIDERS__`. This keeps Phase 1
   shippable on its own if Phase 2 is blocked.
5. **Run.** Primary "Run on N images" (`countNoun`), disabled with a visible reason when N = 0, no
   profile, or Walmart min missing. While running: progress `role="status"` ("3 of 12 — <name>"),
   a Stop button, and `data-marketplace-run-state="idle|running|done|stopped"` on the dialog body
   (the e2e waits on it).
6. **Results.** Summary line from `report.summary` ("12 checked: 7 pass, 3 warn, 2 fail"), the
   per-profile set summary (outlier count, preset/layout identical yes/no from
   `MarketplaceSetSummary`), then `role="list"` of cards in `orderMarketplaceResults` order. Each
   card: thumbnail `<img>` from an object URL of the exported PNG (revoke on close/unmount), name,
   profile, verdict as **text** ("Fail"/"Warn"/"Pass"/"Error") plus colour, and the `ruleReasons`
   list as "<label>: <value> — <limit>", where `limit` is the checker's own string verbatim (for
   enlargement it reads "layout scale <= 2 (warn above), <= 4 (fail above); subject 12 px in the
   source", `checker.ts:663-664`; show it as data, unmodified — it is the same string the report
   carries). Then the skipped
   list with reasons. Then the `notChecked` line.
7. **Export.** "Download N passing images" with an "Include warnings" checkbox, and "Download
   report (JSON)". Use `downloadBlob` (`src/lib/export/encode.ts:230`); one download per file, as
   the project batch export does (`src/lib/library/batchExport.ts:1-13`). Report file name
   `marketplace-report.json`.

Keep the component thin: state in one `useReducer` or a small hook in the same directory; all
logic in `marketplaceRun.ts` and `marketplaceBatchModel.ts` so it is unit-testable in Node.

### 5b. Project source (`projectSource.ts`)

`projectDocumentItems(project): MarketplaceInputItem[]` mapping `LibraryDocumentRef`
(`src/lib/library/types.ts:24-49,146-160`):

- `snapshot` → `load` = `loadProjectDocumentSnapshotResource(ref.source.tileDocumentId,
  PROJECT_SNAPSHOT_COMPOSITE_RESOURCE_ID)` (`src/lib/library/projectDocuments.ts:58,649-656`; it
  resolves `PixelBuffer | null` — `null` when IndexedDB is unavailable or the resource is missing →
  reject so the item is skipped `unavailable`) → `{ kind: 'pixels', width, height, rgba: data }`. This avoids `projectDocumentToFile`, which re-encodes through a canvas
  (`projectDocuments.ts:881-897`) and would quantise semi-transparent RGB. **Verify** the composite
  buffer is straight (not premultiplied) alpha by reading `assembleSnapshotPixelBuffer` and the
  snapshot writer; if premultiplied, un-premultiply exactly and record a DEVIATION.
- `handle` → `ensureReadPermission` (`fsAccess.ts:247`) then `handle.getFile()` → bytes, mirroring
  `ProjectDetail.tsx:827-836` (copy the eight lines; do not import ProjectDetail).
- `placeholder` → item whose `load` rejects → `unavailable`.

### 6. Entry and bundle root

- `StartSection.tsx`: add **one** button after the quick row (`StartSection.tsx:160-192`), *outside*
  that `min-[420px]:grid-cols-3` grid so the first six buttons and the 3-column test
  (`StartSection.test.ts:99-120`) are unchanged. Local `useState` opens it; render
  `<Suspense fallback={null}>{open ? <MarketplaceBatchDialog onClose=… /> : null}</Suspense>` with
  `const MarketplaceBatchDialog = lazy(() => import('@/ui/projects/marketplace-batch-lazy/MarketplaceBatchDialog')
  .then(m => ({ default: m.MarketplaceBatchDialog })))`, the pattern at
  `src/ui/hub/ProjectsSection.tsx:125-127`. No new props on `StartSection` (that would reach
  `ProjectHub.tsx:101` and AppShell). `StartSection.test.ts` is a `.ts` file that renders with
  `createElement` (no JSX); keep it that way and mock the dialog module with `vi.mock(...)`.
- **Step 0 — probe the chunk graph before building the UI.** `src/lib/marketplace/checker.ts:15`
  and `subject.ts:15` statically import `@/lib/automation/agent/agentColorDifference`, and
  `vite.config.ts:855` pins that module to the **`agent-run`** chunk (the Agent Run workspace's
  chunk in `agent-lazy/`, about 2.1 MB raw in the last local `dist/`). If Rollup keeps that pin,
  the new root will statically import the whole `agent-run` chunk, so the Hub click downloads and
  evaluates the Agent Run workspace. Prove what happens first: reserve the root (the registration
  steps below), add a stub `MarketplaceBatchDialog.tsx` that only calls one function imported
  from `@/lib/marketplace/render`, wire the Start button, `npm run build`, then run
  `grep -o 'import[^;]*agent-lazy/[^"]*' dist/marketplace-batch-lazy/*.js` and
  `grep -o '"[.][.]/agent-[a-z-]*lazy/[^"]*"' dist/marketplace-batch-lazy/*.js`. If either prints a
  path, record a DEVIATION with the paths and their gzip sizes (`gzip -c <file> | wc -c`), finish
  Phase 1 anyway, mark it **"not landable until ruled: the Hub click fetches agent-run"** at the top
  of your report, and do **not** start Phase 2. Do not re-pin `agentColorDifference` yourself: it is
  shared with the Agent family, `CanvasView.tsx:6120` and the design evaluators, and moving it is
  the orchestrator's call. (Note: `editor-coach-lazy` already imports `agent-run` this way in the
  old local `dist/`, so it may be accepted by ruling — but it is not yours to accept.)
- Reserve the on-demand root **`marketplace-batch-lazy`** (chunk name `marketplace-batch`),
  charged to the non-Agent aggregate (bundle-audit §5 rule 3: "reached from the editor's own…"
  — here the Hub, after a click). Follow the most recent precedent exactly: commit `2aa0e91b9`
  ("price Cull preview workflow and first-use routing") touched `scripts/check-bundle-budget.ts`,
  `scripts/chunk-policy.ts`, `scripts/sw-build.ts`, `vite.config.ts`; run
  `git show 2aa0e91b9 -- scripts vite.config.ts` and mirror every `cull-preview` occurrence. On
  `db40beebd` they are: `chunk-policy.ts:342` (names list) and `:833-835` (mapper);
  `vite.config.ts:46` (mapper import), `:262` (emitted-root map), `:549` (prefix pin),
  `:1049-1050` (chunk-file-name chain); `sw-build.ts:126` (precache filter call), `:435`
  (`optionalRoots` type), `:478` (path mapping), `:547-550` (`isOnDemand…AssetPath`);
  `check-bundle-budget.ts:358,573,679,795`. `grep -n "cull-preview\|cullPreview\|CULL_PREVIEW"`
  over those four files finds them all. That commit did not touch tests; the four registration
  tests pin exact lists (`scripts/chunk-policy.test.ts:630`, `scripts/check-bundle-budget.test.ts:755,840,1187-1188`,
  `scripts/vite.config.chunk-policy.test.ts:100,890`, and `scripts/sw-build.test.ts`), so add
  `marketplace-batch` / `marketplace-batch-lazy` at the same list positions (bundle-audit §5 rule 6).
- **Budget.** The new root is charged to the non-Agent on-demand aggregate
  (`NON_AGENT_ON_DEMAND_JS_GZIP_BUDGET_BYTES`, `check-bundle-budget.ts:195`). Expect it to add tens
  of kB there (the pure core alone is about 117 kB of source); that is accepted by this spec **if
  the fence stays green** — quote the delta. The 2 kB limit applies to install-precache and boot,
  which must be essentially unchanged because only the Start button and a `lazy()` call are eager.
- **Pin the whole graph** (rule 5): prefix pin `src/ui/projects/marketplace-batch-lazy/` and prefix
  pin `src/lib/marketplace/` (the CLI imports it too, but no precached chunk does). Do not pin
  modules a precached chunk already imports statically (`pngWriter.ts`, `pngDecoder.ts`,
  `fsAccess.ts`, `encode.ts`, `libraryStore`, `projectDocuments.ts`); the static-import boundary
  check (`evaluatePrecacheStaticImportBoundary`, rule 4) and the build decide.
- Measure before/after with `npm run build && npx vite-node scripts/check-bundle-budget.ts` and
  quote the gate line verbatim in the report (bundle-audit §6).

### 7. Tests (focused; Node vitest unless noted)

- `src/lib/marketplace/render.test.ts`: (a) a soft-edged disk on transparent (build it inline, or
  import — never edit — `src/lib/marketplace/testFixtures.ts` helpers where they fit) rendered for `amazon-main` with
  shadow `none`: every `compositeAlpha === 1` pixel of `checked.rgba` equals `resampledSource`
  byte-for-byte; every `alpha === 0` pixel is 255,255,255; (b) the checker sees the decoded bytes —
  a codec port whose `decode` flips one background byte must lower `metrics.bgExact255Fraction`;
  (c) a non-`none` preset without a shadow port throws the "needs the local image worker" error;
  (d) a JPEG profile without `encodeJpeg` throws `MarketplaceProfileError`; (e) determinism: two
  runs → identical `bytes`.
- `scripts/marketplaceBatch/batch.test.ts` and `units.test.ts`, `segmentation.test.ts`: not touched
  in Phase 1; after the Phase 2 glue they must stay green (they spawn the Python child: see the A3
  check in B2 for what to do if host Python is missing).
- Phase 1 parity guard (until the glue lands): `render.test.ts` (f) renders one alpha fixture for
  `amazon-main` through `renderMarketplaceProfile` and, in the same test, through the explicit
  sequence `chooseExportCanvas → planLayout → resampleComposite → resampleSourceOpaque →
  encodeRgba8Png → decodePngPixels → checkMarketplaceImage` with the arguments `pipeline.ts:404-425`
  passes, and asserts identical bytes and `verdict`. Name the test after `pipeline.ts:renderProfile`
  so the glue author deletes it when the CLI calls `render.ts`.
- `marketplace-batch-lazy/marketplaceRun.test.ts`: classification of six inputs (alpha PNG → local;
  opaque PNG → skip `opaque`; JPEG bytes → skip `jpeg`; PNG with an `iCCP` chunk → `colour-managed`;
  16-bit PNG → `high-bit-depth`; garbage → `undecodable`), and with `workerReady` the opaque and JPEG
  ones route to `worker`; a two-image local run produces a report that passes
  `validateMarketplaceReport`, `summary.checked === images × profiles`, deterministic bytes; Stop
  after the first image yields `stopped: true` and one image; a non-`none` shadow with no worker
  port refuses before any work; a fake `MarketplaceCutoutPort` drives the worker branch for an
  opaque item and its `segmentation.route` is reported. **Pin the verdicts of the two e2e
  fixtures** (§ Design 8) here: build them with the same geometry constants and assert the exact
  `verdict.overall` and failing rule ids for `amazon-main`.
- `marketplaceBatchModel.test.ts`: order (error, fail, warn, pass, then name), reasons (drift first
  on override; only non-pass rules), export plan with and without warnings, name de-collision,
  copy map exhaustive over `RuleId`.
- `MarketplaceBatchDialog.test.tsx` (jsdom, `@testing-library/react`, like
  `src/ui/hub/StartSection.test.ts`): non-agentic shows the worker notice and no pairing field; Run
  disabled with a visible reason for 0 images and for Walmart without a minimum; after a run with a
  stubbed run function, the list's DOM order is fail before pass and each card shows its reasons;
  skipped items show their reason text.
- `StartSection.test.ts`: the new button exists after the first six, has a Title Case label, and
  clicking it mounts the (mocked) lazy dialog; the existing assertions stay untouched.

### 8. E2E and census

**Playwright** `tests/e2e/marketplace-batch.home-library.spec.ts` — the `home-library.spec.ts`
ending routes it to `chromium-desktop` on the plain dev server (e2e-discipline §1b row 2).
Boot like `bootFreshHub` (`tests/e2e/projects-browser.home-library.spec.ts:36-47`), use
`collectBrowserErrors` and assert none at the end. Fixtures are built in Node with `pngjs`
(devDependency, `package.json:152`) as Buffers and passed with `locator.setInputFiles([{ name,
mimeType, buffer }])` to the dialog's file input:

- `cutout-disk.png` — 1200 × 1200, transparent, centred opaque disk radius 450, base RGB
  (200, 40, 40) with a smooth radial shading (multiply RGB by `1 - 0.35·(r/450)²`, so it reads as a
  lit object rather than a one-ink graphic — MKT1b adds a `flatGraphic` rule), one-pixel linear
  alpha ramp at the edge. Its 900 px extent at `amazon-main`'s 2000 px canvas gives a layout scale
  of about 1.94, under `enlargementWarn` 2 (`profiles.ts:188`). Unit test pins its `amazon-main`
  verdict; the e2e asserts that same literal. **The disk's verdict must be `pass` or `warn`:** if
  it is `fail`, both cards fail, the name tie-break puts `cutout-disk` before `tiny-dot`, and the
  ordering assertion and the one-download assertion break. If it fails, change the fixture
  (radius, shading, edge ramp — never the checker) until it does not, and record the final
  geometry in a DEVIATION.
- `tiny-dot.png` — 400 × 400 transparent with a 12 × 12 opaque dark grey square at the centre.
  Its 12 px extent forces a scale of roughly 70 on the 1000 px minimum canvas, far over
  `enlargementFail` 4, so `enlargement` fails; the unit test pins the exact failing rule ids.
- `opaque.png` — 300 × 300 fully opaque grey: skipped with the `opaque` reason.

Flow: Hub → Start → click "Make Marketplace-Ready Images" (real click) → add the three files →
assert badges ("Runs here" ×2, skipped ×1) → keep `amazon-main`, shadow `none` → Run → wait with
`expect(locator).toHaveAttribute('data-marketplace-run-state', 'done')` (no sleeps, e2e-discipline
§2) → assert the first card is `tiny-dot.png` with text "Fail" and the "Enlargement" reason, the
disk card comes after it, the skipped list names `opaque.png` with the worker reason, the notice
line about the worker is visible, and the `notChecked` line is visible → `page.waitForEvent('download')`
for "Download report (JSON)" and parse it: `schema === 'marketplace-batch-report-v1'`,
`summary.checked === 2`, and the disk's output path ends `cutout-disk.png` → download passing images
(tick "Include warnings" if the pinned disk verdict is `warn`) and assert exactly one download named
`cutout-disk-amazon-main.png` whose first 8 bytes are the PNG signature. Assert no request left
the origin (`page.on('request')` collecting non-same-origin URLs → expect empty). Keep the file well
under the 7-minute shard limit (§1a).

Prove collection: `npx playwright test --config=playwright.config.ts --list | grep marketplace-batch`
(paths print relative to `tests/e2e`). Run it alone:
`E2E_PORT_BASE=5300 npx playwright test tests/e2e/marketplace-batch.home-library.spec.ts --project=chromium-desktop`.
Never while another browser run or gate is in flight (§1c).

**Census.** The tour already visits `hub.Start` at all five contexts (`scripts/ui-census.mjs:711-721`).
Add a `hub.marketplace` surface: after the hub sections loop, in the Start section, click the new
button, wait for the dialog, `probe('hub-marketplace')`, close it (close button, then Escape) and
assert it is gone before the tour continues to the sample. Store the probe as `R.hub.marketplace`
(the tour object at `scripts/ui-census.mjs:708-717`). Three hard-coded name lists must learn the new
key, or the surface is silently dropped: add `'marketplace'` to the hub list in `surfacesOf`
(`scripts/ui-census.mjs:987`), to the hub list in `attemptedSurfaces`
(`scripts/ui-census-coverage.mjs:31`), and add `'hub.marketplace'` to every context's array in
`REQUIRED_CENSUS_SURFACES` (`scripts/ui-census-coverage.mjs:2-8`). The census starts its own Vite
**dev** server (`scripts/ui-census.mjs:1209-1212`), so it does not exercise the built chunk graph. Then `npm run ui:census:update` once on a quiet
machine and inspect `git diff scripts/ui-census.baseline.darwin.json`: the **only** allowed change
is the added `hub.marketplace` entries (and a printed Improvement elsewhere, if any). If any
existing counter rose, restore the baseline from git, fix the layout, and re-run — never keep a
raised number (ui-census.md "Lowering the baseline honestly"). Finally `npm run ui:census` must
print PASS.

### 9. Phase 2 — worker route (agentic only, opt-in)

**Glue first** (§ Design 1, last paragraphs): switch `renderProfile` to `renderMarketplaceProfile`,
delete `pipeline.ts`'s `flattenOverWhite` copy, delete the Phase 1 parity test (f), run the A3
check (B2), commit. Only then extract.

**Extract** `scripts/marketplaceBatch/cutoutStage.ts` from `processImage` (on `db40beebd`
`pipeline.ts:325-378`; MKT1b has edited this block, so take its post-MKT1b form, including any
evidence it added beside `measureSourceSubject`):
`cutoutDecodedSource({ source: DecodedSource, digest, stem, sam, textPrompt, extraPrompts, ports,
samLock, cacheDir, maskDir, child, timings })` → `{ segmentation: BatchSegmentation, rgba (flattened
when alpha input), alpha: Float32Array, foreground: Uint8Array /* RGBA, A=255 */, bbox, subject }`.
`processImage` calls it; the CLI's outputs stay byte-identical (A3 again).

**Protocol** `src/lib/marketplace/workerProtocol.ts` (pure; imported by the worker and the browser
client): `MARKETPLACE_WORKER_VERSION = 'marketplace-worker-v1'`;
`MARKETPLACE_WORKER_MAX_SOURCE_PIXELS = 12_000_000`; `packPlane16(plane: Float32Array, w, h):
Uint8Array` (RGBA8 PNG bytes via `encodeRgba8Png`, R = hi byte, G = lo byte of
`round(clamp01(v) × 65535)`, B = 0, A = 255) and `unpackPlane16` (so 0 and 1 survive exactly; 1/65535
quantisation elsewhere — record in the report that worker-route mattes differ from the CLI's float32
by at most that); strict parsers in the style of `parseSam2Response` (exact keys, length caps,
base64 checks) for:

- `GET /v1/marketplace/status` → `{ version, ready, sam: 'none'|'sam2'|'sam31', revision }`
- `POST /v1/marketplace/cutout` `{ version, stem (1–120 chars), fileBase64 }` →
  `{ version, ok: true, width, height, orientation, sourcePngBase64, alphaPngBase64 (packed),
  foregroundPngBase64, segmentation: { route, status, reason }, revisions }` or
  `{ version, ok: false, code: 'too-large'|'undecodable'|'cutout-failed', reason }`
- `POST /v1/marketplace/shadow` `{ version, width, height, rgbaPngBase64, alphaPngBase64 (packed),
  args: ContactShadowArgs }` → `{ version, ok: true, rgbaPngBase64, darkeningPngBase64 (packed) }`.
  Validate `args` against the keys of `ContactShadowArgs` (`shadowPresets.ts:50-57`). Canvas cap
  4096 × 4096.

Every request and response must fit `GENERAL_IMAGE_MAX_WIRE_BYTES` (48 MiB,
`src/lib/automation/generalImage/protocol.ts:43`); the route answers 413 `{ code: 'too-large' }`
rather than build a larger body.

**Route** `scripts/generalImageWorker/marketplaceRoute.ts`: owns one lazily spawned `CutoutChild`
(`scripts/marketplaceBatch/pythonChild.ts:30-40`; `hello` on first use as `pipeline.ts:230-232`),
`sam` mode from which runners exist, a mask cache dir
`~/Library/Application Support/GIMPshop Web/marketplace-mask-cache` (mirrors the journal paths in
`scripts/general-image-worker.ts`), a serial lock for SAM like `serialLock` (`pipeline.ts:192-199`),
and `close()`. `cutout` decodes with `decodeSource` (`scripts/marketplaceBatch/decode.ts`), refuses
over the pixel cap, runs `cutoutDecodedSource` with `maskDir: null`, and returns the packed planes.
`shadow` forwards to the child's `{ op: 'shadow' }` (`pipeline.ts:415`).

**Service wiring** (`scripts/generalImageWorker/service.ts`), five spots, nothing else. DG2 has
already added its delivery-gate paths to the same route lists and an early dispatch block; add
yours beside them and leave DG2's untouched. Line numbers below are from `db40beebd`:
1. `GeneralImageWorkerServiceOptions` (`:101-104`): add `readonly marketplace?: MarketplaceWorkerRoute`.
2. Control GET list (`:514`): add `'/v1/marketplace/status'`; answer it in the status branch
   (`:527-547`) with `options.marketplace?.status()` or `{ version, ready: false, sam: 'none',
   revision: '' }`, independent of the backend status.
3. Operation POST list (`:515`): add `'/v1/marketplace/cutout'` and `'/v1/marketplace/shadow'`.
4. The taskId gate (`:862`, `if (path !== '/v1/sam/segment')`): exempt the two marketplace paths the
   same way.
5. Dispatch next to `/v1/sam/segment` (`:1376-1382`): parse with the protocol parser; 400
   `invalid-request` on parse failure or when `options.marketplace` is absent; else call and
   `send(response, 200, result, origin)` if `beforeDeadline()`.

`scripts/general-image-worker.ts`: `--marketplace` flag (absent → no route, the endpoints 400);
construct the route with the existing `sam2`/`sam31` runners (`:43-44`) and close it inside
`closeWorkerResources` (`:51-56`).

**Browser client** `marketplaceWorkerClient.ts`: copy `sam2Client.ts`'s transport shape (pairing
parse, `Authorization: Bearer`, `credentials: 'omit'`, `redirect: 'error'`, `cache: 'no-store'`,
size caps, 90 s status timeout, 15 min operation timeout like `client.ts:44-45`), throw unless
`__AGENTIC_PROVIDERS__`, implement `MarketplaceCutoutPort` by decoding PNGs with `decodePngPixels`
and `unpackPlane16`. Pin it `modes: ['agentic']` like `vite.config.ts:692-694`. The dialog's worker
section (§5.4) wires Check → `status()` and, when ready, routes `opaque`/`jpeg` items to the worker
and enables shadow presets via `ports.worker.shadow`.

**Phase 2 tests:** `workerProtocol.test.ts` (round-trip of packed planes incl. exact 0 and 1;
parser rejects extra keys, bad base64, oversize); `marketplaceRoute.test.ts` with an injected fake
`ChildSpawn` (`CutoutChild`'s `options.spawn`, `pythonChild.ts:38-40`, which the CLI passes as
`deps.spawnChild` at `pipeline.ts:220`) — cutout on a small
generated PNG, refusal over the cap, shadow forwarding; `service.process.test.ts`-style cases in a
**new** file `scripts/generalImageWorker/marketplaceService.process.test.ts` (copy the harness setup
of `service.process.test.ts:40-60`): 400 without the option, 401 without the token, 200 with a fake
route, status works without a backend call; `marketplaceWorkerClient.test.ts` with mocked `fetch`
(pairing refusal, bearer header, redirect error, response cap).

## Acceptance

Repository baselines on `db40beebd` that are **already red** (do not fix, do not worsen):
`scripts/generalImageWorker` vitest folder 14 failing tests; the controller + `src/lib` corpus 68
failing tests; `npm run typecheck` 37 errors and `npm run typecheck:scripts` 43 errors;
`npm run docs:check` red on the `service.ts` section map. "Green" below means: no new failure, no
new error, and zero errors in files you created or changed. Record the before/after counts.

**A — Phase 1**

1. `npm run verify:quick` — counts unchanged except your files at zero errors.
2. `npx vitest run src/lib/marketplace src/ui/projects/marketplace-batch-lazy src/ui/hub/StartSection.test.ts`
   — all pass.
3. `scripts/marketplaceBatch/` untouched: `git diff --stat db40beebd -- scripts/marketplaceBatch scripts/generalImageWorker src/lib/marketplace/index.ts`
   prints nothing, and `git diff --name-only db40beebd -- src/lib/marketplace` lists only `render.ts`
   and `render.test.ts`. (The CLI byte-identity check moves to Phase 2, B2.)
4. `npx vitest run scripts/chunk-policy.test.ts scripts/sw-build.test.ts scripts/check-bundle-budget.test.ts scripts/vite.config.chunk-policy.test.ts` — pass.
5. `npm run build && npx vite-node scripts/check-bundle-budget.ts` — every fence green; quote the line;
   report entry/boot/install-precache/non-Agent deltas. Confirm `dist/marketplace-batch-lazy/` exists
   and no `src/lib/marketplace` code is in `assets/`.
6. `npm run ui:contract:check`, `npm run lint:imports`, `npm run agent:parity:check` (must be
   unchanged), `npm run automation:check` (unchanged).
7. `npm run docs:check` — only the pre-existing `service.ts` failure remains.
8. E2E collection proof and the single-file run (§8) — pass.
9. `npm run ui:census` — PASS, with the `hub.marketplace` surface present at all five contexts.
10. `npm run dev` boots and the dialog opens from Hub → Start (state how you checked: the e2e is
    acceptable evidence).
11. Mutation audit of the new guards (CLAUDE.md "Audit new guards by mutation"): (a) make the local
    path pass the in-memory composite to the checker instead of the decoded bytes → render.test (b)
    must fail; (b) reverse the result order → model test and e2e ordering assertion must fail;
    (c) let an opaque PNG route `local` → run test must fail. Restore byte-identically
    (`git diff` empty for those files afterwards) and list the three receipts.

**B — Phase 2**

1. `npx vitest run src/lib/marketplace/workerProtocol.test.ts scripts/generalImageWorker/marketplaceRoute.test.ts scripts/generalImageWorker/marketplaceService.process.test.ts src/ui/projects/marketplace-batch-lazy`
   — pass; `npx vitest run scripts/generalImageWorker` still 14 failures, same names.
2. **A3 check — CLI byte identity**, run twice: after the glue and again after the `cutoutStage`
   extraction. Before your first Phase 2 edit (on the rebased tree), generate the three CLI
   fixtures into a scratch dir with a throwaway script outside the repo, e.g.
   `printf "import { writeFixtureFolder } from '$PWD/scripts/marketplaceBatch/fixtures.ts';\nawait writeFixtureFolder(process.argv[2]!);\n" > "$SCRATCH/mk.ts" && npx vite-node "$SCRATCH/mk.ts" "$SCRATCH/in"`
   (`writeFixtureFolder`, `fixtures.ts:50`, writes the white-background, cluttered and alpha PNGs;
   if its signature differs after MKT1b, adapt the script), then run
   `npm run marketplace:batch -- --in "$SCRATCH/in" --out "$SCRATCH/out-before" --sam none --profile amazon-main,shopify`.
   After each step run it again to a new `--out`. `shasum -a 256` of every file under `images/`
   must match, and `report.json` must match after deleting `createdAt` and every `timingsMs`
   (e.g. `jq 'del(.createdAt) | del(.. | .timingsMs?)'`). Also `npx vitest run scripts/marketplaceBatch`
   passes. If host Python (`python3 -I` with NumPy, SciPy, Pillow) is unavailable, say so, rely on
   the vitest suite, and mark the A3 check as not measured — do not skip silently.
3. `npm run build && npx vite-node scripts/check-bundle-budget.ts` green; then `npm run agentic:build`
   succeeds (it runs `agentic:inspect:dist`). `grep -r "marketplace/cutout" dist/` must find nothing
   in the standalone build.
4. `npm run verify:quick`, `npm run docs:check` (same single pre-existing failure).
5. Manual, optional (only if the owner's machine has SAM and the worker configured; no paid API):
   start the worker with `--marketplace`, pair from `npm run dev` with `VITE_AGENTIC_BUILD=true`,
   run two opaque bench photos. Report what happened; it is not a gate.

## Stop conditions

Stop, leave the tree as it is, and report (do not work around) when:

- Any bundle fence is red, or the install-precache or boot delta exceeds 2 kB.
- The B2 A3 check shows any output byte or report difference you cannot attribute to a bug *you*
  introduced and then fixed.
- Phase 2's precondition fails (MKT1b or DG2 not on `main`), or the rebase conflicts in a file this
  spec does not give you — finish Phase 1 only.
- Step 0 of § Design 6 finds the new root importing an `agent-*-lazy/` chunk — finish Phase 1, flag
  it not landable until ruled, do not start Phase 2.
- `ui:census` shows a rise on a surface other than the new one that you cannot fix in your files.
- A cited fact is false in a way that changes ownership (for example, `StartSection` cannot hold
  the dialog without new props reaching `ProjectHub`/AppShell).
- Phase 1 is not fully green — then Phase 2 does not start.
- Anything would require touching a "Do NOT touch" path.

## Authority

None added to any agent. The Hub button is a human entry; it registers no editor command and no
agent tool, so no parity tier is needed (spec-authoring §4 applies only to commands). The Phase 2
worker routes are local, pairing-token-gated, human-initiated and opt-in (`--marketplace`), with the
same posture as `/v1/sam/segment` (`service.ts:1376-1382`): no task grant, no provider, no model
call, no journal. No ADR is required; if review decides the routes are new authority, they stay
behind the flag until one exists.

## Documentation

- `docs/ARCHITECTURE.md:1131-1139`: replace "not imported by the editor bundle" with the truth — the
  editor imports it only from the `marketplace-batch-lazy` on-demand root; name `render.ts` as the
  render-and-check the dialog uses (Phase 1 says the CLI still carries its own copy until the
  glue; Phase 2 changes that sentence to "used by both the CLI and the dialog"); in Phase 2 name
  `workerProtocol.ts` and the route. MKT1b does not edit `ARCHITECTURE.md`; keep your edit inside
  this section.
- `docs/CAPABILITY_MATRIX.md`: one `### Marketplace-Ready Images` entry under "## Gated Or Partial"
  (`:1016`; the status is partial), in the entry format of `:548-559`: **Status:** partial. **What works:** already-cut-out sRGB PNGs
  render and check fully in-browser and offline against the four profiles, shadow `none`, results
  failures first with per-rule reasons, export of passing PNGs and the v1 report. **Boundary:**
  photos with a background, and shadows, need the local image worker (agentic build, opt-in);
  rules are third-party guidance (`sourceStatus`), text/props/packaging claims are not machine
  checked; PNG export only in the editor; the local path uses the PNG alpha as the matte without
  the CLI's matte refinement.
- `AGENTS.md` Directory layout: add the new directory only if `docs:check` requires it.

## Follow-ups (do not build)

A selection-toolbar entry in `ProjectDetail` that prefills selected documents; writing outputs to a
picked folder (`showDirectoryPicker({ mode: 'readwrite' })`); JPEG export in the editor (jpeg-js in
the lazy root, priced); moving the per-image compute into a Web Worker if measured main-thread time
per 2000 px output exceeds ~1.5 s (measure and report it in this round); adding the results back
into a library project.

## Report

Phase by phase: files changed; the before/after baseline counts (typecheck app/scripts, worker
folder, controller+lib); A3 result (hashes equal or "not measured" and why); the bundle gate line
verbatim and per-fence deltas; e2e run output; census PASS line and the baseline diff summary; the
three mutation receipts; measured main-thread ms per image for the 1200 px disk fixture on this Mac;
the pinned fixture verdicts; every DEVIATION recorded in this file; and anything deliberately not
done.

> **REVIEW (planning critique, 2026-11-06):** checked against `db40beebd` before hand-off. Changes
> from the first draft: (1) ownership made disjoint from MKT1b (`scripts/marketplaceBatch/**`,
> existing `src/lib/marketplace/*`, including `index.ts`) and DG2 (`service.ts` route lists).
> Phase 1 no longer edits `pipeline.ts` or `index.ts`, and the CLI glue, the A3 byte-identity check
> and all worker work moved to Phase 2, which waits for both lanes to land. (2) The codec port
> now maps `decodePngPixels`'s `data` to `rgba`. (3) Classification checks 16-bit before
> `canDecodePngWithoutColorConversion`, which also rejects 16-bit. (4) Skipped items are a
> top-level `skipped` key: the validator ignores unknown keys. (5) Added Step 0: the
> `agentColorDifference` → `agent-run` pin. (6) Census: `surfacesOf` and `attemptedSurfaces` also
> hard-code names. (7) The disk fixture is shaded and must not fail. (8) Registration line numbers
> corrected (`vite.config.ts:46,1049-1050`; `sw-build.ts:126,435,547-550`). (9) The capability
> entry now goes under "Gated Or Partial".


> **DEVIATION (implementation, 2026-11-06): baseline and Step 0.** The assigned base is
> `c1e365895`, not the design snapshot `db40beebd`; ownership comparisons use the assigned
> base. Normal `npm run build` stops in `tsc -b` with the same 37 error identities as
> `/tmp/mkt2-baseline-build.log`. Following the integrator direction, direct `npx vite build`
> proves the emitted bundle separately; it does not qualify type checking. The initial stub
> (`marketplace-batch-DvtaIJek.js`, gzip 10,173 bytes) statically imports
> `../agent-lazy/agent-run-CSkdDUSB.js` (640,501),
> `../agent-review-lazy/agent-review-BfDG_buf.js` (5,245),
> `../agent-learn-lazy/agent-learn-DIERh0nk.js` (10,438),
> `../agent-lazy/agent-run-contracts-DuEABnyC.js` (664),
> `../agent-provider-lazy/agent-provider-DYloTwP6.js` (11,660),
> `../agent-lazy/interactiveRunCheckpoint-ByFEPbYp.js` (3,690),
> `../agent-brief-lazy/agent-brief-DEYTHAaO.js` (5,042), and
> `../agent-project-lazy/agent-project-Bp6xd4ue.js` (34,607). These gzip byte counts use
> Python gzip; the gate uses Node 26.12.1 and reports entry 270.71 kB, boot 635.02 kB,
> install 1441.62 kB, Agent 732.64 kB, non-Agent 497.02 kB, all passing.

> **PLANNER AMENDMENT (integrator ruling, 2026-11-06): bounded shared numerical leaf.**
> The observed Step 0 Agent imports activate the owner's conditional ruling: change only
> the existing `agentColorDifference` chunk assignment to `marketplace-color-difference`.
> Preserve its path, match, numerical code, callers and import strings. Emit this leaf and
> `marketplace-batch` under `marketplace-batch-lazy`, charged once to the non-Agent aggregate.
> Before broad feature implementation, prove the marketplace static transitive closure
> contains zero Agent-lazy chunks, the leaf source map contains only `agentColorDifference.ts`,
> no precached static edge reaches the leaf, and all fences and <=2 kB boot/install deltas hold.
> No broader restructuring is authorized. Browser work waits for the external ready file;
> Phase 2 additionally waits for completed/accepted MKT1b and DG2 plus explicit rebase coordination.

> **DEVIATION (implementation, 2026-11-06): additional clean-base failures.** Independently
> measured clean `c1e365895` also fails one registration test and six UI contract checks.
> `scripts/vite.config.chunk-policy.test.ts` / `the ordered source-pin collision contract` /
> `keeps every filesystem collision and its winner/shadowed order explicit` sees 175 collisions
> against its 164-entry oracle. Its Expected/Received diff is identical on this candidate.
> The four registration files change from 237 passed / 1 failed to 240 passed / 1 failed.
> UI contract violations are unchanged in `diagnosticCandidateProtocol.ts:97`,
> `diagnosticRasterProtocol.ts:76`, `pixels.ts:280-281`, `qualityEvidenceProtocol.ts:113`, and
> `marketplace/checker.ts:585`. These sibling-owned files and the unrelated collision oracle
> remain untouched. Clean evidence: `/tmp/mkt2-clean-registration.log`,
> `/tmp/mkt2-clean-ui-contract.log`; candidate evidence: `/tmp/mkt2-registration-exact-final.log`
> and `/tmp/mkt2-ui-contract.log`. No threshold or test expectation was weakened.

> **DEVIATION (implementation, 2026-11-06): census provenance.** The full five-context updater
> also copied unrelated menu-height drift and lower existing counters into its generated
> baseline. Following `docs/agents/ui-census.md` (preserve existing limits and their original
> provenance), retain only its five new `hub.marketplace` entries: 75 added lines, no deleted
> lines, and no changed existing limit or provenance. The measured report is
> `/tmp/mkt2-census-update-report.json`, generated from the Phase 1 working tree on
> `c1e365895`; the renderer was subsequently committed as `68478b705`. The final full tour
> passes against this restricted baseline. The tablet's one new clipped control is Run in
> the dialog's scrolling body (`scrollable: true`); all other new counters are zero.

> **DEVIATION (implementation, 2026-11-06): Phase 2 dependency stop.** `git fetch origin`
> succeeded. Local `main` is `334e336f7` (CX1 integrated); both required files,
> `src/lib/marketplace/subjectQuality.ts` and `scripts/generalImageWorker/deliveryGate.ts`,
> are absent from `main`. Phase 2 is blocked: MKT1b/DG2 are not on main, and no coordinated
> rebase is authorized. No CLI glue, worker route, pairing client, runner edit, or live call
> was attempted. The CLI renderer copy still exists; B2/A3 CLI byte identity is not measured.

## Phase 1 implementation receipt — 2026-11-06

Implemented within the Phase 1 ownership table plus the bounded numerical-leaf amendment:

- `render.ts` and its six tests: codec-injected rendering, exact flattening, encoded-byte
  checking, deterministic exports, shadow/JPEG refusals and the explicit CLI-sequence oracle.
- `marketplace-batch-lazy/`: file/folder/project intake (the frozen-review follow-up below
  replaces cached decode with reloadable sources and content identity),
  four profiles with Walmart validation, local alpha rendering, atomic Stop, isolated image
  errors, failures-first cards with limits, set summary, image/report downloads and URL cleanup.
  The worker port has fake-port coverage only. No browser worker client exists in Phase 1.
- The three owned Hub files add the seventh action and conditionally mount the lazy dialog.
  Chunk registries, service-worker exclusion, source/boot fences and their tests reserve the
  new root and charge the numerical leaf exactly once to the non-Agent aggregate.
- The single focused E2E, census tour/coverage/baseline and the two owned documentation
  sections describe the implemented boundary. Existing marketplace modules, automation
  modules, CLI/worker folders, PLAN, AGENTS, and runner files remain unchanged.

### Step 0 ruling proof before broad UI implementation

After the leaf repin, direct Vite output passed all fences: entry 270.82 kB, boot 635.20 kB,
install-precache 1442.27 kB, Agent 732.11 kB and non-Agent 497.36 kB. Boot/install growth was
0.31/0.60 kB against the supplied same-runtime baseline. The stub main chunk was 9,570 gzip
bytes and the numerical leaf 922 bytes. Emitted static transitive closure had zero Agent-lazy
chunks; no precached static edge reached the leaf; its source map contained only
`src/lib/automation/agent/agentColorDifference.ts`. Numerical source, callers and import
strings stayed unchanged. Evidence: `/tmp/mkt2-step0-leaf-{vite,budget}.log`.

### Acceptance results

| Check | Result |
| --- | --- |
| A1 `npm run verify:quick` | Stops at app typecheck: 37 errors, byte-identical diagnostic lines to the clean baseline. Chained lint/tests do not run inside this command. |
| Separate `npm run typecheck:scripts` | 43 errors, identical diagnostic identities to independently measured clean base. |
| A2 focused marketplace/UI/Hub Vitest | 12 files, 93 passed, zero failed; 4.23 s. |
| A3 Phase 1 ownership | CLI, worker, automation and existing marketplace sources untouched; marketplace changes are only `render.ts` and `render.test.ts`. |
| A4 four registration test files | 240 passed, 1 unchanged baseline failure; 241 total, 4 files. Existing numerical tests separately pass 30/30. |
| A5 normal `npm run build` | Red in `tsc -b`: the same 37 errors, no new identities. |
| A5 direct `npx vite build` | Passed, 20.66 s; emitted graph and budgets below. |
| A6 UI contract | Same six violations on clean base and candidate; zero new violations. |
| A6 import / Agent parity / automation checks | All passed. Parity unchanged: 435 decisions (198 agent-run, 149 reviewed-local, 88 manual-only), 198 rows, 9 registries, 3 excused. |
| Focused ESLint on all changed TS/TSX files | Passed, zero errors or warnings. |
| A7 docs | Only the existing `service.ts` SECTION MAP failure; reproduced on clean base. |
| A8 collection and focused browser | Collected by `chromium-desktop`; 1 passed, 1 worker, 11.5 s total, zero browser errors and zero off-origin requests. |
| A9 full census | `UI census: PASS`; all five `hub.marketplace` measurements present. Only five new baseline entries retained. |
| A10 dev boot and Hub dialog | Proved by the focused E2E's private Vite server and the census tour. |
| A11 mutation audit | 13 unit mutation cases and the browser ordering mutation all detected; every source restored byte-identically. |

Worker-folder 14 and controller/library 68 failing tests are supplied baseline counts, not
remeasured in this lane. No full corpus or `npm run gate` was run. No paid API, provider or
subscription CLI call was made.

Browser work began only after the integrator's ready file appeared (2026-11-06 15:54:20 UTC).
The focused browser used `E2E_PORT_BASE=5300 --workers=1`; census used
`--port 5320 --concurrency 1`. Heavy suites ran serially with source frozen. E2E collection
is recorded in `/tmp/mkt2-e2e-collection.log`; run output is `/tmp/mkt2-e2e-final.log`.
Census update/final output is `/tmp/mkt2-census-{update,final}.log`.

The 1,200 px shaded-disk fixture passes Amazon main with no failing rules; the 400 px fixture
with a 12 × 12 opaque square fails only `enlargement`; opaque PNG is skipped. Browser disk
timings for the 2,000 px output are layout 219.0 ms, export 286.0 ms and check 776.2 ms:
**1,281.2 ms** total measured render stages. This excludes intake and is not an end-to-end
wall-time or frame-responsiveness measurement. It is below the approximately 1.5 s follow-up
threshold in this run; no Web Worker was added.

### Final emitted bundle

Measured under Node 26.12.1 / zlib 1.2.12, matching the supplied clean-base runtime:

```text
Bundle-size budget OK: entry index-w7qm0nA5.js 270.77 kB, boot 635.14 kB, install-precached 1442.22 kB, on-demand Agent Run 732.08 kB [agent-lazy 667.84 kB, agent-brief-lazy 5.09 kB, agent-review-lazy 5.25 kB, agent-project-lazy 34.72 kB, agent-learn-lazy 10.44 kB, agent-look-lazy 8.74 kB], non-Agent on-demand 508.74 kB gzip (budgets: entry <= 340.00 kB, boot <= 700.00 kB, install-precached <= 1460.00 kB, on-demand Agent Run <= 735.00 kB, non-Agent on-demand <= 510.00 kB gzip); shape guard clean.
```

| Fence | Clean c1e365895 kB | Candidate kB | Delta kB |
| --- | ---: | ---: | ---: |
| Entry | 270.57 | 270.77 | +0.20 |
| Boot | 634.89 | 635.14 | +0.25 |
| Install precache | 1441.67 | 1442.22 | +0.55 |
| Agent on-demand | 732.63 | 732.08 | -0.55 |
| Non-Agent on-demand | 486.95 | 508.74 | +21.79 |

`marketplace-batch-Donf8E8S.js` is 20,799 gzip bytes;
`marketplace-color-difference-CxJhfjeS.js` is 922 gzip bytes. Both reside in
`dist/marketplace-batch-lazy/`. The 14-chunk static closure contains zero Agent-lazy chunks.
The numerical source map contains only `agentColorDifference.ts`; no precached static edge
reaches it; no marketplace source is emitted under `assets/`. All 107 install-precache URLs
exclude this root. Existing Agent callers compile and the numerical unit suite passes.
The unchanged non-Agent fence has only 1.26 kB headroom. Evidence:
`/tmp/mkt2-{vite,budget,graph}-final.log`; graph traversal uses the budget checker's exact
static-import parser. Node 24 CI performance/budget is not qualified by this Node 26 run.

### Mutation receipts and remaining evidence limits

Every mutation below exited 1 because the intended assertion failed, then restored the
original bytes (SHA-256 equality), not because of collection or compile failure:

| Mutation | Detecting test / receipt |
| --- | --- |
| Checker receives composite instead of decoded bytes | `render.test.ts`, decoded-byte assertion; `/tmp/mkt2-mutation-decoded-bytes.log` |
| Results rank reversed | Model and dialog tests fail; focused E2E fails first-card `tiny-dot.png` assertion; `/tmp/mkt2-mutation-{failures-first,e2e-order}.log` |
| Opaque PNG routes local | Classification assertion; `/tmp/mkt2-mutation-opaque-refusal.log` |
| JPEG / 16-bit / colour metadata / pixel cap guards disabled | Classification assertions; `/tmp/mkt2-mutation-{jpeg-refusal,bit-depth-refusal,colour-refusal,pixel-cap}.log` |
| Next image starts after Stop | Second-load assertion; `/tmp/mkt2-mutation-stop-before-next-image.log` |
| Run permits local shadow | Refusal assertion; `/tmp/mkt2-mutation-shadow-refusal.log` |
| Intake reuses stopped run signal | Add-after-Stop assertion; `/tmp/mkt2-mutation-stop-recovery.log` |
| Marketplace precache exclusion disabled | Service-worker asset assertion; `/tmp/mkt2-mutation-precache-exclusion.log` |
| Renderer shadow/JPEG clear refusals disabled | Error-message/type assertions; `/tmp/mkt2-mutation-renderer-{shadow,jpeg}-refusal.log` |

Restored render digest: `92d1890a904b2dd364a10e88c1d5726f1d7aa914b7ff05e0894976f417f7535a`.
Restored model digest: `98c30e836cfedbf17408eeefed2b64bd4964290cf45489fb3fd91a5766971767`.
Restored run digest: `829a521c4666a35060821ab2df5c55e05f071a9c30ffe393ef2d7ea43b4445cb`.
Machine-readable receipts: `/tmp/mkt2-mutation-receipts.json`,
`/tmp/mkt2-mutation-render-guards.json`, `/tmp/mkt2-mutation-e2e-order.json`.

Source review and screenshots found no material new defect. Real native folder selection,
populated project intake, populated phone results and assistive-technology interaction were
not manually exercised; helper/model/component tests cover those data and state boundaries.
Phase 2 worker behavior, SAM, CLI output hash parity and live-provider behavior remain unverified.

Integration notes: merge Phase 1 independently. The exhaustive `Record<RuleId, string>` copy
map intentionally requires labels/tests for new MKT1b rules after its merge; requalify the
fixture verdicts then. Phase 1 has no direct CLI/worker/automation-file overlap with CX1,
DG2 or MKT1b. Registration files and the two documentation sections may require serial
integration if another lane or main changed them. Preserve the leaf's bounded routing and
the narrow bundle headroom; do not absorb Phase 2 until its dependencies are accepted.

## Phase 1 frozen-review response — 2026-11-06

Follow-up baseline: `1d7d738285489a7ee23a81b609409bf5ca91ac75`, clean `astra/mkt2`.
The owner assigned the four frozen review findings below to the same sole writer.
Ownership remains the marketplace UI/tests, focused browser spec, only earned improvements
in the five marketplace census rows, and this receipt. No Phase 2, provider/worker authority,
paid call, push, merge, rebase, unrelated change, or budget increase is included.

1. The dialog keeps one mounted atomic `role=status` through idle, running, completion and
   Stop. It reuses Results/count copy and adds the existing stopped sentence only there.
   A layout effect moves an actively focused Stop to the Results heading after completion;
   a deliberate focus move elsewhere wins. The former duplicate stopped status is removed.
2. The shared Dialog body owns vertical scrolling. The nested 75vh scroller is removed;
   actions/results remain in normal document order. Browser geometry/census proof was pending
   at this initial implementation checkpoint; the final combined receipt below closes it.
3. Intake retains the original file/project loader or directory handle, route, dimensions
   and a SHA-256 content identity, never a loader closure over decoded/loaded buffers. The
   inspection WeakMap is removed. Every load transfers a fresh temporary container whose
   byte-view reference is cleared in `finally`; processing rereads, reclassifies and hashes
   serially, refusing changed content/dimensions or inaccessible sources. Underlying bytes
   are not zeroed or modified. The production loaders already return fresh containers.
   Existing `documentByteAdmission`/`documentTabs` limits account for document/GPU/history
   state, while `imageCohortSchema` quotas account for durable Library storage. Neither is
   an appropriate reusable admission seam for this ephemeral download set; no broad import
   or persistent store was added. A local **64 MiB** aggregate covers encoded PNG bytes
   plus full RGBA preview footprints, including pending profiles before atomic publication.
   Canvas footprints are checked before rendering (including a large Walmart minimum),
   then actual encoded bytes are checked before retention. Completed images remain manually
   downloadable; reaching the bound discards the unfinished image and explains how to
   download and continue with a smaller batch. Transient working arrays for one admitted
   input/output remain additional to that retained-results bound; this is not a browser-RSS
   ceiling. The existing 40-million-input-pixel cap is unchanged.
4. Download JSON keeps every v1 required field and adds `completion` with `state`
   (`complete`, `stopped`, or `result-limit`), `planned`, `completed`, `skipped`, and
   `unfinished` input counts. Completed includes terminal per-image error outcomes;
   skipped counts are separate, and unfinished = planned − completed − skipped.
   The shared v1 validator admits complete, stopped and memory-limited downloads without
   changing its implementation or claiming it validates the additive fields.

### Initial follow-up verification commands

- `npx vitest run src/ui/projects/marketplace-batch-lazy/MarketplaceBatchDialog.test.tsx src/ui/projects/marketplace-batch-lazy/marketplaceRun.test.ts`
  — 15 passed, 2 files; `/tmp/mkt2-fix-unit-initial.log`.
- `npx vitest run src/ui/projects/marketplace-batch-lazy`
  — final focused run **29 passed, 5 files**, 4.30 s; `/tmp/mkt2-fix-units-final.log`.
  The preceding run had 27 passes before the two review-discovered regressions were added.
  Instrumented 200-input byte and pixel batches prove release before each next load and
  metadata-only intake without GC timing or multi-GB allocations. Tests also cover changed
  content/dimensions/access, uncached reclassification, 1/2-profile atomic admission, output
  preflight, render abort/error cleanup, later digest failure, and stopped ten-input/three-
  completed JSON accepted by the shared validator. Dialog assertions cover normal/Stop
  focused completion, deliberate focus preservation, one persistent status, and limit copy.
- `npx eslint src/ui/projects/marketplace-batch-lazy/*.ts src/ui/projects/marketplace-batch-lazy/*.tsx tests/e2e/marketplace-batch.home-library.spec.ts`
  — passed; `/tmp/mkt2-fix-lint-final.log`.
- `npm run verify:quick` — stops at the same **37** app TypeScript diagnostics, with zero
  added/removed diagnostic lines against the existing `/tmp/mkt2-baseline-typecheck.log`;
  `/tmp/mkt2-fix-verify-quick.log`. Chained stages did not run. No baseline-red broad suite
  was rerun; focused lint/tests above were run independently.
- `npx vite build` — passed, 22.78 s; `/tmp/mkt2-fix-vite.log`.
- `npx vite-node scripts/check-bundle-budget.ts` — passed; `/tmp/mkt2-fix-budget.log`.
  Preliminary non-Agent total **509.26 kB**, leaving **0.74 kB**; no fence/routing edit.
- `npx vite-node /tmp/mkt2-fix-graph.ts` — did not run the audit: Vite's /tmp to
  /private/tmp resolution failed with ERR_MODULE_NOT_FOUND; `/tmp/mkt2-fix-graph.log`.
  Corrected invocation on the frozen source uses Node's built-in TypeScript stripping below.
- `git diff --check` — passed.

Read-only specialist review found an oversized-output preflight gap and a source-hash
exception-isolation gap during implementation. The sole writer fixed both and added focused
regressions. Re-review found no remaining material source issue. Specialist review ran no
browser/server and changed no files. Model routes were resolved once from the current catalog:
Luna latest (`gpt-6-luna`) for source discovery, Sol latest (`gpt-6.1-sol`) for review.

The focused E2E is extended for real focused Stop completion, single accessible status,
normal keyboard scrolling to near-bottom export at 375 × 812, actual downloaded completion
JSON, and a positive scrolled results screenshot. It was **not yet run** at this historical
checkpoint, which waited for
`/Users/josenunez/Projects/Photo Editor Research/astra-lanes/out/mkt2-fix-browser.ready`.
The final integration follow-up received the exclusive browser slot explicitly at launch.

### Frozen implementation and bundle receipt

Implementation/source commit: `1828d1d18f07d863caf2a801c6c6f82324fd0977`.
The following measurement is built from that clean committed source; later receipt-only
edits do not constitute a new bundle build. Runtime: Node 26.12.1; Node 24 CI remains unqualified.

- `npx vite build > /tmp/mkt2-fix-frozen-vite.log 2>&1` — passed, **22.22 s**.
- `npx vite-node scripts/check-bundle-budget.ts > /tmp/mkt2-fix-frozen-budget.log 2>&1`
  — passed. Gate line:

```text
Bundle-size budget OK: entry index-37UtAm9P.js 270.78 kB, boot 635.17 kB, install-precached 1442.32 kB, on-demand Agent Run 732.10 kB [agent-lazy 667.85 kB, agent-brief-lazy 5.09 kB, agent-review-lazy 5.25 kB, agent-project-lazy 34.72 kB, agent-learn-lazy 10.44 kB, agent-look-lazy 8.74 kB], non-Agent on-demand 509.25 kB gzip (budgets: entry <= 340.00 kB, boot <= 700.00 kB, install-precached <= 1460.00 kB, on-demand Agent Run <= 735.00 kB, non-Agent on-demand <= 510.00 kB gzip); shape guard clean.
```

| Budget | Frozen Phase 1 kB | Follow-up source kB | Delta kB |
| --- | ---: | ---: | ---: |
| Entry | 270.77 | 270.78 | +0.01 |
| Boot | 635.14 | 635.17 | +0.03 |
| Install precache | 1442.22 | 1442.32 | +0.10 |
| Agent on-demand | 732.08 | 732.10 | +0.02 |
| Non-Agent on-demand | 508.74 | 509.25 | +0.51 |

Non-Agent headroom is **0.75 kB**. No fence, chunk pin, source routing or Agent source
changed. Small other-bucket deltas include emitted build-identity/hash churn; they do not
route marketplace code into Agent buckets.

- `node /tmp/mkt2-fix-graph.ts > /tmp/mkt2-fix-frozen-graph.log 2>&1` — passed with the
  existing static-import audit method. The marketplace main chunk is `marketplace-batch-lazy/marketplace-batch-VYdwUaqm.js`
  (21333 gzip bytes); numerical leaf `marketplace-batch-lazy/marketplace-color-difference-CxJhfjeS.js`
  (922 gzip bytes). The static closure has 14 chunks,
  zero Agent-lazy chunks, zero precached edges into the marketplace root, and zero marketplace
  core sources emitted under assets. The numerical leaf contains only the unchanged
  `agentColorDifference.ts`. All 107 install-precache URLs exclude the marketplace root.
- `/tmp/mkt2-fix-frozen-receipt.json` records the exact source commit, individual changed-file
  SHA-256 values, runtime, root sizes and budget line. Graph data is
  `/tmp/mkt2-fix-graph.json`.

This frozen source/bundle receipt did not claim browser/census success. The combined browser
and census qualification, including positive results screenshots, is recorded below.

## Final combined Phase 1 browser and census receipt — 2026-11-06

Checkout: `/Users/josenunez/Projects/pe-harness-wt/mkt2-takeover-integration`.
Branch: `codex/marketplace-ui-integration-20261106`. The clean starting/product source is
`fe2ce813e0047e15c4a238004d503f128406214a`, combining approved CX1/DG2 and MKT2
`fb3048bef` (implementation `1828d1d18`). The owner explicitly granted the exclusive heavy
browser slot at launch. Node `26.12.1`, npm `11.20.0`, macOS; one browser worker throughout.
No MKT1b candidate, Phase 2, provider/API call, other-checkout edit, merge, rebase or push.

All final proof is retained outside Git at:

`/Users/josenunez/Projects/Photo Editor Research/astra-lanes/integration-20261106/mkt2-phase1-browser-final/`

Its `README.md` indexes the evidence; `commands.jsonl` records exact commands, environment,
timestamps and exit codes. `identity.json` records the starting checkout/runtime, and
`final-identity.json` records the resulting commit, clean status and changed-file hashes.
The census reports identify the product-source parent HEAD; the test/baseline edits are
pinned separately by that final manifest. The nested initial/final artifact directories
retain traces and screenshots; the final archive also retains the downloaded files.
The convenient top-level copies are final outputs.

### Browser proof and narrowly necessary test correction

Both initial cases passed unchanged: **2 passed, 14.6 s**, after collection reported exactly
**2 tests in 1 file**, both in `chromium-desktop`. There was no observed product failure.
Read-only review identified a coverage gap: the tests programmatically focused Stop, which
could hide a focus-preservation regression. The sole writer corrected the owned test:

- Starting from No shadow, real Tab reaches Run; real Enter starts the batch; both cases
  assert that Stop retains focus. Completion moves that focus to Results.
- The exact-three-completed observer requires Stop to already hold focus and never assigns
  it. Its Stop activation remains a deterministic DOM click at the real progress signal;
  this is not evidence of keyboard activation of Stop itself. Export traversal and report
  activation use real Tab/Enter.
- The actual complete/stopped downloaded JSON and passing PNG are saved and attached, and
  stopped results receive a positive screenshot. No verdict, count, ordering, status,
  scrolling, download, off-origin or error expectation was weakened.

Final commands (the same file, project, port band and worker count as the initial run):

```bash
E2E_PORT_BASE=5300 npx playwright test tests/e2e/marketplace-batch.home-library.spec.ts --project=chromium-desktop --workers=1 --list
E2E_PORT_BASE=5300 npx playwright test tests/e2e/marketplace-batch.home-library.spec.ts --project=chromium-desktop --workers=1 --trace=on
```

Final collection: **2 tests in 1 file**; final execution: **2 passed, 14.1 s** (10.8 s and
2.2 s). Logs: `e2e-collection-final.log`, `e2e-final.log`. Servers use private ports
5300/5308 and private Vite caches; they close before census starts.

The successful run checks failures-first ordering, a passing shaded disk, skipped opaque
PNG, one atomic status, one vertical scroller at **375 × 812**, reachable keyboard exports,
zero browser errors, and zero off-origin requests. The downloaded complete report records
`complete / planned 3 / completed 2 / skipped 1 / unfinished 0`, with 1 pass and 1 fail.
The stopped run records exactly `stopped / planned 10 / completed 3 / skipped 0 /
unfinished 7`, three report images, and zero browser errors. Both reports pass the existing
v1 validator; additive completion fields are asserted separately, not claimed as validator
coverage. Exact files: `marketplace-complete-report.json`, `marketplace-stopped-report.json`,
and `cutout-disk-amazon-main.png`.

Visually inspected final `marketplace-results.png`, `marketplace-phone-export.png` and
`marketplace-stopped-results.png`: real result cards are present, the passing disk and
failed tiny square are distinct, the narrow export controls are visible, and the stopped
Results heading has its focus ring. The downloaded PNG was also inspected. Final disk
stages are layout **215.9 ms**, export **286.7 ms**, check **803.0 ms**: **1305.6 ms** total,
excluding intake and UI work; this is not an end-to-end responsiveness measurement.

### Five-context census and preserved baseline

Both full serial tours pass. Commands use separate free port **5320**, after Playwright exits:

```bash
node scripts/ui-census.mjs --port 5320 --concurrency 1 --out '/Users/josenunez/Projects/Photo Editor Research/astra-lanes/integration-20261106/mkt2-phase1-browser-final/census-initial'
node scripts/ui-census.mjs --port 5320 --concurrency 1 --out '/Users/josenunez/Projects/Photo Editor Research/astra-lanes/integration-20261106/mkt2-phase1-browser-final/census-final'
```

The initial tour measures `tablet1024touch / hub.marketplace / clipped` falling **1 → 0**
after the integrated single-scroller fix. Only that permitted marketplace counter is
lowered. The final tour passes against the restricted baseline: all ten gated marketplace
counters are **zero** in all five contexts, with no new clipped controls, errors or horizontal
overflow. `baseline-audit.json` proves that every other limit and the original provenance
remain unchanged. Reports and all screenshots are under `census-{initial,final}/`;
command logs are `census-{initial,final}.log`.

Unrelated improvements remain unbanked. Existing non-gated menu-height warnings remain
visible: Select **530 → 558**, Window **263 → 319** in the four wider contexts, identically
in the initial and final tours. No baseline value is raised or refreshed to admit them.

### Scope and remaining limits

Final focused ESLint passes: `npx eslint tests/e2e/marketplace-batch.home-library.spec.ts`
(`focused-eslint.log`). `git diff --check` also passes. `npm run verify:quick` remains red
at app typecheck with **37 diagnostics**; chained script typecheck/lint/unit stages do not
run. Compared with the archived original MKT2 baseline, all file/code/message identities
match; one controller diagnostic moves from line **1140 to 1144** after approved DG2
integration, so the raw diagnostic lines are not byte-identical. No diagnostic names a
changed file. Evidence: `verify-quick.log`, `historical-typecheck-baseline.log`, and
`typecheck-comparison.json`. `npm run docs:check` stops at the same existing
`scripts/generalImageWorker/service.ts` missing `// SECTION MAP` header (`docs-check.log`).
Neither baseline failure is changed or waived; this is focused browser/census qualification,
not a green repository-wide gate.

Read-only Sol-latest (`gpt-6.1-sol`, resolved from the current catalog) review found no
remaining material issue in the test/baseline diff or the owned source paths; its evidence
is `review-receipt.txt`. All edits were made by the sole writer. No product source changed,
so this follow-up does **not** require product-bundle requalification by the integrator.
It makes no new Node 24 bundle claim; the earlier bundle measurements above remain their
own receipts. No full corpus, full browser suite, bundle build or `npm run gate` ran here.

Native folder selection, populated Library-project intake, populated touch-device results,
physical devices and assistive-technology use remain unqualified by this browser lane.
Folder/source-retention behavior is unchanged from the reviewed implementation and its prior
unit receipt. The populated narrow result proof uses a resized desktop browser; the census
separately covers the idle marketplace surface in touch/mobile contexts. Worker/SAM,
CLI/browser byte parity, live-provider behavior and Phase 2 remain outside this acceptance.
