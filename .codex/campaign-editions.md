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
`<research-root>/campaign-editions-20261106/core/`.
Actual command grammar was written early to the sibling `briefs/cli.txt`.

Focused tests exercise real file I/O, PNG/PDF checks, approval binding and ZIP publication, with upstream catalog reconstruction and drawing isolated at explicit mocks. Cases cover partial consent, independent holds, systemic aborts, literal prices/duplicate SKU, source loss/substitution, late source mutation, interrupted output/collision, private omissions/extras, tampered outputs/manifest, ZIP framing/content, PDF structural defects, 65-row accounting and a 35-row lazy gallery. Real three-promotion source/renderer integration separately exercises distinct prices and story-only holds while square/banner/PDF survive.

Known baseline is 37 app and 43 script TypeScript diagnostics, plus documentation section-map failure. Run focused tests and lint; report baseline failures without widening this lane or running the full gate. Temporary copies of sibling layouts/sheets are for local integration only and must never be staged.

Final local checks: 24 focused tests pass with one Vitest worker; owned-file ESLint passes. Node 24.19.0 from the existing installed cache was used. `verify:quick` stops at the 37 known app diagnostics; the scripts check reports exactly 43 baseline diagnostics and none in Campaign Editions. No full gate, install, merge or push.

The real focus sample has three promotions, one fully included and two partial because story fitting requires upscale. Seven native PNGs and one selectable-text buyer PDF publish and verify successfully. PDF SHA-256 is `3251ae66917e217d09898528024c8201cc394739f55ddc84778f68177bb96751`; reviewed and released bytes are equal. Local Chromium desktop/mobile gallery screenshots, native story inspection, Poppler page rendering and text extraction are outside Git. The 390 px gallery has no horizontal overflow. This is focused integration evidence, not the root's full 35-row/64+ promotion end-to-end qualification.

Independent implementation review found four issues in the initial PDF/callback implementation: escaped PDF action names/string delimiters, unresolved stream/content references, inherited crop/rotation, and property-order-sensitive promotion comparison. These were corrected with a bounded typed PDF parser/stream/reference checks, ancestor geometry checks, and value-based callback comparison. Eight valid-xref PDF counterexamples are retained as regression tests. No concrete approval/source/hold/ZIP bypass was reported. PDF syntax work has a shared 200,000-token cap across the entire document.

Temporary layout/sheet source copies were removed after testing. Standalone verification was then rerun successfully without those renderer modules. The final branch contains only core-owned source/docs/tests and the two npm entries. Root still owns importing the sibling branches, indexes/changelog, full native matrix and final publication decisions.

## Frozen-core hardening

Hardening starts from actual frozen commit `df1bd91e42ded6111344375c605549f41cd8273a`. Ownership is now limited to `scripts/campaignEditions/core/**`, `docs/CAMPAIGN_EDITIONS.md`, and this existing spec. No package/global edits, full gate, merge, or push.

The frozen commit already includes `core/pdf.ts` and `pdfSyntax.ts`; they were inspected and tested before editing. The original independent inert-literal and inert-compressed probes omit the required page Resources dictionary and are refused by that supported-profile rule; the literal probe additionally declares Flate encoding over uncompressed bytes. Valid profile-conformant inert literal and compressed-stream probes already pass, and escaped active actions already fail. The original parser is retained. Product changes address only separately reproduced gaps: attachment dictionaries without optional Type markers, external stream-file dictionaries, and unknown or compound stream filters. No decompression is added. Generated small valid-xref fixtures exercise strings/comments/hex text, binary compressed payloads, direct and indirect lengths, fully escaped actions/attachments, exact Page/MediaBox tokens, counts, and corrupt cross-references.

Gallery native image/text and per-row PDF links now carry promotion ID, row, literal price, product, SKU, and target. Navigation/exception names include target-specific held reasons. Proof HTML remains bound into the supplied approval digest. This changes the generated template: prior-template qualification artifacts retain historical evidence but need fresh preparation/review under the current generator. No arbitrary saved-proof acceptance or digest substitution is introduced.

Final-marker probes confirm late catalog/output changes on the frozen core. Completion now owns an exclusive marker descriptor, allows only the expected root metadata/entry transition, rechecks the full output and source/prepared-tree fences after marker sync, and retracts only its own marker on failure. Same-inode marker changes are detected; replacement markers/directories are preserved. Root link-count handling covers APFS regular-entry accounting and filesystems whose directory link count stays unchanged. Snapshots still do not constitute an operating-system lock against hostile concurrent writers.

The available combined Claude review is `astra-lanes/integration-20261106/campaign-core-df1bd91e4-claude.txt`. Its retry-cap arithmetic does not establish a defect in the actual sheet renderer, which aggregates held rows by phase. Its held/ready duplicate-ID concern cannot occur through the real audited source path: all duplicate-ID members are held upstream. Neither concern changes product behavior or weakens existing caps.

External hardening evidence is retained at `<research-root>/campaign-editions-20261106/qualification/hardening/`. `COMMANDS.txt` indexes the exact commands and retained initial failures. Focused Node 24.19.0 suites pass 48/48; an independent reviewer reruns the same 48 successfully. Eight external post-marker probes pass. Owned-core ESLint and `git diff --check` pass. Frozen/current app TypeScript outputs are byte-identical with 37 errors; frozen/current scripts TypeScript outputs are byte-identical with 43 errors, none in Campaign Editions. `verify:quick` stops at that app baseline.

