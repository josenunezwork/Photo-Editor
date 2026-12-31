# ADR 2278 — Many photos are one value, and above eight the host carries out the plan

Decided by the lead, 31 December 2026, among it what `same` may touch. Only under front 4
([ADR 2274](2274-a-program-says-which-front-it-was-written-for-and-the-app.md)): on the command line when a person says so, and not in the app, which
says front 3. The way of [ADR 2271](2271-a-set-is-worked-out-group-by-group-each-group-with-one-line.md) stays as it is.

**Why.** A program over many photos ran them one after the other in one box, and one photo that failed lost the others.

**What may now happen.**
- `photos` is all photos of the request: `photos.same({ground: '#f4f1ec', size: [1200, 1200], fills: 0.7})`, `.each(…)`, `.check(…)`, `.sheet(…)`,
  `.save(…)`. A program may ask what is usual among them, which stand out and which are alike.
- **`same` makes the same only what is named.** `true` takes what is usual in the set. With nothing named it frames the photos alike: ground, size,
  share and foot line. Before this ruling it evened out light unasked, and a dog's coat came out orange.
- Up to eight photos are done at once in the box. Of more, the box only writes down a plan: the stages, a target as plain values, a function as its
  text. The plan leaves the box as one file that no person gets.
- The host reads the plan as data and sends each photo alone through a box, where the same words run on a set of one. So a function that a program
  wrote runs again, in the same closed box and with the same tools, over the other photos of the same request.
- A few samples are made first. On a terminal the command then asks whether to go on. A yes holds for these samples of this plan. A no is never kept.
- A `check` in a plan is held by the host: each result is measured anew. One that fails is to look at with its rule, and a rule that could not be
  looked at is said to be not checked.

**What still may not happen.**
- The host never runs the text of a plan outside the box. One stage that cannot be read refuses the whole plan.
- A plan names only photos of its own folder. A name that leads out of it is refused. A review found that such a name would have been read and written.
- Light and color stay each photo's own unless the program names `light`.
- Nothing new leaves the Mac, and nothing is paid that the photo tools would not ask for one photo alone.
- The kit does not import the maths of a set from the layer above it. What both need stands in the kit's layer, so there is one way to each number.

**What was measured.** In the real box, with no model: a line said of the seven sample photos gave a set of which five were fit for a shop, by eye. A
line said of 12 photos (the samples and turned or cropped copies) was made whole in 80 seconds, each photo with its name, format and weight.

**Not proven.** A set of more than eight photos with a real model writing, and hundreds of photos.
