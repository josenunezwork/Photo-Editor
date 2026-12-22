# Local Graphics Delivery Pack

Turn approved local masters into a folder of named, exact-size delivery PNGs with
one command. Every master is rendered directly into every target, with its whole
frame retained. This CLI uses existing JavaScript dependencies, runs sequentially
on the local CPU, and makes no network or model calls. It does not start the editor.

## Run a pack

Use the repository's installed development dependencies and Node 20 or newer.
Choose an **existing parent directory and a new output folder**. Input paths in
the manifest are relative to the manifest file; absolute local paths also work.

```bash
npm run graphics:pack -- --manifest "/absolute/campaign/pack.json" --out "/absolute/deliveries/campaign-001"
npm run graphics:pack -- --verify "/absolute/deliveries/campaign-001"
open "/absolute/deliveries/campaign-001/proof.html"
```

`open` is the macOS convenience command; elsewhere open `proof.html` in a browser.
The proof is a labeled, navigable contact sheet with original-frame previews,
each delivery, the dimensions, reasons for withheld rows, attribution and hash
bindings. Click a delivery to inspect the actual PNG, especially small text and
edges. The HTML needs no server, JavaScript or internet.

Exit codes are **0** for every planned output verified, **2** for a completed
partial pack with withheld rows, and **1** for invalid arguments, setup failure,
interruption, or failed integrity verification. `--verify` returns the same
complete/partial distinction. A partial pack remains partial after verification.

## Canonical manifest

```json
{
  "schemaVersion": 1,
  "assets": [
    {
      "id": "Spring hero approved",
      "path": "masters/hero.jpg",
      "sha256": "REPLACE_WITH_64_LOWERCASE_HEX_DIGITS",
      "approved": true,
      "colorSpace": "srgb",
      "attribution": "Internal approved campaign master; private delivery"
    },
    {
      "id": "Brand artwork approved",
      "path": "masters/brand.png",
      "sha256": "REPLACE_WITH_64_LOWERCASE_HEX_DIGITS",
      "approved": true,
      "colorSpace": "srgb",
      "attribution": "Owned brand artwork; white delivery explicitly approved"
    }
  ],
  "targets": [
    { "id": "Site square", "width": 800, "height": 800, "background": "white" },
    { "id": "Wholesale landscape", "width": 1200, "height": 800, "background": "white" },
    { "id": "Campaign portrait", "width": 800, "height": 1200, "background": "white" }
  ]
}
```

Replace each hash placeholder with the original file's SHA-256:

```bash
shasum -a 256 "/absolute/campaign/masters/hero.jpg" "/absolute/campaign/masters/brand.png"
```

All fields shown except `attribution` are required. `approved: true` is the
operator's assertion that this master is approved for this batch; the program
does not infer approval. `colorSpace: "srgb"` explicitly asserts the interpretation
of untagged source samples. A source hash mismatch withholds all its rows.
Duplicate IDs and unknown fields are rejected, including accidental crop or
upscale options. IDs are labels, never output paths. File names include row
indices, safe ASCII slugs and a source/target binding hash, so same stems,
case-only labels, reserved names, punctuation and Unicode cannot collide.

## Geometry and white background

This version requires **`background: "white"` on every target**. It produces
opaque RGBA8 PNGs; transparent brand artwork is flattened onto white in linear
light, including low-alpha edges. It is unsuitable when delivery must retain
transparency. No implicit background choice or transparent-output claim is made.

For source `Sw × Sh` and target `W × H`, the scale is exactly
`s = min(W / Sw, H / Sh)`. A row is withheld if `s > 1`. The scaled source extent
is `s·Sw × s·Sh`, with translations `floor((W − s·Sw)/2)` and
`floor((H − s·Sh)/2)`. The remaining padding is on the right and bottom; centering
can differ by less than one pixel. Both axes use the same scale. Fractional
extents are not rounded independently, so there is no squeeze or aspect drift.

Source coordinates cover the **entire original frame**. Equal aspect gives no
padding; unequal aspect gives white padding. There is no trim, crop, content
selection or generative fill. At scale one, integer placement preserves opaque
source bytes exactly. A source smaller in both axes is withheld even if one could
place it at native size inside a larger white canvas: this command promises a
full-frame contain fit, not an unrequested smaller placement. A target larger in
only one axis can still be valid if the other axis requires no enlargement.

Shrinking uses the same separable Lanczos-3 filter as normal export, stretched
over `1/s`, in premultiplied linear-light RGB and alpha, then white compositing
and sRGB encoding. Each result is held within the range of the source pixels
nearest to it, so edges stay sharp without ringing. It reads every target from
the original decoded master; deliveries are never resized into other deliveries. At the frame boundary the
kernel normalizes over existing samples; output pixel centers outside the
continuous frame are white. A projected source side below one pixel is withheld.
The exact PNG writer bypasses canvas premultiplication and low-alpha rounding.

## Accepted inputs and limits

- **PNG:** native 8-bit noninterlaced gray, RGB, indexed, gray-alpha or RGBA;
  valid palette/transparency; optional valid `sRGB` and `pHYs`. CRCs, chunk order,
  lengths, decompressed byte count and end-of-file are checked. ICC, gamma,
  chromaticity/HDR, EXIF, animation, text/time, unknown chunks, interlacing and
  other bit depths are refused. No metadata is silently interpreted or stripped
  to make a refused file pass.
