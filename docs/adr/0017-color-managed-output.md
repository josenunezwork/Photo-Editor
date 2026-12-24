# ADR 0017: Color-Managed Output

## Status

Accepted (IMP19 Lane B). This ADR codifies the conversion and tagging policy for
everything that leaves the editor as pixels, and governs the first deliverable
built on it: the 16-bit deep-color TIFF export. It is a policy record over the
already-shipped color pipeline (AGENTS.md "Color & pipeline philosophy"), not a
change to it. RAW ingest remains separately governed and unshipped under
[ADR 0011](0011-raw-ingest-wasm.md).

## Context

### The working pipeline is fixed and sRGB-bounded

Every document pins the same working contract: `workingSpace: 'linear-srgb'`,
`workingPrecision: 'float16'`, `displaySpace: 'srgb'`, relative-colorimetric
intent (`src/lib/image/colorProfile.ts:26–70`,
`createDocumentColorSettings`). Compositing happens in linear-light RGB on
RGBA16F textures when `EXT_color_buffer_float` is available, RGBA8 otherwise
(`src/engine/gl/context.ts:32, 47–52`). The transfer functions are babl-exact
and defined once: the GLSL `linear_to_srgb` / `srgb_to_linear` helpers
(`src/engine/shaders/common.ts:16–31`) use the canonical constants from
`GIMP_ALGORITHMS.md` §"Canonical sRGB ↔ linear helpers" (`0.04045`,
`0.003130804954`), applied per color channel and never to alpha.

### Import conversion is one-way and has already happened

An embedded source profile is honored exactly once, at decode time, by the
browser: `createImageBitmap(file, { colorSpaceConversion: 'default' })`
(`src/lib/image/open.ts:66–78`) applies the profile, and
`normalizeBitmapToSrgbSurface` (`open.ts:126–155`) draws the result once into an
explicit `{ colorSpace: 'srgb' }` 2D surface so the WebGL upload consumes
normalized sRGB bytes. The user is told this plainly: the profile "was
browser-converted into the editor's linear-sRGB working pipeline"
(`open.ts:312–314`).

After that point the profile bytes are **provenance metadata about pixels that
no longer exist in that space**. The complete non-test consumer list of
`Document.embeddedColorProfile` confirms it: the model field
(`src/model/Document.ts`), the `.gimpshop` archive round-trip
(`src/lib/project/gimpshop.ts:229–237, 304–316`), session recovery
(`src/lib/sessionRecovery.ts`), Library project documents
(`src/lib/library/projectDocuments.ts`), the import path itself
(`src/lib/image/open.ts`), and a PSD-export warning that the profile is
**omitted** (`src/lib/project/photoshop.ts:463–465`). No file under
`src/lib/export/**` reads it, and no color-management module (CMM, profile
transform) exists anywhere in the repo.

### Exports are not profile-blind — they already tag sRGB

Since IMP17-E, every TIFF and PDF export embeds a generated, byte-reproducible
sRGB ICC v2.1 profile: `exportColorProfile()` lazy-loads
`src/lib/export/srgbProfile.ts` (`src/lib/export/exportFormats.ts:196–199`), consumed
by the TIFF writer as tag 34675 (`encode.ts:201–221`,
`src/lib/export/tiff.ts:189–195`) and by the PDF writer as `/ICCBased`. Browser-
encoded formats (PNG/JPEG/WebP/AVIF) ship untagged.

### What was missing

The export surface was 8-bit end to end: `PixelBuffer.data: Uint8Array`
(`encode.ts:10–14`), TIFF `BITS_PER_SAMPLE = 8` (`tiff.ts:65`), and an
RGBA8/UNSIGNED_BYTE GPU readback (`src/engine/CompositorReadback.ts:46–65`)
that quantizes the float16 composite to 8 bits before any writer sees it.
IMP17 declined standalone 16-bit export and deferred it as the first
deliverable of this ADR (sweep items C3/D10). The mechanism was already proven
in-repo: `captureRawTextureSnapshot`
(`src/engine/gl/rawTextureSnapshot.ts:186–266`) does float `readPixels` from an
RGBA16F attachment under `EXT_color_buffer_float`.

## Decision

### 1. The output boundary is sRGB, produced by the engine's babl-exact encode

Every raster export carries sRGB-encoded values produced by the GLSL
`linear_to_srgb` helper (`src/engine/shaders/common.ts:16–31`) during GPU
readback. No CPU code re-implements the transfer function for pixel data; CPU
export code only **quantizes** (`u16 = round(clamp01(v) × 65535)`, applied to
color and alpha channels alike — alpha is never gamma-encoded). The CPU helper
`linearToSrgbChannel` (`src/lib/color/color.ts:17–20`, textbook `0.0031308`
threshold) stays out of every export pixel path; it feeds the ICC TRC table and
existing byte-exact tests and is not "fixed" here (the ~5e-10 delta is out of
scope).

### 2. sRGB is the only truthful output tag

Import-side conversion (above) means exported pixels are sRGB regardless of
what the source file declared. Therefore:

