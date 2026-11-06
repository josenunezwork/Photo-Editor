# Client photo selections

Prepare a local proof, send its **`client/` folder only**, and collect the exact originals
that the client explicitly approves. The client reviews an offline contact sheet in a
browser and returns a JSON decision file. Nothing is uploaded, published, sent to a
provider, or deleted by these commands. No server, account, key, or paid service is used.

## Prepare and send

Use Node 24 and npm from the repository checkout. Put only the approved PNG/JPEG source
files in a flat folder. Keep the originals intact through collection and verification.
The output's parent must already exist; every output root must be new.

```sh
node_modules/.bin/vite-node --script scripts/studioProof/cli.ts prepare --input "/work/approved-photos" --out "/work/proof-edition-01"
node_modules/.bin/vite-node --script scripts/studioProof/cli.ts verify --proof "/work/proof-edition-01" --input "/work/approved-photos"
```

After successful preparation and verification, send **only
`/work/proof-edition-01/client/index.html`**, or its containing `client/` folder. This is a
single self-contained file; no preview folder is needed. If zipped, extract it before
opening `index.html` in a desktop Chromium browser. The same page adapts to small
screens, subject to the device's ability to open local HTML files.

The proof root contains:

| Path | Purpose | Send to client? |
| --- | --- | --- |
| `client/index.html` | Offline reviewer with embedded generated previews, labels, and edition identity | **Yes**, as part of `client/` |
| `private-previews/*.png` | Exact generated lossless proxies retained for operator verification | **No** |
| `private-records.json` | Operator-only source names, original/preview hashes, dimensions, and bindings | **No** |
| `COMPLETE.json` | Operator-only completion and integrity record | **No** |

The client folder contains no original source bytes, source path, private manifest,
source metadata block, remote script, or telemetry. It does contain source **basenames**
and visible image content. Rename any sensitive basenames before preparing the edition.
The thumbnails and larger views use the same bounded PNG bytes embedded exactly once
per item in the HTML. There are no duplicate public PNG copies. Offscreen previews load
lazily, while the self-contained file necessarily carries all preview
data at opening. Operator PNG evidence remains outside `client/`; verification checks the
private files and embedded bytes against regenerated true-source previews. No lossless
proxy pixels, dimensions, PNG bytes, or approved original bytes are changed to reduce size.

This layout is deliberate. Actual `file://` testing on pinned Chromium 149.0.7827.55
(Playwright revision 1228) showed that both `img-src 'self'` and `img-src file:` allow
images outside the preview folder. Relative `previews/` and `./previews/` policies
blocked the intended images; the tested absolute-directory sources were invalid and
would disclose machine-specific paths. We therefore use the self-contained fallback,
with `img-src data:` and no local-file image authority. `default-src 'none'`,
`connect-src 'none'`, and exact inline script/style hashes stay in force. The embedded data
and reviewer script share a CSP hash: modifying an embedded preview without updating
the policy prevents the reviewer from starting. This is tamper detection within a sealed
artifact, not a signature against someone rewriting both HTML and CSP.

A missing `COMPLETE.json`, a nonzero exit, or a failed verification means the folder is
incomplete or changed. Do not share or collect from it. Correct the cause and prepare a
fresh output directory. The tool does not resume or overwrite an earlier directory.

## Client review and return

1. Open `client/index.html` directly with `file://`. No server or external origin is needed.
2. Inspect the contact sheet. Click a thumbnail to view the bounded proof larger; press
   Escape or **Close Proof** to return. The preview is lower resolution, at most 960 px
   on its longest side, and is always reduced to at most half each source dimension.
   Transparency appears on white. This is a selection proof, not a full-resolution,
   transparency, print, or colour-critical approval surface.
3. Choose **Approve**, **Needs changes**, or **Reject** for each photo. Every item starts
   **Undecided**. Native radio groups support Tab and arrow keys. You can restore an
   item to Undecided. There is no bulk or default approval.
4. Add an optional revision note of up to 2,000 UTF-16 code units per photo. Notes are
   plain text, including quotes, newlines, markup-looking text, or an initial `=`.
   Control characters other than tab/newline/carriage return are refused on import.
5. Use **Show photos** to find Undecided or Needs changes items. Filtering retains
   decisions and notes for hidden photos. A changed card stays visible so you can finish
   its note; use **Refresh Filter** or choose a filter to update the visible set.
   Review counts include all photos.
