# Local Studio Assets

Produce exact transparent trim/padding or apply a supplied transparent PNG logo
to an approved flat photograph folder. Everything runs locally, with no server,
provider calls, spending or new dependencies. Originals are read only. For client
proof preparation, returned decisions and collecting approved originals, see
[Studio Proof](CLIENT_SELECTS.md). The implementation scope is recorded in
[Local Studio Bulk Jobs](../.codex/studio-bulk.md).

## Commands

```sh
npm run studio:assets -- trim --input FOLDER --padding 12 --out NEW
npm run studio:assets -- trim --input FOLDER --padding 12 --canvas 256x256 --out NEW
npm run studio:assets -- mark --input FOLDER --logo PATH.png --anchor bottom-right --inset 12 --opacity 75 --out NEW
npm run studio:assets -- verify --out NEW
npm run studio:assets -- --verify --out NEW
```

For opt-in selection between two designer-supplied dark/light variants using explicit
native critical regions and a requested minimum ratio, see
[Supplied Mark Visibility](STUDIO_MARK_VISIBILITY.md). Single-logo commands retain
their existing pixel and sealed-record behavior.

Append `--assume-srgb` only when you approve treating all selected untagged images
and the supplied logo as sRGB. PNGs with an explicit sRGB chunk need no assumption;
untagged PNGs and supported JPEGs do. This flag never overrides incompatible
profiles, orientation, animation or malformed containers. Providing the folder
explicitly approves its candidate images for this local job; it does not publish
or share them. Use Node 24 and npm from this checkout.

Append `--allow-held` to permit a partial delivery with named held rows. Without
it, any hold refuses completion. Zero delivered images always refuses completion.
Known scan-time holds refuse strict intake before any image decoding, rendering
or output directory creation. The error lists every known held name and reason,
with zero delivered and separate counts for candidates not rendered and skipped
entries. Holds discovered during pixel processing still leave incomplete output
for diagnosis.
Unknown, duplicate and missing arguments fail. All four corner anchors are
supported. Insets and padding are nonnegative integers; opacity is a percentage
from 1 through 100, including fractional values. Output parents must already exist.

## Input and transform rules

The input is flat and bounded. Names are sorted by deterministic string order;
all entries receive a numbered delivered, held or skipped row. Subdirectories
are listed but never traversed. Other extensions are skipped without reading
or copying their contents. PNG/JPG/JPEG candidates are identified by extension
and validated against actual bytes. Trim holds JPEG candidates; mark accepts
strict supported PNG and JPEG. If the supplied logo itself is inside the input
folder, it is identified and skipped as the logo, never marked as a photograph.
Case/Unicode-equivalent names and image basenames shared across extensions are
refused. Symlinks, hardlinks and special files are refused, including receipts
and the standalone logo. Use physical paths on macOS, not `/tmp` or `/var` aliases.

Source decoding uses the existing strict `graphicsPack` PNG/JPEG admission and
pinned JPEG decoder unchanged. PNG admission is 8-bit, noninterlaced, with the
supported PNG colour types; profile/gamma/chromaticity, EXIF and animation chunks
are held. JPEG admission is a strict single-scan baseline container; colour JPEG
requires JFIF YCbCr, with unsupported metadata held. Metadata is never silently
stripped to make an incompatible source pass. A decode/allocation failure after
container admission aborts the run because it cannot safely be classified as a
recoverable quality hold. Oversize inputs and aggregate resource limits abort.

**Trim** retains the inclusive extent of every pixel with alpha greater than
zero, including alpha-1 fringes and shadows. The retained rectangle copies all
straight RGBA bytes, including hidden RGB in interior holes. New padding is RGBA
zero. Exterior transparent pixels and exterior hidden-RGB pixels discarded are
counted. A requested canvas is a uniform artboard; it must fit the retained
rectangle plus the requested margins. Centering uses floor for the left/top
placement, so an odd spare pixel goes right/bottom. Nothing is resampled. Empty
and fully opaque artwork, an undersized canvas or transform resource limit is
held. Padding enlarges a canvas; it does not upscale artwork.

**Mark** uses the supplied transparent PNG at its actual native dimensions and
chosen integer corner inset. It does not resize, clip or reposition the logo.
The logo must contain visible alpha and some transparency; its identity and
alpha counts are recorded. Photographs must be fully opaque. Compositing is
linear-light sRGB source-over with the requested opacity, converted to sRGB and
rounded once to bytes. Pixels outside nonzero logo alpha remain exactly equal
to decoded source pixels. Hidden RGB under zero logo alpha never contributes.
Out-of-bounds placement and invisible or insufficiently visible results are held.
Visible-change evidence counts pixels with a maximum RGB byte change of at
least 8, and requires at least 1% of nonzero logo-alpha pixels (rounded up, minimum
one). This is a numeric floor, not a guarantee of legibility, contrast, taste,
subject clearance or client approval. Inspect the proof before release.

