# Local Camera Intake

Normalize an approved flat local JPEG folder into orientation-correct, plain
sRGB PNGs for the existing studio proof and watermark commands. Originals remain
byte-identical. Output names retain the original stems, including spaces and SKU
punctuation. The only pixel operation is an integer EXIF orientation permutation
of straight decoded RGB; there is no resize, colour conversion or JPEG re-encoding.
Everything runs locally with the shipped pinned decoder and no network calls.

## Commands

Use Node 24 and this checkout's npm dependencies. Output parents must already
exist; output folders must be new, physical paths outside the source folder.

```sh
npm run studio:camera -- normalize --input /approved/camera --out /new/normalized --assume-srgb
npm run studio:camera -- normalize --input /approved/camera --out /new/partial --assume-srgb --allow-held
npm run studio:camera -- verify --out /new/normalized
npm run studio:camera -- --help
```

Providing the input folder approves its candidate files for this local operation.
`--assume-srgb` is an explicit assertion for otherwise untagged RGB. It cannot
override ICC, contradictory colour evidence, ambiguous metadata, or an unsupported
colour model. A precisely qualified EXIF sRGB source needs no caller assertion.
There is no profile-import or colour-conversion option: an unknown `--profile`
argument is an operator-input error, separate from a source-image hold.

Without `--allow-held`, known container/metadata holds refuse the job before any
pixel decode, preview or output-directory creation. Stderr contains categorical
holds and source basenames, never metadata values. Partial mode emits only the
supported subset and reports every entry. Zero delivered files cannot complete.
Entropy errors and PNG size holds can be discovered during processing; these
produce held rows and block strict completion. Unexpected decoder/resource or
filesystem failures abort. Incomplete directories have no valid `COMPLETE.json`;
choose a new output folder to retry. Nothing is overwritten or cleaned up for you.

Use `npm run --silent studio:camera -- ...` when capturing logs that must omit
npm's own command-line echo. The program's error wrapper never prints underlying
filesystem errors, decoder text, private paths, or metadata values.

## Supported source boundary

- JPEG candidates have `.jpg` or `.jpeg` extensions and an actual JPEG container.
  Other extensions and subfolders receive skipped rows; subfolders are never
  traversed. Grayscale, RGB-component JPEG, CMYK/YCCK, progressive, multiscan, restart-coded and
  other unqualified frames remain held. The admitted storage model is 8-bit,
  single-scan baseline YCbCr with component IDs 1, 2, 3 and at most ten sampling
  blocks per interleaved MCU. Restart interval/sequence validation is not
  independently qualified, so every DRI-bearing source is explicitly held.
- A complete, well-formed JFIF 1.00–1.02 marker declares the YCbCr model, not an
  sRGB profile. The caller assertion is still required unless EXIF declares
  sRGB. JFIF density and embedded thumbnail are replaced by a fixed, thumbnail-free
  JFIF carrier for internal decoding; compressed scan bytes remain unchanged.
- One bounded EXIF/TIFF graph may supply main-image orientation 1–8. The main,
  EXIF, GPS, interoperability and thumbnail directories have explicit tag and
  type/count rules. Offsets, referenced extents, graph roles, duplicates, cycles,
  structural overlaps, rational denominators and ASCII terminators are checked.
  A thumbnail pointer/length pair must fit within the same APP1 segment; its
  orientation must agree with the main image. Recognized noncolour metadata,
  including bounded opaque MakerNote/UserComment/GPS fields, is removed without
  logging its values. Unknown tags are held rather than guessed.
- Without JFIF, only the exact EXIF 2.20 envelope with ColorSpace 1,
  ComponentsConfiguration `[1,2,3,0]`, interoperability `R98`/`0100`, valid YCbCr
  positioning and the baseline frame model can receive an internal neutral JFIF
  carrier. Caller assertion alone never supplies a missing colour-model proof.
- EXIF non-sRGB ColorSpace, TIFF ICC/transfer/chromaticity/gamma evidence, unknown
  EXIF versions, duplicate EXIF (including identical duplicates), ambiguous APP1
  and XMP remain held. Every APP2 payload is held, including incomplete, duplicated,
  reordered and complete ICC chunks and a profile superficially named sRGB.
  No profile name or generic metadata fallback proves colour interpretation.
