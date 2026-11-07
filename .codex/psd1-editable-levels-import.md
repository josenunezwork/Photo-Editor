# PSD1 editable Levels import

Read AGENTS.md, CLAUDE.md, PLAN.md and the existing PSD interchange specs. Root
owns this spec, its index, public qualification notes and integration. The private
source corpus and licenses stay in the external testing workspace.

## Observed baseline

Source e94c150c2 is preserved in the psd-baseline-20261107 worktree. The ordinary
UI baseline opened the GraphicBurger hoodie, PhotoshopSupply retro composition
and GraphicBurger bag, saved native projects, actually closed their documents
and reopened those exact files. All three full PNGs, 26 raster resources and
33 native layer structures survived that round trip after normal identifier
remapping. The untouched CMYK corporate flyer received an explicit refusal with
its prior control document and pixels preserved. Its replacement epoch advanced.

The hoodie lost two adjustments and became nearly white against its saved
charcoal reference. The retro composition lost important lettering and outlined
shape treatments. Independent image review confirms material appearance losses.
Krita and psd-tools recompositions also disagree with the saved appearances.
Their outputs remain limited comparison evidence. The private baseline is
psd-track-20261107/trials/import-baseline-01, with sealed artifacts and amendments.

The hoodie has an omitted RGB-composite Levels adjustment with input0/214,
gamma1.23 and output0/255, identity individual color channels, clipping enabled
and an implicit full-white zero-bound mask. The existing native Levels node
already supports this perceptual operation. Source Fill opacity is discarded
without a dedicated warning on its Shadow and Color Dodge layers.

## Bounded implementation

Worktree terra-psd-levels-import-20261107 branches from e94c150c2. One builder
owns new src/lib/project/photoshopAdjustmentImport.ts and its tests, narrow
photoshop.ts/photoshop.test.ts changes, and a small copy module if required.
Use existing createAdjustmentLayer/defaultLevelsMap/node creation and existing
warning plumbing. Keep helper logic beside the lazy Photoshop codec.

Admit only RGB8 composite Levels with normal blending, finite ordinary opacity,
identity individual R/G/B controls, valid supported input/output/gamma ranges,
full Fill, and no advanced blending/effects/other special-layer combination.
Accept absent masks or a demonstrably implicit full-white mask with zero bounds,
without unsupported density/feather/vector/real-mask behavior. Refuse doubtful
variants into the current explicit fallback with a meaningful reason.

Represent admitted Levels as one editable native adjustment with perceptual
space, normalized composite values and identity R/G/B/alpha maps. Explicitly
ignore the current document selection. Preserve source order, parent, name,
visibility, lock metadata, opacity and exact same-parent clipping scope. Use the
existing normalization path for invalid/dangling clipping relationships.

Supported adjustments receive no fake raster or transparent pixel asset. Apply
the semantic import before the current special-layer preview omission. Preserve
all existing source-memory bounds, raster assets and other warning paths.

Report every discarded non-default Fill setting for retained layers and groups
through existing warning records, with layer identity and source setting. The
current model requires a separate future Fill-compatibility study. Do not fold
Fill into layer opacity, switch blend families globally or change shaders to fit
this file. New user-facing copy follows the existing copy conventions and tests
use its constants/functions or stable warning codes.

The imported Levels layer is an incremental editable capability. Overall hoodie
appearance remains subject to the separate Photo Filter, Fill and mask losses.
The existing photo-filter shader normalizes neutral tint and cannot implement
the omitted dark Photo Filter by a direct parameter mapping. Its semantics need
a controlled oracle before implementation. Keep unsupported Photo Filter and
smart-object contents, masks, text, precision and profile limitations explicit.

## Prospective acceptance

Synthetic actual PSD imports must exercise supported Levels without a preview,
exact normalized values/domain/selection behavior, clipping and parent ordering,
visibility and opacity, identity channel defaults and zero-bound white masks.
Test nonidentity channels, non-normal blending, pixel/vector/real masks, density
and feather, malformed or out-of-range parameters, effects, non-default Fill and
unsupported modes/depth. Existing PSD/text/style regressions remain required.

