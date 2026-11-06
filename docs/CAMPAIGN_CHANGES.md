# Campaign Changes

Campaign Changes turns two completed Campaign Editions releases into a local,
changed-only client delivery. It calls the fixed
`scripts/campaignEditions/core/verified.ts` `verifyRelease()` for both roots. A
manifest on its own, a review plan, an incomplete release, or a release with a
corrupt public file or client ZIP is not an admitted input.

The workflow does not render artwork, publish a release, grant approval, modify
either input, or delete a file from an earlier delivery. It uses no server,
network request, paid service, new dependency, or editor bundle.

## Commands

Use the installed Node 24 runtime and the repository's existing npm tooling:

```sh
npm run campaign:changes -- --previous /absolute/release-a --current /absolute/release-b --out /absolute/new-revision
npm run campaign:changes -- --verify --out /absolute/new-revision
```

Both releases and the output must be outside the repository. The output's parent
must exist; the output itself must not exist, even if it is empty or contains an
incomplete earlier attempt. Choose a new directory for a retry. Inputs and output
must be disjoint. The output refuses a `.git` file or directory in any ancestor.

The integrating root adds exactly this additive package entry:

```json
"campaign:changes": "vite-node scripts/campaignEditions/changes/cli.ts"
```

Until that root-owned entry is installed, the equivalent local invocation is:

```sh
node node_modules/vite-node/vite-node.mjs scripts/campaignEditions/changes/cli.ts --previous /absolute/release-a --current /absolute/release-b --out /absolute/new-revision
```

`--help` prints the grammar. Unknown options, duplicate options, missing values,
or combining `--verify` with source flags fail. Exit code 0 means the requested
operation completed; 1 means it failed. A valid, explicitly approved partial
source release remains valid here: the source verifier owns that approval check.
Changes never silently supplies a new partial opt-in.

## What changes mean

Promotion identity is the stable `id`, not the SKU or row number. Two offers with
the same SKU remain separate offers. Prices stay literal strings, including
leading zeroes and punctuation. Numeric or locale conversion never occurs.

The report independently records:

- Added, removed, changed and unchanged promotions; old/new SKU, product, price
  and overall status values for changed promotions.
- All four targets for every promotion, including absent-to-ready,
  ready-to-held and held-to-ready transitions. Core must supply all four target
  cells even when the upstream promotion is held.
- Added, changed, removed, unchanged and timestamp-only public artifacts, with
  previous/current SHA-256 values and byte counts where applicable.
- The previous/current ordered list of sheet-eligible promotion IDs. Core's
  fixed six-per-page layout makes that order relevant to pagination. A row's
  absolute ordinal alone does not rename a channel PNG.
- Brand name, accent and price-label changes.

A file with the same name and a new hash ships. A previous file missing from the
new approved file set appears in the removal list, whether its promotion was
removed or its target became held. Qualified siblings keep their own independent
status. Unchanged PNGs never ship. A changed sheet is copied byte-for-byte from
the current approved release; Changes never generates or rewrites a PDF.

Raw private hold diagnostics and their potential filesystem details are not
copied into the client report. A reason-only change with unchanged statuses,
fields and public content is not a buyer change; the two release fingerprints
still record that provenance differs. The full diagnostics remain with the
approved source releases.

## PDF timestamp comparison

A hash-equal PDF is unchanged. For different hashes, the comparison first
requires equal brand values, equal sheet-eligible ID order, and equal literal
SKU/product/price values for those rows. It then compares every PDF byte except
strictly recognized `CreationDate` and `ModDate` literal strings in the
trailer-referenced Info dictionary. All text, fonts, images, page geometry,
pagination, other metadata, object ordering and stream data remain significant.

The normalizer accepts a narrow classic-xref PDF form, validates the object
spans and stream lengths, requires an Info object referenced only by the trailer,
and excludes nested dictionaries and indirect Info field values. It changes
equal-length bytes in a temporary comparison buffer only. It does not rewrite a
delivered PDF or ignore dates printed on the page. Unsupported or uncertain
structures compare by their complete byte hash and therefore ship when different.
This is a conservative comparison of supported local Chromium output, not a
general visual-equivalence engine.

When only those checked Info dates differ, the report marks `metadata-only`,
retains both hashes and byte counts, excludes the PDF from the revision, and tells
the client to keep the previously delivered PDF. The current release itself
still retains its own exact reviewed PDF. An unchanged buyer sheet is not resent
just because a sibling channel becomes held.

## Output and client handoff

