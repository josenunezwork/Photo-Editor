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
npm run studio:proof -- prepare --input "/work/approved-photos" --out "/work/proof-edition-01"
npm run studio:proof -- verify --proof "/work/proof-edition-01" --input "/work/approved-photos"
```

After successful preparation and verification, send **only
`/work/proof-edition-01/client/`**. You can zip this folder; the client should extract it
before opening `index.html` in a current desktop Chromium browser. The same page adapts
to small screens, subject to the device's ability to open local HTML files.

The proof root contains:

| Path | Purpose | Send to client? |
| --- | --- | --- |
| `client/index.html` | Offline reviewer with embedded generated previews, labels, and edition identity | **Yes**, as part of `client/` |
| `client/previews/*.png` | Generated lower-resolution white-background proofs | **Yes**, as part of `client/` |
| `private-records.json` | Operator-only source names, original/preview hashes, dimensions, and bindings | **No** |
| `COMPLETE.json` | Operator-only completion and integrity record | **No** |

The client folder contains no original source bytes, source path, private manifest,
source metadata block, remote script, or telemetry. It does contain source **basenames**
and visible image content. Rename any sensitive basenames before preparing the edition.
The thumbnails and larger views use the same bounded preview bytes embedded into the
HTML. The PNG files are also included for operator inspection; editing them does not
change the embedded reviewer. Verification checks both copies against the true sources.
The embedded data and reviewer script share a Content Security Policy hash, so modifying
embedded previews without updating the policy prevents the reviewer from starting.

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
return cannot be loaded or collected for a different preparation. Keep the prepared root
and use the same version of this checkout to collect: verification regenerates previews
and the reviewer HTML with the current implementation and refuses version drift.

## Collect and verify approved originals

Keep the complete private proof root. Save the returned JSON outside its `client/`
folder, then run:

```sh
npm run studio:proof -- collect --proof "/work/proof-edition-01" --decisions "/work/returns/decisions-EDITION.json" --input "/work/approved-photos" --out "/work/client-selection-01"
npm run studio:proof -- verify --proof "/work/proof-edition-01" --input "/work/approved-photos" --collection "/work/client-selection-01"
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
Generated previews are capped at 96 MiB in aggregate, HTML at 140 MiB, and imported JSON
at 4 MiB. Limits fail closed; divide large jobs into independent fresh editions.

Output roots must be outside input and proof roots, with existing nonsymlink parents;
case/Unicode-equivalent existing destinations are refused. Concurrent modifications are
not supported: keep source, proof, return, and collection folders unchanged while a
command runs. These checks provide integrity and edition matching, not a digital client
signature or authentication: a person able to author a correctly bound decision JSON
can assert a decision. Use your normal trusted return channel.

## Lane entry and focused qualification

The integration lane registers `studio:proof` in `package.json`. Before that registration,
the same implementation is directly runnable without changing package metadata:

```sh
node_modules/.bin/vite-node --script scripts/studioProof/cli.ts --help
node_modules/.bin/vite-node --script scripts/studioProof/cli.ts prepare --input APPROVED_FOLDER --out NEW_PROOF_ROOT
```

Focused unit coverage is `scripts/studioProof/pipeline.test.ts`. Set
`STUDIO_PROOF_TEST_ROOT` to an existing external qualification directory to place its
scratch fixtures there. The browser qualification runner uses actual generated files,
a fresh offline Chromium context, downloads, reload/import, filtering, keyboard choices,
all four decision states, copied-share tamper, escaped notes/names, and collection checks.
All generated inputs, screenshots, downloads, receipts, and outputs belong outside Git.

```sh
STUDIO_PROOF_TEST_ROOT="/external/qualification/selects" node_modules/.bin/vitest run scripts/studioProof/pipeline.test.ts --maxWorkers=1 --no-file-parallelism
node scripts/studioProof/qualification.mjs "/external/qualification/selects" "/external/independent/inputs"
```

The qualification runner expects `logo/photos/` (24 photos),
`logo/exceptions/small-80x60.png`, and `review/expected-decisions.json` under the supplied
independent inputs root. It uses the already installed Playwright package and local Chrome;
no dependencies are downloaded. Its client decisions are explicitly simulated test data,
not an assertion that a real client approved any photo.
