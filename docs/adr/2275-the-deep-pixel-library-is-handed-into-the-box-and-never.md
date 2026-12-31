# ADR 2275 — The deep pixel library is handed into the box and never bundled into the app

Decided by the lead, 31 December 2026, after a measured build. Only for programs in the closed box: behind **New Ask**, which is off by default,
and on the command line.

**What it is.** `px`, 148 functions over the pixels of a picture (`programBox/pixelKit/`): measures, masks, one picture over another, size and shape,
filters, drawing, effects, looks, patterns, words, colors, and reading a picture by code. A line reaches it for what no step does:
`photo.own((picture) => px.vignette(picture, 0.3))`. The guide of front 4 lists it. Under front 3 it works, and its guide does not tell it.

**What may now happen.**
- A program may call any of these functions in the box, under both fronts. They get pixels and give pixels, values or masks.
- Another word that writers use for a function does the first one, where it means the same. A word that nobody made is answered with the nearest name.

**What still may not happen.**
- No file that the app's build reaches may import `pixelKit`. The kit imports its type alone; whoever puts a box together hands the function in
  (`desktop/src/codeBox/worker.ts`). Elsewhere `px` says that it is not loaded.
- A function reaches no file, no net, no model and no money. `px.inpaint` is the clearing tool of this Mac.
- An option that a function does not have is refused and not passed over. A made picture has 120 million pixels at most, as a result has, and an
  outline 20,000 points.

**Why it is handed in.** The library adds about 68 kB, packed, to the box's own worker, which has no limit. An import from the kit would put every
one of Ask's workers that reaches the kit over its limit. With the library handed in, start-up and those workers did not grow.

**What was measured.** Every function was run on the app's seven sample photos and looked at by a model, not by a person: 126 of 148 were right at
first, and 144 after the mends; four have a small fault. At 12 megapixels most take under 300 milliseconds. A few take about half a second or more,
such as `denoise` and `medianBlur`.

**Not proven.** How well models use it: few wishes needed it. Still weak: `flatColor` leaves an uneven hue on some things, and `tilt` read 0 on a
photo that was turned by four degrees.