```text
new-revision/
  public/
    revision-report.html
    revision.json
    removals.json
    square/<stable-promotion-id>.png   # only added/changed artifacts
    story/<stable-promotion-id>.png
    banner/<stable-promotion-id>.png
    buyer-line-sheet.pdf              # only when added/changed
  client-changes.zip
  private/lineage.json
  manifest.json
  COMPLETE.json
```

Only directories with included artifacts exist. Send `client-changes.zip`, or
the complete contents of `public/`. The ZIP's entry set is exactly the public
file set. It contains no receipts, source paths, private photos, source manifests,
fonts, or completion records. `revision-report.html` works offline without
scripts, fonts, remote assets, or a server. It links only to included files and
shows old/new hashes, changed fields, target transitions, and a removal list.

This is a partial update. The client adds or replaces listed files, manually
removes the files listed in `removals.json`, and keeps every unlisted file from
the previous delivery. Copying the revision does not automatically remove
anything. Never substitute the revision ZIP for a complete baseline delivery.

For a no-op, `noOp` is true, `included` and `removals` are empty, and the ZIP
contains only the three report files. There are no artwork files or empty
channel directories. Reports explain that the previous delivery should be kept.
A removal-only revision also contains no replacement artwork, but has `noOp`
false and an explicit removal list.

## Verification and lineage

`--verify` is read-only. It requires the two original release roots recorded in
`private/lineage.json` to remain available. It re-runs the core release verifier,
re-hashes every admitted public input, recomputes the entire change set and report,
and verifies the exact output file and directory set. It replays every ZIP byte,
including entry headers, CRCs, order, directory records and archive closure.
Altered metadata, duplicate or hidden entries, extra files, missing files and
trailing bytes all fail. It never extracts an archive.

The JSON manifest binds each public file and the ZIP by size and SHA-256, and
binds the private lineage file. The final marker binds the manifest. Source
release fingerprints hash a canonical projection of the validated shared
release shape; approval fingerprints hash the approval strings. These are local
integrity and lineage checks, not digital signatures or independent reapproval.
Verification cannot replace the human's review of the source releases.

Publication uses a new private directory and exclusive file creation. Source
reads reject links and special files, check descriptor/path identity before and
after reads, and are fenced by directory snapshots. Every source is verified and
re-hashed again before completion. Every copied file and the full ZIP are
replayed after writing the manifest; `COMPLETE.json` is written last. Interrupted
or failed work remains incomplete and cannot be reused as a new output.

Use an operator-controlled destination parent. Node's pathname-based APIs do
not provide a directory-descriptor lock against a hostile process racing
ancestor replacement. Repeated identity checks detect ordinary concurrent
changes; the workflow is not a security boundary against an attacker who can
continually mutate the operator's filesystem.

## Limits and tests

Admission allows at most 256 promotions, 769 release artifacts, 64 MiB per
artifact, and 512 MiB of public artifacts per input release. Each report is
limited to 8 MiB and the ZIP to 544 MiB. Artifact reads and ZIP construction are
sequential; memory is bounded by a small number of artifact buffers, the two
PDF comparison buffers, and small manifests. These limits cover the 35-row
qualification without accumulating all PNGs in memory. A verified core release
outside these limits fails rather than producing a partial delta.

Run focused tests with one worker. Set the evidence destination outside Git to
retain generated fixture packages:

```sh
CAMPAIGN_CHANGES_EVIDENCE_DIR=/absolute/external/evidence \
  node node_modules/vitest/vitest.mjs run scripts/campaignEditions/changes --maxWorkers=1 --no-file-parallelism
```

Set `CAMPAIGN_CHANGES_VERIFIED_RELEASE=/absolute/approved-release` to also run
the optional real-core integration tests. They replay a no-op from that existing
release and check ZIP/artifact tampering on disposable external copies; the
original is never modified. They do not approve new source artwork.

The tests use a mocked core verifier to isolate the changes lane; synthetic file
payloads are not evidence of rendered artwork quality. They exercise add/change/
remove/hold, repeated SKU offers, order-only PDF changes, literal currency,
timestamp-only no-ops, 35-row accounting, path and link refusal, stale source
digests, late source/output mutation, source-verifier rejection, ZIP corruption,
package exclusivity, and report/manifest tampering. Real core integration and
the operator's two-campaign release gate are separate evidence.

The lane owns only `scripts/campaignEditions/changes/**` and this document.
Package scripts, documentation indexes, shared types, core, layouts and sheets
are integrated by their owners. Qualification artifacts and receipts belong
outside Git.