- Photoshop APP13, Adobe APP14 and other unknown APP markers remain held. This
  version has no qualified Photoshop resource parser, so it does not strip an
  apparently benign APP13 while risking ICC or orientation overrides. A bounded
  COM segment is noncolour comment data and may be removed. Late APP metadata and
  unusual JPEG markers are held. Marker lengths and complete scan/end framing
  must be valid before the sanitized carrier enters the unchanged strict
  `graphicsPack` raster admission and decoder.

The decoded JPEG is transformed once through exact integer coordinates and
encoded by the existing native lossless PNG writer. Every output round-trips
through the native PNG reader and must also pass fixed downstream admission.
The PNG contains only `IHDR`, `IDAT`, and `IEND`: opaque pixels, no source JPEG,
EXIF, ICC, GPS, comments or private paths. Its sRGB interpretation follows the
explicit admitted colour basis in the report; pass `--assume-srgb` to the studio
asset command, which requires an assertion for these untagged plain PNGs.

## Files, bounds and verification

| Output | Purpose |
| --- | --- |
| `deliverables/<original-stem>.png` | Production pixels; no resampling |
| `proof/preview-NNN.png` | Actual normalized image, sampled to at most 640 px for review |
| `proof.html` | Offline gallery of all entries, dimensions and categorical holds |
| `report.json` | Source-to-output names, source/output/pixel hashes, orientation and colour basis |
| `operator.json` | **Private** local source paths and file identities for verification |
| `receipt.json`, `COMPLETE.json`, `RUNNING.json` | Artifact inventory, completion binding and incomplete-state notice |

Only delivered items have generated previews. A held row explicitly says its
pixels were not qualified; an independent original preview in private QA is not
a normalized deliverable. Share production PNGs and, if desired, the proof,
report and receipt. Keep `operator.json` and original rights/attribution records
operator-owned. Source SHA-256 in each row joins the lineage to those rights
records; metadata stripping does not remove the obligation to retain attribution.
No original JPEG is copied into the output directory.

The input/output roots and all existing path components must be physical,
non-symlink paths. Regular files must have one hard link. Special files, changed
identities, case/Unicode-equivalent names, same-stem JPEG collisions, unsafe or
reserved output names, and existing output directories are refused. Output
creation is exclusive; folder identities are rechecked. Do not modify either
folder during a run. As with the reused local filesystem helpers, this is not
a sandbox against a hostile same-user process concurrently replacing ancestors.

Limits are 200 flat entries, 32 MiB per JPEG, 512 MiB aggregate source bytes,
8,192 px per side and 16 million pixels per image, 240 million admitted pixels,
1.6 billion estimated pixel operations, 3 GiB output reservation, 15 minutes per
pass and 1.5 GiB process RSS. JPEG parsing has at most 4,096 segments and 128
scan-framing iterations (only one baseline scan can pass); EXIF has at most eight
directories and 1,024 tags. The fixed decoder caps its own allocation at 256 MiB.
Final PNGs must fit downstream's 32 MiB source limit; unusually noisy lossless
outputs can therefore be held despite an admitted JPEG. Previews alone are
sampled. Disk space is checked before creating the new output root.

`verify` reopens unchanged originals, rebuilds the plan and every derived PNG,
preview, report and gallery, compares hashes, and checks the complete inventory.
Changing an original, operator plan, output, preview, report, marker, or file set
refuses verification. A completion marker by itself is not a fresh verification.

## Existing downstream commands

Use the actual normalized originals as ordinary input:

```sh
npm run studio:proof -- prepare --input /new/normalized/deliverables --out /new/client-proof
npm run studio:proof -- verify --proof /new/client-proof --input /new/normalized/deliverables
npm run studio:assets -- mark --input /new/normalized/deliverables --logo /approved/logo.png --anchor bottom-right --inset 12 --opacity 75 --out /new/marked --assume-srgb
npm run studio:assets -- verify --out /new/marked
```

No native app bundle, pinned producer, or existing test is changed. See
[the implementation record](../.codex/camera-intake.md) for qualification and
the integration owner's remaining publication work.

## Frozen corpus qualification

