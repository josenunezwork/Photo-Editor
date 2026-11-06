# Prepare Bulk Graphics

Use `graphics:prepare` to turn approved local originals into a strict
`graphics:pack` manifest. You supply one folder and named canvas sizes; the tool
selects exact sources, computes SHA-256 values and writes a source/target review.
It preserves originals and writes only `manifest.json` and `review.txt` in a new
directory. No cloud, model calls, provider spending or new service is involved.

This workflow requires the integrated `graphics:pack` and `data:merge` producer
sources. The intake lane is staged after both producer commits. It has no
fallback to a neighbouring worktree, alternate schema or unchecked receipt.
Batch auditing also requires the original local Chromium version and platform
used by `data:merge`; see [Data Merge](DATA_MERGE.md).

## One approved image folder

Put only the intended originals in a flat folder. Open and visually approve
each image first, confirm that it represents sRGB, and decide that fitting it
onto an opaque white canvas is acceptable. Then run:

```bash
npm run graphics:prepare -- folder '/work/Approved Campaign' \
  --size square=1080x1080 --size wide=1200x628 --size portrait=1080x1350 \
  --out '/work/campaign-intake-01' --approved-srgb-white
```

`--approved-srgb-white` is your explicit assertion of all three decisions. The
tool never infers approval from the filename, file type, successful checks or
an upstream receipt. It does not convert a non-sRGB original. Every invocation
needs this assertion, including an invocation on an audited spreadsheet batch.

Only top-level PNG, JPG and JPEG files are selected, in deterministic filename
order. Other regular files and subfolders are listed as skipped in `review.txt`;
subfolders are not searched. A file with a supported extension but incompatible
bytes refuses the entire preparation. Source-container inspection and fit
planning reuse the pack producer's code. Decode/render/output verification stays
with `graphics:pack`; preparation is not a completed-delivery claim.

Read `campaign-intake-01/review.txt`. It lists each selected file's exact local
path, bytes, dimensions and SHA, every named white canvas, skipped entries, the
planned count and exact output names. It binds the work to the SHA-256 of the
generated manifest. For example, two sources and three sizes plan six outputs.
The manifest uses absolute source paths; keep the originals at those paths.

Produce and independently verify the delivery using the existing pack commands:

```bash
npm run graphics:pack -- --manifest '/work/campaign-intake-01/manifest.json' \
  --out '/work/campaign-delivery-01'
npm run graphics:pack -- --verify '/work/campaign-delivery-01'
```

Open the pack's `proof.html` and final PNGs at native size. Verify composition,
text, brand colour and white padding visually. Pack uses full-frame fit, without
crop or upscale, and checks source hashes again. Replacing a source after intake
causes that source's outputs to be withheld; it cannot silently substitute a new
original. A partial pack has a nonzero exit code and needs review. Details and
format restrictions are in [Graphics Delivery Pack](GRAPHICS_PACK.md).

## Spreadsheet campaign into several sizes

Export the campaign spreadsheet as UTF-8 CSV using the template's required
column names. This is a combined example using the data-merge producer's original
sample artwork and an operator-supplied, licensed local static TTF:

```bash
npm run data:merge -- example --font '/work/fonts/Approved.ttf' --out '/work/offer-example'
npm run data:merge -- prepare --template '/work/offer-example/template.json' \
  --sample '/work/offer-example/rows.csv' --out '/work/offer-design'
```

Inspect `offer-design/proof.png` at native size and its `proof.json`. After you
approve the design, use the digest printed by `prepare` in the next command.
Replace `APPROVED_DESIGN_DIGEST` with that exact digest; no per-image JSON or SHA
entry is needed. Use the exported campaign CSV, or the sample's `rows.csv`:

```bash
npm run data:merge -- run --design '/work/offer-design' \
  --approve APPROVED_DESIGN_DIGEST --csv '/work/offer-example/rows.csv' --out '/work/offer-run'
npm run data:merge -- audit --out '/work/offer-run'
```

Inspect the run's `review.html`, row exceptions and completed PNGs. A checked
design digest does not approve every changed message or price. Once the actual
completed originals are visually approved and asserted sRGB, prepare sizes:

