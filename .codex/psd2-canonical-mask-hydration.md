# PSD2 canonical persisted-mask hydration

Read AGENTS.md, CLAUDE.md, GIMP_ALGORITHMS.md and the current plan before editing.
Root owns this specification, its index, integration and qualification records.
One builder owns the explicit mask upload method and the five persisted-pixel
hydration sites described below. The worktree starts from published e94c150c2.

## Observed failure and boundary

The previously unseen GraphicBurger pouch PSD has an asymmetric Reflection mask.
The ordinary UI imports it, saves a native project, closes the document and opens
the saved file. The result changes536901composite pixels, with maximum channel
error110 and1091changed alpha pixels. The mask hashes reverse vertically while
all8raster resources remain exact. This repeats identically on e94c150c2 and on
the separate Levels candidate7294505de. Evidence is private under
psd-track-20261107/trials/levels-import-01 and trials/pouch-roundtrip-01.

Independent PSD extraction establishes canonical source coverage224a942b…9b5e.
The current initial raw GPU mask has that hash, but its displayed readback is the
vertical reversal a65ebaf2…abf6. The native archive faithfully writes the displayed
readback. Reopening reverses it again. Detailed lineage and every consumer are
recorded in private analysis/pouch-mask-01/REPORT.md and MEASUREMENTS.json.

ResourceManager.uploadMaskData accepts native lower-left rows. Several agent and
Creative producers explicitly prepare this order and bind their proof rules to
it. Canonical PNG and PSD coverage use upper-left rows. The corrective boundary
is explicit canonical hydration into native storage. Keep displayed readback and
raw GPU snapshot restoration in their respective established representations.

## Bounded implementation

Add ResourceManager.uploadMaskDataTopDown or an equivalently explicit canonical
upper-left upload method. Reuse the allocation/upload implementation with an
explicit row order. Convert while filling its single RGBA8 staging buffer.
Preserve caller Float32Array bytes and avoid a second full-sized float allocation.
Validate owner dimensions and exact coverage length before resource mutation.
The existing uploadMaskData and LayerResourceBridge.uploadMask consume native
rows. Agent-region conversions and checked proof contracts continue through them.

Route only canonical persisted pixels through the new method at these sites.

- useDocumentIO.ts PSD import, native project open and Library snapshot restore.
- CanvasView.tsx direct crash-recovery mask restoration.
- creativePartner/series/seriesNativeHost.ts persisted PixelBuffer installation.

Use current resource validation, allocation accounting and cleanup. Register new
owners before an allocation can fail and retain the existing document-replacement
transaction. Shader math, mask readback, serialization, source parser coverage,
live bridge binding and raw history/resource restoration are outside this slice.
No dependency, native format version or external authority change is required.

## Prospective regression gates

A3×2asymmetric mask with zero, full and intermediate coverage must render and read
back in its supplied upper-left positions through the new method. The legacy
method must retain its native row order. Check input preservation, exact length,
owner dimensions, generation and allocation failures. Exercise raster, group and
adjustment owners in real WebGL, RGBA8 and available RGBA16F color resources.
Existing full-mask and single-pixel readback parity remains required.

Focused path tests must prove each of the five persisted hydration sites receives
canonical data through the new API. Preserve the existing bridge binding and run
General Image, Creative region and reviewed-mask proof regressions. Use asymmetric
data so a vertical reversal cannot hide behind a uniform mask. Test mask toggle
Undo/Redo and native raw resource/history restoration.

The ordinary UI trial has two distinct prospective targets.

1. Fresh pouch PSD import must expose source mask224a942b…9b5e. Its full image is
   predicted to equal the previous05-reopened.png, which happened to restore the
   source orientation on that reopen. Treat this prediction as a gate to execute.
2. The retained old03-native.gimpshop must open to its original02-imported.png.
   That file stores the displayed mask at save and must preserve that saved design.

For each target, perform two successive Save As, actual Close Document and Open
cycles. Full PNG, mask readback, raster resources and normalized layer structure
must be exact through both cycles. The source original and prior artifacts remain
private and immutable. Re-test additional asymmetric synthetic owners and a second
licensed masked PSD, recording any unavailable independent case honestly.

Library, recovery and series restoration need focused entry-path evidence. Root
owns the browser slot and decides the additional ordinary Library/recovery smoke.
Run focused unit suites, both type gates and changed-file lint. Independent source
review precedes browser qualification. Root performs builds, native working-set
source closure and integration after evidence supports the change.

## Legacy data and rollback

Existing archives and persisted snapshots contain ordinary upper-left mask pixels
representing the displayed coverage at save. Interpret those bytes canonically.
Use the existing format and source identity, with no orientation guess from file
age, layer name, filename or mask shape. Old files opened through this correction
should match their saved appearance. Raw history snapshots remain native storage.
Rollback reverts the explicit hydration method and its five call-site changes.
There is no archive rewrite, backfill or database migration.

## Source qualification checkpoint

The explicit uploader and five hydration routes passed independent source review.
Root ran109focused tests across12files and158agent/Creative region regressions
across12files. Both type gates and changed-file lint passed. The reviewer separately
ran31tests and found no actionable source regression. Real WebGL, ordinary UI
pouch and legacy archive cycles, Library/recovery, and the new Branding Vol4
masked-pixel holdout remain open. This checkpoint authorizes private runtime testing.

The shared dimension-changing replacement path temporarily retains both the old
and staged mask. Allocation/upload failure preserves the previous resource and
generation. Valid legacy upload row order and raw resource snapshots are preserved.

## Runtime qualification

The six-case mask-hydration trial passed on 3cbec3843. Fresh pouch import, the
retained legacy archive and four asymmetric synthetic mask cases completed twelve
actual save, close and reopen cycles. Full exported PNGs, mask coverage, raster
resources and normalized layer structure returned exactly. Ordinary mask toggling
and Undo/Redo preserved the same state. Library and dirty-recovery entry checks
also retained exact masks and full images. Independent archive inspection checked
all fourteen saved mask members. Earlier reversed-mask outputs remain retained.

The subsequent sampler trial on 425c861dd added the real Branding and Water Bottle
PSDs alongside the pouch. Their six native cycles retained all 162 saved raster
member instances and eight supported mask instances exactly. The bottle's Reflection
group mask remains unsupported. The pouch's printed tones and reflections still
differ from its creator-saved reference. This qualification covers canonical
hydration and native persistence, with appearance fidelity recorded separately.

Private evidence is under psd-track-20261107/trials/mask-hydration-01 and
trials/sampler-render-01, including full-size images, independent byte audits,
source preservation and ordinary UI lifecycle receipts.
