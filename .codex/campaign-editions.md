# Campaign Editions core

## Assignment and boundary

Base: `042ca2b0a6b184a50dca40b1dca32c78ce3dd0d8`; branch `codex/campaign-core-20261106`.
Core owns `scripts/campaignEditions/types.ts`, `core/**`, `cli.ts`, the two additive npm scripts, this spec, and `docs/CAMPAIGN_EDITIONS.md`. Layouts, sheets, changes, and central indexes belong to the integrating root and other lanes. No edits to catalogCards, dataMerge, graphicsPack, browser editor code, dependencies, or public authority.

Outcome: local prepare → review → publish → verify for a native public campaign kit. The input is the verified catalog run root. No provider call or billing. The operator reviews every available native layout and PDF page before supplying the digest. The final PDF is the exact reviewed buffer, never a publication-time rerender.

## Implemented contract

- Shared public interfaces exactly retain the supplied channel/context/promotion/render/release shapes. `core/verified.ts` exports `verifyRelease(dir): Promise<EditionRelease>`.
- Fixed catalog verification reconstructs frozen evidence; original input working directories are not reopened. Only verified selected originals and the verified actual TTF feed renderers.
- The source projection binds ordered row IDs/facts, upstream reasons, card/photo/font hashes, catalog approval/plan hash, and complete tree fingerprint. Publication re-verifies and compares that projection and filesystem identity.
- The sealed normalized plan binds the request, source digest, four independent cells per row, ready artifact map and output digests, native photo/text rectangles, and exact six-per-page row order. Gallery/plan/source hashes form the supplied approval digest.
- `LayoutHold` affects only its channel. `SheetHold` must carry a valid nonempty known row subset and triggers bounded pre-approval reruns. Ordinary failures remain distinct from systemic errors. Any hold requires `allowHeld`; a complete result has no unexplained or unaccounted cell.
- Paths derive from safe promotion IDs, never ordinal card names. Upstream-held invalid/duplicate identifiers remain explicit held records and do not become public paths. Gallery anchors use row numbers, avoiding unsafe IDs in URLs.
- Exclusive fresh-directory/file creation and whole-operation snapshots; COMPLETE last. No automatic reuse, cleanup, overwrite, or collision recovery.
- Public file allowlist contains only checked PNG/PDF outputs. No original photo, CSV, font or receipt copying. Streaming stored ZIP verifies exact local and central headers, names/order, CRC/size/offsets, bytes and EOCD; no decompressor receives untrusted ZIP sizes.
- Native PNG checks use existing bounded raster admission/decoded-output APIs. PDF checks validate the supported classic xref grammar, object offsets/closures, catalog/page-tree references, Count/Parent/Kids, Letter media boxes, and inactive content dictionaries. The generated PDF and renderers remain responsible for literal selectable text and visual quality; human review covers the final bytes.
- Standalone verification reads only fixed private records and derived public paths. It neither imports renderer modules nor follows recorded source paths. Source-dependent rendering is not replayed. Frozen records establish local integrity/consistency, not authenticity against wholesale evidence replacement or semantic product recognition.

## Constraints and deliberate scope

128 promotions, 384 possible channel renders, at most 22 PDF pages; bounded sheet retries (1,024 attempted rows). PNG 16 MiB, PDF 64 MiB, public set 768 MiB, source tree 2 GiB/2,048 entries/32 MiB per file, each private JSON/gallery 4 MiB. One original photo at a time. Renderer budgets remain independently enforced.

Brand name ≤80 characters; price label ≤32; opaque hex accent. Required technical text rectangles are brand/product/price/sku, with optional priceLabel admitted to match the sibling renderer. Literal prices are never parsed or normalized. Source metadata and local paths remain private.

The user explicitly reserved central indexes and the final end-to-end matrix to the integrating root. Therefore this lane does not edit scripts/README.md, docs indexes, .codex/README.md or CHANGELOG.md. Root integration must add any required index rows. No merge or push by this lane. The changes CLI entry is additive but its implementation is the separate changes lane.

## Evidence and closeout

All binaries, screenshots, font/image fixtures, PDFs and receipts are outside Git under:
`/Users/josenunez/Projects/Photo Editor Research/campaign-editions-20261106/core/`.
Actual command grammar was written early to the sibling `briefs/cli.txt`.

Focused tests exercise real file I/O, PNG/PDF checks, approval binding and ZIP publication, with upstream catalog reconstruction and drawing isolated at explicit mocks. Cases cover partial consent, independent holds, systemic aborts, literal prices/duplicate SKU, source loss/substitution, late source mutation, interrupted output/collision, private omissions/extras, tampered outputs/manifest, ZIP framing/content, PDF structural defects, 65-row accounting and a 35-row lazy gallery. Real three-promotion source/renderer integration separately exercises distinct prices and story-only holds while square/banner/PDF survive.

Known baseline is 37 app and 43 script TypeScript diagnostics, plus documentation section-map failure. Run focused tests and lint; report baseline failures without widening this lane or running the full gate. Temporary copies of sibling layouts/sheets are for local integration only and must never be staged.

Final local checks: 24 focused tests pass with one Vitest worker; owned-file ESLint passes. Node 24.19.0 from the existing installed cache was used. `verify:quick` stops at the 37 known app diagnostics; the scripts check reports exactly 43 baseline diagnostics and none in Campaign Editions. No full gate, install, merge or push.

The real focus sample has three promotions, one fully included and two partial because story fitting requires upscale. Seven native PNGs and one selectable-text buyer PDF publish and verify successfully. PDF SHA-256 is `3251ae66917e217d09898528024c8201cc394739f55ddc84778f68177bb96751`; reviewed and released bytes are equal. Local Chromium desktop/mobile gallery screenshots, native story inspection, Poppler page rendering and text extraction are outside Git. The 390 px gallery has no horizontal overflow. This is focused integration evidence, not the root's full 35-row/64+ promotion end-to-end qualification.

Independent implementation review found four issues in the initial PDF/callback implementation: escaped PDF action names/string delimiters, unresolved stream/content references, inherited crop/rotation, and property-order-sensitive promotion comparison. These were corrected with a bounded typed PDF parser/stream/reference checks, ancestor geometry checks, and value-based callback comparison. Eight valid-xref PDF counterexamples are retained as regression tests. No concrete approval/source/hold/ZIP bypass was reported. PDF syntax work has a shared 200,000-token cap across the entire document.

Temporary layout/sheet source copies were removed after testing. Standalone verification was then rerun successfully without those renderer modules. The final branch contains only core-owned source/docs/tests and the two npm entries. Root still owns importing the sibling branches, indexes/changelog, full native matrix and final publication decisions.
