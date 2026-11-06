# Buyer Line Sheets

`scripts/campaignEditions/sheets/index.ts` produces a local, buyer-facing PDF for
Campaign Editions. The caller supplies the eligible promotions from an already
verified catalog run, the approved brand mapping and font bytes, and a bounded
callback returning the reviewed original photo for each promotion. The sheet
module has no input-path, network, filesystem, release, approval, or ZIP authority.
It does not reconstruct a catalog from card filenames.

## Public interface and integration

```ts
buildLineSheet(context, promotions, getPhoto): Promise<{
  bytes: Buffer;
  pages: { page: number; rowIds: string[] }[];
}>
```

The structural input types in `sheets/contract.ts` match the core-owned
`EditionContext` and `Promotion` interfaces. This lane does not create or modify
`scripts/campaignEditions/types.ts`. `SheetHold`, exported by `sheets/index.ts`,
has a bounded message and a frozen `readonly rowIds: string[]` identifying known
content failures. The promise returns no PDF on a hold or any systemic failure.

Core must verify the catalog run before calling this interface, supply only rows
eligible for this target, and bind the mapping and font to its approval. The
renderer snapshots the facts and font, checks identity and digest syntax, and
rehashes each returned photo against `photoSha256`. It does not independently
prove catalog approval from a list of rows. `cardSha256` is retained in the
snapshot for structural compatibility; the original photo, rather than the old
card, is rendered.

If `SheetHold` identifies rows, core records explicit sheet holds and may rerun
the remaining eligible rows only under the operator's partial-output policy.
No row is silently skipped. A source callback, hash mismatch, browser failure,
PDF failure, or exhausted aggregate budget is a normal `Error`, never a partial
completion. Core must retain the once-generated PDF for gallery review and copy
those exact bytes into the approved public release and client ZIP. Regenerating
with Chromium during publication can change timestamp bytes.

Core integration also owns any central script/document index and changelog
entries; this lane intentionally does not modify those shared files or npm scripts.

## Buyer presentation

Each portrait US Letter page has two columns and three product slots. Promotions
follow the supplied array order, including across page boundaries. Six rows fill
a page; the last page retains the same grid with empty slots below the final
promotion. There are no filler offers or one-card-per-page screenshots.

The header shows the approved brand, a compact product index, and a neutral
collection title. Each product has a full-frame photograph, literal selectable
product name, SKU, approved price label, and literal price. Repeated SKUs remain
independent offers; their promotion IDs appear next to the SKU to distinguish
them. Unique SKUs do not acquire a technical identifier in the buyer PDF. Every
page has a visible `Page N of M` footer. No currency parsing, locale conversion,
wholesale assumption, quantity, invented sales term, source path, digest, hold
reason, receipt, author name, or standalone font file is added.

Photos are admitted with the existing checked PNG/JPEG container APIs, then
contained on opaque white with the existing linear-light resampler and pixel
checks. The 700 × 272 pixel image occupies 350 × 136 CSS pixels (192 dpi in the
PDF). The source must fit without upscaling; neither axis is independently
stretched and no source pixels are cropped. Very thin projected frames and
invisible images are held. Original whitespace is retained, so an object with
large source margins can appear smaller than adjacent products.

The production engine uses the installed Playwright Chromium and checked
`dataMerge` font APIs. Static font coverage and visible glyph proofs run before
acceptance; CDP checks the actual PDF DOM uses the custom face. Text is inserted
using `textContent`. Word wrapping preserves every input character and price
strings never wrap. Product/price sizes can decrease within fixed readable
bounds; text that still cannot fit is held, never truncated. DOM ranges and
page geometry are checked before printing. Browser contexts are offline with
requests blocked, and images contain freshly encoded pixels rather than source
metadata. The PDF has a fixed neutral title and no author or file URL footer.

## Budgets and operation limits

The module accepts at most 200 promotions, a 4 MiB font, 32 MiB per original
photo, 512 MiB cumulative input, 128 MiB cumulative processed images and PDF
output, and two billion cumulative resampling work units. The existing raster
planner additionally enforces its per-row work/scratch caps. Originals are
processed serially, so a batch does not retain every giant original or embed
original-image data URLs. Only the bounded fitted PNGs reside in the PDF DOM.
Browser operations are bounded at 30 seconds with a five-minute total budget;
cleanup is bounded at five seconds. No new package, server, editor bundle,
external service, or paid call is used.

## Focused qualification

Use the existing Node 24 executable and a checked local static font. Tests
create image buffers in memory and write no fixtures into Git.

```sh
CAMPAIGN_SHEET_FONT=/absolute/path/to/reviewed/font.ttf "$NODE24" \
  node_modules/vitest/vitest.mjs run \
  scripts/campaignEditions/sheets/contract.test.ts \
  scripts/campaignEditions/sheets/index.process.test.ts \
  --maxWorkers=1 --no-file-parallelism
```

The process suite intentionally skips when the font environment variable is
absent; boundary tests still run. The real Chromium tests cover repeated SKUs,
seven-row pagination, alpha photography, exact literal punctuation, unreadable
row holds and rerun, insufficient resolution, invisible images, unsupported
font characters, source and digest failures, and an injected PDF transport
failure that must return no bytes.

The external sample matrix contains 1, 6, 7, 24 and 35 rows. Poppler independently
checks Letter page sizes, page counts, each page's literal product/price/SKU,
independent repeated-offer IDs, image count/resolution, embedded Unicode font,
and metadata. Rendered first/last pages are visually inspected for photo
containment, legibility, gutters, footer numbers, and last-page whitespace. A
separate stress fixture uses a wide literal price and distinct brand/price label.
These qualification PDFs are fixtures, not approval or release evidence.