- Exports that can carry a profile embed the **generated sRGB profile**
  (`srgbProfile.ts`) — already true for 8-bit TIFF (tag 34675) and PDF
  (`/ICCBased`); the 16-bit TIFF joins them.
- The stored source profile (`Document.embeddedColorProfile`) is **never**
  embedded in a raster export. It does not describe the exported pixels;
  tagging with it would mislabel them. It remains provenance, round-tripped
  only by the native `.gimpshop` archive.
- No conversion into the source (or any chosen non-sRGB) space is performed at
  export. No CMM exists; building one is future work, recorded below.

### 3. Untagged documents are assumed sRGB — now normative for export

The shipped import semantics treat unmanaged sources as
"Unmanaged RGB (treated as sRGB)" (`colorProfile.ts:50–58`,
`createDocumentColorSettings` `:60–70`). This ADR makes that assumption
normative for the output boundary: such documents export exactly like sRGB
documents, tagged sRGB where the container carries a profile.

### 4. 16-bit output precision, honestly stated

The working pipeline is float16: an RGBA16F texel has an 11-bit significand, so
a 16-bit container captures everything the pipeline holds — roughly 11–12
effective bits after sRGB encoding. That is strictly better than 8 bits and
immune to the 8-bit readback quantization (`CompositorReadback.ts:46–65`), but
it is not 16 independent bits of scene information, and the feature is not
described as such.

Consequently the 16-bit path **requires** `caps.colorBufferFloat`
(`src/engine/gl/context.ts:32`): the composite is rendered through the same
sRGB-encoding readback shader into a float target and read back with
`readPixels(RGBA, FLOAT)`, band-sliced, then quantized to Uint16. On the RGBA8
fallback engine the option is **unavailable — disabled with a stated reason,
never silently degraded** to an 8-bit readback dressed as 16.

### 5. The first deliverable: 16-bit TIFF, native scale, TIFF only

The Export for Web dialog gains a TIFF-only Bit depth control (8-bit default).
The 16-bit path exports at 1.0× scale only: the size-queue resampler is an
8-bit canvas2d surface (`encode.ts` `rasterizeScaledRgba8`), and one pass
through it would silently destroy the deliverable, so the dialog locks the
queue rather than lie. The encoded-size estimate is likewise not measured for
16-bit (the preview snapshot is 8-bit). The deep codec (`src/lib/export/
tiff16.ts`) is lazy-loaded and fenced out of the entry chunk by a
`ENTRY_FORBIDDEN_SOURCE_PREFIXES` entry (`scripts/check-bundle-budget.ts`).
`bitDepth` extends only the human-only `InteractiveExportRequest`
(`src/ui/canvas/CanvasActionsContext.tsx`); the automation-visible
`ExportRequest` and reviewed-export surface stay 8-bit and unchanged.

### Future work — recorded, explicitly out of scope now

- **Stage-2 sRGB tagging of browser-encoded formats** (PNG `iCCP`/`sRGB`
  chunks, JPEG APP2 ICC) via the existing splice machinery in
  `src/lib/export/metadata.ts`. Browsers treat untagged as sRGB today, so the
  current output is not wrong — merely unlabeled. Owner call (IMP19 B-1):
  default is to leave this as future work.
- Managed display / soft-proofing.
- Export-time conversion into a stored or chosen non-sRGB space (requires a
  CMM).
- Wide-gamut working spaces (the deliberate `WorkingColorSpace` reversal
  contemplated by IMP17 sweep C3).

### CMYK output — declined, not deferred (2026-08-12)

Previously listed above as future work. It is moved here because "future work"
reads as *not yet*, and a reader deciding whether this tool fits a print
workflow deserves a decision. Three reasons, in order of weight:

**1. We cannot ship a press profile.** The transform tables dominate an ICC
profile's size, and for CMYK they are large in both directions:

| Tag | Direction | Shape at a 33-node grid | Size |
| --- | --- | --- | --- |
| `B2A0` | PCS → device | 33³ grid × 4 output channels × 2 bytes | ~287 kB |
| `A2B0` | device → PCS | 33⁴ grid × 3 output channels × 2 bytes | ~7.1 MB |

The app's entire **install-time JS budget is 1,080 kB** gzip. One `B2A0` table
is more than a quarter of it; the `A2B0` direction is several times the whole
budget, and CLUT data is high-entropy so it barely gzips. Real-world press
profiles run roughly 0.5–2 MB. Beyond size, the profiles that matter
commercially are **licensed** and not ours to redistribute. (This arithmetic is
analytic, not a measurement of a specific profile.)

**2. A separation we invent would be worse than none.** Without a profile the
only available transform is naive — `K = 1 − max(R,G,B)` with no black
generation, no UCR/GCR, and no total-ink limit. That is not a conservative
approximation of a press; it is a different image, and it would arrive at a
printer as a *file*, carrying more authority than the on-screen look it came
from. This is precisely the **CMYK Halftone** confusion (a look, not a
separation) with a deliverable attached.

**3. It is probably the wrong target anyway.** What print delivery usually
wants is **PDF/X-4 with an OutputIntent**, not a CMYK TIFF — and we already
write `/ICCBased` sRGB PDF. If print delivery is ever revisited, that is the
thread to pull, and it is a packaging problem rather than a colour-engine one.