6. Click **Download Decisions** or the persistent **Download Checkpoint** button
   periodically and before closing. The bottom bar keeps progress and saving visible
   throughout a long sheet. Locate the downloaded
   **`decisions-<edition>.json`** and return that file to the operator through your normal
   communication channel. Pending items are allowed and remain explicitly Undecided.

The download status says **requested**, because the page cannot confirm a disk save or
that the file was sent. No browser storage is used. Your current edits live in the tab;
a JSON download is the portable checkpoint. **Load Decisions** restores a complete file
for this exact edition, including notes and pending states. Loading over edits asks before
replacing them. An invalid import leaves current edits intact. A close/reload warning is
best effort and is suppressed after a download request; verify the download yourself.

Each new preparation has a new random edition, even with identical inputs. An older
return cannot be loaded or collected for a different preparation. Multiple checkpoints
from the same edition remain valid; the tool cannot know which is the latest. Confirm
which downloaded file the client intends as the final return.

Compact preparations use **proof schema 2** and a schema-2 proof completion marker. The
decision JSON contract remains schema 1; the random edition and exact preview hashes
continue to bind it. This implementation explicitly refuses proof schema 1 and unknown
pre-release schemas with `unsupported-pre-release-proof-format`, before interpreting
their layout. No proof format has been published. Keep earlier sealed roots intact and
use the exact frozen implementation that prepared them, or prepare a fresh edition and
obtain a new return. Do not rename private folders, rewrite a version number, or reuse
a return to simulate migration.

Use the same source and toolchain version to collect each edition: verification regenerates
previews and the reviewer HTML and refuses version drift. Generated function source is
part of the sealed HTML; a toolchain change can also cause an explicit mismatch.

## Collect and verify approved originals

Keep the complete private proof root. Save the returned JSON outside its `client/`
folder, then run:

```sh
node_modules/.bin/vite-node --script scripts/studioProof/cli.ts collect --proof "/work/proof-edition-01" --decisions "/work/returns/decisions-EDITION.json" --input "/work/approved-photos" --out "/work/client-selection-01"
node_modules/.bin/vite-node --script scripts/studioProof/cli.ts verify --proof "/work/proof-edition-01" --input "/work/approved-photos" --collection "/work/client-selection-01"
```

`--proof` takes the **private proof root**, not `client/`. `--input` must contain the exact
prepared source names and bytes; a relocated byte-identical folder is fine. Directory
iteration order and returned decision order do not matter. Removed, renamed, additional,
or altered sources stop collection, including changes to nonapproved items. There is no
implicit partial-set acceptance.

The new collection contains:

- `approved/`: only explicitly approved PNG/JPEG originals, copied **byte for byte** into
  safe generated filenames. JPEGs use `.jpg`; the encoded bytes are unchanged.
- `operator-report.json`: counts, source-name mapping, decisions, and each literal client
  note. `approvedFile` is null for Needs changes, Reject, and Undecided items.
- `decisions.json`: a validated, canonically ordered copy of the return.
- `COMPLETE.json`: written last after inventory, hash, source-set, and copy checks pass.

Keep the report and decision file operator-only. They are JSON, never HTML or CSV; notes
are never interpreted as code or formulas. Verification checks the exact inventory and
SHA-256 of every copied original; adding an unapproved asset causes it to fail. It is valid
to collect zero approvals. Pending counts are explicit, and a successful command does
not mean all photos were approved. Originals, rejected items, and revision items remain
intact in the input folder. Nothing is delivered or published automatically.

## Identity and supported inputs

Each item ID binds its exact source basename and SHA-256. Preview identity is SHA-256 of
the generated PNG bytes, and the return must contain exactly one known item per prepared
photo. Missing, unknown, duplicate, malformed, or wrong-edition items are refused; duplicate
JSON object keys are refused too. No returned path selects a source or destination.
Exact return keys exclude image URLs,
paths, and authority fields; imported rows can change only decisions and plain-text notes.
Image sources remain bound to generated, CSP-hashed preview data.

**Duplicate content under different filenames is allowed.** Each filename remains a
separate review item with a different ID. Its source or preview digest may match another
item's digest; digests are never used as an ambiguous lookup key. Approving one name does
not approve another. Case-insensitive or NFKC Unicode-equivalent filename collisions are
refused. Symlinks, hardlinked files, special files, nested folders, nonimage entries,
control/bidirectional filename characters, and trailing-dot/space names are refused.
Other filename punctuation is shown as text and never inserted as raw HTML.

Source admission uses the existing strict raster primitives:

- Supported PNGs are 8-bit, non-interlaced, supported grayscale/RGB/palette/alpha layouts.
  Explicit sRGB is supported. ICC, gamma/chromaticity, orientation, animation, and other
  unsupported metadata cause a hold of the whole preparation.