```bash
npm run graphics:prepare -- batch '/work/offer-run' \
  --size square=600x600 --size wide=900x500 --size card=600x400 \
  --out '/work/offer-intake' --approved-srgb-white
npm run graphics:pack -- --manifest '/work/offer-intake/manifest.json' --out '/work/offer-delivery'
npm run graphics:pack -- --verify '/work/offer-delivery'
```

Batch mode invokes the real `dataMerge/producer.mjs` `audit()` API again. It
uses only that audit's `verifiedFiles` result. It never selects `*.png`, trusts
summary/stdout claims, or accepts a caller-named JSON receipt. The upstream audit
rechecks frozen inputs, producer identity, CSV records, receipts, outputs and
local rendering proofs. Intake checks directory/file identities across that
audit and its own hashing. Keep the batch quiescent until intake completes.

The review carries CSV totals, completed/held/unfinished counts and every held
exception. By default, **any held or unfinished row refuses preparation**. For a
finished run with held rows, first inspect the exceptions and approve just the
completed originals. Then add `--allow-held` to the same command and choose a
fresh `--out` directory. This produces only the audited completed subset and
returns exit **2**, while keeping all upstream held counts and reasons visible.
It never releases a held row. There is no option to allow unfinished rows or
orphans, and a batch with zero completed deliverables refuses.

`background.png` is an audited design asset, so it is listed as skipped, along
with the CSV, font, metadata and receipts. Keep design proof images in their
separate design directory: the upstream audit treats an extra PNG such as
`proof.png` inside the run as an orphan, and intake refuses it. Do not hide a
failed run by copying selected PNGs into a folder and treating them as audited.
Folder mode has no upstream exception knowledge; it is a separate explicit
operator assertion over already approved originals.

## Limits, names and recovery

Run `npm run graphics:prepare -- --help` for the command summary. The small
interface has two modes and four options: repeated `--size`, `--out`, required
`--approved-srgb-white`, and batch-only `--allow-held`.

| Bound | Maximum |
| --- | --- |
| Selected originals | 200 |
| Bytes per original / aggregate | 32 MiB / 512 MiB |
| Top-level directory entries | 4096 |
| Named canvas sizes / planned outputs | 32 / 1000 |
| Source dimensions | 8192 px per side and 16,000,000 pixels |
| Target dimensions | 4096 px per side and 8,000,000 pixels |
| Manifest | 1 MiB |

The pack's output-disk, work and memory caps also apply. Downsize canvases or
split approved folders if a bound refuses the plan. Data-merge's own CSV and
rendering bounds still apply; intake can select at most 200 completed outputs
from one audited run. Split larger campaigns upstream, preserving their audit
trail. A target requiring upscale of any selected source refuses preparation.

Target names use an ASCII letter followed by up to 35 letters, digits, `_` or
`-`. Names are unique ignoring case. File names may contain Unicode letters,
numbers and combining marks, spaces, dots, parentheses, `_` and `-`; selected
file identifiers must fit 120 characters. Case and compatibility-Unicode
collisions refuse rather than silently renaming assets. Same stems with distinct
extensions retain distinct full-filename identities. Paths are exact local
paths, not URLs or wildcard expressions. Traversal, links (including hardlinks),
special files, ambiguous trailing dots/spaces and unsafe names refuse the job.

The output's parent must exist and the new output directory must be outside the
selected source root. Existing output names and case aliases are refused; files
are created exclusively and are never overwritten. If publication is interrupted,
do not consume a leftover review alone: use a fresh output directory and rerun.
The manifest is written last. Originals are never moved, renamed or deleted.

| Exit | Meaning |
| --- | --- |
| 0 | Help, or complete manifest/review preparation |
| 2 | Manifest/review prepared for explicitly approved checked subset; upstream holds remain |
| 1 | Refused, invalid, missing dependency, changed source, incomplete audit or I/O error |

Technical checks establish identity, compatibility and bounded work. Visual
approval remains the operator's decision before intake and after final delivery.
The text review records an assertion with a manifest digest; it is not a signed
approval service and does not protect against a person deliberately rewriting
both the manifest and review.
