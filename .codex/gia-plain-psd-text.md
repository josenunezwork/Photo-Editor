# Editable plain point text in PSD interchange

Read `AGENTS.md` and `PLAN.md` first. This bounded slice owns
`src/lib/project/photoshopTextExport.ts`, the text import/export seam in
`photoshop.ts`, and the three manual capability descriptions. The root owns
CHANGELOG/PLAN integration. No agent authority, filesystem surface or history
contract changes.

## Observed gap and scope

The licensed mountain poster fixture produced three separate PSD raster layers,
but neither title nor subtitle reopened with editable text. The real artifact
was authored through the native text renderer, WebGL compositor and existing PSD
codec. The prior report recorded its baseline receipt at
`/private/tmp/gia-astra-parallel-20261102/psd/baseline-receipt.json`; that temporary
file was lost after reboot and is not currently available for a fresh audit.

Export editable metadata only for a bounded single-line, single-style point-text
subset using supported standard font faces. Keep each layer's raster source.
Reject unsupported typography, boxed text, transforms and effects to the existing
explicit raster-only fallback. State that external font substitution/redraw may
change layout. Measure the Canvas top-to-alphabetic baseline offset for PSD's point-text
transform, write finite ordered ink bounds, and recover the native top anchor
from supported point transforms on import. Nonzero tracking remains unsupported.

The helper is a satellite of the already lazy Photoshop codec. It adds no eager
import, new command or native execution authority. No bundle size claim is made.

## Acceptance and evidence boundaries

Create the actual requested poster PSD, decode the saved bytes, revise only the
reopened subtitle wording and vertical position, then write and decode a second
PSD. Inspect both previews and compare protected-layer metadata and pixel hashes.
This is offline artifact authoring, not autonomous editor execution or native
undo/history evidence. No third-party Photoshop application compatibility claim.

The owner explicitly prohibited automated code checks in this cycle: no tests,
typecheck, lint, builds or browser suites were run. The real artifact experiment
and independent read-only artifact review are separate evidence.

## Recorded artifact outcome

The pre-reboot report records a final production-aliased codec run that wrote a
1536 × 864 poster with the untouched photo and two separately editable text layers. Decoding the saved PSD
restores “ALPINE WEEKEND” and “A quieter kind of escape”. Only the reopened
subtitle is revised to “Find your higher ground” and moved from y=208 to y=242.
The second saved PSD decodes with that text; photo and title pixel hashes and title
metadata are unchanged. Both exported previews were visually inspected.

The first editable draft omitted two TySh bounds fields; independent artifact
inspection found non-finite right/bottom values. That draft was stored separately
and superseded by finite measured bounds plus point-anchor import. Its temporary
artifact is also now missing. The helper's source import graph stays within the existing dynamically reached Photoshop
codec, including the dynamically reached bulk-ingest route; emitted bundle sizes
are unmeasured because builds were prohibited.

The artifact harness, receipts and both PSDs were stored under
`/private/tmp/gia-astra-parallel-20261102/psd/` and were lost after reboot. The
committed account preserves the reported outcome, not accessible raw artifact
proof. The fresh experiment below supplies separate persistent artifacts; it
does not restore those lost bytes. No automated code check passed or ran. No
Photoshop desktop reopen, autonomous agent execution, native history, mask preservation,
rich typography or broader font qualification is claimed.

## Fresh persistent artifact review

At source `2c1d89c9afae4532a15949623f372314ae013248`, a fresh native-renderer,
WebGL and codec run saved the poster PSD, reopened the saved bytes, changed only
the subtitle wording and top position from y=208 to y=242, then saved and reopened
the revised PSD. The [producer receipt](</Users/josenunez/Projects/Photo Editor Research/20261102-recovery/psd/editable-receipt.json>)
and both PSDs/previews are persistent under `/Users/josenunez/Projects/Photo Editor Research/20261102-recovery/psd/`.
The recovered photograph differs from the historical input; preservation compares
the fresh input and outputs only.

The [independent actual-file review](</Users/josenunez/Projects/Photo Editor Research/20261102-recovery/psd-review/FRESH-ARTIFACT-REVIEW.md>)
found no blocker for this single-line Arial poster. Separate decoding confirmed
finite point-text bounds, unchanged photograph/title pixels and title metadata,
and the intended subtitle revision; both previews were visually inspected. Review
SHA-256 is `ab2ba0dafbf315f2b09373b6befd6d7d3fde53e07c92863482c621bc9775cf67`.
This supports the observed artifact path only. No autonomous editor execution,
Undo/Keep/history, Photoshop desktop, other fonts, rich-text fallback execution
or broad typography qualification is established. No automated code checks ran.