- Supported JPEGs are strict single-scan baseline grayscale or JFIF YCbCr. Progressive,
  EXIF/oriented, ICC, Adobe/CMYK, and ambiguous colour models are held. The tool does not
  silently discard or reinterpret such metadata.
- Untagged accepted files are treated as sRGB. Prepare only sources for which this is
  appropriate. Any needed colour/orientation conversion is a separate reviewed operation
  into new approved inputs; this workflow never rewrites originals.
- Preview generation uses the repository's fixed premultiplied, linear-light tent
  resampler and opaque white composition. It does not crop, retouch, or upscale.

Limits are 200 photos, 32 MiB per source, 512 MiB aggregate source bytes, 8,192 px per
source side, 16 million pixels per source, and 240 million source pixels across the set.
Only one source is decoded at a time. The shared resampler also enforces its 512 MiB
scratch estimate, weight/work caps, and a two-billion-operation aggregate work bound.
Very thin or tiny sources that cannot form a meaningful reduced preview are held.
Generated previews are capped at 96 MiB in aggregate. The HTML bound is the sum of each
preview's exact base64 length plus 1 MiB for metadata and code, with an absolute 129 MiB
cap (previously 140 MiB). Imported JSON remains capped at 4 MiB, enough for all 200
maximum-length Unicode notes. Limits fail closed; divide large jobs into fresh editions.

Preparation and verification stream the HTML and its hashes one preview at a time. They
do not retain all PNG buffers or a full HTML/base64 string. Two bounded passes calculate
the script CSP hash and emit the file; verification compares exact byte counts and SHA-256
against regenerated chunks. Disk reservation uses planned reduced dimensions, the 96 MiB
preview cap, base64 padding, and metadata bounds. Private evidence still consumes disk,
but is not sent to the client. Browser memory still includes the single HTML payload.

Output roots must be outside input and proof roots, with existing nonsymlink parents;
case/Unicode-equivalent existing destinations are refused. Concurrent modifications are
not supported: keep source, proof, return, and collection folders unchanged while a
command runs. These checks provide integrity and edition matching, not a digital client
signature or authentication: a person able to author a correctly bound decision JSON
can assert a decision. Use your normal trusted return channel.

## Lane entry and focused qualification

The commands above work directly in this checkout. The integration owner may register
`studio:proof` separately; this lane does not edit package metadata or central indexes:

```sh
node_modules/.bin/vite-node --script scripts/studioProof/cli.ts --help
node_modules/.bin/vite-node --script scripts/studioProof/cli.ts prepare --input APPROVED_FOLDER --out NEW_PROOF_ROOT
```

Focused unit coverage is `scripts/studioProof/pipeline.test.ts`. Set
`STUDIO_PROOF_TEST_ROOT` to an existing external qualification directory to place its
scratch fixtures there. The browser qualification runner uses actual generated files,
pinned native Chromium in normal and offline `file://` contexts, downloads, reload/import,
filtering, keyboard choices,
all four decision states, copied-share tamper, escaped notes/names, and collection checks.
All generated inputs, screenshots, downloads, receipts, and outputs belong outside Git.

```sh
STUDIO_PROOF_TEST_ROOT="/external/qualification/selects" node_modules/.bin/vitest run scripts/studioProof/pipeline.test.ts --maxWorkers=1 --no-file-parallelism
node scripts/studioProof/qualification.mjs "/external/qualification/selects" "/external/independent/inputs" "/external/frozen-v1-proof"
```

The qualification runner expects `logo/photos/` (24 photos),
`logo/exceptions/small-80x60.png`, and `review/expected-decisions.json` under the supplied
independent inputs root. Its third argument is an untouched schema-1 sealed proof of the
same bank, prepared and verified with the frozen implementation. The runner compares all
24 source and encoded proxy identities, inventories and disk bytes; checks explicit old-format
refusal; loads a relocated HTML-only copy; verifies lazy decode; rejects return URL injection;
and collects every original byte for byte from an actual all-approved browser download.
It uses the installed Playwright package's pinned native Chromium (`channel: 'chromium'`)
and checks its version against `browsers.json`; no dependencies are downloaded.
Its client decisions are explicitly simulated test data, not an assertion that a real
client approved any photo.


## Retained compact-client qualification — 2026-11-06