**Soft proofing is separable and remains open**, though unfunded: it changes
what a designer can trust on screen without producing a file anyone can send.
It is not cheap either — a CMYK `A2B0` is a four-dimensional-input CLUT, on top
of lut8/lut16/mAB/mBA stage ordering, the Lab v2 (`0xff00`) vs v4 (`0xffff`)
encoding split, this repo's first WebGL2 3D-texture surface, and a new
on-demand bundle segment with a matching `scripts/sw-build.ts` predicate.

**Consequence for the product surface:** the boundary is stated in
`docs/CAPABILITY_MATRIX.md` under "Deliver For Print", in the Export dialog
beside the format list, and in the CMYK Halftone success toast (pinned by
`wholeLayerFilterRegistry.test.ts`).
- RAW ingest ([ADR 0011](0011-raw-ingest-wasm.md) no-ship stands).

## Consequences

- Print-oriented handoff gains a genuinely deeper container: smooth gradients
  survive quantization visibly better than the 8-bit path, and the file is
  correctly labeled sRGB for downstream tools.
- The policy question "which profile should exports carry?" has a recorded,
  mechanically-checked answer (sRGB, generated, byte-reproducible), so future
  format work (stage-2 tagging, new codecs) inherits a rule instead of
  re-deriving one.
- A 16-bit RGBA buffer at the Print preset (2550×3300) is ~67 MB plus ~67 MB of
  file bytes; the readback is band-sliced (≤ 32 MB scratch) so peak transient
  memory stays bounded and disclosed.
- PackBits over 16-bit little-endian photographic data can expand output
  slightly (≤ 1/128 ≈ 0.8 % worst case); accepted for writer parity with the
  8-bit TIFF path.

## Compatibility

- The existing 8-bit TIFF output stays **byte-identical**; the shared-IFD
  refactor in `tiff.ts` is guarded by the untouched `tiff.test.ts`
  expectations.
- No automation/agent surface change: no new pinned command, no catalog-pin or
  parity-decision edits, `agentExportAuthority` format grammar unchanged,
  `prepareReviewedExport` stays 8-bit.
- `.gimpshop` archive round-trip of the stored source profile is unchanged;
  the PSD omission warning (`photoshop.ts:463–465`) is unchanged.
- Export workspace presets do not persist bit depth (owner call IMP19 B-2:
  dialog-local, resets to 8-bit on open).

## Rollback

Remove the Bit depth control from `ExportDialog.tsx`, the `bitDepth` field from
`InteractiveExportRequest`, and the deep branch in `CanvasView`'s
`runCompositeExport`; the lazy codec module and the two append-only engine
methods (`readCompositePixelsSrgb16`, `deepColorReadbackSupported`, plus the
`readTextureSrgb16` readback) become dead code with no callers and can be
deleted independently. No stored schema, archive format, or automation contract
depends on any of it. This ADR then remains as the policy record, which stands
on the import-side facts alone.

## Evidence

- Working contract: `src/lib/image/colorProfile.ts:26–70`;
  `src/engine/gl/context.ts:32, 47–52`; AGENTS.md "Color & pipeline
  philosophy".
- Transfer functions: `src/engine/shaders/common.ts:16–31`;
  `GIMP_ALGORITHMS.md` canonical helpers (babl constants; never applied to
  alpha).
- Import normalization: `src/lib/image/open.ts:66–78, 126–155, 312–314`.
- Stored-profile consumer list (no export reader):
  `src/model/Document.ts`, `src/lib/project/gimpshop.ts:229–237, 304–316`,
  `src/lib/project/photoshop.ts:463–465`, `src/lib/sessionRecovery.ts`,
  `src/lib/library/projectDocuments.ts`, `src/lib/image/open.ts`.
- Existing sRGB tagging: `src/lib/export/exportFormats.ts:196–221`;
  `src/lib/export/tiff.ts:189–195`; `src/lib/export/srgbProfile.ts:143–222`.
- 8-bit-only prior surface: `encode.ts:10–14, 258`; `tiff.ts:65`;
  `src/engine/CompositorReadback.ts:46–65`.
- Float-readback precedent: `src/engine/gl/rawTextureSnapshot.ts:186–266`.
- Deferral record: `.codex/imp17-sweep-brief.md` §C3/§D10; `PLAN.md` IMP17
  deferred list.

## Evidence Limitations

- The GPU half of the deep readback (float framebuffer render + banded
  `readPixels(RGBA, FLOAT)`) is verifiable only in a real browser context —
  GLSL executes nowhere headless in this repo's unit lanes. It ships
  typechecked with its pure parts (quantizer, band mathematics, codec) unit
  tested; the in-browser pass is owner verification.
- Effective-bits claims for float16 (§Decision 4) are analytic (11-bit
  significand), not measured against a reference renderer.
- Line anchors were verified against the IMP19 round-open tree (branch point
  `c5e7ff4`, 2026-08-06) and drift as neighbours change; function and file
  names are the durable references.
