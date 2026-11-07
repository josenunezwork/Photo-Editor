# Campaign Editions

Campaign Editions turns a **verified Catalog Cards run root** into three separately designed graphics per eligible promotion, a paginated buyer PDF, and a clean client ZIP. It runs locally with the existing Node 24, Chromium, image admission, linear-white fitting, and checked font tools. There is no editor bundle change, server, new dependency, provider request, or provider billing.

A designer revising a previous release can compare the prepared edition with the approved one, inspect changed artwork at full size and check page movements before publication. [Campaign Review Changes](CAMPAIGN_REVIEW_CHANGES.md).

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

## Optional exact PNG reuse

A single previously completed release can supply unchanged PNGs. Full rendering remains the default. The normal `npm run campaign:editions -- …` entry uses the fixed local loader for reusable provenance. It does not load the editor Vite config, dotenv files, or ambient tsconfig. Put the qualified installed Node on `PATH` so npm and its child process use the same executable:

```sh
export PATH="/absolute/path/to/qualified-node/bin:$PATH"
node --version
npm run campaign:editions -- prepare \
  --catalog "/research/catalog/revision" \
  --brand "Studio Goods" --accent "#28544c" --price-label "Price" \
  --allow-held \
  --reuse-release "/research/campaign/previous-release" \
  --reuse-approval PREVIOUS_APPROVAL_SHA256 \
  --out "/research/campaign/new-plan"
npm run campaign:editions -- review --plan "/research/campaign/new-plan"
npm run campaign:editions -- publish \
  --plan "/research/campaign/new-plan" --approve NEW_APPROVAL_SHA256 \
  --out "/research/campaign/new-release"
npm run campaign:editions -- verify --out "/research/campaign/new-release"
```

The two reuse options must appear together, exactly once. Retain the previous approval separately: a path alone cannot authorize previous bytes. The previous release must be disjoint from both current catalog and output, have a valid completion, and pass the entire pinned private/public/proof/manifest/ZIP verification. A bad pin, missing output, malformed record, symlink, or changed previous file refuses preparation. It does not become a cache miss. A valid old held cell or absent promotion is a miss. There is no SKU index, directory search, second predecessor, hard-link copy, or shared writable backing.

First build a fresh baseline **without** reuse options through that same npm entry, review it, and publish it normally. Only that generation can supply reusable identity. Original private Plan v1 releases still verify/review/publish using either exact historical proof template (1 or 2), but never supply hits. New private Plan v2 uses proof template 3. The public manifest remains version 1; the ordinary `campaign:changes` create/verify interface is unchanged. No old plan, source, approval, or release is migrated or re-signed. A published new release remains self-contained when its predecessor goes offline.

Ordinary callers with Node runtime options (`NODE_OPTIONS`, `NODE_PATH`, executable flags, or `DYLD_*`) or a leading legacy Vite-node flag use the existing Vite-node entry with their original arguments and environment. That compatibility path supplies no reusable identity. Combining those settings with `--reuse-release` is refused before preparation. A plain command uses the fixed loader; a different installed Node or producer fingerprint renders cold with `unqualified-installation`. Direct ambient Vite-node preparation remains unqualified. No saved record or legacy flag can opt an ambient configuration into qualified hits. Argument order remains the old npm order: forwarded `--script` or `-h` is not a supported command form; use `npm run campaign:editions -- --help`. The compatibility dispatch preserves previously valid callers rather than adding Vite-node flags to the campaign grammar.

### Identity and current checks

`private/plan.json` seals one `render` record: a versioned producer descriptor, optional previous approval and manifest digest, and one ordered result per source row/channel. Every ready qualified cell carries its canonical current input and key. The key binds the stable promotion ID and channel, exact normalized request/literal display strings, current original-photo SHA-256 and admitted dimensions/format, full resolved design and fit, font SHA-256, encoding, text configuration, quality/resource policies, and the producer. Order, row ordinal, upstream card hash, catalog digest and source paths are excluded from the pixel key. They remain in the full **new** source audit and approval. Reordering can reuse images while changing the sheet. Repeated-SKU promotions remain separate even if their PNGs happen to be equal.

The fixed producer captures actual source bytes and installed dependency trees, Node executable plus all `process.versions` (including zlib, ICU and Unicode), both registered Chromium distributions, OS build/system version and architecture. It observes the actual native text renderer/flags/behavior after startup. `core/installation.mjs` defines the bounded manifest; `installation.contract.test.ts` checks its static and fixed dynamic runtime import closure and installed dependency coverage. The launcher supplies a string `tsconfigRaw` to bypass Vite's ambient tsconfig discovery. Native system-library compatibility is limited to the same macOS build and platform; this is not portable cross-runtime reuse or protection against a privileged operating-system attacker.

