# Campaign Editions

Campaign Editions turns a **verified Catalog Cards run root** into three separately designed graphics per eligible promotion, a paginated buyer PDF, and a clean client ZIP. It runs locally with the existing Node 24, Chromium, image admission, linear-white fitting, and checked font tools. There is no editor bundle change, server, new dependency, provider request, or provider billing.

## Prepare, inspect, publish

Use the installed Node 24 on `PATH`. All output directories must be new, outside Git, and outside their source directories. The parent directory must already exist.

```sh
npm run campaign:editions -- prepare \
  --catalog "/research/catalog/run" \
  --brand "Studio Goods" --accent "#28544c" --price-label "Price" \
  --out "/research/campaign/plan-01"

npm run campaign:editions -- review --plan "/research/campaign/plan-01"
```

`--catalog` takes the existing run root containing its `COMPLETE.json`, frozen `evidence/`, and `deliverables/`. It does not accept a loose card directory. The fixed Catalog Cards verifier reconstructs and checks that run before any promotion is admitted. Campaign Editions reads the SHA-bound original photos and actual font from the verified frozen evidence. It never selects unrelated photos or rebuilds the art by stretching an old card.

The default mappings are `--product-field product --price-field price`. Both fields must exist in the verified catalog. SKU is the catalog's already verified visible identifier. Brand is bounded to 80 characters, price label to 32, and accent is a six-digit opaque hex colour. Price strings stay literal: `0009.50` does not become `9.50`, and currencies are never localized. Distinct promotions may share a SKU while retaining their own IDs and prices.

Open the printed `proof.html` locally. It has exceptions first, promotion navigation, a responsive three-layout grid, lazy-loaded native image previews, literal facts beside every promotion, and links to each buyer PDF page. There are no external resources. Inspect **every promotion in every available layout**, open the native PNGs to check legibility and image quality, and inspect every page of the PDF. Check actual product identity, complete text, price, SKU, fit, and the approved brand/price label. `review` checks integrity and prints the digest; it does not perform or attest to human visual approval.

Native image and text links identify the promotion, row, literal price, product, SKU, and channel in their accessible names. Per-promotion PDF links also identify their page. Promotion navigation and exception links include target-specific held reasons, so repeated offers remain distinguishable in a standalone links list. These names are part of the generated proof and its approval digest.

The hardened gallery changes the generated proof template. Earlier qualification plans/releases retain their historical evidence, but the current generator requires fresh preparation and review; an old digest does not approve the new proof. No fallback accepts arbitrary saved HTML or substitutes a new digest for the operator's approval.

After that inspection, copy the exact digest from `review`:

```sh
npm run campaign:editions -- publish \
  --plan "/research/campaign/plan-01" --approve APPROVAL_SHA256 \
  --out "/research/campaign/release-01"

npm run campaign:editions -- verify --out "/research/campaign/release-01"
```

Publish requires the supplied approval digest. Editing a manifest and recomputing its local hashes cannot satisfy the previous approval. Publish also re-verifies the original catalog run and compares its complete source projection and filesystem identity with preparation. Missing, replaced, or changed catalog evidence refuses publication. The original pre-catalog CSV/photo working folders may be unavailable; Catalog Cards' frozen run is the required source.

All artwork, including the PDF, is produced **once before review**. Publish copies those reviewed bytes exactly. Chromium's timestamp variation cannot change the approved PDF because publication never renders it again.

## Independent holds and completion

Each promotion has four explicit cells: `square`, `story`, `banner`, and `line-sheet`. Sizes are 1080 × 1080, 1080 × 1920, and 1200 × 628 px. The sheet is portrait US Letter with six products per page in source row order. Public PNG names use stable promotion IDs, such as `square/R001.png`; ordinal changes affect sheet pagination, not PNG paths.

Ordinary target-specific fit or content failures become holds. An upstream-held row receives four holds. A failed story does not silently remove its valid square, banner, or sheet. By default **any held cell refuses preparation**. To explicitly approve reviewing and publishing the qualified subset, add `--allow-held` to prepare:

```sh
npm run campaign:editions -- prepare \
  --catalog "/research/catalog/run" \
  --brand "Studio Goods" --accent "#28544c" --price-label "Price" \
  --allow-held --out "/research/campaign/partial-plan-01"
```

That choice is sealed into the approval. The gallery names every exception. A row is `included` when all four cells are ready, `partial` when some are ready, and `held` when none are ready. Known sheet-row failures remove only those sheet cells and trigger bounded regeneration of the eligible sheet **before approval**. Systemic renderer, I/O, source-integrity, resource, or PDF errors abort the operation. No systemic failure produces a partial-complete result.

