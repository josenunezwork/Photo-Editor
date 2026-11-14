# 0108 — Bounded Local Catalogue Tone

## Status

Accepted by the planning session under the owner's delegation.

## Decision

An explicit local colour policy may ask the closed automation surface to measure
an image and apply bounded native tone effects. The policy names allowed
corrections, numerical caps, a white-balance and exposure target, and whether to
hold an uncertain image. The analysis and conservative correction rules are shared
with on-device Ask (ADR 0103). For explicit automation reports this amends
ADR 0103 to permit retaining numerical statistics; Ask's private sample cache
and provider boundaries are unchanged. A catalogue proposal uses robust set statistics and
flags outliers; a statistical fit never approves an image for release.

The browser command applies ordinary non-destructive effects in one History
command with Undo. Its caller's explicit invocation is the action that requests
the document change. Invalid policies and held results publish nothing. Ask drafts
retain their existing Keep boundary.

The `catalogue:tone` shell command may read only the declared local input folder
and policy file and write a fresh output folder. It processes images serially,
reports each failure and continues, retains original hashes and chosen effect
values, and produces separate PNG candidates and editable native projects. It
uses the editor's WebGL compositor in headless Chromium because the existing
offline resize/composite kernels do not implement these shaders. It does not
require a running interactive application.

## Boundaries

No provider transport, credential, model download, paid fallback, publication or
customer approval is added. All image processing stays on the device. A browser
runner accepts only its own loopback module origin. Original files are never
rewritten. Output folders must be fresh; an existing result is never overwritten.
Reports contain local numeric estimates and source/output hashes, not semantic
claims about product colour accuracy. Rendering remains hardware dependent;
determinism is qualified on the same renderer and environment.

An explicit known-backdrop region provides colour evidence, not a segmentation
mask or authority to replace the background. Neutral evidence can be contaminated
by pale products and intentional colour. Uncertain scenes remain inspectable
holds when the policy requests them. No ordinary photograph is rejected solely
to make preview-byte identity affordable.

## Verification

Focused tests cover policy admission, caps, both directions of colour casts,
coloured and balanced scenes, uncertainty, catalogue outliers, failure continuation,
source/output separation, native effects and one-command Undo. A retained synthetic
catalogue run records before/after statistics and per-image time. Synthetic images
prove mechanics, not visual quality on real product photographs.
