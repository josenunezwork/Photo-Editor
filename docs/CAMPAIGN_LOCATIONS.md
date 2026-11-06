# Campaign Locations

Distribute already-approved campaign PNGs to explicitly mapped locations. This local CLI copies exact bytes; it never renders artwork, translates or generates prices, infers a recipient, sends mail, uploads, or calls a production provider. Use Node 24 and the installed npm dependencies. No editor bundle changes or new dependencies are required.

## Two separate approvals

1. **Artwork release approval** (`--release-approve`) is the exact approval from the completed Campaign Editions release, retained separately after that campaign's visual review. It approves the existing artwork. Preparation invokes the fixed audited release verifier and compares its result with this supplied pin. A bare manifest, another release's pin, or an incomplete release is refused.
2. **Location mapping approval** (`--approve`) is the digest printed by this feature's `review`, after you inspect its private `preview.html`. It binds the precise source release and filesystem snapshot, exact CSV bytes and identity, literal promotions and all target statuses, unmapped rows, routing, expected PNGs, location proofs and byte budgets. It authorizes packaging only that scope. Retain it separately from the output directory. Replacing a map, even with valid different IDs or byte-identical replacement files, requires fresh preparation and review.

`review` verifies integrity and prints a digest. It does not attest that a person has reviewed the mapping or the artwork. Neither pin establishes a recipient's identity. These are local consistency and historical-identity pins, not signatures or access control.

## Operator workflow

The parent folders must exist. Every output folder must be new, outside Git, the source release and the plan; empty path arguments, existing destinations and case-colliding names are refused. Keep private plans and deliveries in a quiet local workspace.

```sh
npm run campaign:locations -- prepare \
  --release /research/campaign/release \
  --release-approve ARTWORK_RELEASE_SHA256 \
  --map /research/campaign/locations.csv \
  --out /research/campaign/location-plan

npm run campaign:locations -- review --plan /research/campaign/location-plan
```

Open the printed private preview URI. Inspect **each location's exact offer ID, product, SKU, literal price, every held/partial target, and every expected file**. Check the unmapped rows too. A SKU may have several different prices: only the exact `promotion_id` chooses an offer. If the mapping is wrong, edit your CSV and prepare a new plan. Keep the printed mapping digest separately only after approving the preview.

```sh
npm run campaign:locations -- publish \
  --plan /research/campaign/location-plan \
  --approve REVIEWED_MAPPING_SHA256 \
  --out /research/campaign/location-delivery

npm run campaign:locations -- verify \
  --out /research/campaign/location-delivery \
  --approve REVIEWED_MAPPING_SHA256

npm run campaign:locations -- open \
  --out /research/campaign/location-delivery \
  --approve REVIEWED_MAPPING_SHA256 --location north-01 --launch
```

`open` verifies the complete delivery, prints the selected location's complete offline proof URI and ZIP path, and optionally opens the proof with the local macOS/Linux opener. Without `--launch` it just prints those values; other platforms can open the URI manually. Check every offer, literal price, and available channel, opening native PNG links to inspect the artwork. **Share only that location's `client.zip`.** The helper neither sends anything nor records a claim of human approval. Unzip the whole ZIP before opening `proofs/index.html`; its links need the sibling channel folders.

Commands return 0 for a completed operation and 1 for refusal/interruption. Holds are explicit in the private preview and counts, not a hidden error-code convention. A store with some ready PNGs receives those exact ready targets and a proof showing generic availability for every mapped offer's three channels. All exact hold reasons and global source status stay private. A store with no ready PNGs gets **no directory, proof or ZIP**. An entirely held mapping can be prepared/reviewed privately; publication refuses `no-ready-location-packets` before creating its destination.

## Exact CSV grammar

Use one operator-owned UTF-8 file with the exact first line `location,promotion_id`. LF and CRLF are supported. Conventional quoted data fields and doubled quotes parse without trimming or case conversion; the resulting values must still satisfy the closed identifier grammar. BOMs, invalid UTF-8, multiline fields, blank rows, extra columns, malformed quotes and missing values are refused. A final line break is optional. The header itself cannot be quoted or padded.

```csv
location,promotion_id
north-01,promo-001
south-02,promo-025
north-01,promo-023
south-02,promo-023
```

Location keys contain lowercase ASCII letters/digits and single separating hyphens, at most 48 characters. Leading/trailing/repeated hyphens, uppercase, whitespace, dots, slashes, Unicode and reserved Windows device names are refused. Promotion IDs are exact case-sensitive source IDs, 1–48 ASCII letters/digits/underscores/hyphens, starting with a letter/digit; reserved device names and paths are refused. Unknown or case-ambiguous source IDs and repeated `(location, promotion_id)` pairs are refused. A promotion may be assigned to several different locations. No lookup by SKU, name, position, price, city or geography occurs. Unsafe or ambiguous held source IDs remain explicit as unmapped private rows and cannot form output paths.

