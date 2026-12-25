# Performance, storage, offline, and privacy

This chapter covers the machinery underneath the editing surface: how frames are drawn, how to
measure that yourself, what the memory limits are and what happens when you reach them, what is
written to browser storage on this device, how the app works with no network, and — stated
precisely — what does and does not leave your machine.

It is written to be kept open while you work. Every number and every quoted message below comes
from the shipping source.

---

## How a frame is drawn

Compositing runs on your GPU through WebGL2. There is no canvas 2D compositing path.

Layers are composited bottom-to-top into an accumulator in **linear light**, then converted to
sRGB for display. On a device where the browser exposes the `EXT_color_buffer_float` extension the
working buffers are **RGBA16F** (16-bit float per channel, 8 bytes per pixel). Where that
extension is missing, the engine falls back to **RGBA8** (4 bytes per pixel). The fallback still
composites — it has less headroom before banding, and the 16-bit-deep export path is unavailable.

For each visible layer, in order:

1. The layer's source texture is read.
2. Its effect stack runs as ping-pong framebuffer passes.
3. The result is modulated by the layer mask and layer opacity.
4. Layer styles are rendered.
5. The result is blended into the accumulator using the selected GIMP blend mode.

The accumulator is then tone-mapped from linear to sRGB and blitted to the viewport at the current
zoom and pan.

### Three caches keep this from being recomputed constantly

- **The whole-frame composite cache.** One finished composite is held, keyed by document id,
  document revision, variant, width, and height. If nothing changed, nothing is redrawn.
- **The per-layer effect cache.** Each layer's effect-stack output is cached in VRAM and reused
  while that layer's source revision is unchanged. The cache is capped at **256 MiB** across all
  cached layers. When it needs room, the compositor drops the entry least useful to its next
  bottom-to-top pass and can reuse its framebuffer for a same-sized replacement.
- **The framebuffer pool.** Intermediate render targets are acquired from and released back to a
  pool rather than allocated per pass.

### Incremental compositing (why a brush stroke stays fast)

A paint dab used to force the entire blend chain to replay at document resolution on every pointer
move. Since ADR 0016 (`docs/adr/0016-incremental-compositing.md`), the two drawable write paths
carry the edit's dirty rectangle forward into the compositor, which replays **only the affected
tiles** with a scissor. Blend math, pass order, and uniform values are byte-identical to the full
path — only the covered fragment area shrinks.

The region is expanded conservatively before use: first in the layer's own source space by the
enabled effects' spatial reach plus one texel of filter bleed, then forward-mapped through the
layer transform, padded by one document pixel, and snapped to the **256 px** tile grid.

A pure planner decides whether the shortcut is legal, and **anything it cannot prove falls back to
a full recomposite**. It bails when:

| Bail reason | Meaning |
| --- | --- |
| `styles-active` | A drawn layer has an active layer style. |
| `ancestor-group-effects` | A drawn group has an enabled effect. |
| `backdrop-spatial-adjustment` | A drawn adjustment layer uses a non-pointwise operation. |
| `own-spatial-unbounded` | The edited layer has an enabled effect with unbounded spatial reach. |
| `area-over-threshold` | The snapped region covers more than **50%** of the document. |
| `layer-missing` / `unsupported-construct` | Anything else unproven — the closed default. |

Clipping runs, pass-through groups, group masks and opacity, invisible layers, raster layers with
effect stacks, and pointwise adjustment layers are all admissible.

The practical consequence: painting on a plain raster layer in a large document replays a handful
of tiles. Painting in a document where a layer style or a spatial adjustment layer is live replays
the whole frame. The Performance HUD shows you which one you are getting.

Committing a stroke bumps the document revision, so there is one full recomposite per stroke end.

---

## The Performance HUD

**View ▸ Performance HUD** (Pro menu; Search Commands in Essentials) is a checkable toggle that
opens an opt-in overlay in the top-left of the canvas. There is no keyboard shortcut for it.

From Search Commands (`Cmd/Ctrl+K`), the starter chip **Benchmark** runs the query
`benchmark`; the HUD command also answers searches for `fps`, `performance`, `frame timing`,
`profiler`, and `overlay`.

The overlay's own close button is labeled **Hide performance HUD**.

### The rows

| Row | What it reports |
| --- | --- |
| **Frame** | The most recent frame's time in milliseconds. |
| **Avg · FPS** | Rolling average frame time and the throughput it implies. |
| **Document** | Document width × height. |
| **Layers** | Layer count in the active document. |
| **Est. memory** | Estimated working set — layer pixels, masks, and selection. This display estimate does **not** include undo history; the Pro status bar's `Mem` readout is the one that does. |
| **Composites** | `N full · M region` — how many whole-document recomposites and how many tile-scoped region replays have run since the compositor was created. |

The live readout samples a **ring buffer of the last 120 frame times** and refreshes twice a
second. **These numbers are CPU-submit time**, measured around the render call — the wall clock
from starting a frame to finishing the submission of its GPU commands. They are not end-to-end GPU
time, and on a fast GPU they will look better than reality. Use them to spot a regression while
you edit, not to quote a throughput figure.

