# Draft ADR (firstten): a suggested look starts with photos likely to come out, and fits a mixed set

Status: proposed (lane firstten, 2026-12-28). Decided by the lane under the owner's delegation of product choices.

## Context

A run took its photos in folder order. In a folder of 300 the first minute went to photos that ended as questions, and
the twelfth finished result came after about four and a half minutes. The suggested look also took its frame from any size two photos
shared: in a mixed set two large photos set it, and every smaller photo was then held as too small.

## Decision

1. **Order.** A look run a person starts, from the strip or the Looks window, takes its photos in the order of `likelyFirstOrder`: a few plain, light and large
   enough ones that differ most from each other, then the other such ones, then the rest as the page shows them. It is
   read on this device from the small pictures the project already has. The run covers the same photos as before. The
   first samples of a set of 24 or more come from the same order.
2. **Frame.** When no size is shared by a quarter of the photos, the suggested frame keeps the usual shape and is as
   large as three of four photos reach (`lookFramePhotos`). This is a changed default. The strip names the size
   before anything starts, and Adjust changes it.
3. **Held photos wait for the end.** While a run goes, finished results stand first in the grid and the status line counts
   the held ones. The **Needs you** list comes when the run ends, because its buttons refuse until then. Photos an
   earlier run held keep their list.

## What stays

Nothing is made, kept or stored without the person's press. Nothing leaves the device. A set from one camera gets the
frame it got before. The command line, scheduled runs and watched folders
keep their order.