## Files shared versus retained

A completed delivery is a **private operator directory**:

```text
plan.json                       private complete scope and input identity
preview.html                    private all-location preview and unmapped/held rows
receipt.json                    private counts and ZIP hashes
COMPLETE.json                   private terminal completion
locations/
  north-01/
    client.zip                  share only this selected ZIP
    public/                     local exact unpacked counterpart
      proofs/index.html         only north-01's proof
      square/promo-001.png       ready approved PNGs only
      story/promo-001.png
      banner/promo-001.png
```

Every ZIP contains only `proofs/index.html` and its location's ready `square/`, `story/`, and `banner/` PNGs, with exact stable promotion basenames. The proof includes its own location key, mapped literal facts, accessible per-offer/channel links and previews, and generic unavailable-channel labels. Labels are escaped as text. It has no scripts, forms or remote resources. No global buyer PDF, global proof/manifest, complete source ZIP, raw diagnostics, routing CSV, originals, fonts, other location keys, recipient records or private receipts enter it. The offline HTML is a proof page, not newly rendered campaign art.

Preparation creates only `plan.json`, `preview.html`, and `COMPLETE.json`; no transferable packets exist before the new mapping approval. Counts distinguish mapping pairs, locations, ZIPs and PNG copies. Repeated assets count once per destination in transfer totals. Rerender count and production-provider cost are zero; these do not include coding subscription usage or imply measured human time saved.

## Integrity, interruption and resource bounds

Prepare/review/publish reverify the fixed source release and check the original release tree and CSV identities and bytes at the start and end. No unsafe cross-operation source-byte cache is used. Files are read with no-follow descriptors, size limits, regular-file/single-link admission, and descriptor/path identity checks. Writable output paths reject symlink ancestors and hardlinked files, and writes are exclusive against owned directory identities. The original catalog can be offline; the completed campaign release and map must remain available and unchanged until publication finishes.

`verify` requires the independently retained mapping pin. It reconstructs the saved scope with the existing core evidence parsers, exact proof template, all paths/file sets and receipts; checks every copied PNG; and replays the deterministic stored ZIP bytes including headers, CRCs, central directory and end record. Extra/missing files, directories, links, substitutions, changed labels, wrong ZIPs and coordinated local plan/receipt edits fail under the previous pin. The source and CSV can be offline for verification. A self-rewritten local digest cannot approve a new scope under the separately retained pin; deliberately approving a different valid mapping is a new operator decision that the tool cannot infer is mistaken.

An `INCOMPLETE.json` marker is written immediately after output allocation. `COMPLETE.json` is written last, after validation; final source/output fences run after it is synced. A failed final check retracts only this operation's own completion marker. Caught failures leave `FAILED.json` when the owned output remains safe to write. Abrupt termination may leave only an incomplete folder, which cannot verify or be reused. SIGINT/SIGTERM request a checked abort. Existing output directories are never overwritten or cleaned up automatically. Preserve failed directories for diagnosis and retry into a fresh name.

These checks detect changes and substitutions; they are not an OS lock against a hostile concurrent writer or a guarantee against changes after verification. Keep the approved pin separately, keep files in a quiet private directory, and verify immediately before sharing.

The fixed limits are 128 source promotions (the upstream core limit), 128 KiB CSV, 512 mapping pairs, 32 locations/ZIPs, 16 destinations per promotion, 16 MiB per PNG, 48 MiB PNGs per routed offer, 128 MiB per complete store ZIP, and **256 MiB aggregate ZIP transfer bytes including duplicate routed assets**. Proof construction is incremental and stops at its byte cap. Proofs are capped at 512 KiB per store; private plan and preview are each capped at 4 MiB. Exact ZIP framing and proof sizes are accounted before output creation; disk accounting reserves unpacked copies, archives and 16 MiB of private overhead. The existing fresh-output primitive additionally requires 2 GiB free reserve plus its safety margin. Existing core tree depth/entry bounds also apply.

Fanout and ZIP production are sequential. Each asset is bounded and released between iterations; no full campaign/ZIP/fanout bank is retained. Verification uses one PNG and its decoded image at a time, or the upstream bounded PDF (up to 64 MiB) while auditing the input release. This bounds application payload memory independently of routing multiplication; Node/Vite runtime overhead is additional. There is no compression, untrusted archive extraction or new image renderer.

Focused checks:

```sh
npx vitest run scripts/campaignLocations --maxWorkers=1 --no-file-parallelism
npx eslint scripts/campaignLocations
```

This slice owns no routing-aware revisions, translations, price generation, store PDFs, workflow scheduler, UI, or central discovery documentation. Global campaign changes remain in the existing separate command.