All delivered files are metadata-free, straight-RGBA PNG, including JPEG-derived
photos. Source JPEGs are decoded once per production or explicit verification
pass. No delivered image is resized. Native PNG encode/decode is checked against
every intended RGBA byte, preserving low alpha and hidden RGB. PNG output can be
larger than the source JPEG; the source encoded-byte cap does not cap a valid
native output PNG.

## Delivery and proof

A successful new output directory contains:

- `deliverables/`: only the admitted production PNGs, named by ordered input index
  and operation. The report maps each output to its original name and SHA-256.
- `proof/`: bounded source/result overviews and native before/after logo-area
  crops. These are review aids, never production originals.
- `proof.html`: an offline gallery of **every** input entry and reason. Gold
  outlines locate the source crop or logo placement. Transparency appears on a
  non-white checkerboard confined to actual image bounds. Native coordinates,
  dimensions, opacity and discarded/visible-pixel evidence are shown. Mark crops
  have native and 2× views; artwork has a native checkerboard view. Browser zoom
  should be 100% for a native CSS-pixel view. The original/output coordinate
  system always refers to decoded native pixels.
- `plan.json`: exact source-folder snapshot, approved command options, original
  and logo identities, byte bindings and resource bounds.
- `receipt.json`: ordered outcomes, dimensions, crop/placement, pixel evidence
  and SHA-256/size inventory of generated files.
- `RUNNING.json`: an immutable reminder of the completion rule.
- `COMPLETE.json`: the last write, binding the receipt and marking `complete` or
  explicitly opted-in `partial`.

Share only `deliverables/` as production artwork. Proof and receipt files contain
source names and local paths; they are operator records, not the separate client
proof workflow. Other/private source files are not copied into deliverables or
proof. A failed run may leave an incomplete folder for diagnosis, possibly with
valid individual PNGs, but never a completed delivery. Do not release or resume
it; correct inputs and choose a fresh output path. Existing output directories,
even empty ones, are refused. Output must be outside the input folder.

## What current verification guarantees

`verify --out NEW` requires the original folder and logo at their recorded physical
locations. It rebuilds the plan from the current ordered source set, checks file
identity and SHA-256 before processing, reruns every transform from those originals,
round-trips expected PNGs, and compares the complete encoded artifacts with the
files on disk. It regenerates the gallery and receipt, validates the completion
binding, rejects missing or unexpected files in the root/delivery/proof folders,
and rechecks source identity/hash snapshots around the work. A wrong pixel result
fails even if someone updates its file hash and receipt hash. Changed held inputs,
changed skipped-entry metadata, missing originals and byte-identical replacements
with a different file identity also invalidate the result. Private subdirectory
contents are not traversed and are not a verified source dependency.

This is local integrity verification, not a digital signature. A party rewriting
all inputs, options and receipts consistently can create a different valid job.
It does not authenticate the operator, grant a license, certify semantic quality,
or provide adversarial filesystem isolation against an attacker concurrently
replacing directory ancestors. It rejects observed identity/race changes and
uses exclusive fresh writes. Keep input and output folders stable during a run.
Moving/copying a completed folder invalidates its recorded output location;
verify the original folder before distributing its deliverables.

## Bounds and validation

At most 256 flat entries; each admitted input is at most 32 MiB, 8192 pixels per
side and 16 million pixels. Logo pixels are additionally capped at one million.
Aggregate selected source bytes are capped at 512 MiB, eligible source/logo pixels
at 400 million, estimated work at 1.6 billion pixel visits and reserved/written
output at 4 GiB. Work reserves source scans, native output/roundtrip and bounded
proof images. Scan-held rows, including JPEGs in trim mode, retain their reasons
and identities and count against directory and selected-source byte limits, but
reserve no decoded pixels, render work or per-image output storage. Per-source
byte and dimension safety checks still apply. Explicit partial delivery processes
eligible PNGs and includes the held rows in its proof and receipt.

Older mixed trim deliveries that reserved render budgets for held JPEGs fail
current verification's exact plan comparison; regenerate them in a fresh output
directory with this version. Image transforms and proof layout are unchanged.

Photos are processed sequentially; no folder-wide decoded pixel
cache exists. A 15-minute deadline is checked between bounded operations, not a
preemptive timer inside a synchronous codec. A 1.5 GiB process-RSS guard is
checked at those same boundaries; it is not an operating-system hard memory
limit during a codec call. The pinned JPEG decoder separately bounds its memory
requests at 256 MiB. Disk free-space reserve is checked
before creating output. Split larger jobs into independently approved folders.

Focused tests cover genuine encoded PNG/JPEG inputs, alpha-1/hidden-RGB output,
strict/partial holds, stale originals/logo, missing/extra/tampered outputs,
rehashing wrong pixel derivation, changed source sets, dirty paths, links,
basename collisions and CLI validation. Pixel-contract tests are owned by the
independent pixel lane. Run:

```sh
npx vitest run scripts/studioAssets --no-file-parallelism
npx eslint scripts/studioAssets
```

The `studio:proof` npm registration is included by this lane; its CLI and tests
come from the separate proof lane. Central documentation indexes, integration
qualification and the full gate remain the orchestrator's responsibility.
