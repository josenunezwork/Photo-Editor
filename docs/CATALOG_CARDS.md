# Local Catalog Cards

Place exact product photos into an empty white well on strictly audited CSV
retail or promotional masters. Everything runs locally in the development
checkout: the existing `data:merge` audit uses its installed Chromium renderer;
photo inspection, decoding, fitting and composition use the shipped graphics
pack code. No service, provider, browser editor, upload or agent authority is added.

## Prepare, review and deliver

First finish and audit the [CSV master batch](DATA_MERGE.md). Prepare a flat
folder containing the approved product originals. Choose an integer rectangle
`X,Y,W,H` in the original template's pixel coordinates. The **entire** rectangle
must be opaque white in the original template and in every actual completed
master, on canvas, and disjoint from every text-slot and protected rectangle.
It is not sufficient that just the fitted photo area is white.

```sh
npm run catalog:cards -- prepare --batch '/work/retail-run' \
  --photos '/work/product-photos' --box 600,200,480,400 \
  --out '/work/catalog-plan' --approved-srgb-white
```

The flag asserts that you have reviewed the originals' semantic product identity,
that their pixels represent sRGB, and that opaque white composition is acceptable.
These are operator decisions. Filename matching, successful decoding and technical
checks never recognize the product or approve its commercial identity. No color
conversion or metadata stripping is used to admit an incompatible photo.

Read `catalog-plan/proof.html`. Exceptions and reasons appear first, followed by
an offline contact sheet of every ready composition, including repeated SKUs with
different row fields. Each thumbnail is derived from its actual composed card;
the first three ready cards also have native-size samples. Inspect the contact
sheet and native samples before approving the printed digest. Image dimensions are
reserved in the page to keep the grid stable while previews load. Technical provenance
is available in collapsed details.

```sh
npm run catalog:cards -- run --plan '/work/catalog-plan' \
  --approve PRINTED_APPROVAL_DIGEST --out '/work/catalog-run'
npm run catalog:cards -- verify --out '/work/catalog-run'
```

The approval binds the exact config, partial allowance, all frozen batch/photo
files, literal row identities, fitted geometry, expected composed bytes, sample
bytes, every regenerated thumbnail and exact proof HTML. Hashes of the composer and selected processing modules bind the source version. The upstream audit and exact pixel replay check the rendered result.
`run` reconstructs the approved plan, copies its evidence into the new run, and
rechecks the current original batch and referenced supported photo candidates against the frozen
file inventory and original directory/file device-and-inode identities before
and after production. Byte-identical reference replacement also refuses; in-place
byte restoration preserves identity. A selected replacement, or a newly added or removed matching supported image,
refuses the run; it never silently delivers from changed references.

Only a successful verification establishes a delivery. `catalog-run/deliverables/`
is flat and contains **checked card PNGs only**. Holds never receive a PNG or blank
placeholder. Only after every ready PNG is published, checked against the
authoritative bytes, and staging is drained does run write `report.json` and
`proof.html`. The proof links all ready cards and lists all held results;
the report contains the complete reconstructed row set. Before writing
`COMPLETE.json`, run checks staged hashes against reconstructed rows, reconstructs
and checks the complete delivered set again, rechecks original references, and
fences the evidence/delivery snapshots. A failed check never earns a success marker. Approval evidence,
originals and sample previews are in `evidence/`, outside deliverables.

## Exact SKU binding and partial delivery

By default each photo stem must equal the exact audited `row.id`: row ID `ABC-01`
uses `ABC-01.png`, `ABC-01.jpg` or `ABC-01.jpeg`. It does not use the master filename,
CSV row number or position. `abc-01.png` does not match `ABC-01`. No normalization,
fuzzy matching, case fallback, paths in cells or nearest-name fallback exists.

For a visible SKU column, add `--sku-field sku`. The field must be a real named
text slot in the audited template and its CSV. An unknown column or hidden metadata
field refuses the job. Repeated SKU values are allowed: distinct audited row IDs
share the exact photo, while retaining their own master text and output filename.
SKUs use 1–48 ASCII letters, digits, `_` or `-`, beginning with a letter or digit;
Windows device names are excluded. Empty and invalid SKUs remain explicit holds.