The external 2026-11-06 fixture contains 26 licensed real files and 20 synthetic
controls, frozen independently before implementation. **Nine real files deliver,
all already eligible; zero real files are newly admitted.** Eight synthetic
orientation controls are newly admitted. The other 17 real and 12 synthetic
files remain held. These limits are part of the result, not a claim that all
camera JPEGs now work.

| Real source IDs | Refusal evidence |
| --- | --- |
| `real-001` | Malformed EXIF ImageUniqueID shape; also unsupported APP4, APP5 and APP11; orientation 3 remains held |
| `real-002` | Unknown TIFF tags, alongside valid orientation 6 EXIF |
| `real-003` | Progressive JPEG |
| `real-004`–`real-008` | Photoshop APP13 |
| `real-009`, `real-010`, `real-012`, `real-013` | Photoshop APP13 and embedded ICC |
| `real-011` | Unsupported EXIF colour declaration and embedded ICC |
| `real-014`, `real-015` | Embedded ICC |
| `real-016`, `real-017` | Unsupported APP metadata and embedded ICC |
| `real-018`–`real-026` | Delivered; already eligible plain baseline sources |

The synthetic holds cover duplicate/conflicting EXIF, malformed TIFF offsets and
headers, five ICC assembly/conflict variants, Adobe colour conflict, CMYK and
truncated entropy. A complete embedded profile named sRGB stays held.

The same-decoder independent Pillow-transpose oracle checked all 70,646,954
delivered pixels across 17 files with zero differences and all eight orientations.
Pillow's own JPEG decoder and macOS ImageIO separately checked dimensions and
appearance; decoder-to-decoder JPEG rounding is not claimed byte-identical.
Actual normalized originals passed ordinary downstream proof preparation,
verification and approved-original collection; all 17 collected PNGs retained
byte identity. Original rights records and private reference/hold previews are
retained with the external research evidence.

Unsafe input names (including commas and `#`) or case/Unicode-equivalent names
abort the entire folder, including in partial mode. The error is categorical;
source metadata and filesystem paths are not printed. Verification requires the
original physical input and output locations; moving a sealed folder invalidates
that local verification binding.

## Opt-in Appearance Review

`normalize` and `verify` above retain their exact behavior. A separate route
prepares a native-size opaque capture of the original JPEG's **displayed SDR sRGB
appearance in the pinned local Chromium renderer**. It does not claim source-byte
exact managed conversion or a guaranteed hardware display match. It never crops,
resizes, enhances, or re-encodes to JPEG. Canvas is used only as an opaque native
sRGB capture surface, not as a layer compositor or alpha-preserving image pipeline.

```sh
npm run --silent studio:camera -- appearance-prepare --input /approved/camera --out /new/prepared --assume-srgb --allow-held
npm run --silent studio:camera -- appearance-publish --prepared /new/prepared --approval /operator/appearance-decisions.json --out /new/published
npm run --silent studio:camera -- appearance-verify --out /new/published
```

The sequence is explicit:

1. Preparation preflights the complete container, profile and entropy before
   Chromium receives bytes. Without `--allow-held`, any preflight hold refuses
   the folder. Partial preparation reports every hold and requires a candidate.
2. Open `review.html` locally. Every candidate, held source and skipped entry stays
   in the overview. Open a photo’s **Review** section to load just that native
   source/candidate pair; unopened pairs request no PNG bytes, even when scrolled
   into view. Use Tab and Enter or Space to open a section. Inspect
   original-decoded display versus candidate and their native dimensions.
   Both files represent the same captured raster;
   this is a capture/encoding comparison, not an independent color oracle.
   Fit-to-window presentation is labeled; the native links open the full PNGs.
3. Check only appearances you approve and use **Save Appearance Decisions**.
   Every checkbox begins unchecked and unavailable until its pair loads. Loading
   is not approval or proof that a human inspected the image. A failed or unopened
   pair stays held when saving. Each checkbox and native link names its generated
   photo ID and purpose; it reveals no original filename. The saved JSON binds every candidate to its
   source/profile hashes, dimensions, renderer, transformation, pixel hash and
   PNG hash, plus the whole prepared report. Keep the decisions file outside
   the prepared directory. An unedited all-hold template cannot publish.