The **Composites** row is the fastest way to tell whether incremental compositing is engaging for
what you are doing. Paint a few strokes and watch which counter moves.

### Running the benchmark

The **Run benchmark (60×)** button measures sustained composite throughput honestly. Its tooltip
states what it does:

> Measures sustained GPU composite throughput over 60 frames (GPU-synchronized). The live readout
> above is CPU-submit time only. The UI briefly freezes while it runs.

The loop warms up once (so shader first-use and target allocation are excluded), then invalidates
the cache and recomposites 60 times, bracketing the run with `gl.finish()` so the elapsed time
reflects real GPU work rather than queue submission. The button reads **Running…** and the
interface is unresponsive for the duration — this is expected.

Results appear under the button as two lines: `width×height · N layers · X ms/frame · Y fps`, then
`60 frames · Z ms total`. The **Copy performance benchmark summary** button copies all three lines
(headed `Performance benchmark`) to the clipboard and confirms with the toast *"Copied performance
benchmark summary."*

The button is disabled when no document is open.

### Reading a benchmark honestly

The benchmark forces a full recomposite each iteration. That is deliberate — it measures the worst
case, not the cached case — but it means the figure is **not** the frame rate you experience while
painting, which benefits from the caches described above.

The project README quotes ≈0.8 ms/frame (~1,270 fps) on a bundled 7-layer 1600×1000 sample
measured in Chrome on a recent MacBook. That is one machine. Run it on yours.

### Where else performance state shows up

- **Pro status bar** shows `Mem` with the estimated document memory, but only on very wide windows
  (1760 px and up). Its tooltip reads "Approximate document memory … including layer pixels,
  masks, selections, and undo history".
- **Window ▸ Copy Workspace Summary** (Pro menu; Search Commands in Essentials) includes a `Performance HUD:` line with its visibility.
- **Reset Workspace** turns the HUD off again, along with restoring the rest of the layout state.

---

## Memory: the budgets and what they refuse

The editor holds a lot of GPU memory by design — float textures, cached effect output, and undo
snapshots. Several independent caps stop a session from running away. The growth gate uses its own
estimate (`estimateDocumentRetainedBytes`). The HUD's **Est. memory** row
and the Pro status bar's `Mem` readout are a separate, lighter *display* estimate (masks counted at
1 byte per pixel, no cached effect output), so those two figures will not match the gate's number.

### What counts toward a document's retained bytes

- Raster layer source textures at **8 bytes per pixel** (float16 RGBA).
- Layer masks at **4 bytes per pixel**. A group or adjustment layer only acquires a backing texture
  when it gains a mask.
- The selection mask (a float32 CPU buffer).
- The compositor's effected-layer cache units, clamped at the 256 MiB cache budget.
- Plus the history stack's tracked GPU snapshot bytes.

### The caps

| Cap | Value | What it governs |
| --- | --- | --- |
| Undo-history memory | **256 MiB to 4 GiB**, sized from your device; **1 GiB** when the browser does not say | Retained GPU snapshots in one document's history. |
| Undo-history depth | **2,000 steps** | Maximum entries before the oldest is trimmed. |
| History thumbnail cache | **32 MiB** | Composite thumbnails on history rows (112 px max edge). |
| Open document tabs | **24** | Maximum simultaneously live documents. |
| Effected-layer cache | **256 MiB** | Cached per-layer effect output in VRAM. |
| Byte-admission ceiling | **1 GB** in a browser; in the desktop app one eighth of the Mac's memory, from 1 to 3 GB | Growth gate on geometry/creation gestures (see below). |

Inactive tabs are kept in this browser's local storage rather than in memory, so there is no fixed
memory limit per tab or across tabs.

The history thumbnail cache competes only for history's *remaining* headroom: its effective
ceiling is the lower of 32 MiB and whatever is left under the history limit. It never
changes which commands are admitted.

### The History panel's memory meter

The **History** panel shows how much **Memory** it uses, and from half of the limit
also the percentage. Its tooltip reads *History memory usage: {used} of {limit} ({percent})*. The figure includes
the history thumbnail cache. The panel's **Copy** button — and
**Edit ▸ Share Details ▸ Copy History Summary** — exports a `Retained memory:` line with the
same numbers.

### Byte admission — refused before anything is allocated

Gestures that grow a document's durable GPU footprint are checked *before* their first GPU
allocation, not after. The guarded entry points are **Scale Image**, **Content-Aware Scale**,
**Canvas Size**, **New Canvas**, **Add Layer**, **Duplicate Layer**, **Add Layer Mask**, and
placing an image into an open document.

If the after-state would exceed the ceiling, the gesture does nothing at all — no texture, no
history entry, no document change — and you get:

> This change would take the photo to about {size} of memory, above the {limit} in-session safety limit, so nothing was
> changed. Merge or delete layers you no longer need, or work at a smaller size, then try again.

If the growth cannot be estimated safely:

> The editor could not tell whether this change fits in memory, so nothing was changed.

Two deliberate properties of this gate:

- **Shrinking is always allowed.** An after-state no larger than the before-state is admitted
  unconditionally, so a document that is already over the ceiling (imported, or created before the
  gate existed) can always be reduced, flattened, or closed.
- **Opening your own files is not refused here.** Image and project open, undo, redo, session
  recovery, and close paths never go through this gate.

For practical scale in a browser: one 11,585 × 11,585 single-layer document (≈1 GB) is the largest admissible
square; a 16,384 × 16,384 single-layer document is refused.

### When an edit is too large for history

A single command that is too big to keep alongside earlier undo steps clears them and warns once:

> This edit is too large to keep earlier undo history — only this step can be undone.

### The GPU's own texture limit

Separately from byte budgets, every texture must fit your GPU's maximum texture dimension. Open,
new-document, canvas-size, image-size, and place flows check this and refuse rather than fail
silently:

- *The canvas is too large for this device. Your photo is unchanged. Choose up to {N} px per side.* The
  same message names a layer when the layer is what is too large.
- *“{name}” is {w} × {h} px. This device supports up to {N} px per side. The original is unchanged. Try a
  smaller copy.*

---

## What is stored on this device

Everything below lives in your browser's storage for this origin, on this machine. Cloud backup can
copy its explicitly listed project fields and snapshot archives; Ask model requests can send their separately reviewed payload. The `agentic` artifact's stored provider key has one
purposeful egress: authenticating to the provider you selected. Neither route uploads a database or
silently sweeps these stores.

### IndexedDB databases

| Database | Contents | Survives an account erase? |
| --- | --- | --- |
| `gimpshop-library` | Your projects: names, notes, color tags, per-document metadata, ratings and flags, ≤48 KB thumbnails, the recents side table (thumbnails plus re-grantable file handles), and `agentic`-artifact provider-key records. | **Yes** — projects are kept. The recents side table and provider keys are erased. |
| `gimpshop-library-tiles` | Tiled pixel data for Library snapshot documents and saved versions. | **Yes.** |
| `gimpshop-recovery` | Crash-recovery copies for dirty tabs. | No — deleted. |
| `gimpshop-tile-checkpoints` | The 256 px tile store backing those copies. | No — deleted. |
| `gimpshop-automation-jobs` | Runs with their prepared photos, and **Activity**. A run is deleted with its project. | No — deleted. |
| `gimpshop-batch-result-previews` | Before and after previews of batch runs. | No — deleted. |
| `gimpshop-project-prep` | Cutouts, brand marks and measurements worked out from project photos. | No — deleted; made again when needed. |
| `gimpshop-library-grid-derivatives` | Larger previews of project photos. | No — deleted; made again when needed. |
| `gimpshop-undo-spill`, `gimpshop-resource-pages-…` | Pixels of open photos and their undo steps, moved out of memory. | No — deleted, except those of another open tab. |
| `gimpshop-creative-studio`, `gimpshop-creative-studio-integrity` | Creative sessions and the key that signs them. | No — deleted. |
| `gimpshop-automation-memory` | Automation working memory. | No — deleted. |
| `gimpshop-agent-run-history` | Legacy Agent Run entries may remain, including typed goal text; the retired workspace no longer reads them. | No — deleted. |
| `gimpshop-spatial-masks` | Reviewed local region-treatment masks. | No — deleted. |
| `gimpshop-generated-references` | Generated-reference receipt objects. | No — deleted. |
| `gimpshop-brand-kits` | Brand kit logos, one PNG each (up to 2048 pixels and 2 MB). | No — deleted. |
| `gimpshop-project-deliveries` | Each project's **Destinations**: their names and export settings, which version of each photo was last exported to them and when, and photos you left out. No file names, folder names or pictures. | No — deleted. |
| `gimpshop-project-consistency` | Check Consistency measurements (numbers and a background color per photo) and what you chose to leave alone. No pixels or file names. Deleted with the project. | No — deleted. |

### Private files and caches

| Place | Contents | Survives an account erase? |
| --- | --- | --- |
| `gimpshop-imported-originals` | Original photo files copied in when an agent imported them. | Those a saved project uses, **yes**. The rest are deleted. |
| `gimpshop-photo-pages`, `gimpshop-undo-spill` | Pixels of open photos and their undo steps. | No — deleted, except those of another open tab. |
| `batch-export-zips`, `recorded-export-staging` | Exported photos on their way into a ZIP. | No — deleted. |
| Cache `gimpshop-local-models-v1` | Downloaded on-device models. | **Yes** — nothing in it is yours. |
| Cache `gimpshop-shell:…` | The app's own files for offline use. | **Yes** — nothing in it is yours. |

### Library budgets

- Project metadata: **16 MB** serialized per project.
- Per-document thumbnail: **48 KB**.
- Project notes: **10,000 characters**.
- Recent assets: **24**, oldest evicted.
- Saved versions per document: **20**, oldest evicted. Versions you pin are kept and do not count.

### Crash-recovery budgets

- Number and total size of recovery copies: no fixed limit; free browser storage is the limit.
- Recovery metadata: **4 MB** per copy.

### localStorage keys

