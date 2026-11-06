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


## Qualification hold and repair — 2026-11-06

The first receipt above is historical. Integration held qualification after a
zero DQT element in the exact adversarial JPEG passed the full CLI and received
a verified PNG. The unmodified image decoded at pixel (0, 0) as [0, 39, 118];
changing that quantization element to zero changed it to [87, 126, 205]. A
successful decoder return did not establish valid ingress.

This continuation starts from clean `codex/bulk-delivery-pack-20261106` at
`1a3bbf36d41d20b37465cd81fc17d6de30d5e238`. Root remains this lane's owner;
Terra implemented only the bounded JPEG parser/tests, Sol reviewed read-only,
and Luna independently qualified external artifacts. Current exposed/catalog
routes are Terra `gpt-6.1-terra`, Sol `gpt-6.1-sol`, Luna `gpt-6-luna`.
All changes stay in `scripts/graphicsPack/**`, this spec and the guide. No
merge/rebase/push, data-merge/intake or central-file edit, dependency change,
paid call or source download occurred.

### Material findings and repairs

The complete frozen review was read:
`Photo Editor Research/astra-lanes/integration-20261106/bulk-delivery-pack-1a3bbf36d-claude.txt`.
Its source-only “mergeable” verdict did not qualify decoder behavior. The new
review and executable controls establish these changes:

1. `jpegAdmission.ts` validates every complete compound DQT definition against
   ITU T.81 Annex B Table B.4: baseline precision zero, destinations 0–3 and
   all 64 elements 1–255. Invalid precision, zero values anywhere, missing or
   extra elements and invalid/unresolved frame references fail before decode.
2. Compound DHT definitions now check baseline class/destination, lengths,
   code counts, valid DC/AC symbols and required scan references. Strict
   jpeg-js otherwise silently interprets class 2 as AC. Post-scan definitions
   are refused. Marker/scan walks remain bounded by the admitted 32 MiB input
   and 4,096 marker segments; compound loops consume bounded segment lengths.
   Valid multi-table definitions, JFIF/COM and existing supported metadata remain.
3. The absolute-path, pretty-printed saved manifest is schema/byte checked
   before source work or output creation. Expansion past 1 MiB or a resolved
   path beyond 4,096 characters fails early, fixing the frozen review's
   concrete late-failure finding without raising the cap.
4. pngjs alone accepts excess scanline data, broken Adler checksums and
   trailing compressed bytes. `decodedOutput` now validates a strict bounded
   zlib stream before pngjs: exact decoded length, checksum and complete
   compressed-byte consumption. IDAT collection uses a single input-sized
   buffer, without retaining one object per chunk.
5. `verifyRows` consumes recomputable pixel evidence: actual white padding,
   nonwhite/opaque counts and digest. Recorded oracle evidence must contain
   nine samples and integer maximum error 0–1. Rewriting output/pixel hashes
   alone cannot bypass the padding check. Full-frame geometry, linear-light
   compositing, no-upscale and native-color checks are unchanged.

The other frozen-review item is an explicit scope limit: `--verify` does not
reopen masters, and unsigned hashes cannot authenticate a coordinated rewrite.
Tests now prove both simple saved-manifest tamper rejection and the intentional
source-independent behavior after original bytes change. Original-dependent
oracle samples remain render-time evidence, not independently rerun proof.

### New evidence only

Let `R` denote:
`/Users/josenunez/Projects/Photo Editor Research/bulk-production-20261106/delivery-pack/repair-20261106T173639Z`.
All new images, manifests, scripts, logs and receipts are under `R`. Original
prior-run evidence is untouched, and negative attempts are retained separately.

### Final CLI and independent image evidence

Final source snapshots are the `before`/`after` maps in each `R/*-002-receipt.json`;
all are stable. The commands recorded there use the actual npm entry, not an
alternate renderer. The evidence wrapper's own exit is separate from the npm
subprocess `exitCode`.

| Normal CLI pack | Planned / delivered / withheld | npm exit | Independent result |
| --- | --- | --- | --- |
| `frozen-dqt-002` | 2 / 1 / 1 | 2 | Exact original delivered; exact zero-DQT asset withheld, no corresponding file |
| `frozen-geometry-002` | 6 / 6 / 0 | 0 | Same-basename red/blue native, half-size and wrong-aspect: every pixel delta 0; native exact |
| `frozen-controls-002` | 4 / 4 / 0 | 0 | Native libjpeg RGB, gray, valid combined two-table DQT, native quality-1 Q=255 all pass |
| `frozen-real-002` | 72 / 70 / 2 | 2 | All 70 outputs and 24 source previews decode; 2 original upscale refusals retained |
| `frozen-probes-002` | 15 / 9 / 6 | 2 | All 9 outputs pass; too-small and subpixel panorama refusals retained |

The exact mixed command uses the original
`review/adversarial-pack/fixtures/manifest-dqt.json` and writes only to the new
`R/frozen-dqt-002`. `permissive-native-decoder-001.json` reproduces [0,39,118]
versus [87,126,205] with strict jpeg-js alone. Production ingress withholds the
mutant as `jpeg-invalid-quantization-table`; `output`, `outputSha256`, `checks`
and `source` are null and bytes zero. `frozen002-independent-check.json` checks
both this refusal and all six collision/geometry deliveries. The original's
native PNG differs from Pillow by max 2 / mean 0.541667, within the unchanged
JPEG max 12 / mean 4 contract.