4. Publish consumes those exact decisions, freshly verifies the preparation
   against unchanged sources, and copies only approved PNGs byte-identically
   into an exclusively created empty folder. Verification may repeat the
   capture; publication copies the approved bytes, never substitutes new pixels.
5. Run `appearance-verify`, then use `published/deliverables` with the ordinary
   `studio:proof` and `studio:assets mark` commands above.

Preparation is **not publication**. Its `deliverables` directory contains only
review candidates; the prepared marker does not authorize their release.
Publication has a separate `published` marker and approval-bound inventory.
Failure leaves no valid completion marker; failures after folder creation receive
`failure.json`. A zero-candidate or zero-approval job cannot complete.

### Review presentation compatibility

Fresh preparation uses the on-demand review. Verification also retains the exact
frozen `770f245ca` HTML/script pair used by the valid appearance-release
qualification. It recognizes an exact script version, then regenerates that
version’s HTML and every other artifact through the same byte, receipt and
inventory checks. Mixed versions, edited HTML/scripts and unknown versions are
refused, including when someone recomputes their unsigned receipt hashes.
No prior proof, approval, source, renderer identity or PNG is rewritten or resealed.

Earlier pre-release prepared folders whose HTML predates that frozen canonical
pair remain refused. In particular, the original `initial-prepared-1` operator
pilot is historical evidence, not a current publishable preparation. Prepare to
a new folder and inspect the new proof; do not patch or re-sign the old gallery.
The exact strict `normalize`/`verify` outputs and the frozen canonical appearance
publications retain their verification behavior. This compatibility changes only
review presentation, not capture, admission, image quality or decision bindings.

Shareable files use opaque photo IDs. `operator.json` alone retains source names,
absolute paths and local file identities; keep it private with the original
license/attribution records. No source JPEG, EXIF value, ICC description, personal
metadata or source path is copied into the gallery, report or PNG. Profile and
source hashes remain useful joins to private rights records. Moving source,
prepared, approval or published files invalidates local verification bindings.

### Demonstrated appearance subset