Representative small preference and preset values, prefixed `gimpshop:`, `gimpshop.` or `gimpshop-`:

`gimpshop:appearance`, `gimpshop:experienceMode`, `gimpshop:panelDockWidth`,
`gimpshop:panelDockLayout`, `gimpshop:proPanelDockSplit`, `gimpshop:inspectorDisclosure`,
`gimpshop:automationPanelCollapsed`, `gimpshop:agentWorkspaceWidth`,
`gimpshop:agentWorkspaceLedgerOpen`, `gimpshop:agentOperationPolicy`, `gimpshop:agentBriefInbox`,
`gimpshop:customPresets`, `gimpshop:favoriteLooks`,
`gimpshop:customLayerStylePresets`, `gimpshop:customTextStylePresets`,
`gimpshop:customAutomationRecipes`, `gimpshop:export-workspace-presets`,
`gimpshop:pinnedColorSamplers`, `gimpshop.recentFiles.v1`, `gimpshop.recentCommands.v1`,
`gimpshop.favoriteCommands.v1`, `gimpshop.historyBookmarks.v1`, `gimpshop.savedColors.v1`,
`gimpshop.savedColorNames.v1`, `gimpshop.favoriteFonts.v1`, `gimpshop.recentFonts.v1`,
`gimpshop.recentColors.v1`, `gimpshop.recentCanvasSizes.v1`, `gimpshop.brandKits.v1` (brand kits: names, colors, fonts and looks),
`gimpshop.brushTips.v1`, `gimpshop.recentBrushTips.v1`, `gimpshop:whatsNewSeen` (the day of the last news you looked at), and (hosted builds only) `gimpshop.hosted.client-instance.v1`.

### The device-storage meter

Open a project and look under its photos: **Project Info** lists **GIMPshop storage** (**GIMPshop on this Mac** in the
desktop app) as `{used} of {quota}`. When 80% or more is used, a bar shows it outside **Project Info** too. It reads `navigator.storage.estimate()`, which reports the whole origin's
IndexedDB and Cache Storage usage against the browser's quota — not just this project.

If the browser does not expose the API, the meter is hidden rather than showing a misleading zero.

**Project Info** also shows device-local counts such as **Layers** and **Megapixels**, and the line above it
gives the photo count and size. These are computed locally and never uploaded.

**Browser storage is not a guarantee.** `docs/CAPABILITY_MATRIX.md` lists under "Unsupported Or Not
Promised": guaranteed survival of browser-managed IndexedDB storage if the browser clears site data
or disables storage. Private-browsing modes, aggressive eviction, and "clear site data" all remove
it. Save or export anything you need to keep.

The first time you save a project or a photo, the app asks the browser to keep this site's storage
(`navigator.storage.persist()`); **Keep on This Device** under the Storage icon in the Projects header asks too. Opening the app never
asks, and a browser that shows a prompt is asked only once. The browser decides, and it may refuse.
The project page then says *Your browser may clear saved projects when space runs low.*

---

## Crash recovery and the protection indicator

While a tab has unsaved changes, the editor writes a recovery copy to IndexedDB **2.5 seconds after
you stop editing**. Each dirty tab gets its own atomic record plus fingerprinted 256 px RGBA8
tiles; a tile is rewritten only when its content fingerprint changes. Clean tabs have their record
removed.

**What a recovery copy preserves and what it does not.** The review says:

> Restore a recovery copy to continue a document from an earlier session. A restore brings back visible
> pixels, masks and the active selection.

A photo opened in 16 bits comes back in 16; any other photo's pixels come back at 8 bits. When storage has no room for the
16-bit copy, the 8-bit one is kept and the restore says so. Undo history does not come back.