Exit codes are `0` for a complete result, `2` for explicitly allowed held cells, and `1` for refusal or interruption. A successful command with code 2 is deliberately partial; review the exceptions. A directory without the appropriate `COMPLETE.json` is incomplete and cannot be reviewed, published, verified, or used for changes. Completion is written last after the public set, private records, and ZIP are checked.

After writing and syncing that marker, the operation rechecks the complete output and source fences before returning success. A failed final check retracts only the marker created by that operation. A replacement marker or output directory is preserved for diagnosis; it is never removed as cleanup of another writer's work.

Never reuse an interrupted destination. Keep it for diagnosis or remove it yourself, then retry into a new path. Existing files, directory collisions, symlinks, hardlinks, unsafe IDs for deliverables, or unrecognized extra files are refused. There is no overwrite or automatic cleanup of another operation's output.

## Delivery and retained evidence

Send **only `client.zip`**, or the contents of `public/`:

```text
public/
  square/R001.png
  story/R001.png
  banner/R001.png
  buyer-line-sheet.pdf
client.zip
```

Only ready outputs exist. These public locations contain checked PNG/PDF files, with no original photos, CSV, fonts, receipts, source paths, research files, or credentials. ZIP names are exactly the portable paths under `public/`. The ZIP is stored without compression to keep resource use bounded and permit exact structural verification.

Keep the entire release privately for verification and later revisions. Required private records are `private/source.json`, `private/plan.json`, `private/approval.json`, plus root `manifest.json`, `proof.html`, and `COMPLETE.json`. The source record retains the ordered promotion facts, holds, selected photo/card/font hashes, catalog approval/plan hash, and a fingerprint of the verified catalog tree. It does not copy the catalog, originals, or font. The records include local provenance; do not send the whole release directory to the client.

Standalone `verify` checks canonical private records and their approval binding, every row/target decision, expected public paths, hashes and sizes, decoded native PNGs, classic PDF cross-references/page tree/Letter geometry, exact ZIP headers/CRC/content/directory/end, and complete file sets. It never follows source paths or module names from saved records. The catalog can be offline after publication; `verify` and revision comparison rely on the retained sealed evidence and reviewed bytes.

PDF admission is a bounded check of the fixed Chromium printer profile, not a general PDF sanitizer. It walks classic cross-reference objects, decodes escaped dictionary names, skips inert strings/comments and declared stream payloads, and checks actual page-tree counts and Letter geometry. Stream lengths may be direct integers or a single reference to an integer. Streams may be unfiltered or use a single `FlateDecode` or `DCTDecode` filter; other encodings and external stream-file dictionaries are refused without decompression. Structural actions and attachment dictionaries are refused even when names are escaped or optional type markers are absent. An inert phrase such as `(See /JS guide)` does not activate those checks. The parser still requires the supported page/resources/content structure and does not establish visual quality or complete compressed-stream validity.

This is an integrity and consistency check. It is **not authentication against wholesale replacement of all local evidence**, a fresh semantic recognition of the product, or a rerun of source-dependent artwork without the source assets. Keep the approved digest separately if independent historical identity is required. Filesystem snapshots detect changes during operations; they are not an operating-system lock against a hostile concurrent writer. Use a quiet local directory.

## Later revisions

Create a new catalog run, prepare and visually approve a new edition, then publish to a fresh release directory. The separate additive `campaign:changes` CLI consumes verified completed releases and creates the delta package; consult `npm run campaign:changes -- --help` for its lane's command grammar. It calls `verifyRelease` from this core and may rehash the checked files before packaging. It never edits either release. Do not use an incomplete directory or a bare manifest for a revision.

## Bounds and integration checks

The core admits up to 128 promotions: at most 384 channel renders and 22 sheet pages. It keeps one original photo at a time, delegates bounded image/text work to the renderer, limits sheet retries to 1,024 attempted rows, caps each PNG at 16 MiB and PDF at 64 MiB, and caps public bytes at 768 MiB. ZIP reads and writes are incremental, with no untrusted decompression or image bank. Private JSON and gallery files are each capped at 4 MiB. The source tree is bounded to 2 GiB, 2,048 entries, and 32 MiB per source file. Renderer-specific limits can refuse an otherwise core-admissible job.

Focused core checks:

```sh
npx vitest run scripts/campaignEditions/core --maxWorkers=1 --no-file-parallelism
npx eslint scripts/campaignEditions/core scripts/campaignEditions/types.ts scripts/campaignEditions/cli.ts
```

Tests isolate the upstream reconstruction/render boundary while exercising real bounded file I/O, seals, PNG/PDF admission, publication, and ZIP verification. They cover independent holds, systemic failures, source loss/substitution, post-approval edits, interrupted output, private-file omission, extra files, forged manifests under a previous digest, malformed ZIP/PDF structures, duplicate-SKU promotions, and ordered 65-row accounting/35-row gallery construction. Real renderer and integrated qualification evidence belongs outside Git; the integrating root owns the full end-to-end matrix.
