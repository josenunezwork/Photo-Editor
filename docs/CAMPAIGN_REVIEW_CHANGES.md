# Private Campaign Review Changes

`campaign:compare` creates a bounded, read-only worksheet **before publication** from a completed prepared plan and a separately pinned completed previous release. It calls the existing full canonical plan/release validator, including proof reconstruction, PNG/PDF admission, exact inventories, and the previous release ZIP. It never renders campaign artwork, invokes a provider, publishes, creates a ZIP, or changes either input. The original review and publication contract in [CAMPAIGN_EDITIONS.md](CAMPAIGN_EDITIONS.md) remains mandatory.

## Run locally

Put installed Node 24 on `PATH`, so npm and its child use that executable. No additional package is required. The isolated fixed loader does not load the editor, Vite configuration, dotenv files, or a server. Injected Node/DYLD runtime options are refused.

```sh
npm run campaign:compare -- create \
  --previous "/private/orders/A-release" \
  --previous-approval PREVIOUS_RETAINED_APPROVAL_SHA256 \
  --current "/private/orders/B-plan" \
  --current-digest CURRENT_REVIEW_IDENTITY_SHA256 \
  --out "/private/review/A-to-B"

npm run campaign:compare -- verify \
  --out "/private/review/A-to-B" --receipt RETAINED_WORKSHEET_RECEIPT_SHA256
```

Open the printed `index.html` directly from disk. Keep the printed worksheet receipt separately. All flags are required, accepted once, and take separate values. Unknown flags and incomplete inputs fail. Exit 0 means a complete worksheet, including any explicitly reported holds; exit 1 means refusal/interruption. A worksheet without `COMPLETE.json` is incomplete.

Obtain the current identity from the ordinary `campaign:editions review --plan …` operation and retain it explicitly for comparison. Supplying `--current-digest` acknowledges the exact input identity; it **does not attest to visual acceptance**. The previous approval is a separate historical pin, never inferred from a folder or SKU. A used reuse predecessor must match that exact approval and manifest, and every reused cell must agree with the previous promotion ID, channel, bytes, input, key, and producer. Another valid release with the same SKU or equal artwork cannot substitute for it.

Schema 1 and 2 completed plans/releases accepted by the canonical validator are supported. Non-reused current plans are supported as comparisons of checked bytes and facts. Schema 1 has no production record; the report says so. Schema 2 render counts describe that plan's recorded production, independent of equality to the supplied previous edition. A declared predecessor must agree even when the plan records zero reuse hits. Ambiguous or duplicate promotion IDs, including held IDs, refuse comparison. A release is not accepted in place of the prepared current plan.

## Inspect the worksheet

The report starts at a price change when one exists and loads at most two selected native PNG previews. Changed rows, additions, withdrawals, recovered targets, and holds form the first queue. Exact promotion IDs and channels remain separate even when SKUs or image bytes repeat. Previous and current product, price, SKU, status and source row appear beside the artwork; changed literal fields are marked. An absent promotion, a held target, and an exact matched target whose preview was not retained have distinct explanations.

Use the channel buttons, Previous/Next, the view selector, and the ID/SKU/name/price search. Tab and Enter reach every control and each exact native PNG link. Selecting a row updates the address fragment, which can reopen that row/channel. Native PNGs open in a separate tab only when their links are selected. Images retain their native aspect ratios; there is no eagerly decoded full gallery. The two sides stay alongside each other at 400 px with touch targets of at least 44 px; use the native link for full-size legibility.

“All Promotions,” “Exact Matched Art,” and the collapsed full-scope table expose every union identity without flooding the first screen. Unchanged artwork is hash/byte checked during creation but not copied merely for browsing. It remains part of the mandatory ordinary full-proof inspection. Field-only changes are selected even if all corresponding PNGs match. Reordering is independent of literal and image changes.

Buyer positions use the validated plan's physical order: six cells per page, two columns, left to right then top to bottom. Each placement includes page, 1-based page-local cell, grid row/column and global item ordinal. The complete table follows current physical order, with withdrawn buyer items afterward; per-page sections show both exact orders, including absent pages. Old and new links open their own checked PDF at `#page=N`. **Browser support for page fragments varies**; use the visible page number when a viewer ignores it. These PDFs may contain different current metadata even for reorder-only work. The worksheet claims no page pixel/text equivalence and performs no PDF rasterization.

The original full current proof link is clearly a live local pointer. Re-run ordinary review before relying on that original path. Inspect every promotion/layout and every PDF page there, then follow the existing separate review/new-digest/publish/verify workflow. This worksheet has no approve button, decisions, acceptance counter, persistence, or publication authority.

## Privacy, integrity and offline support

Both old and new artwork remain private. **Never send this folder, its `assets/`, its evidence, or its HTML to a client.** It is intentionally outside `public/` and no client ZIP is created or modified. Destination parents must already exist; outputs must be new, outside Git, and disjoint from both inputs. Directories are created mode 0700 and files 0600. Existing output paths are never replaced or reused, including failed/interrupted destinations.

Creation brackets full canonical input validation with directory/file identity snapshots and final fences. Exact byte comparison reads one old/new pair at a time after admission. Selected assets are reread, checked against the approved digest and format, exclusively copied, then validated from disk before and after completion. Every reused cell is checked against the exact supplied predecessor association. Source replacement, additional/missing files, symlinks, hardlinks, unsafe paths, tampering and SIGINT refuse completion; the existing completion helper retracts only the operation's own marker after failed final checks.

