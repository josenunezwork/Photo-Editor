# IMP19 Lane B — color-managed output policy (ADR 0017) + 16-bit TIFF export

Track B, size M. Engine touch is append-only; coordinate with Lanes A/C (engine core) and D
(MenuBar/keymap) via the File-ownership section below.

## READ FIRST

1. `AGENTS.md` — the binding contract. Especially: **Color & pipeline philosophy** (:40–49),
   **Conventions** (:204–215), **Copy conventions** (:187–203), **Session hygiene** (:234–258),
   and the **bundle-shape guardrail** (:318–325 — entry chunk, lazy boundaries,
   `scripts/check-bundle-budget.ts` constants change only with written justification).
2. `PLAN.md` — read the IMP17 deferred list and the IMP18 round record (≈ lines 6100–6307).
   **Author-time truth:** PLAN.md carries **no `## IMP19` heading** (the file ends with the IMP18
   record; HEAD at authoring was `2df78bf`, the IMP18 closeout). The orchestrator appends the
   round record. Do not add it, and do not edit `PLAN.md` or `CHANGELOG.md` at all.
3. `.codex/imp19-common.md` **if it exists** at your branch point — round-shared rules bind.
   At authoring time it did not exist; this spec is self-contained without it.
4. `docs/agents/spec-authoring.md` — spec-then-falsify. Every claim below was verified against
   the live tree on 2026-08-06 (HEAD `2df78bf`), but **your first task is re-verification**: open
   every cited file, confirm each anchor, and record drift as dated blockquotes in the
   DEVIATIONS section of this file before writing code.
