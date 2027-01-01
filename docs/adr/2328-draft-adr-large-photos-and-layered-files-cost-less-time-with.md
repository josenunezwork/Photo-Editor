# ADR 2328 — Draft ADR: large photos and layered files cost less time, with the same pixels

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

**What must hold.**
- Same bytes. Nothing here may trade a pixel for time.
- The margin in `nearestWithin` is five pixels over the distance asked for. The walk goes three beyond it, and one step is at most one and a
  half long; with a margin of less than that, far dots get another neighbor.
- Reading in place passes by the limits of the reader of whole files. `isReadWhereItLies` keeps them: a side over 30,000 pixels or more than
  2 GB of pixels goes to that reader, which refuses it.

**Left out.** Memory did not fall: about 4.5 GB at the peak of one change at 48 megapixels, before and after. Most of it is in the page and in
the program that holds the file.
