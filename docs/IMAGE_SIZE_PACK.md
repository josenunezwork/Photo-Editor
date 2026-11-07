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
with its preview button. **Fit** shows the whole image; **Native** shows one image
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

## Initial source scope and limits

Use opaque, noninterlaced 8-bit RGBA PNGs containing only IHDR, IDAT and IEND.
CRC, chunk order, exact end, bounded complete compressed data and every alpha
sample are checked before rendering. JPEG, metadata/profile chunks, other PNG
formats, transparency and malformed inputs are held. The sRGB checkbox is your
interpretation of metadata-free samples; it is not an inferred color profile.

A run admits up to 24 sources and eight distinct named sizes, or 192 outcomes.
Sources are at most 32 MiB encoded, 8 million pixels and 8192 px per side. Targets
are at most 2 million pixels and 4096 px per side. Extreme thin-frame projections,
upscaling, excessive resampling work and memory reservations are held individually.
The smaller browser pixel and scratch limits preserve headroom for the editor.

The result budget reserves at most **64 MiB for encoded outputs plus one decoded
active preview**. Each successful pair reserves `5 × target pixels + 65,536`
bytes; the largest legal target reserves another `4 × pixels` for the preview.
Reservation failures leave later pair outcomes visible. This is **not a whole
process memory claim**:

- One dedicated worker decodes a source serially. Its input can occupy 32 MiB;
  exact decoder scanlines and RGBA can each approach 32 MiB. Decoder chunks and
  hashing/native decompression have additional runtime overhead.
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

The feature is loaded only on demand. If first use fails offline, reconnect and
close the dialog, save any open work, and use **Reload App** before trying again. The source files and inputs are never sent to a service.

## Qualification boundary

The implementation spec and its frozen receipt are
[ISP1](../.codex/isp1-browser-image-size-pack.md). Qualification uses three frozen
real camera masters with square, landscape and portrait targets. Browser output
is compared with newly generated ordinary graphics CLI outputs, with independent
pixel, placement and direct sample checks. Scripted visits establish Fit/Native inspection mechanics; they do not claim
human or client approval. The later bulk-selection amendment qualifies selection
without inspection and exact-subset ZIP and OPFS delivery. The OPFS destination
picker is substituted in that test: persistence in a user-chosen external folder
remains unqualified. Earlier qualification receipts remain historical evidence.

The later worker-packaging qualification shares one emitted worker artifact
between fresh processing and ZIP instances. The instances keep separate fixed
phases, lifetimes and cancellation; preparation and ZIP assembly stay off the UI
thread. Nine retained real-photo outputs still match the frozen CLI PNG bytes,
and downloaded selected ZIPs reopen with the exact membership and bytes.

On Node24.20.0 the complete non-Agent on-demand aggregate falls from 531,706 to
529,066 gzip bytes. It remains 19,066 bytes above the unchanged 510,000-byte cap;
root's measured allocation and independent qualification are still required.
The worker UI and entry remain absent from startup, preload and install precache.
The exact raw measurements, failed attempts and cancellation boundaries are in
ISP1's worker-packaging receipt. External user-chosen folder persistence remains
unqualified; the directory test uses an explicitly substituted OPFS destination.