Root `package.json` has one narrow canonical projection: every non-`scripts` field remains bound, while `scripts` retains only `precampaign:editions`, `campaign:editions` and `postcampaign:editions`. The command must be exactly `node scripts/campaignEditions/run.mjs`; nonempty pre/post hooks refuse preparation, even when npm would skip them. Empty hook entries remain bound. Unrelated script additions, removals or command edits do not change installation identity. Before the fixed loader clears its environment, the installation module retains npm's event, command and package path; any present npm context must match this exact dispatch. An alternate npm script invoking the same loader is refused, including its otherwise unbound hooks. A pre-hook may already have run before refusal, so keep both campaign hooks absent. The entire package-lock and installed dependency trees remain bound. Package type, imports, exports, dependency metadata and unknown future fields are never dropped.

The complete raw metadata files are still read with no-follow handles and fenced by physical identity through completion. Even an unrelated script edit during a job aborts; the canonical projection only permits equivalence between separate stable jobs. Metadata is capped at 4 MiB, JSON depth at 64 and nodes at 100,000; duplicate decoded keys, hostile prototype keys and malformed UTF-8 refuse admission. Number lexemes and object property order remain exact: conditional exports/imports can resolve differently when their keys are reordered. Nearer source package scopes or `node_modules`, redirected physical paths, and alternative extension siblings of individually pinned helpers refuse admission; executable/JSON additions in source directories change the fingerprint. These checks prevent untracked Node/Vite resolution changes from inheriting qualification.

`core/installation-lock.json` admits one explicitly qualified installation fingerprint. The implementation baseline is Node 24.19.0, Darwin arm64, Chromium 149.0.7827.55 on the recorded system build. A changed source/helper/package/Node/browser/OS fingerprint renders cold with `unqualified-installation`; a missing required runtime can fail normally. An incomplete native identity never authorizes reuse. There is no automatic pin refresh or trust-override flag. Changing the supported fingerprint requires deliberate code review, new full-render provenance and the same qualification gates. A lock cannot select a module, executable or input path.

The inventory hashes each listed file once with a 1 MiB buffer (1 GiB aggregate, 768 MiB/file, 12,000 entries, depth 16); later fences compare file identities and directory membership. Browser-distribution internal symlinks are recorded and must resolve inside that distribution. Input/previous/output trees keep their stricter no-symlink/no-hardlink rules. No installation inventory or decoded output bank is retained between commands.

Current catalog/upstream audits always run. Every eligible cell performs current literal/font/fit admission and charges the same attempt and projected photo-work budgets. A one-use private planned cell either renders or consumes an exact previous PNG. Hits recheck its declared SHA/length, bounded PNG inflate/CRC/opacity, current text/photo geometry and nonoverlap, photo padding/detail and the same nine current-source oracle samples. Both paths charge the same output-byte cap and use normal exclusive staging and reread verification. The earlier tree, current source and producer files are fenced through final completion. Stop or failed final checks retract only the operation's own completion marker; an interrupted or existing destination is never reused. Hidden output directories are refused.

For the current-source oracle, one private session entry retains validated straight RGBA only when it fits within 32 MiB. Every requested cell still hashes its current bytes and performs source admission. The key includes that live SHA, admitted format/dimensions and raster limits within the session's fixed decoder/runtime. Source changes, failed source/reuse checks, normal painting and close clear the entry; oversized images decode normally without retention or an added hold. The pixels never leave the checker.

Each planned cell separately owns one frozen PNG capsule for its adjacent prior-read, semantic-check and staging steps. Admission runs the full PNG format, metadata, CRC, bounded complete-deflate, dimensions and opacity validator. Subsequent uses rehash the actual bytes and bind length, channel, path and promotion ID. A cropped well is copied out; the full decoded backing remains private. Staging, the next cell, discard and session close release the capsule permanently. There is no decoded image bank or structural-proof memo across disk boundaries: initial previous-release verification and both final on-disk checks still run the full validators.

The PDF is always rebuilt from current eligible rows in current order, then reviewed and published as exact approved bytes. Previous approval authorizes no new publication: the new plan requires its own ordinary approval digest.

### Results and qualification

