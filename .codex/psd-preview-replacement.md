# Replace Contents scene and resource transaction

Read `AGENTS.md`, `PLAN.md`, and `docs/agents/spec-authoring.md`. This lane owns the ordinary Replace Contents path in `src/ui/canvas/hooks/useDocumentIO.ts`, a narrow satellite and focused tests, this indexed specification and the relevant changelog entry. Base is `9e1374639ae5e0dcbc1cd9379cb7c8ef9c491d37`. Other worktrees retain PSD import, smart-object metadata, native text and integration ownership.

## Trigger and objective

Source inspection finds `replaceLayers(currentDocument, [afterLayer], ...)` in Replace Contents; `replaceLayers` replaces the whole layer array. Reproduce the resulting loss of non-target layers before changing production code. Repair the existing user action so it updates only the selected raster source and preserves the complete scene, hierarchy, clipping, protected layer resources and useful editability. This is ordinary preview replacement, not smart-object content editing.

## Boundaries

1. Preserve layer identity, position, display geometry, effects, styles, blend, opacity, stack, parentage, clipping and selections. Update only intended source metadata and pixel/mask resources. Preserve original file inputs.
2. Check owner/document/history/epoch/bridge/resource continuity after async probe, provenance and decode, and around resource transactions. Stop on stale ownership. No unchecked fallback and no automatic retry.
3. Reuse existing checked native-resource snapshot and history mechanisms. A failed preparation or checked install leaves the previous document and resources intact; if ownership is lost after entry, do not overwrite a replacement owner and report uncertainty honestly. Undo/Redo must restore exact prior and replacement resources and document structure, with retirement cleanup and appropriate memory admission.
4. Preserve or truthfully refuse unsupported masks/source dimensions; do not silently discard masking or resample without proven quality. Do not alter PSD admission/export, model/provider authority, external files, or other worktrees.
5. No new dependencies. No heavy types, builds, browser or GPU until the coordinator grants the slot. Private source and license material stays private.

## Verification

First run a focused baseline against a multi-layer scene with target, siblings and group/clipping context; retain the failure and exact base in the private PSD qualification workspace. Then exercise correct target replacement, all other layer identities/relationships and resource bytes, one history edge and exact Undo/Redo, mask handling, stale asynchronous owner, resource failure, disposal/replay and unchanged inputs. Use independent source review and a real native browser/GPU scene including a source-dimension change before any integration claim. Run focused units, app/scripts typechecks, changed-file lint and project-required checks when authorized. The coordinator owns the combined shared-store corpus, landing gates and final visual acceptance.

## Baseline and current evidence

The mounted ordinary action was tested on the base with four ordered raster layers, including a transformed target and a clipped dependent. The focused regression failed: the document retained only the target layer. The repaired action preserves the full scene. The initial failure and all subsequent attempts are retained in the private `psd-preview-replacement-01` qualification directory.

The candidate preserves the full layer array and lets the history publisher advance the revision once. Exact PNG pixels use the existing checked pixel installer; other browser-decoded formats use the existing ImageBitmap upload into an isolated stage, with residency and native capture checks. Mask resampling uses a second temporary resource and the existing resampling kernel; the temporary source and mask can have different dimensions during capture, while the final paired snapshot must pass the checked restore's matching-dimensions validation. The retained native snapshots are charged against history and the preparation and replay allocations are admitted before resource entry. Focused fake-backed tests cover scene and source history, failure and retry, stale owner, cleanup and staged mask resizing; the native evidence below covers actual GPU behavior and inspected appearance.

Independent review found that replay compensation could recapture a changed resource owner and that replay admission omitted repeated native readbacks. The owner-drift regression reproduced an extra restore against the first candidate; replay now binds compensation to the exact owner of its original attempt. Its reservation includes restore, model/cursor verification and compensation working allocations. The final candidate received independent source-review approval, passed 14 focused and 49 existing IO/mask tests, both application and script typechecks, changed-file lint and documentation checks.

## Native qualification and limits

The private qualification root is `/Users/josenunez/Projects/Photo Editor Research/psd-track-20261107/qualification/psd-preview-replacement-01/`. All 6,335 frozen source files were copied byte-for-byte into this isolated integration worktree before this documentation update. The original candidate and trial packets remain unchanged.

Browser-01 completed same-size 64 × 48 PNG, resized 96 × 72 PNG and resized 80 × 60 JPEG replacements. Ordered scene identities, unrelated resources, target geometry and selection survived each operation with one history edge. All six Undo/Redo comparisons were exact. PNG source bytes were exact; the independent JPEG decoder comparison differed by at most one channel level in 480 channels. Independent review accepted the completed synthetic appearances and mask boundaries. This stripe fixture does not establish natural-photo JPEG sharpness or rich unrelated-layer visual coverage.

Browser-01 and browser-02 remain failed runs: their file-opening tests did not complete native reopen. Browser-03 used the ordinary Project Hub Open File control after readiness, with the existing file-input fallback explicitly selected. Its reviewed seal is `37d48dc3ae6f9ceb78ebbbb184a9b0eeeadc6280b66cdfaeece3b5990518db93`. The continuation passed cold reopen of the pinned archive with fresh document identity and exact scene, selection and composite pixels; a second replacement and exact Undo/Redo; and ordinary replacement of the real bag PSD's existing preview raster, preserving the other visible layers and exact Undo/Redo. Source and protected-input hashes were unchanged and owned runtime cleanup passed. Independent full-frame and native-region review accepted the completed continuation, including paper texture over the replacement artwork and unchanged hand, handles and surrounding scene.

This qualifies the tested ordinary raster/preview replacement transaction and native continuation. It does not qualify editing an embedded child document, preserving original embedded PSD bytes, the operating-system File System Access picker, every format or mask, or broader Photoshop fidelity. Integration and release gates for other work remain separate.

## Current integration status

This integration includes the ordinary preview replacement transaction described above. The earlier native-editing candidate did not include embedded-original retention or native-v7 archives. A subsequent candidate adds those capabilities; its combined qualification remains pending. The combined candidate passed its focused and supplemental browser checks. In the real bag trial, the first replacement, neutral adjustment and fresh native reopen preserved the scene, selection and composite. The initial run stopped during the second revision with the Inspector open and remains failed. A separate continuation from the edited archive completed a second replacement and exact Undo/Redo, preserving the scene, selection and composite. Independent visual review accepted both prescribed raster replacements and the restored prior artwork, including the surrounding hand, handles, lighting and texture. This does not establish client-design quality, embedded-child editing or independent Photoshop fidelity. The release gate remains required.


## Original-source retention integration

PSDv1 RGB8 embedded sources may be retained after bounded structural proof and
linked-ID matching. Native version 7 archives validate retained asset paths, size
and digest; retained bytes are inert provenance. Replacing a preview does not
edit its embedded child. Missing, ambiguous, external or over-budget originals
remain subject to explicit retention-loss reporting. The combined candidate retained originals through two revision and native archive
cycles on the bag, pouch and wedding designs. Independent archive and mechanics
checks passed; the wedding fixture under its existing gray overlay is not a useful
client revision. Prescribed pouch reflection visual review passed; the flat-color
reflections remove mirrored print and are not finished client artwork. The first wedding harness
run failed on fresh style IDs; the later run normalized only those IDs with negative
controls. These results do not establish embedded-child editing, model-directed
editing or independent Photoshop fidelity. Older builds may not open native version
7 archives, and the release gate remains required.