`jpeg-admission-independent-001.json` records the independent positive controls:
RGB and compound max 3 / mean 0.541504; grayscale max 1 / mean 0.065430; native
Q=255 max 2 / mean 0.465902. Compound and separate tables produce identical PNG
pixels and output SHA-256. Legal table ranges were not narrowed.

`frozen-real-independent-002.json`: 24 distinct licensed originals and 72 planned
rows, 70 delivered, 19,585,668 delivery bytes, 55,609,344 opaque pixels and
19,066,432 verified white-padding pixels. Across 1,890 sampled channels, max
error 1 / mean 0.055 / p95 1. Full npm process wall is 25.1819 s; CLI wall
24.703 s. `native-full-pixel-002.json` rechecks every RGB value of the real
1600 × 1200 native table: 5,760,000 comparisons, max 3 / mean 0.106388.
No threshold changes. Source licenses and content match the original corpus.
`normal-verify-002.json` records separate final `npm run graphics:pack -- --verify`
runs: mixed JPEG 2, geometry 0, real 2, constructed probes 2 and positive controls
0. Source hashes stay stable through each run; partial status never becomes complete.

`frozen-probes-independent-002.json`: 243 sampled channels, all delta 0;
36,556 delivery bytes. Full-pixel native lettering, low-alpha white compositing
and checker each compare 589,824 RGB values, all exactly equal. The unchanged
source/target/color binding and geometry checks run independently through
Pillow/NumPy; none imports the production TypeScript. `frozen-output-parity-002.json`
also shows all 94 real PNGs, 12 constructed-probe PNGs and 8 geometry PNGs byte-identical
to earlier outputs. That is parity evidence, not a substitute for quality checks.

Root viewed the final real contact sheet, actual native table, actual worst-aspect
cup and constructed lettering contact sheet. The complete product silhouettes,
straight edges, neutral/color separation and intended padding are preserved.
The reduced cup's main label is readable; fine print is not universally legible.
`root-visual-001.json` and `root-visual-probes-002.json` separate these sampled
quality observations from technical validation and make no creative/channel
approval claim.

### Extra stress control retained as a diagnostic

A table-only rewrite setting every Q to 255 while retaining quality-89 entropy
produced a large Pillow disagreement (max 255 / mean 112.786), despite valid
table syntax. The failed comparison remains in
`q255-synthetic-stress-negative-002.json`; it is not relabeled a positive
Pillow quality pass. An independent direct floating cosine IDCT, rounding and
clamping agrees with the product's RGB at max 2 / mean 0.003499. Mathematical
preclamp samples span roughly -9,004 to 9,654. Official libjpeg range-limit code
documents masked wraparound for such extreme inputs:
https://raw.githubusercontent.com/libjpeg-turbo/libjpeg-turbo/main/src/jdmaster.c.

`jpeg-q255-idct-diagnostic-001.cjs/.json` and `final-review-addendum-002.txt`
retain the diagnostic and source references. The experiment reuses jpeg-js's
coefficient parsing, so it isolates IDCT behavior rather than independently
validating all entropy semantics. No product color defect was established by
this stress result. The normally encoded Q=255 control passes Pillow; no range
restriction or pass-threshold relaxation was added.

### Checks, mutations and remaining gaps

- 110 focused/reused tests passed in eight files (47 owned plus 63 PNG writer,
  decoder, marketplace layout/render checks), `focused-restored-003.log`.
  After the IDAT memory change, all 47 owned tests pass again in
  `focused-final-004.log`; independent Sol review also reran all 47.
- Four source mutations fail targeted tests: zero-DQT guard, invalid unused DHT
  class, strict output inflation and consumption of disk evidence. Every file
  was restored byte-identically, with before/restored SHA-256 in
  `mutations-002.json`. JPEG guard mutations match the final source. The inflate
  mutation predates only the buffer-memory optimization; final tests exercise
  the retained guard. The first DHT mutation survived because the fixture also
  failed missing-reference checks; a valid referenced set plus malformed unused
  definition now isolates and kills the class mutation. Both attempts are kept.
- Owned TypeScript and ESLint and repository import checks pass. Final Sol
  review has no material finding; the first source-review receipt and the
  revision-2 addendum are separate and source-hashed.
- `verify:quick` is still not green: 37 app TypeScript errors; standard script
  typecheck has 43 errors. Both exact commands were rerun at detached baseline
  `1a3bbf36d`; every diagnostic is identical. Baseline checkout was removed.
  `exact-baseline-reproduction.json` and `guard-baseline-attribution.json`
  contain counts, commands, timing and unchanged-file hashes. No lane diagnostic
  or unrelated repair is hidden.
- Docs check stops at the unchanged missing SECTION MAP in
  `scripts/generalImageWorker/service.ts`; comments check retains the same four
  violations in unrelated files. Central indexes/changelog/PLAN remain reserved
  for integration. No combined landing gate, browser editor, hosted or provider
  qualification is claimed.
- Admission remains bounded structural/table validation plus the strict capped
  decoder, not a full JPEG entropy-semantic conformance validator. Unsigned
  coordinated receipt rewrites, source-dependent re-audit and active same-user
  directory races retain the documented limits. Unsupported metadata-rich or
  progressive inputs, transparent delivery, cropping and archives remain gaps.

The original zero-DQT qualification hold is repaired and reproduced through the
normal mixed entry. Integration still owns the combined repository gate and
release decision. The positive controls and real-image quality evidence above
do not widen that claim.