The immutable snapshot contains:

- `index.html`: offline interactive report with a fixed script hash and no network requests.
- `comparison.json`: all row/cell/position facts and selected asset associations.
- `evidence.json`: inert canonical input plans, source records, approvals, proof versions, private paths and initial tree digests. Full source artifact inventories are retained here.
- `assets/`: only selected changed/added/removed/field-changed native PNGs and the two relevant PDFs, with independent physical files; no source photos or fonts.
- `inventory.json`: the exact copied local paths, sizes and SHA-256 values, plus both input pins. Its canonical digest is the separately retained receipt.
- `COMPLETE.json`: the last-written completion bound to that receipt.

Standalone `verify` requires that retained receipt. It reconstructs canonical evidence, seals, associations, comparison and HTML, checks the exact local inventory and fully validates copied PNGs/PDFs, with start/end filesystem fences. It never follows retained input paths, so it works when the source folders/catalogs are absent or changed. It validates the retained snapshot, **not the current contents of those original locations**. No live source PNG/PDF links exist in the comparison. Replacing the original after creation cannot change a retained preview or retroactively establish equality for new source bytes. The original full proof is the sole explicitly labelled live reference.

An already-open static HTML file cannot continuously authenticate later filesystem edits. Run standalone verification with the separately retained receipt before opening a moved or untrusted copy. Wholesale replacement of every local artifact and the separately retained pin is outside this ordinary local integrity model. Use quiet local folders; fences are not an OS lock against hostile concurrent writers.

Bounds inherit the canonical inputs: at most 128 rows per side, 384 social images per side, 22 PDF pages, 16 MiB per PNG and 64 MiB per PDF. Copied assets are capped at twice the 768 MiB public-set cap; each metadata/HTML file is at most 4 MiB. At most one pair of encoded PNGs is compared at once; validators decode one artifact at a time. No provider, rendering session, image bank or original-photo decode is started. The report creates at most two image elements for its active pair. Interrupted destinations stay for diagnosis and require a fresh destination on retry.

## Focused qualification

Run the small model/association tests and owned-source lint, plus the scripts TypeScript check. `inspect.mjs` checks an actual generated worksheet against the independently frozen oracle, reads every copied asset, opens exact native PNG links via keyboard, exercises touch at 400 px, captures screenshots and measures initial image/byte loads. It writes a new evidence directory only:

```sh
node scripts/campaignReviewChanges/inspect.mjs \
  WORKSHEET ORACLE_JSON ORIGINAL_CURRENT_PROOF NEW_EVIDENCE_DIRECTORY
```

The retained qualification under `campaign-reuse-20261106/qualification/reviewer-workload/implementation/` contains the real A/B receipts, screenshots, initial-load measurements, ordinary-workflow checks, zero-change control, and adverse inventory/source probes. Counts are integrity/navigation facts, never visual acceptance or estimated human time. This isolated additive tool does not change sealed templates, `campaignEditions/*`, the main web build, or the mandatory review contract. The allowed file ownership intentionally confines documentation to this page and the single new npm entry.

The qualified report is `probes-01/primary-final/index.html`; the separately retained receipt is in `probes-01/primary-final.stdout`. The frozen oracle matches all 65 union identities and 260 target pairs, including 512 present-side target records and explicit absent sides. The observed result is 3 changed common rows, 1 addition, 1 removal, 60 same-row facts, 171 equal current PNGs of 183, 12 recorded renders across four IDs, and 9 current social holds. Buyer pages change 10 → 11, included items 60 → 61, with 40/59 shared items changing page and all 59 changing page/cell position. All 23 copied assets match their source hashes. The independently retained oracle itself was not modified.

The real worksheet copies 21 PNGs plus 2 PDFs, totaling 9,233,537 asset bytes. Node 24.19.0 whole-command creation took 10.04 s; standalone verification took 0.85 s. In the retained offline Chromium 1280 × 960 sample, the worksheet initially loaded 2 PNGs / 161,297 bytes versus 6 PNGs / 1,519,977 bytes for the ordinary proof. HTML was 207,587 versus 166,207 bytes. Observed load/decode wall times were 24.67 versus 25.01 ms; this does **not** establish a meaningful startup speedup. Opening the ordinary proof at its first gallery yielded 9 loaded images / 2,121,750 bytes and 38.29 ms. These are single, content-dependent local measurements, not portable timing guarantees; the ordinary proof already lazy-loads its 183 image elements.

`browser-qualified-01/` retains the final desktop and 400 px screenshots, keyboard-opened exact native links, touch navigation, and no-network/error receipts. `probes-01/results.json` records 36 successful expected outcomes, including ordinary A verification/B review (exit 2 for their allowed holds), zero-image-change, non-reused and matched-install inputs, refusal controls, source replacement, interruption, immutable existing output, and standalone verification with sources unavailable. Five focused association/literal tests pass. The start/end comparison confirms all 754 files across the four original/fresh input roots retain their bytes and recorded physical identities.

Owned-source lint and the owned TypeScript dependency closure pass. The repository-wide `verify:quick` stops at existing app TypeScript errors outside this lane; the separate scripts-project diagnostics are byte-for-byte identical with this new directory excluded. The baseline reproduction and logs are retained. No full suite or landing gate was run, and this local qualification does not claim those gates are green.