- Complete 8-bit three-component YCbCr SOF0 or ordered SOF2 JPEG, component IDs
  1/2/3, chroma sampling 1×1 and luma 1×1, 1×2, 2×1 or 2×2. Baseline remains one
  interleaved scan. Progressive DC/AC initialization and each refinement must be
  ordered and complete through bit plane zero. Both selector nibbles stay within
  0–3. DC-first scans use the DC selector; AC scans use the AC selector; DC
  refinement uses neither. Unused selectors do not require a table or a zero
  value ([T.81, B.2.3 and Annex G](https://www.w3.org/Graphics/JPEG/itu-t81.pdf)).
- Every expected MCU/block, Huffman code, magnitude bit, refinement bit and EOB
  run is consumed. Stuffing, spectral runs, final all-one padding, immediate
  marker boundaries, tables and final coefficient coverage are validated.
  Missing scans, coarse-only streams, truncated entropy with a restored EOI,
  extra entropy, arithmetic/hierarchical/restart streams and other sampling hold.
- One bounded EXIF graph supplies main-image orientation. A different thumbnail
  orientation is ignored only for a distinct IFD1 with JPEG compression, a
  disjoint offset/length extent and a fully validated inert JPEG. Aliases,
  conflicting primary evidence and incompatible/duplicate structures hold.
  Unknown TIFF tags—including private IFD0 tags—remain holds.
- JFIF or the precise existing EXIF YCbCr envelope establishes the storage model;
  a single fully bounded Adobe version-100 transform-1 marker with zero flags is
  also understood. Contradictory Adobe markers hold. Unknown APP/IPTC/XMP data
  remains held; software names do not confer authority.
- ICC chunks must be complete, unique, ordered and consistently numbered.
  The supported profile subset is monitor/scanner RGB with XYZ PCS, v2/v4,
  D50 header illuminant, bounded nondegenerate matrix colorants summing to D50,
  and D50 media white (or the documented v2 native-D65 convention). Channel TRCs
  support bounded `curv` identity/gamma/monotone tables and validated `para`
  functions 0/3/4 with endpoints and continuity. Descriptive fields are bounded
  and never used to recognize a color space. Exact shared tag payloads are allowed;
  duplicate tags, partial overlaps, unsupported/private tags, adaptation matrices,
  LUTs, CMYK, malformed and truncated profiles hold. Other white conventions hold.
- V2 monitor profiles additionally support bounded optional `vued`, `view`,
  `lumi`, `meas` and `tech` metadata. Each tag must have its prescribed type,
  exact fixed size where applicable, zero reserved fields and valid tagged span.
  Viewing and measurement XYZ values must be nonnegative, with positive viewing
  illuminant/luminance Y. Known illuminants are 1–8, measurement observers 1–2,
  geometry 0–2 and flare 0–100%. The standard Unknown value 0 for observers
  and illuminants remains held under this known-values-only support policy. Technology is limited to the standard display
  signatures `CRT `, `PMD `, `AMD `, `vidm` and `pjtv`. Viewing descriptions
  support terminated ASCII with optional Roman ScriptCode and no Unicode field.
  These are deliberately narrower support choices under the
  [ICC v2 definitions](https://www.color.org/ICC-1_1998-09.PDF).
  The same optional signatures in v4/scanner profiles, other technologies and
  description encodings remain held. V4 luminance/viewing-condition rules are
  not applied to v2. All original profile bytes reach the pinned renderer;
  metadata never substitutes for matrix/TRC validation or appearance review.
- EXIF sRGB alongside ICC must agree numerically with the supported sRGB matrix
  and transfer curve. Uncalibrated EXIF requires a supported ICC; contradictory
  R98 interoperability evidence holds. `--assume-srgb` applies only when no
  embedded evidence supplies or contradicts color interpretation.

This is intentionally narrower than all JPEGs Chromium can display. The frozen
negative corpus demonstrates that successful browser decoding cannot bypass it.

### Runtime and artifact bounds

Use the existing pinned npm/Playwright installation and its installed native
Chromium. macOS and Linux process-group teardown are prerequisites; Windows
refuses until equivalent descendant cleanup is qualified. No native decoder,
new dependency, service, socket listener, provider or network access is added.
The worker receives only bounded bytes and dimensions over local IPC. Its blank
page is offline, blocks all network requests and service workers, has a restrictive
CSP, and has no filesystem binding. Browser startup uses a sanitized environment,
fixed flags and the public pipe launcher. Local executable and worker hashes,
Playwright version, browser version, platform, architecture and flags are recorded.

The existing folder/source/pixel/output bounds still apply. Appearance adds a
1 MiB metadata cap, 256 KiB ICC cap, eight ICC chunks, 32 ICC tags, 4,096 TRC
samples, 64 scans, 600 million counted entropy operations and 30 seconds per
entropy pass. Aggregate scan-weighted work is bounded at 1.6 billion operations.
Each capture has a 768 MiB Node heap cap, a 40-second independent worker deadline,
a 45-second parent deadline and a five-second termination check. The parent
registers the browser's spawned PID and confirms it through CDP before decode;
it owns both process groups. IPC disconnection independently stops the worker.
No completed capture is accepted before browser closure and worker exit.

Final PNG encoding uses the existing canonical RGBA writer and native reader.
Alpha must be 255 everywhere, dimensions must match native oriented dimensions,
and the PNG must pass the unchanged downstream admission. Output contains only
IHDR/IDAT/IEND. The actual pre-existing strict decoder supplies the report's
`actualStrictConsumer` classification; synthetic and derivative inputs never count
as newly released real photos in the qualification report.
For prepared candidates this is the actual decoder result; held/skipped rows use
`null` because that baseline decode was not attempted. The separate census command
tests the baseline for every bounded original without rendering appearance output.

The original frozen qualification demonstrates nine newly admitted candidates:
two of the initial 26, none of the remaining 106, and seven of the separate nine
progressive photos. Those nine have independent native Pillow/LittleCMS
comparison, inspected visual pairs, and ordinary proof/mark compatibility.
The optional v2 metadata and unused-selector extension is qualified separately
against unchanged originals and full-resolution appearance references.
Automated technical qualification and an agent exercising the local review and
publication controls do not establish human inspection or customer consent.
An operator must still approve the exact appearance for an actual delivery.