CLI JSON reports `preparation.reuse` (hits, fresh renders, held cells and explicit reason counts), actual `counters` (attempts, charged work/bytes, photo paints, PNG encodes, reused cells, `photoSourceDecodes`, `oracleSourceDecodes`, `validatedSourceMemoReuses`, current/peak source-memo bytes and entries, `adjacentPngDecodes`, and `adjacentPngProofReuses`), and milliseconds for current audit, previous audit, renderer startup, preflight, rendering, checked copy, staging, PDF, and final audits. `identityMs` is included in `totalMs`; process startup/loader cost is measured by an external command timer. The adjacent PNG counters cover the selected-copy path only; independent prior/final validation decodes are additional required work. The oracle counters describe actual source decodes and validated memo uses, separate from cold photo rendering. Counts describe completed plans; refused/interrupted commands are not successful results.

Qualification compares new cold and reused revisions under the same final producer: every PNG byte and geometry, all source/row/hold decisions, rebuilt PDF physical pages and text (only validated creation/modification dates may differ), exact publication/ZIP, source immutability, tamper/Stop behavior, and the normal changes CLI. Measure whole-command time and process-tree memory, including current and previous verification overhead. Target at least 25% prepare improvement; below 15% stays off main. A no-flag cold regression above 5% fails the gate; investigate with matched controls before reconsidering. Do not weaken checks to meet timing targets. Implementation pilots and independent final qualification are separate evidence.

The preceding bounded decode producer's independent 64-row qualification records 123.943 s for matched pre-feature cold preparation, 124.879 s for its cold run and 94.544 s for reuse: 0.755% cold regression and 24.292% reuse benefit. It passed both minimum gates and fell short of the 25% target. This is one serial triplet under recorded background load, not a portable speed guarantee or a measurement of the installation-scope correction. Its 183 PNGs and 11 PDF pages passed independent physical parity checks; receipts remain under `campaign-reuse-20261106/qualification/verified-reuse-fix/`. The earlier frozen candidate's 6.18% pilot remains failed evidence. Different producer generations require fresh baselines and approvals; neither this correction nor a new lock re-signs an old release.

The installation-scope correction was qualified on integrated base `f04eb1545` through normal npm with actual Node 24.19.0 and a fresh A approval. The matched 64-row B runs record 117.257 s full render and 89.435 s reuse, a 23.727% reduction; sampled process-tree peak RSS is 1,747,648,512 and 1,727,168,512 bytes respectively. Reuse performs 171 checked copies and 12 paints, with 9 held social cells. The existing external oracle matches all 183 PNG bytes/pixels/geometries and all 11 PDF pages' text, physical size and pixels; only validated PDF dates differ. Eight actual installation captures preserve identity across unrelated script edits. A separate normal-npm fixture still achieves 7 hits and zero paints after three later script additions, a modification and removal of the four integration scripts. Actual mid-job package mutation, Stop, tamper, different-producer and historical-approval probes pass; 123 scoped core tests pass. Raw receipts and the exact fingerprint/approval are under `campaign-reuse-20261106/qualification/install-scope/accepted/`. This is one current serial comparison under recorded load; it does not repeat the pre-feature cold-regression benchmark or qualify another runtime.

## Bounds and integration checks

The core admits up to 128 promotions: at most 384 channel renders and 22 sheet pages. It keeps one original photo at a time, delegates bounded image/text work to the renderer, limits sheet retries to 1,024 attempted rows, caps each PNG at 16 MiB and PDF at 64 MiB, and caps public bytes at 768 MiB. ZIP reads and writes are incremental, with no untrusted decompression or image bank. Private JSON and gallery files are each capped at 4 MiB. The source tree is bounded to 2 GiB, 2,048 entries, and 32 MiB per source file. Renderer-specific limits can refuse an otherwise core-admissible job.

Focused core checks:

```sh
npx vitest run scripts/campaignEditions/core --maxWorkers=1 --no-file-parallelism
npx eslint scripts/campaignEditions/core scripts/campaignEditions/types.ts scripts/campaignEditions/cli.ts
```

Tests isolate the upstream reconstruction/render boundary while exercising real bounded file I/O, seals, PNG/PDF admission, publication, and ZIP verification. They cover independent holds, systemic failures, source loss/substitution, post-approval edits, interrupted output, private-file omission, extra files, forged manifests under a previous digest, malformed ZIP/PDF structures, duplicate-SKU promotions, and ordered 65-row accounting/35-row gallery construction. Real renderer and integrated qualification evidence belongs outside Git; the integrating root owns the full end-to-end matrix.