- **JPEG:** 8-bit single-scan baseline gray or conventional YCbCr. Colour JPEGs
  require exactly one leading native JFIF declaration (optional for gray).
  EXIF/XMP/ICC/Adobe and unknown APP metadata, CMYK, progressive,
  multi-scan, unsupported markers, malformed frames/scans and trailing data are
  refused. Before decoding, every compound quantization/Huffman definition is
  checked for exact length, baseline precision/class/identifier and value ranges;
  quantization elements must be 1–255. Every frame/scan table reference must resolve
  to an admitted definition before the scan. Valid combined multi-table segments
  are supported; table definitions after the scan are refused. These constraints
  follow [ITU T.81 Annex B, Tables B.4 and B.5](https://www.w3.org/Graphics/JPEG/itu-t81.pdf).
  A successful permissive decode is insufficient for admission. The decoder
  additionally uses strict decoding and a memory cap. Orientation is
  never silently ignored: files with EXIF are refused even when orientation is 1.
- If a master is refused, use the approved editor workflow to create a reviewed
  native sRGB master, then update the manifest/hash. Such a normalization is a
  separate operator action, not a hidden step in this pack.

| Bound | Limit |
| --- | --- |
| Manifest | 1 MiB input and saved absolute-path form; 200 assets; 32 targets; 1,000 planned rows |
| Source file | 32 MiB; side ≤ 8,192 px; ≤ 16 million pixels |
| Target | side ≤ 4,096 px; ≤ 8 million pixels |
| Estimated sampler weights / scratch | 96 MiB / 512 MiB per row |
| Estimated work | 100 million units per row; 2 billion per pack |
| Worst-case pack reservation | 4 GiB, plus 64 MiB free disk margin |

The work estimate accounts for scale-dependent filter support and verification
samples; it is not a time estimate. Extreme panoramas can hit the weight/work cap
even when pixel counts are small. Split large campaigns into fresh packs when the
aggregate cap refuses them. The bounds limit tool buffers and work, not total
Node process RSS or other programs' disk use. No parallelism switch is exposed.

## Receipts, retry and review

The output directory is created exclusively with private permissions. Existing
directories/files are refused, even if empty. Symlink path components are refused;
the destination's device/inode is rechecked before access, and final files are
created without replacement. Keep the directory under the operator's exclusive
control while the run executes. No source files are written. On failure, retry
into a **new** folder; there is deliberately no overwrite or resume option.

`RUNNING.json` records the initial plan. It remains as provenance after success.
The saved manifest resolves asset paths to absolute local paths, so it can also
be used to retry into a new folder on the same machine. Its serialized byte count
and schema are checked before source preflight or output creation, including the
4,096-character path limit after resolution.
Only a valid `COMPLETE.json` plus successful `--verify` establishes a finished
pack. An interrupted run may contain `.pending` files or verified-looking PNGs;
without completion evidence it is not a delivery pack. Setup/global bounds fail
before the output directory is created; per-source/per-target refusals produce
explicit withheld rows. A systemic I/O failure can leave an incomplete folder.

`report.json` has a row for every source/target pair: status/reason, source and
target SHA-256, combined binding, source dimensions, exact transform, encoded
output hash/bytes, decoded pixel hash, white-padding count, opaque/nonwhite pixel
counts and independent pixel samples. Every delivered PNG is reopened from disk,
decoded with pngjs, compared byte-for-byte with the intended pixels and checked
against a separate two-dimensional linear-light oracle (nine samples, tolerance
one code value). Before pngjs, bounded inflation checks the exact scanline length,
zlib checksum and complete compressed-stream consumption; surplus decoded data,
broken checksums and trailing compressed bytes are refused. Blank/white artwork is valid; the report exposes content counts
without pretending that a technical check recognizes subjects or lettering.

`verification.json` independently recomputes file digests and checks every output
again from disk. `COMPLETE.json` binds that receipt; `SHA256SUMS` binds the primary
files. `--verify` checks the exact file set, hashes, decoded pixels, dimensions,
opaque alpha, row bindings, transforms and totals. It recomputes white padding
and opaque/nonwhite pixel counts from disk, and requires the recorded render-time
oracle evidence to declare nine samples with maximum error zero or one. It does
not reopen original masters or rerun source-dependent oracle samples; source
changes after delivery require a separate source audit or a fresh pack run.
Retain the manifest and originals for that audit. These hashes detect changes;
they are not signed provenance or creative approval. A coordinated rewrite of
content and its unsigned receipts cannot establish that content came from the
approved source.

CLI JSON reports total wall seconds including final verification. The row report
records elapsed processing seconds through rendering and row checks, before final
report/proof/digest publication; its seconds/output has the same scope. Output
bytes count delivery PNGs only. Private proofs contain source paths and optional
attribution, so review their scope before sharing the folder.

A technical pass verifies this delivery contract. It does not certify channel
rules, ad policy, subject integrity, legibility at a particular placement, or
creative suitability. Review the actual files and proof before delivery.