5. `GIMP_ALGORITHMS.md` :38–54 — the canonical sRGB ↔ linear helpers and their exact constants
   (`0.04045`, babl's `0.003130804954`). Any transfer-function math in this lane must match them
   — see Constraint 4 for how the design avoids introducing any new transfer math at all.
6. `docs/agents/bundle-audit.md` — the three byte gates and why splitting relocates bytes.

## Why this lane exists (premises falsified 2026-08-06, before writing)

The lane brief carried three premises. Verdicts, with evidence:

**P1 — "no export path today embeds or converts via the stored profile": PARTIAL.**
- True half: nothing in the export surface reads `Document.embeddedColorProfile`. Its complete
  non-test consumer list is `src/model/Document.ts:15,30,43,60` (the field),
  `src/lib/project/gimpshop.ts:229–237, 304–316` (project archive round-trip),
  `src/lib/project/photoshop.ts:463–465` (a *warning* that PSD export **omits** it),
  `src/lib/sessionRecovery.ts:564,731–732`, `src/lib/library/projectDocuments.ts:78,187,194`,
  and the import path `src/lib/image/open.ts:19,89,176`. No file under `src/lib/export/**`
  touches it, and no conversion machinery (CMM, profile transform) exists anywhere.
- False half: exports are **not** profile-blind. Since IMP17-E, every TIFF and PDF export embeds
  a **generated sRGB ICC profile**: `src/lib/export/exportFormats.ts:196–199` (`exportColorProfile()`
  lazy-loads `./srgbProfile`), consumed at :206–221 (TIFF tag 34675 via `encodeTiffExport`) and
  :298, :327, :349 (PDF `/ICCBased`). The profile builder is
  `src/lib/export/srgbProfile.ts:143–222` (byte-reproducible ICC v2.1 matrix/TRC).
- **Redesign consequence:** the brief's implied alternative — "pass the stored profile through at
  export" — is *unsound*, not merely unimplemented. Import applies the embedded profile via
  browser color management and normalizes pixels to sRGB **before** the GPU ever sees them:
  `src/lib/image/open.ts:66–78` (`createImageBitmap(..., { colorSpaceConversion: 'default' })`),
  :126–155 (`normalizeBitmapToSrgbSurface` draws once into an explicit
  `{ colorSpace: 'srgb' }` 2D surface), :312–314 (the user-facing warning: the profile "was
  browser-converted into the editor's linear-sRGB working pipeline"). The stored bytes are
  provenance metadata about pixels that **no longer exist in that space**. Tagging an export with
  the source profile would mislabel sRGB pixels. ADR 0017 must therefore codify sRGB-only output
  tagging, not profile pass-through. See the ADR outline below.

**P2 — "no 16-bit export exists": HOLDS.**
- The entire export surface is 8-bit: `PixelBuffer.data: Uint8Array` +
  `checkedRgba8BufferByteLength` (`src/lib/export/exportFormats.ts:10–14, 258`), TIFF
  `BITS_PER_SAMPLE = 8` (`src/lib/export/tiff.ts:65`), PSD `bitsPerChannel: 8`
  (`src/lib/project/photoshop.ts`, the `Psd` literal), and the GPU readback that feeds every
  export is RGBA8/UNSIGNED_BYTE with an 8-bit quantization inside the shader pass
  (`src/engine/CompositorReadback.ts:46–65`).
- IMP17 declined *standalone* 16-bit export (`.codex/imp17-sweep-brief.md:109` §D10) and
  deferred it as the first deliverable of the color-managed-output ADR
  (`imp17-sweep-brief.md:85` §C3; `PLAN.md:6134–6142`). This lane is exactly that deliverable.
- Nuance that materially cheapens the work (C3 predicted it): a high-precision float readback
  mechanism already ships at the raw-texture level —
  `src/engine/gl/rawTextureSnapshot.ts:186–266` (`captureRawTextureSnapshot`) attaches an
  RGBA16F texture to a framebuffer and calls `readPixels(RGBA, FLOAT)` into a `Float32Array`.
  It serves recovery snapshots, not exports, but it is the in-repo proof that float readback
  works under `EXT_color_buffer_float`.

**P3 — "TIFF is absent from the codec surface": FALSIFIED.**
- A complete 8-bit baseline TIFF writer has shipped since IMP14-A (extended by IMP17-E):
  `src/lib/export/tiff.ts` (321 lines — PackBits :72–112, ICC tag 34675 :189–195, resolution
  282/283/296 + `TYPE_RATIONAL` :163–186, ASCII/XMP metadata tags :144–161, single-strip IFD
  writer :229–321) with `src/lib/export/tiff.test.ts` (339 lines). It is wired end to end:
  `ExportFormat` includes `'tiff'` (`encode.ts:8`), MIME/extension/signature helpers
  (`encode.ts:54–56, 74–76, 107–110`), the encode branches (`encode.ts:306–316, 333–341`), the
  Export for Web dialog format select (`src/ui/dialogs/ExportDialog.tsx:815–833`), and the agent
  reviewed-export format enum (`src/lib/automation/agent/agentExportAuthority.ts:12`).
- **Redesign consequence:** this lane does not "add TIFF". It adds a **16-bit deep-color
  variant** beside the existing 8-bit writer, sharing its IFD machinery, plus the policy ADR
  that governs what both embed.

Supporting facts you will rely on (all re-verified):

- Working color model: `DocumentColorSettings` pins `workingSpace: 'linear-srgb'`,
  `workingPrecision: 'float16'`, `displaySpace: 'srgb'`; untagged sources are
  `'Unmanaged RGB (treated as sRGB)'` (`src/lib/image/colorProfile.ts:26–70`).
- Engine caps: `EXT_color_buffer_float` is feature-detected once; with it the working format is
  RGBA16F/HALF_FLOAT, without it RGBA8/UNSIGNED_BYTE (`src/engine/gl/context.ts:32, 47–52`).
  `Compositor` exposes `readonly caps: GLCaps` (`src/engine/Compositor.ts:515, 565`). Note the
  engine file's true casing is **`Compositor.ts`** (capital C) — macOS tolerates the wrong case;
  imports must not.
- The GLSL transfer helper is babl-exact (`src/engine/shaders/common.ts:16–31`, threshold
  `0.003130804954`); the CPU helper `linearToSrgbChannel` (`src/lib/color.ts:17–20`) uses the
  textbook `0.0031308` and must NOT become part of this lane's pixel path (Constraint 4).
- Interactive export flow: MenuBar's `submitExport` (`src/ui/layout/MenuBar.tsx:3490–3514`) →
  `actions.exportCompositeWithMetadata` (`src/ui/canvas/CanvasActionsContext.tsx:177`) →
  `runCompositeExport` (`src/ui/canvas/CanvasView.tsx:4015–4051`) →
  `scopedExportPixels` (`CanvasView.tsx:995–1057`; selection coverage :1000–1026, active-layer
  isolation :1028–1056) → `encodePixelsToBlob` (`encode.ts:257`).
- `InteractiveExportRequest` (`CanvasActionsContext.tsx:76–79`) is the **human-only** extension
  point ("intentionally absent from AutomationCanvasActions"); the automation-visible
  `ExportRequest` lives in `src/lib/automation/agent/canvasPort.ts:29–38` and must not widen.
- Bundle gates (`scripts/check-bundle-budget.ts:42–44`): entry ≤ 340 kB, boot ≤ 520 kB, total
  ≤ 1050 kB gzip (kB = 1000), plus the WASM path+SHA-256 allowlist (:50–74) and
  `ENTRY_FORBIDDEN_SOURCE_PREFIXES` (:76–101) with the exact precedent this lane follows
  (`src/lib/exposureFusion.` / `src/lib/library/captureMetadata.` — lazy modules fenced out of
  the entry chunk by prefix). `encode.ts`/`tiff.ts` are **entry-chunk today** via
  `CanvasView.tsx:131`'s static import (CanvasView is eager by design, AGENTS.md:322–325).
- Menu command surface: "Export for Web…" is pinned id `editor.file.export-as`
  (`MenuBar.tsx:2392–2399`; `editorCommandCatalogPin.ts:90`; parity tier `manual-only` at
  `agentCommandParityDecisions.ts:359`). The catalog pin currently holds 408 rows.
  `MenuBar.memoDeps.test.ts` (175 lines) mechanically audits the memoized `menus`/palette dep
  arrays — the IMP17 graft rule: menu handlers read `getState()` at click time so the dep array
  does not grow.
- `docs:check` walks **every** Markdown file under `docs/` (`scripts/check-docs.ts:13–30`), so
  the new ADR is link-checked automatically; internal links must resolve.

## Goal

Ship, in this order:

1. **ADR 0017 — `docs/adr/0017-color-managed-output.md`.** The conversion policy for everything
   that leaves the editor as pixels. Written FIRST; the code below implements it.
2. **A 16-bit TIFF export path** — deep-color readback in the engine + a lazy 16-bit TIFF codec
   that embeds the generated sRGB profile — surfaced as a Bit depth control in the existing
   Export for Web dialog, TIFF only. No new menu item, no new pinned command, no agent-surface
   change. Expected parity deltas: **none** (state that explicitly in your report).

## ADR 0017 — required content (the policy this repo actually supports)

Follow the house ADR shape (Status / Context / Decision with file:line anchors — see
`docs/adr/0014-*.md`). The decision section must state, at minimum:

- **Working → output boundary.** Compositing is linear-sRGB float16; the output boundary is
  sRGB (`colorProfile.ts:26–38`, AGENTS.md:40–49). Every raster export therefore carries
  sRGB-encoded values produced by the engine's babl-exact `linear_to_srgb`
  (`shaders/common.ts:16–31`).
- **Import conversion is one-way and already happened.** Embedded source profiles are applied by
  the browser at decode and pixels are normalized to sRGB (`open.ts:66–78, 126–155`); the
  profile bytes are retained as provenance only (`Document.embeddedColorProfile`), round-trip
  `.gimpshop` (`gimpshop.ts:229–237, 304–316`), and are declined-with-warning in PSD
  (`photoshop.ts:463–465`).
- **Therefore: sRGB is the only truthful output tag.** Exports that can carry a profile embed
  the generated sRGB profile (`srgbProfile.ts`) — already true for TIFF (34675) and PDF
  (ICCBased); the 16-bit TIFF joins them. The stored source profile is **never** embedded in a
  raster export (it does not describe the exported pixels), and no conversion into the source
  space is performed (no CMM exists; building one is future work, recorded as such).
- **Untagged documents are assumed sRGB** — already the shipped semantics
  (`colorProfile.ts:50–58` "Unmanaged RGB (treated as sRGB)", `createDocumentColorSettings`
  :60–70). The ADR makes the assumption normative for export.
- **16-bit output precision, honestly stated.** The pipeline is float16: an RGBA16F texel has
  ~11 significand bits, so the 16-bit container captures everything the pipeline has (~11–12
  effective bits after sRGB encoding; strictly better than 8, immune to the 8-bit readback
  quantization at `CompositorReadback.ts:47–58`), and the 16-bit path **requires**
  `caps.colorBufferFloat`; on the RGBA8 fallback engine the option is unavailable (disabled with
  a reason, never silently degraded).
- **Recorded as future work, explicitly out of scope now:** managed DISPLAY / soft-proofing;
  export-time conversion into a stored or chosen non-sRGB space (needs a CMM); tagging the
  browser-encoded formats (PNG iCCP / JPEG APP2) — see Open Questions; wide-gamut working
  spaces (the deliberate `WorkingColorSpace` reversal contemplated by sweep C3); CMYK output;
  RAW (ADR 0011 no-ship stands).

Numbering note: ADR 0016 is expected from Lane A (incremental compositing). If it does not
exist at your branch point, still author **0017** — the number is assigned by the round and a
temporary gap is harmless (`docs:check` walks files, it does not require contiguous numbering).

## Constraints (numbered — each is a thing you could break without noticing)

1. **No new transfer-function implementations.** The sRGB encode for the deep path happens in
   the existing `colorManagementGLSL` `linear_to_srgb` (babl constants, verified). The CPU side
   of this lane only **quantizes**: `u16 = Math.round(clamp01(v) * 65535)`, per color channel
   and alpha alike (alpha is never gamma-encoded — GIMP_ALGORITHMS.md:54). Do not route pixels
   through `linearToSrgbChannel` (`color.ts:17–20` — wrong threshold vs babl), and do not "fix"
   that threshold either: it feeds `srgbProfile.ts`'s TRC table and PDF byte-exact tests, and
   the delta (~5e-10) is out of scope. If you believe you need new transfer math, stop and
   record why in DEVIATIONS instead.
2. **The 16-bit path must never pass through canvas2d or an 8-bit intermediate.** Canvas 2D is
   8-bit; one `putImageData`/`drawImage` round-trip silently destroys the deliverable
   (AGENTS.md:314 bans canvas2d compositing anyway). This has two concrete consequences:
   (a) the deep readback goes GPU float target → `readPixels(RGBA, FLOAT)` → quantize, and
   (b) the size-queue resampler (`rasterizeScaledRgba8`, `encode.ts:570–625`) is unusable —
   **16-bit export ships at scale 1.0 only** (see design §UI).
3. **Entry chunk must not grow beyond trivial branch code.** The 16-bit codec lives in a new
   module reached **only** via `await import()`, and you add its file prefix
   (`src/lib/export/tiff16.`) to `ENTRY_FORBIDDEN_SOURCE_PREFIXES`
   (`check-bundle-budget.ts:76–101`) with a dated comment, following the
   exposureFusion/captureMetadata precedent. That constant list is tighten-only here; do NOT
   touch the byte budgets (:42–44), the WASM budgets, or `APPROVED_WASM_ARTIFACTS` (:61) — this
   lane ships no WASM.
4. **The existing 8-bit TIFF output must stay byte-identical.** You may refactor `tiff.ts` to
   share its IFD/tag machinery with the 16-bit writer, but `tiff.test.ts`'s existing
   expectations must pass unchanged — treat any needed edit to an existing assertion as a
   red-flag DEVIATION. Same for `encode.test.ts`, `srgbProfile.test.ts`, `pdf.test.ts`,
   `metadata.test.ts`.
5. **No automation/agent surface change.** `bitDepth` extends `InteractiveExportRequest`
   (`CanvasActionsContext.tsx:76–79`) — NOT `ExportRequest` in `canvasPort.ts:29–38`, not
   `agentExportAuthority.ts` (its `FORMATS`/descriptor grammar stays byte-identical), not
   `prepareReviewedExport` (stays 8-bit). No new pinned command id, no catalog-pin edit, no
   `agentCommandParityDecisions.ts` edit (you may not touch that file regardless — parity
   changes are REPORTED as deltas and applied by the orchestrator; this lane expects none).
   Because the command surface does not change, do NOT run `automation:manifest` /
   `automation:agent-kit`, and `docs/generated/*` + `automation-agent-kit/*` stay untouched.
6. **MenuBar's memoized `menus` literal is untouched.** Your MenuBar edits are confined to
   `submitExport` (:3490–3514), the ExportDialog prop block (:4028–4063), and — only if you
   choose lifted state over dialog-local state — one `useState` beside `exportFormat` (:533).
   `MenuBar.memoDeps.test.ts` must pass without its expectation lists changing; if a new
   binding would enter the menu tree's dep array, you are on the wrong path (the IMP17 graft
   rule: read state at click/submit time).
7. **Fail closed, with coded errors.** `caps.colorBufferFloat === false` → the dialog control is
   disabled with a reason (the export path additionally throws a clear `Error` if reached
   anyway — belt and braces, mirroring `runCompositeExport`'s existing toast-on-throw at
   :4044–4048). A float readback that produces a wrong-size buffer throws; nothing silently
   falls back to 8-bit. Never widen a numeric guard: add a
   `checkedRgba16BufferByteLength`-style guard beside `checkedRgba8BufferByteLength`
   (`src/lib/dimensions.ts:41–63`, additive export only; the 16-bit doc cap is the same
   dimension caps with 8 bytes/px).
8. **Memory is bounded and disclosed.** At the Print preset (2550×3300) the outputs are
   ~67 MB (Uint16 pixels) + ~67 MB (file bytes). Do the float readback **band-sliced**: render
   the conversion once into a document-sized float target (pool-managed), then `readPixels` a
   band at a time into one reused `Float32Array` scratch (cap the band scratch at ≤ 32 MB) and
   quantize into the Uint16 output. No per-pixel allocations (AGENTS.md:208–209).
9. **Copy conventions bind every new string** (AGENTS.md:187–203): Title Case for the control
   label context, sentence-case tooltips without trailing periods, Unicode `…`, toasts end with
   a period, `rounded` never `rounded-md`, product name "GIMPshop Web". Disabled-reason
   phrasing follows the matte-toggle precedent (`ExportDialog.tsx:838–847`), not a new pattern.
10. **No new npm dependencies** (production or dev), no dev servers, no builds, no full test
    suite. You MAY run scoped vitest on this lane's test files; you MUST run
    `npm run typecheck` before your final commit. Never run anything that writes into
    `node_modules` (worktrees share it read-only).
11. **Do not edit:** `PLAN.md`, `CHANGELOG.md`, `agentCommandParityDecisions.ts`,
    `editorCommandCatalogPin.ts`, `vite.config.ts` (a dynamic import creates its own chunk; no
    manualChunks change is needed), `src/theme/tokens.css`, anything under
    `src/lib/automation/**`, `docs/generated/**`, `automation-agent-kit/**`. Engine files
    outside the two named in File ownership are Lanes A/C territory.

## Suggested design (deviate with justification, recorded as a dated DEVIATION blockquote here)

**Engine — deep readback (append-only additions).**

- `src/engine/CompositorReadback.ts`: add `ReadbackPixels16 { width; height; data: Uint16Array }`
  and `readTextureSrgb16(texture, width, height): ReadbackPixels16`. Implementation: reuse the
  existing `thumbnailFragmentShader` (it already applies `linear_to_srgb` + Y-flip, :15–29)
  rendered into a **float** target (`internalFormat` RGBA16F / type HALF_FLOAT — the working
  formats; RGBA32F is also acceptable and slightly simpler to reason about), then banded
  `gl.readPixels(0, y, width, bandH, RGBA, FLOAT, scratch)` + quantize (Constraint 1 formula)
  into the output. Guard `withGlState` + `assertNoGlError` exactly like the 8-bit path. Throw a
  clear error when the float target is not framebuffer-complete.
- `src/engine/Compositor.ts`: add `readCompositePixelsSrgb16(document): ReadbackPixels16` beside
  `readCompositePixelsSrgb` (:1626–1629) — `this.composite(document)` then the new readback —
  and a tiny `deepColorReadbackSupported(): boolean` returning `this.caps.colorBufferFloat`.
  Nothing else in the file changes; both methods are appended near their 8-bit siblings.

**Codec — `src/lib/export/tiff16.ts` (new, LAZY; plus minimal `tiff.ts` refactor).**

- Extract the shareable machinery from `tiff.ts` (the `TiffTag` layout/writer :119–320,
  `metadataTags`, `resolutionTags`, `colorProfileTags`, `packBitsEncodeRow`) either by exporting
  them from `tiff.ts` (fine — `tiff.ts` is entry-chunk already, and the lazy module importing
  FROM an eager one adds nothing to entry) or by moving them to a shared internal module that
  `tiff.ts` re-exports. Constraint 4 (byte-identical 8-bit output) is the acceptance test for
  whichever split you choose.
- `encodeTiff16(pixels: { width; height; data: Uint16Array }, options)` writes little-endian
  baseline TIFF: BitsPerSample = [16,16,16,16], SampleFormat (339) = [1,1,1,1] (explicit UINT),
  PhotometricInterpretation RGB, ExtraSamples unassociated alpha, single strip,
  `TiffCompression` `'none' | 'packbits'` (default `'packbits'`, matching the 8-bit writer;
  PackBits over 16-bit LE photo data may expand ≤ 1/128 ≈ 0.8 % — acceptable, note it in the
  module doc), resolution tags from `options.resolution`, ICC 34675 from the passed profile,
  and the same optional `TiffExportMetadata` (values + XMP) as the 8-bit writer. Sample bytes
  are little-endian to match the `II` header. Add its own checked byte-length guard
  (Constraint 7).
- The 16-bit branch does NOT go through `encodePixelsToBlob` (whose contract is Uint8Array).
  Add a thin async helper — suggestion: `encodeDeepTiffToBlob(pixels16, { metadata, resolution })`
  in `tiff16.ts` itself — that lazy-imports `./srgbProfile` + `./metadata` exactly like
  `encodeTiffExport` (`encode.ts:201–221`) so metadata/profile behavior is copy-parity with
  8-bit TIFF (`formatCarriesExportMetadata('tiff')` is already true, `metadata.ts:133–135`).

**Wiring — CanvasView + actions.**

- `CanvasView.tsx`: add `scopedExportPixels16(compositor, document, scope)` mirroring
  `scopedExportPixels` (:995–1057): document scope = `readCompositePixelsSrgb16`; selection
  scope = same clipped-bounds copy with coverage multiplied into the Uint16 alpha
  (`Math.round(a * coverage)`); active-layer scope = same isolated-document construction (reuse
  it — extract the isolated-doc builder into a small local helper both paths call) + 16-bit
  variants of `opaquePixelBounds`/`cropReadbackPixels` (alpha-nonzero test is type-agnostic;
  a small generic or a duplicated 20-line loop are both acceptable).
  In `runCompositeExport` (:4015–4051): when `format === 'tiff' && bitDepth === 16`, take the
  deep path — float-caps guard, `scopedExportPixels16`, optional float-domain matte flatten
  when `background` is white/black (same formula as `flattenAlphaForOpaqueFormat`,
  `encode.ts:627–642`, run on the quantized Uint16 values against a 0/65535 matte), then
  `const { encodeDeepTiffToBlob } = await import('@/lib/export/tiff16')`, then the existing
  fileName/`beforeDownload`/download/toast tail unchanged. All other formats and 8-bit TIFF are
  byte-identical to today.
- `CanvasActionsContext.tsx`: `InteractiveExportRequest` gains `bitDepth?: 8 | 16` (:76–79,
  human-only — Constraint 5); the `CanvasActions` interface gains
  `deepColorExportAvailable: () => boolean`, implemented in CanvasView from
  `compositorRef.current?.deepColorReadbackSupported() ?? false` and added to the actions
  object (:6366 region).

**UI — ExportDialog + MenuBar (no new command).**

- Bit depth is **dialog-local state** (like `sizeTargets`/`previewBackdrop`,
  `ExportDialog.tsx:187–190`), defaulting to 8 on every open. Render a "Bit depth" control
  (8-bit / 16-bit) beside Format/matte, visible or enabled only when `exportFormat === 'tiff'`;
  when `!actions?.deepColorExportAvailable()`, the 16-bit choice is disabled with a
  sentence-case tooltip (suggested copy: "16-bit output needs the float compositing pipeline,
  which this device's WebGL2 lacks").
- 16-bit constrains the dialog honestly: the size queue is locked to a single 1.0× target
  (Constraint 2b; disabled controls carry a reason tooltip), and the encoded-size estimate is
  marked unavailable via the existing `measurementNote` mechanism (the preview snapshot is
  8-bit; measuring a 16-bit encode from it would be a lie — the visual preview itself stays,
  it is explicitly a preview).
- `onSubmit` carries the depth (extend its signature or fold into an options object);
  MenuBar's `submitExport` forwards `bitDepth` into `exportCompositeWithMetadata`. Presets
  (`workspace.ts` `ExportWorkspacePreset`) do **not** persist bit depth in v1 — record it as
  the Open Question below rather than churning the stored schema.

**Docs.**

- `docs/USER_GUIDE.md` — extend the Export for Web section (:27–31 and the export-formats
  passage near :1675) with 1–3 sentences: TIFF bit depth, when 16-bit is available, sRGB
  tagging.
- `docs/ARCHITECTURE.md` — one or two sentences in the color-pipeline paragraph (:112 region)
  pointing at ADR 0017; mention the deep readback beside the export flow if a natural sentence
  exists. Keep edits append-shaped.
- The ADR itself links `0011-raw-ingest-wasm.md` (RAW out of scope) and is linked from the two
  doc edits above — `docs:check` verifies all links resolve.

## File ownership

**OWNED SURFACE (you may edit these; nothing else):**

- `docs/adr/0017-color-managed-output.md` *(new)*
- `src/lib/export/tiff16.ts` + `tiff16.test.ts` *(new)*; `src/lib/export/tiff.ts` (shared-
  machinery refactor under Constraint 4); optionally a new shared-internal module beside them
- `src/lib/export/exportFormats.ts` — only if you route shared types; prefer zero edits here
- `src/lib/dimensions.ts` — one additive checked-guard export
- `src/engine/CompositorReadback.ts`, `src/engine/Compositor.ts` — append-only methods/types
  named above
- `src/ui/canvas/CanvasView.tsx` — `scopedExportPixels16` + the `runCompositeExport` branch +
  the actions member; `src/ui/canvas/CanvasActionsContext.tsx` — the two type additions
- `src/ui/dialogs/ExportDialog.tsx`; `src/ui/layout/MenuBar.tsx` (Constraint 6 confinement)
- `scripts/check-bundle-budget.ts` — exactly one `ENTRY_FORBIDDEN_SOURCE_PREFIXES` entry +
  comment
- `docs/USER_GUIDE.md`, `docs/ARCHITECTURE.md` — the append-shaped passages above

**Sibling boundaries:** the rest of `src/engine/**` (incl. `OpExecutor`, FBO pool internals,
`gl/*` except reading them) → Lanes A/C. MenuBar menu items/keymap → Lane D. Chunk/boot-set
configuration, `vite.config.ts`, budget byte constants → Lane F. `scripts/**` beyond the one
constant → Lane G. `PLAN.md`/`CHANGELOG.md`/parity module → orchestrator.

**Predicted cross-lane conflict files (declare-and-coordinate; keep every edit append-shaped):**

| file | likely other lane | this lane's footprint |
|---|---|---|
| `src/engine/Compositor.ts` | A (incremental compositing), C (byte admission) | 2 appended methods near :1626 |
| `src/engine/CompositorReadback.ts` | A | 1 appended type + 1 appended method |
| `src/ui/canvas/CanvasView.tsx` | A/C (engine hosting), D (tools/UI) | scoped helper + one branch in `runCompositeExport` + one actions member |
| `src/ui/canvas/CanvasActionsContext.tsx` | D | 2 additive type members |
| `src/ui/layout/MenuBar.tsx` | D (quick-mask menu/keymap) | `submitExport` + dialog props only; menus literal untouched |
| `scripts/check-bundle-budget.ts` | F (boot-set/chunk config) | +1 forbidden-prefix line |
| `docs/USER_GUIDE.md`, `docs/ARCHITECTURE.md` | D, E | appended sentences |

No `package.json`, `ci.yml`, keymap, command-manifest, or generated-artifact touches — if you
find yourself editing any of those, stop and re-read Constraint 5/11.

## Acceptance — this round's posture

- `npm run typecheck` — MUST run and be clean before your final commit.
- Scoped vitest — allowed and encouraged for this lane's surface:
  `npx vitest run src/lib/export --no-file-parallelism` (proves Constraint 4 plus your new
  tests) and your engine-side test file. Do NOT run the full suite, Playwright, `npm run build`,
  or any dev server. The bundle gate itself runs at merge/owner time; your entry-chunk argument
  is the dynamic-import-only reachability of `tiff16.ts` plus the forbidden-prefix entry.
- GLSL runs nowhere headless by default: the deep readback's GPU half is verifiable only
  in-browser (known repo truth). Structure it so everything testable without GL is pure and
  tested (quantizer, band mathematics, codec), and say plainly in your report that the GL half
  ships typechecked-but-not-executed pending the owner's in-browser pass.

**Unit tests to WRITE:**

1. `src/lib/export/tiff16.test.ts` — header/IFD structure (bits per sample [16×4], SampleFormat
   present, ICC 34675 bytes equal `srgbIccProfile()`, resolution rationals, XMP tag parity with
   the 8-bit writer for the same metadata); quantization formula table (0 → 0, 1 → 65535,
   0.5 → 32768, out-of-range clamps, alpha treated identically); PackBits round-trip on a
   16-bit row (decode-and-compare); little-endian sample order; oversize-dimensions guard
   throws; deep helper embeds profile + metadata exactly like `encodeTiffExport` does for 8-bit.
2. `tiff.test.ts` — untouched and green (the Constraint-4 refactor guard; run it, don't edit it).
3. Engine: a pure-function test for the quantize/band helpers you extract (put them in an
   importable pure spot in `CompositorReadback.ts` or a small `gl`-free helper). If you add a
   real-WebGL parity test, follow `src/engine/shaders/blend.parity.test.ts:284–286`'s pattern
   (skip cleanly when a float-renderable context is unavailable) — optional, labeled.
4. A small pure test for the dialog gating rules if you extract them (e.g. "16-bit ⇒ single
   1.0× target, estimate ineligible") into `workspace.ts`-style helpers — otherwise cover via
   the existing component-test conventions only if one already exists for ExportDialog (none
   was found at authoring; do not build a new component-test harness for this).

## Report (final message)

(1) status per work item (ADR / engine / codec / UI / docs — shipped / deviated / dropped +
why); (2) DEVIATIONS summary, each also recorded as a dated blockquote in this file;
(3) parity-decision deltas — expected **none**; say "none" explicitly; (4) proposed CHANGELOG
`[Unreleased]` entry text; (5) files touched; (6) `npm run typecheck` + scoped vitest results,
with the GL-half caveat stated plainly; (7) the entry-chunk argument (where the only import of
`tiff16.ts` sits, plus the forbidden-prefix line quoted verbatim); (8) the exact ADR filename
and its link sites.

## Open questions (owner calls — flag, do not decide)

1. **Stage-2 sRGB tagging of browser-encoded formats.** PNG/JPEG/WebP/AVIF exports remain
   untagged (browsers treat untagged as sRGB; the splice machinery in `metadata.ts` could add
   PNG `iCCP`/`sRGB` and JPEG APP2 later). ADR 0017 records it as future work — should it be
   pulled into a follow-up lane?
2. **Preset persistence of bit depth.** Export workspace presets
   (`workspace.ts:19–34`, localStorage schema) do not carry `bitDepth` in this design; a user
   saving a "print handoff" preset re-selects 16-bit each time. Additive schema change if
   wanted.

## DEVIATIONS

### Author-time falsification record (2026-08-06, before the spec was written)

> **P1 PARTIAL — exports already embed a profile, just never the stored one.** Assumed: export
> is profile-blind. Actually true: TIFF/PDF embed the generated sRGB profile
> (`encode.ts:196–199, 206–221, 298, 327, 349`; shipped IMP17-E), while
> `Document.embeddedColorProfile` reaches no export path (full consumer list in "Why this lane
> exists"). Redesigned: ADR 0017 codifies sRGB-only tagging + provenance-only stored profile,
> because import-side browser conversion (`open.ts:66–78, 126–155`) makes source-profile
> pass-through a mislabel, not a feature.

> **P2 HOLDS — with a mechanism precedent.** No 16-bit export exists anywhere in the export
> surface (all-`Uint8Array` contracts, `BITS_PER_SAMPLE = 8`, RGBA8 readback), but
> `captureRawTextureSnapshot` (`src/engine/gl/rawTextureSnapshot.ts:186–266`) already proves
> float readback under `EXT_color_buffer_float`, exactly as sweep C3 predicted
> (`imp17-sweep-brief.md:85`).

> **P3 FALSIFIED — TIFF shipped in IMP14/IMP17.** `src/lib/export/tiff.ts` is a complete 8-bit
> baseline writer with ICC/resolution/XMP tags and 339 lines of tests, wired through encode,
> dialog, and agent format enums. This lane adds the 16-bit variant beside it; it does not
> introduce the codec.

> **Casing note.** The engine file is `src/engine/Compositor.ts` (capital C); case-insensitive
> macOS tolerates `compositor.ts` in greps but imports must use the true casing.

### Implementation deviations

> **2026-08-07 — encode.ts carries the deep dispatch (imp19-common.md override).** This spec's
> File-ownership note said "prefer zero edits" to `encode.ts`; `.codex/imp19-common.md` (which did
> not exist at authoring) assigns Lane B a "16-bit dispatch" there, landing AFTER Lane F's
> static→dynamic codec-import flip. Built: one contiguous additive block after
> `encodePixelsToBlob`'s closing brace (`PixelBuffer16`, `DeepEncodeOptions`,
> `encodeDeepPixelsToBlob` — the only import site of `tiff16.ts`, via `await import()`), plus a
> one-line extension of the existing `@/lib/dimensions` import on line 1. F's hunks (the line 3–4
> static imports and the two codec call sites inside `encodePixelsToBlob`) are untouched, so the
> graft is order-independent in practice. CanvasView calls the dispatch instead of importing the
> codec, which keeps the lazy boundary in exactly one file.

> **2026-08-07 — MenuBar footprint shrank to `submitExport` only.** Assumed: edits to
> `submitExport` (:3490–3514) plus the ExportDialog prop block (:4028–4063). Actually true:
> `ExportDialog` has been lazy since IMP13 Lane B (`MenuBar.tsx:141`) and the prop block passes
> `onSubmit={submitExport}` by reference, so widening `submitExport`'s signature (4th `bitDepth`
> parameter, one `bitDepth,` line in the request literal) carries through with ZERO prop-block
> edits. No new captured binding; `MenuBar.memoDeps.test.ts` passes unmodified.

> **2026-08-07 — USER_GUIDE.md had no TIFF mention at all.** The spec's ":1675 export-formats
> passage" is a three-bullet list (PNG/JPEG/WebP) that predates the IMP14 codec additions —
> grep finds zero TIFF/AVIF/BMP/PDF mentions in the whole guide. Appended a TIFF bullet
> (bit depth + sRGB tagging + ADR link) rather than extending prose that did not exist, and one
> sentence in the Export for Web section (:31).

> **2026-08-07 — `scopedExportPixels` tail restructured per the spec's own suggestion.** The
> isolated-document construction moved verbatim into a local `isolatedActiveLayerDocument`
> helper shared by both depths ("extract the isolated-doc builder into a small local helper both
> paths call"); `opaquePixelBounds` widened in place to
> `{ width; height; data: Uint8Array | Uint16Array }` (the sanctioned "small generic" option —
> one signature line, body untouched); `cropReadbackPixels16` added as the duplicated u16 crop.

> **2026-08-07 — engine type plumbing beyond "two appended methods".** `Compositor.ts` needed
> `ReadbackPixels16` added to its existing import (line 20) and type re-export (line 41) —
> two one-line extensions flagged for the Lane A merge graft; the methods themselves are
> appended beside `readCompositePixelsSrgb` as specified.

> **2026-08-07 — quantization-formula tests live with the quantizer.** The spec's test list
> grouped the quantization table under `tiff16.test.ts`; the quantizer lives in
> `CompositorReadback.ts` (pure exports), so those cases live in
> `src/engine/CompositorReadback.deepColor.test.ts` beside the band mathematics. `tiff16.test.ts`
> covers the codec, LE order, PackBits round-trip, guards, matte flatten, and blob-helper
> profile/metadata parity against the public 8-bit path.

> **2026-08-07 — trivial anchor drift, no consequence.** `checkedRgba8BufferByteLength` ends at
> `dimensions.ts:62` (spec said :41–63); the ExportDialog matte ToggleGroup spans :837–851
> (spec said :838–847). `compositeVariant` already exists at `Compositor.ts:808` with variants
> `'full' | 'effects-bypassed'` — pre-existing, not Lane A drift.

> **2026-08-07 — infra note (tooling, not tree).** The Edit/Write tools' PreToolUse hook timed
> out repeatedly across two session windows; per the orchestrator's sanctioned workaround the
> remaining edits were applied as exact-match python3 replacements through Bash (every hunk
> asserted unique before replace, verified by git diff + scoped vitest + typecheck).