A real browser trial must render small RGB ramps against the existing Levels
formula with endpoint/gamma/clipping/alpha checks and an unrelated active
selection. Test a clipped Levels layer with a protected sibling/background.
The hoodie should retain its six imported raster resources plus group and gain
one editable Levels layer. Its remaining omission and Fill records must be
inspectable in the parse result. Original source and protected raster hashes
remain exact. Preserve honest appearance failure if it persists.

Demonstrate actual native Levels parameter editing, Undo and Redo, Save As,
close and reopen. Check parameters/resources and full PNGs independently. Re-test
the bag and retro, then import additional wedding and pouch PSDs that were absent
from the initial editor trial. Keep source-specific observations separate from
the synthetic analytic Levels gate. CMYK refusal and control preservation remain
a separate regression. Supported PSD export/reopen receives its own trial and
report because native Levels export is outside this first import slice.

Run focused Photoshop and related normalization tests, both ordinary type gates
and changed-source lint. Root performs browser, build/bundle, native-source
closure and independent review after the implementation freezes. Integrate only
qualified behavior. No provider spending, upload, generic execution authority,
new packages, engine math, model/codec-version or unrelated folder changes.

## Evidence and report

All downloaded assets, licenses, source copies, full images and detailed model
trials remain private under Photo Editor Research/psd-track-20261107. Commit only
generic implementation and synthetic regression data. Report exact files,
commands/results, supported subset, rejected variants, useful editability and
remaining visual/reference/model-directed limitations.


## Source review freeze

The bounded importer now creates a native perceptual Levels adjustment before
the preview fallback and emits layer-specific discarded Fill warnings. Independent
review found that assigning group scope to every nested adjustment forced Pass
Through groups into isolation. The correction gives non-clipped adjustments
backdrop scope and relies on existing parent group blend behavior for isolation.
Clipped adjustments retain clipping-base scope. Encoded Pass Through and Normal
group regressions cover this distinction alongside the clipped fixture.

Root and independent reviewer both observed61passing focused cases and3failures.
The same3failures reproduce on untouched e94 baseline and concern two existing
text expectations and the Text export capability expectation. Both type gates,
changed-file lint and diff checks pass. Independent review gives scoped approval
for browser qualification. Evidence is private at
psd-track-20261107/qualification/levels-source-final. Actual pixel rendering,
editing, native round trips and unseen PSDs remain the next prospective gates.

## Existing Photoshop test alignment

Independent source/history review confirmed three pre-existing test expectations
contradicted the deliberate conservative text-import fallback and partial text
export contract. The test-only patch requires exact retained raster preview bytes,
absent editable text, layer-bound loss warnings and the supported Gray text control.
Root passed53Photoshop/Levels tests and11clipping tests. Independent review passed
all64and changed-test lint. Earlier three failures remain in their original receipts.
The first root command included an unmatched old clipping-test path; its receipt
correctly contains53tests. The separately retained correct path run adds11tests.

Production sources remain at the reviewed7294505de behavior. The original13-case
browser trial remains held. Corrected standard Levels fixtures and independent
renderer controls are separately retained. Krita positive controls show unadjusted
pixels even with valid Levels metadata, so they cannot adjudicate Photoshop Levels
fidelity. Fresh native tests of the valid fixtures remain required.

## Prospective clipping admission restriction

The first releasable increment admits non-clipped composite Levels only. The native
clipping equation is fixed by the project contract, while PSD partial-alpha clipping
appearance remains unqualified. The independent application failed its positive
Levels controls even after fixture metadata was corrected. Preserve the original
failed clipped-alpha criterion and every earlier candidate output.

Independent source parsing finds20960fractional-alpha pixels in the actual hoodie
clipping base,1527by1752pixels. Its source alpha digest is
329cbee029f8e6a03dd9cc7863253370af942aa08e14011697152bd781189c33.
The source base is Hoodie beneath clippedPhotoFilter and clippedLevels.

