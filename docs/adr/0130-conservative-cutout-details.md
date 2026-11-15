# 0130 — Conservative Enclosed Background and Attached Subject Details

## Status

Accepted, decided by the planning session under the owner's delegation. Extends
[0129](0129-working-cutout-cache-and-edge-upsampling.md).

## Decision

Both the plain-background fallback and admitted model cutouts may recognize enclosed
background matching an opaque, low-variance image border. Candidate islands must match
its channel means and variance within a tight tolerance and have a sharp enclosing
contour. Tiny pinholes, rectangular white label-like patches, gradual highlights and
mismatched colour or texture remain protected. Colour alone is insufficient evidence.

Model cutouts also recover small colour-coherent components that directly touch the
original confident subject and have a high-contrast exposed contour. Recovery is bounded
in area; detached objects, low-contrast patches and broad background regions stay out.
The original mask determines contact, so recovery cannot chain through newly added parts.

An explicit working-resolution detail seed is retained for full-size Keep regardless of
cutout method. Portraits without a recovered detail retain the compact portrait seed in
0129. This prevents resampling a recovered small attachment or hole away on a 256-pixel
grid. The existing preview, Keep, History, Undo and source-admission contracts remain.

Cutout compactness measures the outside contour when the total perimeter would reject
an enclosed hole. Eight-connected exterior traversal preserves rejection of diagonal
scatter; coverage and dominant-component requirements do not change.

Subject/background preparation and its host follow their existing dynamic import into
the optional marketplace cutout chunk. Tone-only Ask sessions do not download this
preparation code. This pays for the detail work within the existing bundle budgets.

If detail recovery fails the existing coverage or connectivity checks, preserve the
admitted original cutout rather than refusing a previously usable photograph.

## Limits

This is conservative image evidence, not semantic recognition. A uniformly white printed
patch or clipped reflection can be indistinguishable from a hole. Rectangular openings,
soft or shadowed holes that differ from the border, textured attachments and parts absent
from the working copy can remain unresolved. The editor must preserve these ambiguous
pixels instead of widening colour tolerance until white products disappear.