Independent fresh real integration uses a recorded external source copy with real sibling renderers. Prepare/review/publish/verify complete with explicit partial exit code 2: 35 promotions, 27 included, one partial, seven upstream-held, 83 native PNGs and one five-page PDF. Chromium 149 observes all 83 images loaded, distinct names for repeated-SKU offers with different prices, 28 per-row PDF links, held-reason navigation, and no horizontal overflow at 1440 or 390 px. The client ZIP remains the exact public set. This is local qualification; no provider calls, billing, full gate, or publication to a remote service.

The separate real-photo PDF probe is an actual Chromium 149 PDF with inert `/Title (See /JS guide)`, ten Letter pages, and 60 photo placements from 24 distinct unchanged catalog originals (repeated deliberately; not 60 unique originals). Current `checkPdf` and `checkArtifact` both pass. `pdfinfo` reports no JavaScript/encryption/forms; qpdf reports no syntax or stream-encoding errors. The 7,475,119-byte PDF SHA-256 is `be9a33f80180a472f3fce917822c6e3e2b04eb8087b02fb3d9ca034ad9c11d6e`; original hashes and placement mapping are in `pdf-baseline/real-60-photos-inert-title.receipt.json`. QDF inspection confirms 24 image XObjects and 60 image draw invocations. No PDF/image fixture is committed.

The completed real release also verifies with renderer modules removed from the external source copy. Its ZIP has 84 members and is 30,093,998 bytes. Chromium keyboard proof confirms Tab from a repeated-offer square image link to its native text link, visible focus, and distinct accessible names for the $11.50 and $31.00 offers. Browser receipts, screenshots, commands and source hashes remain under `current-run/`; root inspected the repeated-offer screenshot. This covers accessibility semantics and local output consistency, not an operator approval of every artwork or remote publication.

## Optional trusted cross-edition PNG reuse

Owned implementation lives under `scripts/campaignEditions/**`; the additive fixed loader is
`run.mjs`. The ordinary public release/changes format is unchanged. Private Plan v2 and proof
3 seal a closed producer fingerprint plus current per-cell input/key/outcome evidence. Both
actual historical proof templates remain exact. One complete previous release and an explicit
operator-pinned approval are required together. Legacy or unqualified producers supply zero
hits; invalid lineage refuses. Current catalog audit, native text preflight, caps, opaque PNG
and source-sample checks, new PDF, exclusive staging, completion fences, and new approval remain.

The fixed loader strips ambient runtime configuration and disables editor Vite/dotenv/tsconfig
loading. Actual source/import closure, installed dependency trees, both Chromium distributions,
Node bytes/full versions, system build and architecture are bound once. A separate checked-in
installation hash admits this one local compatibility domain; no recorded JSON chooses code or
paths. Unknown installations render cold. Standalone verification never reopens the predecessor.

The implementation pilot is **below the performance release gate and stays off main**:
116.019 s cold revision versus 108.853 s reuse, 6.18% improvement against the 15% minimum / 25%
target. Actual social PNG work drops from 183 paints/encodes to 12, with 171 exact copies.
Current audit remains about 31 s; prior verification adds 5.191 s; checked reuse costs 25.779 s;
PDF remains about 22 s. Reuse repeats bounded PNG admission and current-source oracle work;
those costs consume most of the avoided rendering time. Do not delete checks to improve the
number. A further implementation/identity change needs fresh baseline provenance and new
matched controls; this pilot is not independent final qualification.

All 183 revised PNG bytes, RGBA and geometry match cold controls. Every one of the 11 rebuilt
Letter PDF pages has identical text and a 150-dpi raster; strict existing PDF normalization
finds only permitted Info-date differences. New release publication/verify and ordinary changes
create/verify succeed (13 included files, three removals). Actual SIGINT after first copy leaves
no COMPLETE, preserves the previous root, refuses same-folder retry and permits a fresh retry.
Both deliberate private mutations (photo-key omission and hit-budget bypass) fail the guard
tests before restoration. Actual proof templates 1 and 2 verify; an earlier pre-hardening core
fixture is refused identically by the pre-feature verifier and this implementation.

The final independent verifier owns the final matched benchmark. Durable baseline, pinned
approval, command grammar, UTC-stamped preliminary receipts and audited output paths are in:
`/Users/josenunez/Projects/Photo Editor Research/campaign-reuse-20261106/qualification/implementation/HANDOFF.md`.
No original proof/source/release was modified; no provider/network call, full gate, merge or push.
Global indexes/changelog are outside this user's ownership grant. Quick verification retains
exactly the pre-existing 37 app and 43 scripts TypeScript diagnostic lines; no new campaign
diagnostic is present. Focused test/lint evidence is retained with the external handoff.

Final reuse checks: 158 focused tests pass, including six real native renderer cases.
Two existing fixture-gated changes integration tests are skipped; full normal changes
CLI create/verify was exercised separately. Owned ESLint and diff whitespace pass.
The frozen producer fingerprint remains unchanged after final tests.
