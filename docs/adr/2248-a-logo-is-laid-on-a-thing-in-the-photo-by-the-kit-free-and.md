# ADR 2248 — A logo is laid on a thing in the photo by the kit, free and on the device

Decided by the lane `logoon`, 30 December 2026, on the owner's page "Put my logo on the mug, the box, the bag."

**Before.** A program of the new Ask could only lay a logo flat over a photo: no curve, no slant, no light, and often with the
white ground of its file or a white ring round a badge.

**Now.** `printOn(photo, logo, corners, {on})` lays it on a flat face, a round body or cloth. The model says which thing and reads
its corners off the small picture; the kit finds the real edges near them, reckons curve and perspective, lets light, grain and
folds through, and takes the white ground of the file away. A label keeps its paper. No image model takes part and nothing more is sent.

**When in doubt it stops.** An edge across the logo (a box and its lid), a zip or strap under it, something else in the place, a logo
that has the color of the thing, or a face whose long edges are not found: then the program gets an error that says so and either
takes another place or asks the person. A warning was tried first; the model passed over it.

**What still may not.** The kit never recolors a logo and never makes up the side of a thing that the photo does not show.

**Open.** Corners come from the model. On small things seen from above (a cup from the top) and on domes it is weak. Put on Surface in
the Layer menu has its own reckoning for work by hand; it lies in the interface, where the kit cannot reach it, so there are two.
