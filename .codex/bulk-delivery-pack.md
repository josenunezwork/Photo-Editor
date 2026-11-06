# Local graphics delivery pack

## Prospective acceptance — 2026-11-06, before implementation

Read `AGENTS.md`, `CLAUDE.md`, `PLAN.md`, the spec-authoring playbook, PNG
decoder/writer, marketplace decoder and antialiased resampler before editing.
Baseline: clean `codex/bulk-delivery-pack-20261106` at
`acda64a609c362ff0a0e3c5819718aeb7a43bb28`. Astra is the sole implementation
owner. Read-only Luna discovery is permitted; review may be read-only Sol.
Current model catalog resolves Astra to `gpt-6-astra`, Luna to `gpt-6-luna`,
and Sol to `gpt-6.1-sol`. No sibling-owned files, push, rebase or merge.

Owned paths: `scripts/graphicsPack/**`, `scripts/graphics-pack.ts`,
`docs/GRAPHICS_PACK.md`, this receipt, and one additive package script.
No browser imports of the new tool, dependencies, build/budget changes, paid
calls, asset downloads or product model calls. Owner explicitly reserves all
central indexing/changelog/plan edits for the integrator, overriding the normal
index requirement for this lane.

### Contract to prove

- Normal entry: `npm run graphics:pack -- --manifest <json> --out <new-folder>`.
  Cartesian product of approved, SHA-bound local PNG/JPEG masters and named
  exact dimensions. Strict manifest schema; explicit sRGB assumption and explicit
  white background on every target. V1 intentionally supports opaque white PNG
  delivery only. No crop, trim, stretch, upscale, generation or policy claims.
- Direct original-to-target uniform contain transform through repository
  `resampleComposite`: linear-light, premultiplied, antialiased tent. Integer
  translation keeps native-size delivery exact (opaque inputs); fractional
  extents are never independently rounded into a squeezed rectangle.
- Reject malformed/ambiguous colour, orientation and animation containers;
  enforce compressed bytes, dimensions, decoded pixels, resampler scratch/work,
  planned rows and worst-case disk bounds before corresponding allocation/work.
- Exclusive fresh output folder, safe deterministic filenames independent of
  user path syntax, no overwrite or symlink traversal, no writes to originals.
  Interrupted output lacks completion evidence. Partial results disclose every
  withheld row and return nonzero. Retrying requires a fresh folder.
- Re-read actual disk PNGs with independent pngjs decoder, verify dimensions,
  opaque alpha, exact encoded pixel preservation, white padding, and independently
  computed sample pixels. Publish source/target/output hashes and a separately
  computed on-disk verification digest. Navigable local labeled HTML proofs show
  original previews, delivered outputs, reasons, counts, and technical-only scope.
- Tests: success, PNG/JPEG, downsize/native/wrong aspect, too-small, low alpha,
  coloured edges/lettering, ICC/EXIF/APNG/malformed containers, bounds/panorama,
  filename collision/unsafe ids, existing paths/symlinks/retry/partial and tampering.
  Restore source mutations byte-identically and require focused failures.

### Qualification declared before results

Use >=24 distinct real local licensed images from the existing marketplace
research corpus, >=3 exact targets and >=72 planned real rows through the
documented npm entry. Record original license/attribution metadata and hashes;
private research scope is not creative or channel approval. Separate constructed
adversarial probes from real images. Include native, reduced and wrong-aspect
targets plus deliberate too-small and low-alpha/multicolour probes. An independent
Pillow pass must read every delivered disk PNG, verify source/target binding,
format/dimensions/alpha/padding, compare geometry and selected linear-light pixels,
and record worst aspect and visual sample/contact-sheet evidence. Record actual
wall time, output bytes and seconds/output; claim no designer time savings.

All measured/private inputs, reports, images and logs live outside git at
`/Users/josenunez/Projects/Photo Editor Research/bulk-production-20261106/delivery-pack`.
Run focused tests, relevant guards and `npm run verify:quick` serially before a
scoped commit. Full combined landing gate belongs to integration. Finish with
commands, evidence paths/counts, gaps, branch SHA and clean git state.

## Actual receipts

### Implementation and review

Delivered `npm run graphics:pack -- --manifest … --out …`, the separate
`--verify` entry, strict source/target manifest, sequential original-to-target
rendering, explicit white PNG delivery, exclusive publication, per-row JSON,
local HTML contact sheet/proof, SHA256SUMS, independent disk verification and
completion marker. Guide: `docs/GRAPHICS_PACK.md`. No source/runtime/build/budget
or dependency changes; the only existing file edited is the additive package
script. No push, merge or rebase. Astra/root owns every implementation edit;
Luna only discovered/read/verified, Sol reviewed read-only.

