# ADR 2241 — The cut-out model of Ask starts with the wish, and the photo is made small where it lies

- Status: draft
- Amends: draft-birefcut

## Context

A cut-out of a photo of 24 megapixels took 7 to 13 seconds on a Mac Studio (M5 Ultra). The model itself was 0.7 of them. Its start was 0.8 more
at the first look, and again after each pause of 15 seconds. The rest was our own arithmetic on the outline.

## Decision

- The model starts when a wish over photos is sent, while the first answer is written, if it is on the device and the computer
  has 16 GB of memory or more. Nothing is fetched and nobody waits for it.
- After that it stays for three minutes after its last look. When Ask is closed it goes 15 seconds later, as after other work.
  With less memory all is as before.
- Whoever holds the photo makes it small. Only the small picture (12 MB) goes to the model and the small mask (1 MB) comes back; the
  window no longer copies a photo for each look.
- The same small picture is not looked at twice while the model is loaded: its last twelve masks are kept in memory.
- The parts of a mask are found by runs of a row (`cutTool/labelled.ts`). It gives what `pixelOps/connectedComponents.ts` gives; that file
  is pinned by the methods on this device and stays.

## Tried and left

- ONNX Runtime 1.31.1 native (npm, 45 MB for a Mac): WebGPU takes 0.27 to 0.31 s a run, no quicker than in the window, and its first
  run of each start was nonsense in four of four tries. Core ML with ML Programs takes 0.25 to 0.38 s after a first run of 9 to 10 s,
  masks at most 1 of 255 grays apart. Its other forms failed, took 4 s, or gave another mask.
- More steps waiting on the card and larger stores of buffers: 0.025 s less for 1.7 GB more.

## Consequences

- At rest the model and the page hold about 1.1 GB until Ask is closed or three minutes are over.
- A wish that needs no cut starts the model for nothing: about a second of the graphics card.
