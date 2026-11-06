# Reviewed replacement shelf tickets

`retail:reprints` prepares only the additional or replacement shelf cards needed between two complete, approved `retail:tickets` releases. It also prepares a separate printable list of proposed old-label removals. It never changes stock, looks up aisles or POS records, sends data, prints, or controls hardware.

## Finite local workflow

Use the exact Node 24 runtime, installed Chromium, and supplied static TrueType font used by the approved source editions. Retain each source approval SHA256 independently of its release directory. A source is the completed normal delivery, including its report, proof, manifest and completion marker; a CSV or PDF alone is insufficient. An eligible-only release is supported when its report still includes every source row and all holds.

```sh
npm run retail:reprints -- prepare \
  --previous /path/previous-release --previous-approve PREVIOUS_SHA256 \
  --current /path/current-release --current-approve CURRENT_SHA256 \
  --font /path/original-face.ttf --catalog 'My shop shelf catalogue' \
  --confirm-same-catalog --out /path/new-work
npm run retail:reprints -- review --plan /path/new-work/plan.json
npm run retail:reprints -- publish --plan /path/new-work/plan.json \
  --approve REVIEWED_SHA256 --out /path/new-delivery
npm run retail:reprints -- verify --out /path/new-delivery --approve RETAINED_SHA256
```

`--confirm-same-catalog` is the operator's explicit assertion that the two full editions are successive revisions of the same shop's catalogue. The files cannot establish vendor identity. Do not use the flag to compare unrelated vendors, partial extracts, or an uncertain stock history. The catalogue label and source approvals are bound to the reviewed job.

Preparation displays the private review location and a new approval digest. Open the actual replacement-card PDF and review the complete comparison and removal scope before supplying that digest to `publish`. Check literal prices, products, SKUs, copy quantities, all held and missing goods, and every ambiguity. The approval covers both the card proof and proposed floor work. Retain the digest outside the delivery. `review` performs checks but does not constitute human approval. Automated qualification approvals are test evidence only.

Publication uses a fresh directory and copies the exact approved subset PDF. Verification checks the supplied retained digest and exact bytes and inventory of the completed delivery. It does not claim that cards have been printed, installed, scanned by physical hardware, or reconciled to real stock.

## Physical identity and review rules

The physical identity of a card is its exact `(SKU, product, literal price)` tuple. Source row IDs are private continuity clues; they are not printed identifiers for finding a shelf card. Values remain strings: leading zeros, currency marks, comma decimals, punctuation, case and formula-like text are never evaluated or numerically normalized.

- Equal tuples form a multiset. Increasing three copies to four demands one new card; decreasing four to three proposes one old-label removal. The tool cannot identify which physical duplicate sits in a particular place.
- Reordering rows or changing IDs without changing the physical multiset creates no work. Positive copy deltas use the first required current occurrences in current row order, so output is deterministic even for duplicates.
- A stable ID changing SKU suppresses automatic action on both affected SKU groups. Review all old and new rows manually. There is no automatic rename-resolution command.
- Multiple products or prices for one SKU in either edition suppress the whole group. A currently held group also suppresses its prior card removals. Unknown or held facts do not become floor instructions.
- A previously held row has no issued old card to remove. An unambiguous repaired current row can require an addition. An unambiguous missing previously ready item can require a withdrawal.
- A price or product change on an unambiguous unchanged SKU pairs old and new quantities as replacements. Additional and withdrawn copies are counted separately from replacements and ambiguity groups.

A no-change job has zero printable copies, zero proposed removals and zero newly changed manual-review groups. It retains visibility of unchanged holds and produces no ticket PDF. When prints and removals are both zero but one or more manual groups are newly actionable, the summary instead says “Manual review required” and explains that automatic floor actions are withheld. The private operator report preserves the literal previous/current names and hold reasons, including both groups of a stable-ID SKU rename. Standing holds alone do not trigger this message. Mixed print/manual work and removal-only work retain the floor-action review message; removal-only work produces no ticket PDF.

## Files and privacy

The work directory is private. It holds source paths, the detailed comparison, source row IDs, approval information, and any generated four-column subset input and normal ticket-renderer preparation. Keep it for provenance; do not transfer it to the customer.

The `public` directory is the reviewable delivery payload. It contains the demanded ticket PDF when there are printable cards, a concise summary, a separate printable removal list, and its manifest. A published delivery adds a completion marker. The manifest distinguishes public byte commitments from the private review commitment. Public files contain no internal filesystem paths or original CSV/font files.

The ticket PDF contains only demanded current SKU, product and literal-price text and their barcodes. It contains no previous cards, source IDs, conflict details, removal instructions or unused full-edition pages. It is rendered from an explicitly generated subset CSV through the original `retail:tickets` entry point, then verified by that tool. It is never made by hiding or clipping full-edition cells. The original encoder, page engine, font, black-on-white colour mapping and product/price/SKU type sizes of 11/22/10 pt are preserved.

Print the separate removal HTML through a local browser only after approval. It lists old literal price, product, SKU and quantity, without guessing aisle locations. Review and check off each proposed removal physically; the software cannot establish what is currently on the shelf. The ticket format is US Letter, 15 cells per page, at Actual Size / 100%, as documented in [RETAIL_TICKETS.md](RETAIL_TICKETS.md). No physical print or hardware qualification is implied.

## Refusal and recovery

The companion checks both sources with the existing normal verifier before consuming them and again before publication. It accepts only the supported production source fingerprint, exact font and matching design, encoder and runtime evidence. A differing or unavailable design/font/runtime requires a new qualified full reprint; replacing an old shelf card with an incompatible design is not silently treated as a valid delta.

Inputs, rows, file sizes, directories, child output and execution time are bounded. Commands are fixed local operations, with no user-supplied executable or shell. Public and marker states require exact inventories, regular files, SHA256 closure and identity checks. Extra or hidden files, symlinks, stale inputs, altered proofs, wrong approvals and marker mutations are refused.

Every preparation and publication needs a fresh output directory. If interrupted, retain the failed directory as provenance and start again elsewhere; do not resume, overwrite, or repair an old stage into a purported completion. A completion marker is written last and validated. The independently retained digest is the trust anchor: replacing a delivery and its supposed approval together is outside a hash's guarantee.

Implementation changes invalidate prepared plans, including changes to the scope-report module. Prepare and review a fresh job to obtain corrected wording. Completed deliveries remain verifiable against their original retained approval: verification checks the approved bytes, not whether historical wording matches today's report generator. An older review-only delivery can therefore retain the old no-change sentence. Do not edit or rehash that delivery to claim it was corrected under its old approval. The report/manifest version remains 1; the supported normal `retail:tickets` source fingerprints and existing releases are unchanged.

## Focused verification

Run the companion's Node tests with `RETAIL_REPRINT_TEST_OUT=/path/external-test-artifacts node --test scripts/retailReprints/*.test.mjs`. The existing external directory receives retained filesystem-control artifacts; without it the filesystem tests are explicitly skipped. External qualification additionally runs the normal source-edition commands, frozen revision and reordered fixtures, refusal controls, and an independent saved-PDF decoder at 300 and 600 dpi. That evidence belongs outside Git and remains separate from production invocation behavior.

The fictional frozen revision demands 4 cards on 1 Letter page instead of all 61 cards on 5 pages: 57 cards and 4 pages avoided. Two old-label removal copies are reviewed separately, and the newly conflicting SKU group has no automatic floor action. These are synthetic output counts, not measured staff time, print cost, or labour savings.
