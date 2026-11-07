# Prepare Image Sizes

Open **File → Prepare Image Sizes…**, or choose **Prepare Image Sizes…** from
the Project Hub. You do not need an open document.

Choose your files once, enter each size's name and exact width and height in
pixels, and check **Treat these metadata-free files as sRGB** if that describes
your intended interpretation. Select **Prepare Sizes**. The workflow runs on
this device and makes no model request or upload.

Each source gets an outcome for every size. A ready image contains the entire
source, scaled uniformly onto white. It does not crop, stretch or enlarge the
source. Held outcomes explain why that source or size could not be produced.
Sources with identical names have distinct source numbers and output filenames;
identical source bytes are reported and remain separate inputs.

Selection starts empty. When preparation finishes, choose **Select All Ready**
(the button shows the ready count), clear the selection, or toggle individual
outputs directly in the results list. Held and unfinished outcomes cannot be
selected. Bulk selection captures the current results only; later results do not
join an earlier selection. The delivery footer shows ready, held, selected and
omitted counts, plus the selected byte total. **Selected Delivery** beside the delivery buttons starts expanded; scroll its
list to read every exact filename and dimension, or collapse it when you want
more room for the results. Omitted counts
include held outcomes and ready outputs you have left out.

Inspection is optional. **View Results** takes you to the results; open an output
with its preview button. **Fit** sizes the whole image to the actual remaining
results viewport, including when Selected Delivery is expanded or the window
resizes. Explicit inspection reveals the preview after layout settles; it does
not collapse your selection list. **Native** shows one image
pixel per CSS pixel in a scrollable view. The visit labels record actual image
loads in each mode. They do not indicate visual approval, and switching modes
preserves selection. Use Up/Down between preview buttons, or Tab and Space to
toggle outputs and operate bulk selection.

Prepare, progress/Stop, selection totals and delivery remain in the same dialog's
footer while setup and results scroll, including on a phone. Source lists and
format details can be expanded when needed. Completion announces its status
without moving focus or scrolling; use **View Results** when you are ready.
All setup changes are disabled during processing or delivery. Use **Stop** before
changing setup. Size validation keeps your typed values visible, explains invalid
names, duplicate names/dimensions and dimension limits, and focuses the first
invalid field when you choose **Prepare Sizes**. Correct that field with the
keyboard and prepare again. Source-specific and aspect-specific holds appear in
the results after preparation.

**Choose Destination…** asks for a folder in browsers supporting File System
Access. Every attempt creates a fresh `image-sizes-<unique ID>` child directory.
The workflow refuses pre-existing entries, writes only selected PNGs and compares
each file's readback with its exact prepared bytes. A successful row says **Saved
and byte-verified**. A failed write, close or readback may leave a visible file;
its row says **May exist; not verified**. Other rows distinguish saved from
unwritten files. Retrying always uses a new directory. The browser API does not
provide atomic exclusive creation against another program writing into the same
new directory at the same instant.

**Download Selected ZIP** is also available. It contains only the selected PNGs.
The UI says **Download requested** because requesting a download cannot prove
where or whether the browser saved it. Keep or reopen the downloaded archive
using your browser's ordinary download controls.

**Stop**, replacing files, editing sizes or changing the sRGB assertion revokes
the previous results and selections. Stop keeps the planned rows visible as held.
Closing also terminates computation. If delivery is already in progress, a close
request stops future writes and keeps the receipt visible until the in-flight
operation settles; close again after reviewing it. Files already created remain.
No file handle or delivery permission is saved in the Library.

## Supported sources and limits

Use opaque, noninterlaced 8-bit RGB or RGBA PNGs containing only IHDR, IDAT
and IEND. CRC, chunk order, exact end, bounded complete compressed data and
every alpha sample are checked before rendering. RGB samples gain alpha 255.
Tagged PNGs, transparency, palettes, grayscale, interlacing, 16-bit samples,
metadata/extra chunks and malformed inputs remain held.

Baseline JFIF JPEG is also supported when the complete container, tables,
single baseline scan and exact end pass the frozen graphicsPack admission
contract. EXIF, ICC, Adobe and unknown APP markers remain held, as do
progressive JPEG, conflicting/trailing containers and invalid image data. The
pack additionally requires JFIF for grayscale JPEG; the CLI's unlabelled
grayscale exception is outside this scope. Filename extensions and MIME types
never override the bytes. The two genuine box-sticker-label and cosmetic-products
progressive+ICC JPEG originals remain held; their existing managed canonical
PNGs are separate valid inputs. The oriented real-001 and EXIF/12.98 MP real-002
controls retain their holds. This workflow adds no ICC, EXIF or progressive
interpretation. The existing camera native/LittleCMS qualification remains separate.

The sRGB checkbox is your explicit interpretation of these samples; it does
not infer or convert a color profile. Sources retain their native dimensions.
There is no ordinary document-open, GPU upload or optional import fitting in
this worker path.

A run admits up to 24 sources and eight distinct named sizes, or 192 outcomes.
Sources are at most 32 MiB encoded, 8 million pixels and 8192 px per side. Targets
are at most 2,073,600 pixels and 4096 px per side, including 1920 × 1080 px
landscape and 1080 × 1920 px portrait. Extreme thin-frame projections,
upscaling, excessive resampling work and memory reservations are held individually.
The smaller browser pixel and scratch limits preserve headroom for the editor.

The result budget reserves at most **64 MiB for encoded outputs plus one decoded
active preview**. Each successful pair reserves `5 × target pixels + 65,536`
bytes; the largest legal target reserves another `4 × pixels` for the preview.
Reservation failures leave later pair outcomes visible. This is **not a whole
process memory claim**:

