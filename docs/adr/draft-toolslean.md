# Draft ADR: large photos and layered files cost less time, with the same pixels

Built 1 January 2027.

**What was wrong.** At 48 megapixels a change in a layered file took 6.5 s in the program box, and looking for the things in a photo 2.9 s and more.
Most of it was work on pixels that cannot count: ground far from any rim, and a difference of two pictures reckoned through small lists for
each pixel.

**What changed.**
- `found.ts` works inside the box of each thing.
- `grown` and `shrunk` walk only the pixels near the rim (`nearestWithin` in `maskPixels.ts`). A mask with hardly any soft pixels is not
  searched for loose fur.
- `unlike` still looks at every pixel, with the same numbers in the same order; where both pictures are solid it takes the plain difference.
- The channels of an 8-bit RGB layer, and the finished picture of a `.psd`, are unpacked where they lie in the file.
- `find` no longer draws a part in full size that is sure to be dropped as one it already has. On the copy on which a part is first seen, its
  least and its most are taken, 4 pixels inside and outside of its rim; where even those are the same as another thing, it is left out there.
- `npm run ask` starts node with `MallocLargeCache=0`. macOS keeps large blocks that a process has freed, for its next ones, and counts them
  as the memory of that process.
- While a program in the box works on a file, the app no longer holds the message in which it sent that file.

**What must hold.**
- Same bytes. Nothing here may trade a pixel for time.
- The margin in `nearestWithin` is five pixels over the distance asked for. The walk goes three beyond it, and one step is at most one and a
  half long; with a margin of less than that, far dots get another neighbor.
- Reading in place passes by the limits of the reader of whole files. `isReadWhereItLies` keeps them: a side over 30,000 pixels or more than
  2 GB of pixels goes to that reader, which refuses it.
- The 4 pixels of `STRAY` in `found.ts` are measured, not proven: in 69 parts of 23 pictures the full-size rim went at most 3 away. Whoever
  changes how `coverInBox` or `endedWith` lays a rim measures it again. A part that is unsure is drawn in full, as before.
- The setting stands in the command in `package.json`: the allocator reads it once, before node runs a line. Apple has it in the published source
  of its allocator, `libmalloc`, for macOS 15.0 and for the later ones published so far, but not in the manual. So it may go one day: a system
  that does not know it passes it by, and only the memory comes back. Each new block is then asked of macOS anew: about 3 % of the time. The locked Python gets a closed list of settings without it.
- In `programBoxRun.ts` a Stop is heard between reading a file and sending it into the box.

**Left out.** The page keeps about 0.5 GB of pictures that nobody needs any more until the browser collects them. The Mac app does not have the
setting yet: it starts its own processes, in `desktop/src/batch/electron.ts` and `desktop/src/sections/engine.ts`.