The admission helper must explicitly refuse source.clipping=true, retaining the
layer-bound Levels loss warning and existing exact raster-preview or omission
fallback. Accepted adjustments use backdrop scope and no clipping flag. Keep
Fill-loss warnings independent. Add encoded clipped-with-preview and no-preview
negative regressions alongside non-clipped parameter/visibility/opacity/group cases.
No alpha scan, binary-clipping expansion or compositor math change enters this slice.

Before fresh UI results, the corrected seven-fixture matrix is redefined as six
non-clipped positives plus the clipped explicit-refusal negative. Run parameter
editing and Undo/Redo on an eligible gamma fixture. Re-test the actual hoodie as a
negative and a separate real eligible source when available. Original metrics and
failed gates remain retained. The fixture PNG manifest hashes decoded RGBA bytes,
not encoded PNG file bytes; the independent audit verified all seven originals.

The narrowed candidate passed 67 focused tests, both type gates and changed-file
lint. Independent review also passed 67 tests and compared encoded clipped stacks
with and without previews against e94. Retained structure, clipping flags and
raster hashes matched the baseline. The additional warning identifies the refused
Levels layer. Source review approves a private browser trial. Pixel, native editing
and save/reopen qualification remain pending.

## Composite-only fallback correction

Independent Sol Codex CLI review of combined source f42488acb found a retained
Levels adjustment below the document-wide flattened composite when every source
raster is unavailable. Its controls have no useful effect, while moving it above
the already-adjusted composite would apply the effect twice. The original review
remains recorded under psd-track-20261107/qualification/integration-cli-review-01.

In the existing no-raster composite fallback only, omit the admitted adjustment
layers and report each omission with its layer identity. Preserve the exact
merged pixels, existing unsupported-layer/group fallback behavior and ordinary
editable Levels import when real raster layers exist. Keep active-layer and
clipping metadata valid. No new approximation or raster synthesis is introduced.

The builder additionally owns src/lib/project/photoshop.ts and its existing test
file for this bounded correction. Demonstrate the new composite-only Levels
regression against the original source before fixing it. Cover grouped and
hidden adjustments as appropriate, an ordinary raster-backed positive control,
and explicit warning contents. Run codec/notification regressions, type gates
and changed-source lint, followed by independent review. A fresh real UI
composite-only negative fixture must expose the warning and retain the merged
image through native save, close and reopen. The other nine declared Levels
cases and their original acceptance thresholds remain required.

## Qualified bounded import and native editing

Final importer 6911b8b5a passes the corrected ten-case ordinary browser trial.
Six non-clipped synthetic positives match the existing analytical Levels reference
within one RGB code value with exact alpha. The Gamma control changes 1.23 to 1.50
through the ordinary Inspector, and Undo/Redo restores exact resources and full
images. The actual retro PSD retains one editable Levels layer among 22 imported
layers. Clipped synthetic Levels, the hoodie and the new composite-only fixture
exercise three explicit negative outcomes. All ten native save-close-open cycles
preserve normalized structure, resources and complete exported images exactly.

The hoodie retains seven baseline layers and exposes all ten warnings through the
ordinary notification disclosure. The composite-only fixture retains its exact
merged pixels as one raster layer, with separate layer-bound adjustment omission
and flattened-composite warnings. Independent source review covers grouped and
hidden adjustments, duplicate layer names and selected IDs of removed layers.
Surviving-ID lookup and guaranteed-unique omission reporting perform linear work.

The runner completed its ten case checks, then failed final bookkeeping because
two duplicate support paths were relative to the old working directory. Its
nonzero exit and original artifacts remain preserved. Separate verifier and root
audits checked the pinned source, dependencies, inputs, scripts and support files
afterward without mismatches. The original invalid-layout trial also remains held.

Independent visual inspection still finds major hoodie appearance loss and partial
retro fidelity, including flat gray display lettering and filled triangle shapes.
The creator-saved composite is retained as a reference. Photoshop-equivalent
rendering, clipped Levels, broader smart-object editing and model-directed task
success require separate qualification. Evidence is private under
psd-track-20261107/trials/levels-standard-ui-02 and qualification/integration-02.
