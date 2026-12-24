# ADR 2075 — ADR draft (mb-er-second-outline): a second outline is a draft, never a release

- Status: accepted (decided by the lane under the owner's delegation of product decisions)
- Date: 2026-12-23

## Context

On photos from shops the engine was not tuned on, the outline often fails and the person gets no usable picture.
BiRefNet V2 lite, a 72 MB model that runs on the device, outlines many of them well. It also cuts into the
product on some photos the engine already gets right, and Method's checks do not notice: they measure the
outline's edge, size and pieces, not whether the whole product is there.

## Decision

- Another model is asked only after the outlines of both Prepare and Method failed, for a photo without a Method picture
  and without any other reason for Method to hold it.
- Its picture goes through the same Method pass and checks as an outline a person supplies.
- A picture that passes is the draft of a held photo. It keeps the reasons it was held for and says that nothing has
  checked it: it can miss part of the product, or show a person instead. The Method pass that makes it holds every
  photo itself, so its folder releases nothing either when read alone. No code path releases it. A person's accept does, as for
  any other draft.
- A draft a person has accepted is not replaced, also not when it is a second outline and the model has since changed or gone.
- The object model Method already has (IS-Net) does not get such a second try. On the same photos it gave two wrong
  pictures in eight, and it would change drafts for people who set nothing up.
- The model is set up by hand with two settings, checked by size and SHA-256, and never shipped or
  downloaded by this project. The browser does not get it: it needs about 5 GB of memory there.
- A model that is set up but cannot run never fails a run.

## Consequences

A check that can compare such a picture with its photo may later release some of them. Until then the only
change is what a person sees on the review sheet.

Releases still open when this lands are made again once, because the settings code is part of what a release
records as its version.
