# Prepare Bulk Graphics

Choose the starting point for your job.

- **Prepare several image sizes directly in the editor.** Open **File → Prepare Image Sizes…**, or start from the Project Hub. Choose supported JPEG or PNG files, enter your sizes and select the finished PNGs for a ZIP or folder delivery. [Prepare Image Sizes](IMAGE_SIZE_PACK.md).

- **One design, many prices, offers or locations.** Follow [CSV Data Merge](DATA_MERGE.md) to prepare a sample using your artwork and font. Review the proof, approve it and render one master PNG per passing row. Then use [the audited batch workflow](#spreadsheet-campaign-into-several-sizes) below to produce all delivery sizes.
- **A folder of approved campaign or product images.** Start with [one approved image folder](#one-approved-image-folder) below. Enter the canvas sizes once for the entire folder.
- **Different product photos and prices.** Use [Local Catalog Cards](CATALOG_CARDS.md) to pair each promotion with its SKU photo. Then use [verified catalog cards](#verified-catalog-cards-into-several-sizes) below to carry each promotion, SKU, approved card and upstream hold into the size plan in one invocation.
- **Social posts, stories, banners and a buyer line sheet from one catalog.** Follow [Campaign Editions](CAMPAIGN_EDITIONS.md) to review each format at its native size, publish the client files together and deliver changes when prices or products change. For recurring editions on a qualified installation, [reuse approved PNGs](CAMPAIGN_EDITIONS.md#optional-exact-png-reuse) whose pixels and layout still match.
- **Prepare filled crops for several placements.** Mark the subject, lettering and other content to preserve on each source photo. Review the resulting sizes and deliver the selected images. Sizes that cannot retain those areas remain held. A completed job can supply starting marks for the same photos at new sizes, followed by fresh review. [Protected Photo Crops](PHOTO_CROPS.md).
- **Show two product details on each listing.** Start with [Feature Annotation](FEATURE_ANNOTATION.md) to mark the two details directly on each photo. Then use [Product Feature Graphics](PRODUCT_FEATURES.md) to turn the marked details and their labels into square and landscape gallery cards. You can protect lettering on the main photo and select the finished sizes for delivery.
- **Revise several feature cards in the editor.** [Editable Feature Projects](FEATURE_PROJECTS.md) creates native working files for up to four selected cards in one command. Open each file to inspect its editable text, photo plates and vector markers before delivery.
- **Stores need different offers from the same campaign.** Supply a two-column list of store keys and exact promotion IDs. Review every store’s prices and channels, then publish one offline proof and ZIP per store with ready artwork. See [Campaign Packets by Location](CAMPAIGN_LOCATIONS.md).
- **Shelf prices and internal SKU barcodes.** Use [Retail Shelf Tickets](RETAIL_TICKETS.md) to prepare fifteen cut cards per US Letter sheet and review the exact PDF before publication. For a revised price list, [Replacement Shelf Tickets](RETAIL_REPRINTS.md) compares two approved editions and separates the cards to print, old cards to pull and SKUs that need a manager’s decision.
- **Web photos that must fit a byte cap.** Use [Local Web Delivery](WEB_DELIVERY.md) to compare native-size photo derivatives and deliver the selected files. Designate graphics as lossless artwork to keep exact PNG bytes when they fit.
- **Camera JPEGs that need rotation or color handling.** Use [Local Camera Intake](CAMERA_INTAKE.md) before proofing or watermarking. The review page loads each native pair when you open it and publishes the photos you select.
- **Transparent artwork or branded photo sets.** Use [Studio Assets](STUDIO_ASSETS.md) to trim and pad artwork or apply a supplied logo to a photo folder. When both light and dark artwork are approved, [choose a visible logo per photo](STUDIO_MARK_VISIBILITY.md) using the symbol or lettering the designer identifies.
- **Choose final photographs with a client.** Use [Client Selects](CLIENT_SELECTS.md) to share a preview gallery and collect the originals from the returned decisions. Choose [Client Retouch Requests](CLIENT_RETOUCH.md) when the client needs to mark a specific reflection, blemish or edge. Each marked area and its instruction appears in a private worklist with coordinates on the original photo.

These workflows run locally. `graphics:prepare` records exact sources and sizes in a new directory. `graphics:pack` renders the files and writes a proof page. Original files stay in place. Auditing a CSV batch requires the Chromium version and platform used to create the masters.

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
subfolders are not searched. By default, a file with a supported extension but
incompatible bytes or any refused source/target fit stops preparation. Source-container inspection and fit
planning reuse the pack producer's code. Decode/render/output verification stays
with `graphics:pack`; preparation is not a completed-delivery claim.

Read `campaign-intake-01/review.txt`. It lists each selected file's exact local
path, bytes, dimensions and SHA, every named white canvas, skipped entries, the
total planned, eligible and predicted withheld counts and exact output names.
Every predicted hold names its source, target and reason. It binds the work to the SHA-256 of the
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

## A mixed folder with some smaller images

Keep the approved originals together. Add `--allow-held` when you deliberately
want eligible pairs prepared even if other pairs cannot fit. For example,
64 × 64 and 300 × 300 originals with these two sizes plan **4 outputs: 3 eligible,
1 predicted withheld**. The smaller original still gets its 32 × 32 output; only
its 128 × 128 pair is withheld with `upscale-required`.

```bash
prepare_status=0
npm run graphics:prepare -- folder '/work/Mixed Approved Campaign' \
  --size small=32x32 --size large=128x128 \
  --out '/work/mixed-intake-01' --approved-srgb-white --allow-held || prepare_status=$?
case "$prepare_status" in
  0|2) cat '/work/mixed-intake-01/review.txt' ;;
  *) exit "$prepare_status" ;;
esac
```

Exit **2** means the manifest and review were written with explicit holds; it is
not complete success. Exit **1** stops this workflow. The status handling above
also works in a shell using `set -e`. Read the counts and individual reasons,
then run the normal producer commands separately:

```bash
npm run graphics:pack -- --manifest '/work/mixed-intake-01/manifest.json' \
  --out '/work/mixed-delivery-01'
npm run graphics:pack -- --verify '/work/mixed-delivery-01'
```

For this example, both pack commands return **2** for a verified partial pack.
The pack's `report.json` retains all four rows: three passed outputs and one
withheld row, with no output PNG for the refused pair. Source previews in the
pack are separate from delivery outputs. Review `proof.html` and the three final
images. Do not join these commands with `&&`, which would stop on the intentional
partial exit. No per-image JSON, SHA entry or manual folder split is needed.

The opt-in permits only `upscale-required`, `projected-frame-below-one-pixel`,
and the pack's explicit PNG metadata refusal for `iCCP`, `gAMA`, `cHRM`, `cICP`,
`mDCV`, `cLLI` or `eXIf`. PNG inspection checks bounded IHDR dimensions before
those metadata refusals; all targets for such a source are predicted withheld.
Its exact bytes and SHA remain in the manifest. Metadata is neither removed nor
interpreted, and the source is never marked compatible. Early JPEG metadata
refusals can precede dimension validation and remain blocking. Inspection stops
at the first recognized PNG metadata refusal: later chunks and decoded pixels
are unexamined, even if they contain another defect. Every target for that
source stays withheld. Any unclassified error the inspector surfaces, including
malformed-container errors and other unsupported formats, still stops preparation.

Every selected original and every target remains in the manifest, including
sources with no eligible targets. Pack rechecks each source hash and applies
its own inspection, rendering and verification. Preparation eligibility is a
prediction, not a passed image or creative approval. Read/path/identity errors,
symlinks, source races, collisions, byte/work/memory/disk and global count limits
still stop preparation even with `--allow-held`.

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
The same flag also retains ordinary downstream fit/PNG metadata holds within
that audited completed subset. CSV row counts remain separate from the planned,
eligible and predicted withheld source/target counts. Tampered audits always
refuse; the flag never bypasses the producer's audit.

`background.png` is an audited design asset, so it is listed as skipped, along
with the CSV, font, metadata and receipts. Keep design proof images in their
separate design directory: the upstream audit treats an extra PNG such as
`proof.png` inside the run as an orphan, and intake refuses it. Do not hide a
failed run by copying selected PNGs into a folder and treating them as audited.
Folder mode has no upstream exception knowledge; it is a separate explicit
operator assertion over already approved originals.

## Verified catalog cards into several sizes

After reviewing a completed `catalog:cards` run, pass the **run root** to catalog
intake. Verification, row selection and checksum binding happen together:

```bash
npm run graphics:prepare -- catalog '/work/catalog-run' \
  --size square=600x600 --size wide=900x500 \
  --out '/work/catalog-sizes' --approved-srgb-white
npm run graphics:pack -- --manifest '/work/catalog-sizes/manifest.json' \
  --out '/work/catalog-delivery'
npm run graphics:pack -- --verify '/work/catalog-delivery'
```

Choose sizes that fit the full card without upscaling. The required approval
flag remains your assertion about visual approval, sRGB and white output.
Catalog mode calls the fixed sibling `catalogCards/workflow.verify()` in process.
That verifier reconstructs every row and card from the run's frozen evidence,
matches its approval, and accounts for the complete run. Intake selects every
ready row from that returned plan; masters, samples and unused photos never
enter the pack manifest. Repeated SKUs remain separate promotions.

Every selected asset uses the exact promotion ID and verified final card SHA.
Its manifest `attribution` records the row, SKU, source photo name/hash, master
name/hash, final card name/hash, catalog approval and plan hash. This provenance
also appears in the pack proof. `review.txt` binds the manifest hash to all
reconstructed row evidence, including literal fields and upstream holds, and
references the exact verified plan and report hashes. No manual filename matching
or manual integrity judgment between verification and intake is needed.

Without `--allow-held`, either an upstream held row or a refused size fit stops
preparation. With that flag, all ready cards and requested sizes remain selected,
upstream held rows stay excluded, and new size holds are listed separately.
Intake returns **2** for either kind of partial result; use the explicit exit
handling shown in [the mixed-folder example](#a-mixed-folder-with-some-smaller-images).
An upstream partial approval does not imply this new opt-in. Pack can return
**0** if every selected card fits, even when intake returned **2** for upstream
holds: retain the intake review with the delivery to preserve that accounting.

Incomplete, tampered or stale runs, extra deliverables, wrong approvals and
unsafe paths/files always refuse. Intake snapshots the run, deliverables and all
nested evidence before verification, checks them after verification and card
reads, and checks them again immediately before manifest publication. The exact
bytes inspected for sizing must hash to the independently reconstructed card
SHA. A different valid PNG substituted before intake therefore refuses without
a manifest; changing a card afterward causes the unchanged pack to withhold its
affected sizes. The remaining eligible peers stay accounted for.

Keep the run quiescent through intake and packing. Portable filesystem checks
cannot lock out a hostile writer after the last check. The pack consumes pinned
card bytes; it does not re-audit catalog evidence after intake. Approval digests
are not signatures, and a deliberately rewritten coherent evidence bundle and
approval are outside this boundary. Semantic product identity remains an
operator decision.

Generic `folder` mode intentionally accepts the image bytes you explicitly
approve and has no catalog row evidence. Handing it a changed but mechanically
valid card can produce a new source hash; that is its existing contract. Use
`catalog RUN` to preserve the proven row → SKU → card relationship.

## Limits, names and recovery

Run `npm run graphics:prepare -- --help` for the command summary. The small
interface has three modes and four options: repeated `--size`, `--out`, required
`--approved-srgb-white`, and deliberate partial preparation with `--allow-held`.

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
trail. A target requiring upscale of any selected source refuses preparation
unless `--allow-held` explicitly retains that pair as predicted withheld.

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
| 0 | Help, or manifest/review prepared with no upstream or predicted holds |
| 2 | Manifest/review prepared with explicit predicted pair holds and/or upstream holds |
| 1 | Refused, invalid, missing dependency, changed source, incomplete audit or I/O error |

Technical checks establish identity, compatibility and bounded work. Visual
approval remains the operator's decision before intake and after final delivery.
The text review records an assertion with a manifest digest; it is not a signed
approval service and does not protect against a person deliberately rewriting
both the manifest and review.