All retained outputs are outside Git under
`/Users/josenunez/Projects/Photo Editor Research/studio-bulk-20261106/qualification/compact-client/`.
The scoped run is `run-3H4TyRt7/`; its final browser run is `browser-SBMKOP/`.
The frozen schema-1 baseline `before-proof/` was freshly prepared and verified with
commit `006069167bffb38da3eabc9925c0f18f711aa8f5` before implementation changed.

| Exact real-bank measurement (24 inputs) | Frozen baseline | Compact proof |
| --- | ---: | ---: |
| Original input bytes | 7,421,326 | 7,421,326 |
| Shared `client/` bytes | 21,847,670 | 12,494,627 |
| Shared HTML bytes | 12,494,601 | 12,494,627 |
| Public standalone PNG bytes | 9,353,069 | 0 |
| Private standalone PNG evidence bytes | 0 | 9,353,069 |
| Complete private proof root bytes | 21,859,867 | 21,859,893 |
| Payload disk-reservation check, excluding the shared 64 MiB cushion | 336,494,592 | 221,298,592 |

Shared material falls by **9,353,043 bytes (42.81%)**. The complete operator proof remains
roughly the same size because the original PNG evidence is deliberately retained privately.
The HTML is still about 12.49 MB and larger than the JPEG-heavy input bank; these results
claim removal of duplicate shared copies, not lossy compression or a smaller-than-input
archive. This bank's HTML limit is now 13,519,368 bytes, derived from its actual previews.
Allocated filesystem byte counts and all file hashes are also retained in the size receipt.

The earlier independent share receipt measured 21,844,708 bytes and a 12,491,639-byte
HTML from an earlier reviewer revision. Its browser receipt passed, while its collection
receipt failed with `reviewer-html-mismatch` after source drift. It is not a successful
collection receipt. The fresh frozen baseline above makes the compact comparison use
one known source version and identical images. The earlier Claude review's same-edition
checkpoint and toolchain-drift limitations remain documented above; package registration
and central index changes remain with integration.

Retained evidence relative to `compact-client/`:

- `csp-probe-20261106/receipt.json`, `csp-probe-20261106/path-hash-receipt.json`, and
  `run-3H4TyRt7/csp-relative-probe/receipt.json`: actual local-file CSP probes on native
  Chromium 149.0.7827.55, revision 1228, via Playwright 1.61.1.
- `run-3H4TyRt7/before-prepare.log` and `before-verify.log`: successful frozen baseline.
- `run-3H4TyRt7/browser-SBMKOP/size-and-byte-parity.json`: exact logical and allocated
  disk inventories, source/proxy identities, and preserved private baseline inventory.
- `run-3H4TyRt7/browser-SBMKOP/browser-receipt.json` and `commands.json`: normal
  `file://` entry, 12 of 24 previews initially loaded with the remainder lazy, all 24
  decoded after scrolling, portable HTML-only offline review, filters and note retention,
  fresh-tab restore, actual JSON downloads, hostile URL/authority fields refused without
  changing image bindings, escaped notes, and zero external requests/page errors.
- `run-3H4TyRt7/browser-SBMKOP/collection/`: six approved copies from the mixed return,
  with six items in each state. `all-approved-collection/` separately contains all 24
  originals copied byte for byte from an actual browser download. These are simulated
  qualification decisions. Old-schema verify/collect are explicitly refused.
- `run-3H4TyRt7/final-independent-parity-receipt.json`: independent Python 3.12.3 /
  Pillow 11.3.0 decoding of all 24 baseline, private, and embedded proxies, with identical
  PNG bytes, dimensions and RGBA pixel hashes; all 24 collected originals also match.
- `run-3H4TyRt7/unit-final.log`: 27 focused tests pass, including bounded streaming,
  UTF-8 byte accounting, old/unknown schema refusal, URL-field refusal, proof tampering,
  and private-record mutation immediately after its authoritative read.
- `run-3H4TyRt7/scoped-typecheck-retry.log`: scoped strict TypeScript passes.
  Scoped ESLint and `git diff --check` pass. `verify:quick` remains red at app typecheck;
  no global-green claim is made. A fresh archive of the committed baseline reproduces
  all 37 app diagnostics exactly (`committed-baseline-app-comparison.json`). The scripts
  typecheck reproduces all 43 retained baseline diagnostics exactly with no
  `scripts/studioProof/` diagnostic (`scripts-typecheck-baseline-comparison.json`).

`browser-O1pxAO/` is retained as an earlier completed proof whose qualification stopped
at a harness assertion about escaped CSP quotes; `browser-SBMKOP/` is the completed
browser/collection qualification. No source/proxy alteration fixed that harness assertion.
No full gate, push, external upload, package change, or index change was performed.