On load, eligible recovery copies are announced by a one-line Hub notice ("Unsaved work on …
from an earlier session.") with **Review…** and **Not Now** (×) (or **Restore** and **Review…** on a single-copy notice), never by a dialog over the app; **Review…** opens
**Review Recovery Copies** (a single copy's **Restore** restores directly) and **Not Now** keeps every
copy. You can open the review from **File ▸ Review Recovery Copies…** (in the editor and
Hub, or in Search Commands), **Open Documents**, or the Hub while documents are open. **Restore**
attempts the checked rows, or every offered row when none is checked (its label names the scope,
such as **Restore 1 Recovery Copy** or **Restore All 3**). **Delete…** reviews the checked rows, or every
offered row when none is checked, and requires a counted confirmation such as **Delete 3 Recovery Copies**. With a single offered
copy there is nothing to check: both act on it. Only exact supported versions can be deleted; legacy
archives and older tiled records without that identity remain restorable. Restoration does not
guarantee cleanup. Failed restore rows remain checked; unconfirmed or skipped deletion attempts
retain their original identities for explicit retry. The review shows an inline result count. Closing leaves undecided copies stored and does not stop an operation already admitted. Unchosen rows
remain available and do not count as failed attempts. Closing releases their held review payloads
while admitted restoration finishes.
Successful Restore and cleanup of the copy are separate outcomes.

Recovery copies for currently open tabs are excluded. A copy held by another live window is also
excluded when the browser can establish that ownership. Without that capability, such as in an
older browser without Web Locks, a stored copy may still be offered. Suppression of handled copies keeps the 24 most recent record keys in memory and survives failed inventory reads;
eviction can make an older undeleted copy eligible again. No extra pixels are retained by
this metadata cache. Legacy identities remain best effort.

A failed inventory read is distinct from an empty list. **Try Again** and **Refresh List**
request another read; prior rows remain metadata-only and read-only until it succeeds. Selection is
retained only for unchanged, unambiguous modern identities. The write limits above do not guarantee
a hard memory ceiling for reading older or imported recovery records.

A separate, exact raw WebGL checkpoint restores live texture precision and GPU-backed history after
a WebGL context loss — but only while its state signature still matches the live tabs.

### The "not protected" indicator

Recovery copies are written in the background. When one cannot be written, a red badge appears in the status bar next to the save state (in both Essentials
and Pro) and stays until protection returns:

| Badge | Tooltip |
| --- | --- |
| **Not protected** | This browser is blocking storage, often because the window is private, so no crash-recovery copy can be saved — save the project to keep your work |
| **Storage full** | This browser is out of storage, so the crash-recovery copy could not be saved — delete old copies in File → Review Recovery Copies… and it tries again by itself, or check the storage meter, export projects you need to keep and free space, then edit again to retry |
| **Recovery limit** | The document is too large for a crash-recovery copy in {tab scope} — in each affected tab, save the project to keep your work |
| **Autosave failed** | The crash-recovery copy could not be saved, so unsaved work may not survive a crash — save the project to keep your work |

The Recovery limit tab scope is “1 tab” or “N tabs”, counting only tabs with that
retained outcome. An older recovery copy may remain; save in each affected tab to
protect the work after it.

There is no limit on how many recovery copies are kept: free storage is the only limit, and no copy
is ever removed to make room. When storage is full, the notification also suggests deleting old
copies in **Review Recovery Copies**.

Nothing shows while recovery copies are saved normally. Each transition is announced once to
assistive technology, and each is recorded in the local diagnostic log as a code only — never with
document identity.

When a tab loses crash protection, GIMPshop Web also raises a notification saying what happened and
what to do about it. It does not dismiss itself, and it stays in Recent notifications, so you can
read it after the moment has passed.

Crash recovery is a safety net, not a substitute for **Save Project**.

---

## Offline and installing as an app

### The default build is a full offline PWA

The default (non-hosted) build ships a web manifest and a service worker, so a supporting browser
offers an **Install** action from its own interface. Installed, GIMPshop Web launches in its own
`standalone` window and runs with no network connection.
In Chrome and Edge on a desktop computer the installed app also appears in Finder's and File
Explorer's **Open With** (see [Opening files and folders](project-hub.md#opening-files-and-folders)).
Those files are read on your device like any other opened file.

The worker's strategy is **install-time precache plus stale-while-revalidate** for same-origin GET
requests. On install it stores everything that protects your work and the small tools used every
day: autosave and crash recovery, saving, opening and export, the selection outline, the Magic Wand,
Quick Selection, the filter worker, the brush and the Text tool. Once the page has been idle for ten seconds, the
worker downloads the larger everyday parts in the background: Ask, opening HEIC and Photoshop files,
project looks and every optional dialog. It skips this under data saver or on a 2G connection. A
download that is cut off or does not match the build is not kept, and is asked for again when the
browser is back online or on the next visit. Subsequent visits serve instantly from cache and refresh
in the background.

Deliberate details worth knowing:

- The cache name is stamped with the build's git SHA (`gimpshop-<sha>`), so every deploy ships
  byte-different worker source and the browser genuinely re-installs it. Before it downloads
  anything, the new worker copies every file an earlier build stored whose bytes match this build, so
  an update downloads only what changed and keeps the parts you fetched on first use. Old caches are
  pruned on activate.
- **Query-bearing requests are never cached.** Authentication callbacks carry one-time PKCE codes
  in the query string, so any URL with a search string is passed through untouched.
- Only same-origin GETs are handled. Cross-origin requests, POSTs, and range requests go straight
  to the browser.
- A navigation with no cache and no network falls back to the cached shell. With neither, the
  worker returns `Offline` with HTTP 503.

### On-device models use several cores where they can

Cutting out a product and enlarging a photo run on this device. On a host that sends the app's own headers, and on a
device with more than 4 GB of memory, they use up to four cores and leave at least half for the page. Anywhere else, or when
several cores cannot be started, they use one. The result is the same either way; only the wait differs. The hosted
build with sign-in always uses one.

### Optional payloads are fetched on first use, not at install

Precaching everything would charge every visitor for features they may never open, so the largest
parts are fetched the first time you use them and then kept:

| Fetched once, on first use | What needs it |
| --- | --- |
| The segmentation runtime (`litert-wasm/`) and its models | **Select Subject** and the other subject cutouts, looks that cut out the product, and Ask's **Point** and **Brush** marks. The looks' model and the marks' model are fetched only after you press **Download** |
| The upscaling model | Enlarging a photo on this device |
| The performance panel | The **Performance HUD** |

Practical consequence: open the app online once and let the background download finish. After that,
editing, autosave, recovery, saving and export work offline. Use Select Subject, a look that cuts out
the product, Point and enlarging once while online if you plan to rely on them offline. Point also asks before it downloads its model; until that
model is stored, it marks with a less exact outline. Offline, a subject cutout whose model is not stored yet says
*This feature needs to load once while you’re online. Try again when this device has a connection; after the first use
it works offline.* Opening a HEIC photo offline before the background
download has finished says it needs an internet connection the first time.

### The "new version available" notice

The worker calls `skipWaiting()` and `clients.claim()`, so a freshly deployed worker takes control
of already-open tabs immediately. That would leave an open tab running old in-memory JavaScript
against a new cache. Instead of swapping silently, a notification appears:

> A new version of GIMPshop Web is ready. Reload saves a recovery copy of unsaved work first, but clears Undo history.  **[Reload]**

**The app never reloads your tab on its own.** The reload happens only when you press the button. The app saves a
recovery copy first, and asks before reloading if it could not, or if an Ask run or a batch run is still
in progress. Dismissing the notification puts it away for the rest of this browser session; the update
still applies the next time you reload normally. A first-time install produces no notice — there is no
stale bundle to reconcile.

The running build identity (version and short SHA) is printed to the browser console once at
startup, so a screenshot of the console pins the exact bundle in a bug report.

### Hosted builds are not offline-capable — by design

The optional commercial hosted build must maintain a current admission lease, so it deliberately
removes offline capability:

- The manifest link and the Apple web-app meta tags are stripped from the HTML at build time, and
  `manifest.webmanifest` is deleted from the output. There is no **Install** action.
- The offline worker is replaced with a non-fetching **kill switch**: on activation it deletes
  every `gimpshop-*` cache, unregisters itself, and reloads open clients onto the network-only
  admission boundary.
- Before React even mounts, a hosted bundle also removes the manifest link, unregisters any
  service worker, and deletes `gimpshop-*` caches — so a user returning from an older offline
  build converges.
- The shell is served `Cache-Control: no-store`.

A hosted user on a dead network genuinely cannot reach an unfetched chunk. That is why lazy
surfaces render an explicit error boundary with a **Reload** button rather than hanging.

---

## What leaves your device

### Default standalone build: nothing

The standalone editor has no upload path. Its Content Security Policy allows same-origin connections and two
pinned model downloads: IS-Net for cutouts (about 176 MB) and the SAM 2.1 model behind Ask's **Point** and
**Brush** marks (about 97 MB). Each is fetched only after you press **Download** for that model, or on an earlier yes
to it you have not taken back; a yes to one is not a yes to the other. Each request carries no photo or project data,
and the file is verified and cached on the device. See [ADR 0157](../adr/0157-on-device-object-segmentation.md),
[ADR 0319](../adr/0319-the-look-model-downloads-only-on-the-person-s-yes.md) and
[ADR 0317](../adr/0317-ask-s-object-finder-asks-before-it-downloads-its-model.md).

The model behind Point and Brush is downloaded only after you press **Download**. The first mark that needs it asks:
*To outline the object you mark, Ask needs a one-time 97 MB download. It runs on this device.* **Not Now** leaves you
marking without it: outlines are less exact, and brushing over the part still works. Your yes is remembered on this
device; **Not Now** or **Cancel** takes it back. While an object you clicked waits for that answer, the first press of
Send sends nothing and says your mark is not included; pressing Send again sends the request without it. The same
holds while the object is still being found: *Your mark is still being found, so it is not included yet. Wait a
moment, or press Send again to send without it.* Nothing is sent when the mark arrives, and a request sent without it
uses no earlier mark in its place. If that leaves out an earlier mark and the request goes to the image engine, it
stops at the Send card first. The
request for the model is a plain file download from `huggingface.co`, which passes it on to `us.aws.cdn.hf.co`. It sends no cookies and no page address, but like any download those hosts see your
network address, your browser's name and the site the app runs on.

The policy sets `default-src` and `form-action` to `'self'`, and `frame-ancestors` and `object-src` to `'none'`.
`Permissions-Policy` disables camera, geolocation, microphone, payment, and USB.

There is no analytics, no telemetry, and no third-party tracker. `script-src` allows only `'self'`
plus `'wasm-unsafe-eval'` — the narrow capability LiteRT needs to compile its bundled, same-origin
WebAssembly, without restoring JavaScript `eval`.

The following **never leave the device under any circumstances, in any build**: analytics counters,
the recents side table, undo history, recovery data, and captured File System Access file handles.

### Hosted build: identity, admission, billing, and opt-in project backup

A hosted build adds `https://*.supabase.co`, `wss://*.supabase.co`, and
`https://challenges.cloudflare.com` to `connect-src`. Those carry:

- Passwordless sign-in (Supabase Auth with PKCE) and Cloudflare Turnstile CAPTCHA.
- Admission leases and heartbeats for the 10-concurrent-free-user pool.
- Stripe Checkout / Customer Portal redirects for billing.

Plus exactly one **project-file and Library-project-content** path, **off by default and per
project**. It is distinct from every provider-sharing route:

**Cloud backup.** In the Project Hub's project detail view, a **Cloud backup** section offers the
toggle **Back up this project to your account**, and once enabled, a **Back Up Now** button (or **Retry Backup** after an error). Enabling it for one project uploads:

- That project's metadata: name, notes, color tag, and per-document metadata including the ≤48 KB
  thumbnails and cull metadata (star rating, pick/reject flag), to an owner-scoped Postgres table.
- Each **snapshot-source** document's `.gimpshop` archive (≤50 MiB per object) to a **private**,
  owner-scoped Storage bucket.

It does **not** upload: handle-source (on-disk) files, per-document version history, recovery
data, undo history, recents, local analytics, or file handles. It is backup, not conflict-free
sync — last write wins. Cloud deletion removes the row and the objects; account deletion cascades.
The control is disabled with a **Cloud backup unavailable** tooltip when the backend is not
configured, and the whole section renders nothing in standalone builds.

### When a panel or dialog fails to load

If a panel, dialog or Ask cannot load, **Try Again** retries just that surface and retains the
open documents. Check the connection if the surface has not been downloaded before. An app
update can require a reload instead of a retry.

Before offering a reload, the app checks that every open tab has a current recovery
copy, then checks again when you click. Recovery brings back 8-bit pixels without Undo
history; save each project as `.gimpshop` first to preserve the full document and precision.
If a recovery copy cannot be guaranteed, the dialog names the failed documents and offers the
explicit **Reload and Risk Unsaved Work** choice. Save your work or close the notice instead if
you do not accept that risk. Retrying a surface does not require accepting that reload.

### Ask provider routes

Ask's **On This Device** route uses no provider. In the separate `agentic` artifact, **Use a Model** can use an explicitly selected, user-supplied OpenAI or Gemini key after the person reviews the exact recipient and sharing card. Saving a key does not authorize a request or enable Cloud backup. The key is not written to a project, recipe, receipt, export or Cloud backup. Standalone and hosted artifacts compile these direct browser transports out. The optional image engine has its own disclosed service and spending choices. Paid images start switched on when a service is available; nothing goes to that service until you send a request. See [Ask](ask.md).

The image engine runs on this computer. If you shared previews earlier in this tab, opening the engine panel gives the current photo to the engine on this
computer, so it is ready when you send. Nothing goes to an online service until you press **Send**. The engine keeps
the photo in memory until newer photos replace it or the engine stops.

### The diagnostic log

Uncaught errors, unhandled promise rejections, error-boundary catches, error-tone notifications, and
failed module preloads are captured into an in-memory ring buffer of the **50** most recent entries. Its privacy contract is explicit: each entry
stores only a closed diagnostic kind, code, and summary, a timestamp, the page's HTTP(S) scheme
(never a hostname, path, or query string), a recognized error family when present (such as
`TypeError`), and the build identity. Free-form messages and stacks are discarded before an entry is
retained, and it must never contain document pixels, layer contents, or the paths of files you opened.

Nothing is sent anywhere. The buffer only feeds the **Copy diagnostics** button in the
notification center (the bell above the zoom bar), which copies the JSON to the clipboard or falls
back to downloading `gimpshop-diagnostics.json` locally. The envelope adds only a recognized browser
family and major version when available, rather than the raw user-agent string.

---

## Clearing local data

- **One document or project.** Use the Project Hub's per-document **Remove** and per-project
  delete actions. These are the only commands that delete saved Library projects. Deleting a project
  permanently also deletes its runs with their prepared photos and previews, its cutouts and measurements, its imported
  originals that no other project uses, and what Ask and the project page remember about it. If the tab closes before that
  is done, it is finished the next time the app opens. Removing one photo keeps its imported original until the
  project is deleted permanently or you erase the workspace.
- **Everything a session left behind (hosted builds).** Signing out opens **Sign Out of This Browser?** with a shared-browser warning — *"keeping the local workspace means the next person
  who signs in on this browser can see open documents and crash-recovery snapshots"* — and two
  choices: **Keep local workspace and sign out**, or **Erase local workspace and sign out**.

  Erase deletes every store marked *deleted* above and keeps your saved projects with the original files they use,
  downloaded models and the app's own files. [Hosted access](hosted-access.md) quotes the dialog.

  It targets only GIMPshop-owned keys and named databases. It never enumerates and deletes other
  applications' data that happens to share the origin.

  If anything is left, usually because another GIMPshop tab is open, the message after signing out names it.
- **Absolutely everything.** Use your browser's own "clear site data" for this origin. That also
  removes saved Library projects and the service-worker cache.

---

## What can go wrong

**"This change would grow the document to about {size}, above the {limit} in-session safety limit."**
The gesture was refused *before* allocating anything — your document is untouched. Reduce the
target size, remove layers or masks, or clear history and try again. Shrinking gestures are always
allowed.

**"Up to 24 documents can stay open at once. Save and close a tab before opening another."** The tab count limit.

**"This edit is too large to keep earlier undo history — only this step can be undone."** One
command consumed the history budget. Earlier undo states are gone; the current step can still be
undone.

**"The canvas is too large for this device. Your photo is unchanged. Choose up to {N} px per side."** A hardware limit, not a policy one. Work at a smaller size; the number shown is
your GPU's actual maximum.

**A red "Storage full" / "Not protected" / "Recovery limit" / "Autosave failed" badge in the status
bar.** Recovery copies for affected tabs are not being written. Editing continues normally;
an older copy may remain, so recent unsaved work may not survive a crash. Save the project
in each affected tab. If the badge says **Storage full**, delete
old copies in **File ▸ Review Recovery Copies…** and saving tries again by itself. Or check the storage meter, export
any projects you need to keep, free space, then edit again to retry.
Do **not** reach for the browser's "clear site data" here: your projects live in this origin's
storage, so clearing it destroys exactly the work the badge is warning you about.

**"The photo display was interrupted. Your saved files are unchanged. Waiting for the browser to
restore the display…"** The GPU dropped the context
(driver reset, GPU pressure, tab backgrounded aggressively). The app waits. Both of those messages
are waits, not failures: the panel shows a spinner, keeps the neutral frame and a status region, and
offers **Reload** only as a secondary way out. The degraded-recovery message below is the one that
keeps the red frame and leads with **Reload**. On restore you may see
"The display is back. Checking whether the editor can resume with all your edits…". If it cannot:

> The photo display returned, but the editor could not resume this session. Your saved files are
> unchanged. Reload to check for a recovery copy. Restored tabs start with no Undo history.

**A blank or broken editor after a deploy.** A chunk failed to download. The error boundary
distinguishes this from an application crash and offers **Reload**; the diagnostic log records
`Module preload failed: …` so a bug report carries the real reason.

**A notice says a new version is available.** Your tab is running an older bundle against a newer
cache. Press **Reload** at a safe moment, or dismiss the notice until your next reload. Nothing reloads without your click.

**An offline install cannot open Ask.** Ask downloads in the background after your first online visit. Go online, wait
for that to finish, then try again.

**Creative Studio is still loading.** While its code is downloading, the loading screen offers
**Cancel opening Creative Studio** and answers **Escape**, so a slow or failed download never
strands you away from your document.

**No Install action appears in a hosted build.** Expected. Hosted builds remove the manifest and
service worker because they require a live admission lease.

**The device-storage meter is missing.** The browser does not expose
`navigator.storage.estimate()`. The meter hides rather than reporting a misleading zero.

**Library data disappeared after a gap.** Browser-managed storage can be evicted or cleared outside
the app; private-browsing profiles do not persist at all. This is listed as not promised in
`docs/CAPABILITY_MATRIX.md`. Export a `.gimpshop` project or a `.gimpshoproj` archive for anything
you need to keep.

**A snapshot cannot be saved editable.** When an editable capture exceeds the budget but a rendered
capture fits, the app asks — **Save Flattened Version?** — with the body: "This saves the photo as one layer. Its layers, masks, and effects won’t stay separately editable in
this version." It never does this silently.

---

## Quick reference

| Task | Where |
| --- | --- |
| Show/hide the performance overlay | **View ▸ Performance HUD** (Pro menu; Search Commands in Essentials; no shortcut) |
| Find it from the palette | `Cmd/Ctrl+K` → **Benchmark** chip, or type `fps`, `frame timing`, `profiler` |
| Measure true composite throughput | HUD ▸ **Run benchmark (60×)** |
| Copy a benchmark for a report | The copy icon beside the result |
| See history memory use | **History** panel ▸ **Memory** meter |
| See document memory use | Pro status bar ▸ `Mem` (wide windows only) |
| See origin storage use | Project detail ▸ **Project Info** ▸ **GIMPshop storage** |
| Check crash-recovery health | Status bar badge beside the save state |
| Install as an app | Your browser's own Install action (default build only) |
| Update to a new build | The **Reload** button in the update notice (**✕** dismisses it for this session) |
| Export a diagnostic log | Notification bell ▸ **Copy diagnostics** |
| Opt one project into cloud backup | Project detail ▸ **Cloud backup** ▸ **Back up this project to your account** (hosted, signed in) |
| Erase session data from this browser | Hosted sign-out ▸ **Erase local workspace and sign out** |

### Related chapters and references

- `docs/manual/history-and-undo.md` — the undo timeline, thumbnail scrubbing, and bookmarks.
- `docs/manual/project-hub.md` — projects, versions, portable archives, and Cloud backup workflow.
- `docs/manual/saving-and-export.md` — the `.gimpshop` format and export paths.
- `docs/CAPABILITY_MATRIX.md` — the authoritative shipped / gated / unsupported boundary.
- `docs/adr/0016-incremental-compositing.md` — the dirty-region replay design.
- `docs/adr/0002-hosted-project-backup.md` — the Cloud backup storage model and guardrails.
- `docs/adr/0101-ask-only-ai-surface.md` — retirement of the reviewed-run workspace.