Sol review found and root fixed unchecked PNG text/time chunks, unchecked
baseline JPEG scan fields/repeated scans, ambiguous JPEGs without JFIF, output
dimensions checked after decoder allocation, and failed exclusive-write cleanup.
All have focused regression coverage. Final source-only review reports no
unresolved findings from those issues. Static symlinks/collisions are refused;
an actively hostile process with the same user identity racing ancestor-directory
replacement remains outside the exclusive-local-folder operating assumption.

> **DEVIATION (implementation, 2026-11-06):** V1 deliberately uses the existing
> white compositor instead of adding a transparent resampler. Every target must
> explicitly select white. Supported JPEGs are single-scan baseline; progressive,
> all EXIF/ICC/XMP/Adobe metadata and unhandled PNG chunks are refused rather than
> guessed. No auto-crop, explicit crop or archive feature is added. The approved
> frame is the input; normalization is a separate reviewed operator action.

### Reproducible evidence location and normal entry

All private images, manifests, license records, scripts and measured logs are
outside git. Let `E` below denote:

`/Users/josenunez/Projects/Photo Editor Research/bulk-production-20261106/delivery-pack`

Actual run commands (the guide's normal entry; no alternate renderer):

```bash
PACK_EVIDENCE="/Users/josenunez/Projects/Photo Editor Research/bulk-production-20261106/delivery-pack"
/usr/bin/time -lp npm run graphics:pack -- --manifest "$PACK_EVIDENCE/real-manifest.json" --out "$PACK_EVIDENCE/real-pack-001"
/usr/bin/time -lp npm run graphics:pack -- --manifest "$PACK_EVIDENCE/probe-manifest.json" --out "$PACK_EVIDENCE/probe-pack-001"
npm run graphics:pack -- --verify "$PACK_EVIDENCE/real-pack-001"
npm run graphics:pack -- --verify "$PACK_EVIDENCE/probe-pack-001"
```

The two existing output folders intentionally cannot be reused. For a new
qualification run choose new output names. The timing commands' stdout/stderr
are retained in `E/logs/real-pack-001.log` and `E/logs/probe-pack-001.log`.
Both render commands and both verification commands exited **2**, correctly
retaining their partial status. `E/logs/manual-entry-checks.json` additionally
records a 3/3 success run and verification (exit 0), existing-folder retry (1),
and SIGTERM after RUNNING: no completion marker and verification exit 1.

### Real-image qualification

24 distinct original local ABO JPEG masters, 24 distinct SHA-256 values, across
three targets: 512 × 512, 768 × 384, and 1600 × 1200 px. **72 planned, 70
delivered, 2 withheld**. All delivered files passed independent Pillow decoding,
exact dimensions/PNG format/opaque alpha, source/target/output hash binding,
uniform no-upscale geometry and full white-padding checks. The two large-target
refusals were `abo_shoes_61Ug5eQOsbL` and `abo_finering_71Iqn-08JuL`, both
`upscale-required`; no mismatch was promoted to pass.

Sources were the existing `marketplace-bench/downloads/abo-white` corpus, with
CC BY 4.0 / Amazon.com attribution from its local `LICENSES.json`. The selected
records, source URLs, licenses, original sizes and hashes are retained in
`E/real-source-licenses.json`; source bytes matched every selected record. This
was private research qualification authorized by the owner, not channel or
creative approval. No source downloads or normalization were performed.

- Wall including npm startup: **24.06 s**, **0.344 s/delivered output**.
- CLI wall through final verification: **23.628 s**, **0.338 s/output**.
- Delivery bytes: **19,585,668** (source previews/reports excluded).
- Report processing phase: 21.763 s / 0.311 s per output; excludes final
  report/proof/digest publication and is labeled accordingly in the guide.
- 55,609,344 opaque delivery pixels; 19,066,432 white padding pixels checked.
- Independent sampled RGB deltas: 1,890 channel comparisons, max **1**, mean
  **0.055**, p95 **1**. Every output was independently decoded and checked.
- Worst aspect mismatch: drinking cup source aspect 0.4375 to wholesale aspect
  2.0 (4.5714 ratio), scale 0.15; preserved frame with white padding.
- Native 1600 × 1200 table: exact identity geometry. Full independent comparison
  of 5,760,000 RGB channel values against Pillow source decoding measured max
  **3**, mean **0.106388**, p95 **1**. This is a decoder-method difference,
  not byte identity across JPEG decoders. Predeclared independent JPEG limits
  were max 12 / mean 4; native PNG limits were max 1. No thresholds were revised
  after observing data.

### Constructed adversarial qualification (separate from real images)

Five deterministic local probes: multicolour lettering with coloured frame edges,
transparent alpha 0/1/2/3/4/8/16/32/64/128/192/255 bands, fine black/white checker,
32 × 24 too-small image, and 8192 × 1 panorama. Three targets: 512 × 384 native,
256 × 192 downsize, 256 × 256 wrong aspect. **15 planned, 9 delivered, 6 withheld**:
the small input needed enlargement for every target, and the panorama projected
below one pixel for every target. Both refusal classes remained withheld.

All nine delivered files passed independent PNG/dimension/hash/alpha/padding and
content checks. All 243 sampled RGB comparisons had delta **0**. All three native
PNG probes also matched every RGB channel exactly after independent linear white
compositing: 589,824 values per probe. Delivery bytes **36,556**; process wall
**0.84 s**, CLI full wall **0.402 s**, **0.0447 s/output**. No external inference.

Independent scripts and receipts (none imports product TypeScript):

- `E/verify_pack_independent.py`; `E/qualification/real-pack-001-independent.json`
  and `probe-pack-001-independent.json`, corresponding `.log` files.
- `E/native_full_pixel.py`; `E/qualification/native-full-pixel.json` and `.log`.
- Pillow 11.3.0 / NumPy 1.26.4; real verification 1.504 s, probe 0.031 s.
- Representative PNG sheets in `E/qualification/*-representatives.png`; HTML
  proofs in both pack directories. Root inspected real native and worst-aspect
  delivery plus lettering/downsize/wrong-aspect/low-alpha proof samples.
- Offline headless Chromium opened both HTML proofs, counted 72/15 labeled case
  cards and followed delivery links to their actual 512 × 512 / 512 × 384 files.
  `E/visual/browser-proof-check.json` and `*-proof.png` retain that evidence.

### Focused checks, mutations and baseline limits

- `npx vitest run scripts/graphicsPack … --no-file-parallelism`: **32 new tests**.
  PNG decoder/formats/writer and marketplace layout/render reuse: **82 tests**.
  Total **114 passed in 8 files**, serialized. `E/logs/focused-final.log`
  records the earlier 107-case run; `E/logs/render-reuse.log` records six render
  tests; `E/logs/focused-owned-final.log` records the final 32 owned tests after
  adding the pre-allocation spy regression and saved-manifest replay check.
  The first command also named a nonexistent `resample.test.ts` filter; no such
  suite is claimed. The actual resampler is covered by layout/render and new
  independent pixel checks.
- Isolated owned TypeScript, owned ESLint, and `npm run lint:imports`: pass.
  `git diff --check`: pass. No new dependencies or lockfile changes.
- Mutations: upscale admission, mandatory white, CRC validation, symlink guard,
  output-header admission before decoder allocation.
  Each focused test failed (exit 1); every source restored byte-identically.
  `E/logs/mutations.json` stores restored SHA values and each corresponding log.
- `npm run verify:quick` is **not green**: it stops at **37 existing app TS
  diagnostics** across nine untouched files. `npm run typecheck:scripts` has
  **43 existing diagnostics**, reproduced exactly by an external config excluding
  only this slice. The isolated owned config passes with zero diagnostics.
- `npm run comments:check`: four existing adjacent-doc-comment violations in
  `geminiProviderRouting`, `geminiVariantRanker`, `modelContract`, and `pixels`.
- `npm run docs:check`: stops at the existing missing SECTION MAP in image-worker
  `service.ts`, before later indexing checks. The guide/spec/new script indexing
  is still intentionally reserved for the integrator by owner instruction.
- Independent attribution checked all 17 implicated tracked sources/configs/guard
  scripts against `acda64a60`: identical. App TS includes only `src` and
  `vite.config.ts`; no owned graphics files enter that check. Evidence:
  `E/qualification/baseline-guard-attribution.json`, `E/logs/final-guards.json`,
  `typecheck-*-attribution.log`, `typecheck-scripts-standard.log`, and the external
  isolated/baseline tsconfigs. No unrelated baseline repairs were attempted.

This receipt qualifies the local bounded workflow, not the combined repository
landing gate, browser editor or any hosted/provider behavior. Full integration
gate and central documentation indexing remain with the integrator. Transparent
delivery, progressive/metadata-rich inputs, cropping and archives remain explicit
feature gaps. No designer time-saving estimate or ad-policy certification is made.
