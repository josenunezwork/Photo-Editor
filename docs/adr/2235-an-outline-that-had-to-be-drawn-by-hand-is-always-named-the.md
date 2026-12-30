# ADR 2235 — An outline that had to be drawn by hand is always named; the object finder behind Point is no second cutter

Decided by the lane `secondcutter`, 30 December 2026, on the owner's page of that night.

**Before.** When Ask's free cut is refused, the model that writes the program draws an outline from places it read off a small
picture, or follows the edge with a rule of its own. Whether the person heard of that was left to the program's own answer.

**Now.** Our own code says it under the result (`askRoad/tracedByHand.ts`): "No cut-out tool could get …, so its outline was drawn
by hand. Look at the edge all the way around." It looks at the program, not at its answer: a refused cut, and four or more places
written down, or neither a finished cut nor a bought picture in the result. On 48 saved results that came after a refused cut it
speaks in 42; the other 6 rest on a finished cut or on a bought picture. It says nothing of a thing that was taken away: an outline
that goes into `clear`, or one whose thing the wish or the drawing removes. One edge is told once (`askRoad/edgeOnce.ts`): where a
look names a place at that edge, only the look is told, and what was measured of a cut gives way to both.

**Tried and taken out again: a second free cutter.** After a refusal SAM 2.1 Hiera-Tiny, the object finder behind Ask's Point, was
asked with a box. It needs no new download, and on 33 refused practice cuts about 15 looked right on a sheet. On 24 fresh wishes,
marked blind, 14 were right with it and 16 without. Its cut stood in four of them, and none of the four was right: its line is
drawn on 256 cells, which is ragged where the free finder is of no help. The looks passed it, so a wrong cut took the place of
another way that would have worked. The code is in this branch's history at `b8bbd1d638`.

**Also tried.** Painting everything flat around what SAM found and letting the free finder draw the edge again: the painted shape
itself becomes the thing, and a seam of the neighbors stays.

**What a further model would win.** BiRefNet v2 lite (72 MB, 1024 cells, about 0.2 s a cut on WebGPU, about 1.3 GB of graphics
memory) made about 21 of the same 33 look right; it fails where things of one kind lie against each other. SAM 2.1 Large
(898 MB, Python) alone kept apart the planters, the shirts and the watch. Neither is built or offered: BiRefNet needs a runtime
that the app does not have, and a yes to a download.