- One dedicated worker decodes a source serially. Its input can occupy 32 MiB;
  exact PNG decoder scanlines and RGBA can each approach 32 MiB; RGB expansion
  also has a three-byte-per-pixel intermediate. Decoder chunks and hashing/native
  decompression have additional runtime overhead.
- JPEG uses only the pinned jpeg-js 0.4.4 decoder subpath with typed arrays,
  strict decoding, RGBA output, 8 MP resolution and the CLI-equivalent
  **256 MiB decoder allocation bound**. Full admission precedes that call.
  Its separate conservative reservation is `256 MiB + 2 × encoded bytes +
  4 × source pixels` (at most about **350.52 MiB** under the source limits).
  This counts the admitted encoded array, jpeg-js's input copy and returned
  RGBA separately from the decoder bound. It does not consume or enlarge the
  64 MiB retained-output/preview budget. jpeg-js's counter bounds its tracked
  allocations, not JavaScript objects, garbage-collector timing or whole-process
  RSS. Only one source decodes at a time, inside the terminable worker. Allocation
  refusal produces explicit held outcomes; no UI-thread or host fallback runs.
- The unchanged scalar fit formula bounds resampling scratch to 256 MiB, weight
  tables to 96 MiB and each pair to 100 million work units. A run stops admitting
  work above 400 million units. These limits are tighter than the CLI's maxima.
- Encoding scratch, PNG copies and hashing are transient worker allocations.
  Result buffers transfer to the UI without a structured-clone copy. The active
  preview Blob can copy its encoded bytes; the browser may retain decode/GPU
  storage beyond the one logical preview. All owned preview URLs are revoked.
- Directory readback reserves one encoded file copy, rejects a mismatched size
  before allocation and verifies all bytes. ZIP assembly runs in a separate
  terminable worker: the selected bytes are copied to it, ZIP assembly and the
  output/Blob can each use approximately the selected encoded total plus ZIP
  headers. Only one download URL is retained and it is revoked on replacement,
  Stop, another download or closure.

At Full HD, each output reserves 10,433,536 bytes and the preview reserves
8,294,400 bytes. Five maximum-size outputs plus preview reserve 60,462,080 bytes;
six require 70,895,616 bytes and exceed 64 MiB, so the sixth is held. Two sources
with 1920 × 1080, 1080 × 1920 and 1080 × 1080 px targets reserve 61,823,616 bytes
including preview. That combination fits the retained budget, but every pair must
still pass no-upscale, scratch, weight and work checks. Larger batches are not
promised merely because their source and target counts are legal. The target cap
does not change source dimensions, linear-light resampling or PNG encoding.

The feature is loaded only on demand. If first use fails offline, reconnect and
close the dialog, save any open work, and use **Reload App** before trying again. The source files and inputs are never sent to a service.

## Qualification boundary

The implementation and amendments are recorded in
[ISP1](../.codex/isp1-browser-image-size-pack.md). The final combined source
`31228344f085541867d3b98a49b4905bb4e3e969` passed independent production-worker,
ordinary browser and editable-project qualification on the pinned local Node
24.20.0 environment. All three ordinary builds passed. Standalone and hosted
bundle checks passed. Agentic retains its separately recorded Agent-family
bundle overage.

The 43-photo baseline JPEG cohort produced 129 exact PNG matches against the
ordinary graphics CLI at three small sizes. Its fixed 22/21-source batches ran
one shape at a time within the 400-million-work allowance. A separate frozen
six-source trial used 1080 × 1080, 1600 × 900, 1080 × 1350, 1920 × 1080 and
1080 × 1920 px. All 30 full-size outputs matched fresh ordinary CLI files
byte for byte, totaling 14,580,015 bytes. All six 1921 × 1080 px controls were
held. Full decoded JPEG hashes also matched the retained CLI decoder reference.
The selected nine-file worker ZIP reopened with exact names and bytes.

Independent ordinary browser tests at 1440 × 900 and 390 × 844 used nine mixed
JPEG and PNG inputs. Each run produced 15 ready and 12 held outcomes. Selection
preceded inspection, and all 15 visit records were initially empty. The chosen
14-file ZIP contained exactly the expected PNGs, totaling 3,555,285 image bytes.
Hub and File entry, invalid-field focus, processing Stop, completion focus,
keyboard selection and source/target revocation passed. Eight expanded/collapsed
portrait/landscape Fit cases and ten dynamic-resize observations showed the
complete image within the visible area. Native size used one CSS pixel per image
pixel. A phone follow-up observed reachable Stop during real ZIP computation and
enabled delivery controls after it settled.

Earlier directory tests used real Chromium OPFS writes and readback through a
substituted destination picker. Persistence in a user-chosen external folder
remains unqualified. The final browser run exercised real ZIP downloads. Agent
inspection and technical equality are recorded separately from human or client
visual approval.

The optional UI and single shared worker artifact load on first use, outside
startup, preload and applicable install precache. Processing and ZIP operations
use separate worker instances with their own cancellation and fixed phases.
The final build, independent real-size, browser, and integration receipts live
under `image-size-pack-20261106` in the external Photo Editor Research directory.
Failed harness attempts and their narrowly corrected locators are retained there.

Both application and script type checks and the import-boundary check passed on
the combined source. The broader repository still reports seven inherited lint
errors, a missing service section map, six existing UI-contract findings and the
separate Agentic Agent-family budget failure. These remain recorded open work.
