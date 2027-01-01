# ADR draft — Two networks on the Mac draw the edge of a cut-out hair by hair, where somebody has brought them there

Decided by the lead, 31 December 2026; the rules around the networks were decided by the lane that built them.
It adds to [the finer rim](draft-pyrim.md) and to [the desk's tools](draft-pytools.md).
Off: `cg.cutout` does not ask for it yet. One line in `pyDeskTools.ts` does that, and it comes with the piece that has that file.

**Why.** The cut-out of the Python desk has the edge of a mask that was found in a small picture of the photo. Around fur, hair, threads and feathers it takes ground along or cuts hairs off.
Seven ways were tried on 13 photos with a hard edge, and two judges who did not know the ways compared them. Two networks that follow the mask came before today's cut in 12 of 12 pairs, in the second best of all ways and the cheaper of the two.

**What may now happen.**
- `finerEdge` (`desktop/scripts/askHarness/fineEdge/finerEdge.ts`) takes a photo and the mask that says what the thing is, and gives the mask back with a finer edge. One network (BiRefNet_HR-matting) looks at the whole
  thing in a square of 1024 pixels, the other (ViTMatte small) at hair and threads in full size, square by square.
- The rules lie in `desktop/python/finer_edge.py`. The mask stays the judge of what the thing is. Near its edge the networks are believed; farther out only for strands, and for a small part in the thing's own colors that the mask had
  missed; farther in only where they see hair by hair, or an opening that shows the ground.
- It runs in a process of its own beside the desk's lock, because that lock refuses the graphics chip. The process cannot reach the net, works on one photo, and ends. One network is in memory at a time. Two runs wait for one another.
- `npm run desk:edges` brings the networks. It says from where and how much, and fetches only after a yes, by the code that the app fetches its models with. The makers' files (548 MB) come from their own pages on `huggingface.co`, each at
  one version of the page, and are taken only with the right length and SHA-256. On the Mac they are put together for Core ML without PyTorch (`buildNetwork.ts`); what comes out has a length and a SHA-256 of its own, which are looked at
  again before the first use in each process. 562 MB stay, in the folder of the models of the command line. `--from` takes files that are here already.

**What still may not happen.**
- No wish fetches anything, and no photo leaves the Mac.
- No pixel outside the band at the edge changes: the process says where the band is, and the app compares every other pixel before it takes the answer.
- Where the networks would lose a part that the mask had, the mask stands there.
- Without the networks the mask comes back as it was, and the answer says so and why. The same where another large model is in memory and does not leave, where memory is short, where the networks look at something else than the mask does, and
  where they give no answer.

**What a part is, and what may go.** In the trial the networks had lost parts in four of 13 photos: threads of a fringe before a ground of their own color, white down on white paper, a side lock. So the built rules are stricter than those of the trial.

NUMBERS

**What was decided about limits** (31 December 2026).
- 16 GB of memory at least. The networks and the rules take up to 4.4 GB, measured below, and 2 GB more have to be free. A photo of more than 24 megapixels is worked on in a copy of that size.
- No finer edge beside another large model: the finder by words, the cutters and the engine's fill, known by the names of their processes. The caller may put its own to rest first (`makeRoom`), and five seconds are given for that.

**Licences.** BiRefNet_HR-matting is MIT. ViTMatte's code is MIT, and the numbers of this version are Apache-2.0 by their page. They were trained on Adobe's Composition-1k, whose pictures were given for research only; what that means for a
network made from them nobody has decided. The numbers are not in this repository and not in the app, and the person fetches them from the makers. `desktop/native/edgeNetworks/NOTICE.txt` says whose they are, and how the two programs that do
lie here were made.

**What stays open.**
- The call in `cg.cutout`, and two lines in `cg` by which a program hears who drew the edge.
- The packed Mac app has neither the helper nor the command. There a Mac has the networks only if somebody ran the command from a working copy.
- The Neural Engine was not tried, nor another Mac than one with an M5 Ultra.
- Where the thing has the ground's own color, as white on white, nobody can tell a lost part from a soft edge for certain. There the mask's edge stands, and it is as coarse as before.