Supported extensions are PNG, JPG and JPEG, with the pack's strict container,
metadata, JPEG-table and decoding admission. Same-stem JPG and PNG files are
ambiguous and hold all matching rows. Missing, corrupt, nearly blank and upscale-requiring photos hold only affected rows.
At delivery well scale, fewer than nine pixels with an RGB channel at least 8
levels below white triggers a hold. The reason records that count, total pixels,
nonwhite pixels and maximum deficit. This detects clear absence, not semantic
product quality; a tiny real icon can also be held. Unsupported extensions count
as missing. Only supported candidates for valid referenced SKUs are copied; unused
images and unrelated files are excluded from evidence. Upstream held reasons remain distinct from photo/SKU reasons.

Default preparation refuses any held row. To deliberately deliver the good
subset, prepare with `--allow-held`. The allowance is part of the approval;
there is no run-time bypass flag:

```sh
status=0
npm run catalog:cards -- prepare --batch '/work/retail-run' \
  --photos '/work/product-photos' --box 600,200,480,400 \
  --sku-field sku --allow-held --out '/work/catalog-partial-plan' \
  --approved-srgb-white || status=$?
case "$status" in
  0|2) cat '/work/catalog-partial-plan/READY.json' ;;
  *) exit "$status" ;;
esac
```

Inspect the proof before using the digest. Prepare, run and verify return **2**
for an explicitly allowed partial set, **0** for a complete set, and **1** for
refusal or incomplete evidence. Handle intentional partial exits separately;
joining the workflow with `&&` stops at exit 2. A zero-ready-row plan refuses.
Unfinished upstream work, orphan outputs, tampered audits, unsafe files and
resource-limit failures cannot be allowed by `--allow-held`.

## Forward the checked cards

After reviewing the catalog, give size preparation the **run root**. It verifies
the catalog, selects the eligible promotions and binds the exact card checksums
while building the size plan. A separate verification command is optional here.

```sh
npm run graphics:prepare -- catalog '/work/catalog-run' \
  --size square=600x600 --size wide=900x500 \
  --out '/work/card-sizes' --approved-srgb-white
npm run graphics:pack -- --manifest '/work/card-sizes/manifest.json' \
  --out '/work/card-delivery'
npm run graphics:pack -- --verify '/work/card-delivery'
```

