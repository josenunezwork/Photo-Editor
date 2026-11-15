# 0114 — Apply a Kept Ask Look to Open Photos

## Status

Accepted, decided by the planning session under the owner's delegation.

## Decision

After a successful on-device whole-photo Keep, Ask retains detached operation values and a bounded local sample
of the kept photo's tone. Apply to Other Photos offers previews of those values on the other open photos, with
all targets initially selected. Add Photos opens files as ordinary documents. Nothing is saved or exported by Apply.

Same Settings retains the operation values, including the kept photo's document-unit scale. Match This Photo
measures each target after the retained creative effects, then appends the existing catalogue policy's residual
exposure and white-balance correction toward the kept photo. Its conservative correction caps and highlight ceiling still apply;
a quiet neutral top-edge strip supplies a shared background target when both photos provide evidence; otherwise
the whole-photo statistics supply the target. Matching is an approach to a shared target, not a guarantee for arbitrary lighting or backgrounds.

Previews use the starter-thumbnail renderer, with a fresh bounded sampler disposed after each photo. Apply runs
sequentially against the exact document object reviewed in each thumbnail. Changed or unavailable photos are skipped.
Stop prevents the next publication, including after an awaited tab switch. Each successful publication is one
non-destructive History command named after the look; ordinary Undo restores its exact predecessor.

Save as Recipe uses the existing checked local look-preset registry and ordinary apply-look-preset recipe step.
The command-line browser bridge can run that recipe by ID on the same device. The existing recipe step applies
the saved look to the active layer; on a single-layer photo this matches the sheet, whereas a layered document
needs a whole-document target prepared separately. The sheet states that active-layer recipe scope. This is not an independent portable
bundle: the recipe depends on its saved local preset. No new persisted or wire format is introduced.

## Limits

Regional and protected looks do not transfer masks between documents. No provider is contacted. Existing open-tab
and memory-admission limits remain enforced. Twenty-four simultaneous 12 MP documents exceed the existing 1 GiB
residency budget even before effect caches; supporting that set requires lossless document/resource paging rather
than raising or bypassing admission limits. The set controller is sequential, but does not implement such paging.
