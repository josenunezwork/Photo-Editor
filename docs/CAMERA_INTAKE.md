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
+
+The synthetic holds cover duplicate/conflicting EXIF, malformed TIFF offsets and
+headers, five ICC assembly/conflict variants, Adobe colour conflict, CMYK and
+truncated entropy. A complete embedded profile named sRGB stays held.
+
+The same-decoder independent Pillow-transpose oracle checked all 70,646,954
+delivered pixels across 17 files with zero differences and all eight orientations.
+Pillow's own JPEG decoder and macOS ImageIO separately checked dimensions and
+appearance; decoder-to-decoder JPEG rounding is not claimed byte-identical.
+Actual normalized originals passed ordinary downstream proof preparation,
+verification and approved-original collection; all 17 collected PNGs retained
+byte identity. Original rights records and private reference/hold previews are
+retained with the external research evidence.
*** End Patch