Choose sizes that fit the full card without upscaling. To export the completed
rows of a partial catalog, review the exceptions and add `--allow-held` to
`graphics:prepare`. Its exit code 2 records the partial selection in the review.
Pack rechecks the approved card hashes when it renders each size. The
[verified catalog workflow](BULK_GRAPHICS.md#verified-catalog-cards-into-several-sizes)
explains how to read the size plan and handle partial results.

## Verification, limits and recovery

Verification requires the same checkout/dependencies and upstream rendering
environment used to prepare the evidence. It does **not** require the current
originals: it audits the frozen batch using the shipped strict audit, replans
CSV rows, re-inspects/decodes frozen photos, checks the original and master wells,
reconstructs all exact PNG bytes, and compares the complete expected file set,
report, proof, approval and every preview. Original persistent identities are
validated as closed data; they are distinct from the copied evidence’s filesystem
identities and do not require original files during verification. Changing a report hash does not bless
changed pixels, cross-row swaps, deleted rows or a changed row/SKU binding.

The full frame is fitted with `planFit` and the existing linear-light separable
resampler, without crop, upscale or fallback. Only fitted pixels inside the
requested well are copied; every outside pixel is checked against the mastered
card byte-for-byte. PNG files use the pack-compatible opaque RGBA encoding;
master metadata is not propagated into new card files.

| Bound | Maximum |
| --- | --- |
| Audited CSV rows | 200, including holds |
| Entries per flat batch or photo directory | 1024 |
| Bytes per file / combined frozen evidence | 32 MiB / 512 MiB |
| Card canvas | Existing data-merge bounds: 2400 px per side, 4 million pixels |
| Aggregate card pixels | 200 million |
| Photo dimensions | Existing pack bounds: 8192 px per side, 16 million pixels |
| Fit work and scratch memory | Existing pack bounds: 100 million units per fit, 2 billion total; 512 MiB scratch |
| Plan, proof or report | 4 MiB each |
| Prepared previews | One at most 320 px thumbnail per ready row, plus first 3 native samples |
| Aggregate deliverables (separate from evidence) | 1 GiB, consistently admitted and checked |
| Conservative output disk bound | 2 GiB; output creation reserves that free space plus 64 MiB |

Files are processed sequentially; image memory does not grow with row count.
Checked staging files are removed one at a time after exclusive copying; the
conservative disk estimate includes the peak additional card copy and bounded thumbnails.
Thumbnail generation averages display-encoded composed pixels for preview only;
native output pixels do not change. It scans at most the existing 200 million
aggregate card pixels, emits at most 320 × 320 pixels per row, and adds
`rows × (320 × 320 × 5 + 1024)` bytes to the conservative disk bound (about
98 MiB at 200 rows). Per-row decode scratch includes up to four million RGBA
pixels (16 MB), plus PNG decoder, encoder and thumbnail buffers.
Work/disk admission happens before photo rendering and upstream audit. Evidence
copying is separately bounded before capture. Flat directories reject subfolders,
symlinks, hardlinks, special files and case/compatibility-Unicode collisions.
Frozen names use safe ASCII letters, digits, dots, `_` and `-`; all source paths
are exact local paths without traversal. Plan JSON is untrusted: only its closed,
validated configuration is used to reconstruct all derived values.

Output parents must already exist. Output directories must be new and outside
all input roots; names and case aliases cannot overwrite existing content.
Publication writes files exclusively. `READY.json` is the final prepare marker;
`COMPLETE.json` is the final run marker. An interrupted directory, `cards.pending/`,
or a deliverables directory without a valid completion marker **is not a delivery**.
Interruption during card publication leaves any published PNGs and remaining
staging files in place, with no final `report.json`, final `proof.html` or
`COMPLETE.json`. The approval proof inside `evidence/` is not a delivery proof.
Run verify before distribution; use a fresh output directory after any failure.
Never delete an old output to make a retry pass.

File-descriptor/path identities and nanosecond timestamps surround reads;
directory snapshots surround capture, audit and reconstruction. Standalone verify
fences the root, deliverables, evidence, batch, photos and previews directories
through the final report/proof checks, so a late child-file edit cannot hide
behind unchanged ancestor-directory metadata. Originals are
rehashed at run boundaries. Keep sources and outputs quiescent: portable Node
filesystem calls cannot lock the entire directory tree against a hostile active
writer or prevent changes after the last check. Private output permissions reduce
accidental concurrent changes. Approval is an operator-supplied digest, not a
signature or remote attestation; a party rewriting an entire coherent evidence
bundle and its approval can create a new internally consistent bundle. Retain the
original approval digest separately when that threat matters.

## Focused qualification

```sh
node scripts/catalogCards/qualification.mjs \
  '/existing/private/evidence-directory' '/licensed/local/static-font.ttf'
npx vitest run scripts/catalogCards/compose.test.ts scripts/catalogCards/workflow.test.ts
npx eslint scripts/catalogCards
```

The qualifier makes its own small cards/photos, uses the normal npm CLI entries,
retains commands and outputs under a unique evidence directory, and exercises
real Chromium-backed strict audit, complete and partial runs, duplicate SKUs,
mutation/refusal/restoration, identical-byte file/directory replacement, staged
and delivered card substitution during real publication, collision preservation,
exact pixels, bounds and downstream handoff. It
never reads or changes independent qualification fixtures. See the
[implementation record](../.codex/catalog-product-cards.md) for actual results.
