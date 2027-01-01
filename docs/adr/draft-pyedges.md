# ADR draft — Two networks on the Mac draw the edge of a cut-out hair by hair, where somebody has brought them there

Decided by the lead, 31 December 2026; the rules around the networks were decided by the lane that built them.
It adds to [the cut-out that brings its own colors](2312-a-cut-out-in-the-python-desk-brings-its-own-colors-at-the.md) and to
[the app's tools at the Python desk](2315-a-program-at-the-python-desk-may-call-the-app-s-tools-for.md).
Off: `cg.cutout` does not ask for it yet. One line in `pyDeskTools.ts` does that, and it comes with the piece that has that file.

**Why.** The cut-out of the Python desk has the edge of a mask that was found in a small picture of the photo. Around fur, hair, threads and feathers it takes ground along or cuts hairs off.
Five ways were laid before two judges who did not know which was which, on 13 photos with a hard edge. The one that is built here stood before today's cut in 12 of the 13 with both judges. One other did as well and came first a little more often, but
it follows no mask, so nobody can tell it which thing to cut, and it is larger. The judges saw the rules of that trial. The rules that are built are stricter, and were held against them by numbers and by one pair of eyes only.

**What may now happen.**
- `finerEdge` (`desktop/scripts/askHarness/fineEdge/finerEdge.ts`) takes a photo and the mask that says what the thing is, and gives the mask back with a finer edge. One network (BiRefNet_HR-matting) looks at the whole
  thing in a square of 1024 pixels, the other (ViTMatte small) at hair and threads in full size, square by square.
- The rules lie in `desktop/python/finer_edge.py`. The mask stays the judge of what the thing is. Near its edge the networks are believed; farther out only for strands, and for a small part in the thing's own colors that the mask had
  missed; farther in only where they see hair by hair, or an opening that shows the ground.
- Once the networks drew the edge, what was said against the mask's old rim is taken back (`doubtsLeft`), and only what speaks against the thing itself stays. `cg.cutout` looks at the new rim with its own check, as at any other.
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

**What a part is, and when it may go.** In the trial the networks had lost pieces in four of the 13 photos, by one judge or both: threads of a fringe, white down on white paper, the fringe of a plush scarf, a lock of hair.
- At the edge itself the networks are believed, to 1.2 % of the photo's longer side, fading out to 1.8 %. Farther in something goes only where the cover rises and falls from pixel to pixel as it does in hair, or in an opening that lies
  inside the thing, is clear in its middle and has the ground's colors.
- A paw, a thread or a lock is a part: it has a middle line of its own in the mask. If more than 30 % of it would go, all of it stays as the mask had it, unless 80 % of what would go has the ground's colors.

**What was measured.** Seven photos whose true cover is known, with the mask of the app's stronger cutter. First the error, as the sum of the differences in thousands; in brackets how many thousand pixels of the thing were mostly
there in the mask and are mostly gone:

| | the mask | rules of the trial | as built |
|---|---|---|---|
| shawls with a fringe, partly the ground's color | 124.8 | 103.6 (24.4) | 86.6 (8.2) |
| knit hat, wool and hair | 107.3 | 63.1 (0) | 66.1 (0) |
| plush with a fringed scarf | 54.0 | 34.8 (1.4) | 34.6 (0.5) |
| long hair on a lawn, green on green | 500.2 | 286.7 (0) | 312.0 (0) |
| ball of rattan with holes | 111.4 | 15.3 (0) | 15.6 (0) |
| blond hair before oak boards | 161.4 | 155.1 (2.5) | 155.2 (2.5) |
| cream plush before a cream wall | 67.5 | 48.4 (2.8) | 52.5 (2.6) |

- With the mask that `cg.cutout` has today, the same seven go from 134.7 to 81.2, 59.3 to 40.8, 94.1 to 15.1, 184.6 to 125.7 and 84.1 to 57.2. Two stay bad, 4096.7 to 3748.3 and 1118.5 to 952.7: that mask had lost the shawls and the green hair,
  and the networks do not bring back what the mask does not know.
- The square around the tip of a running dog's paw was covered to .57 in the mask and to .41 by the trial's rules. As built it is .57 again.
- The app's own sample photos: on the lamp today's mask has a bite in the lower rim of the shade, and the networks close it. On the running shoe seven of eleven masks, made with unlike boxes, lacked 456 to 2,095 pixels of it and lack 24 at
  most now; the other four had lost the clear sole, 23,721 to 49,757 pixels, and stay without it.
- On a calm Mac with an M5 Ultra, both processes new: 2.3 to 2.6 s and 3.5 GB at 2 megapixels, 3.9 to 4.9 s and 3.7 GB at 12, 6.3 s and 4.1 GB at 24, 6.5 s and 5.5 GB at 48. The first call after the networks came takes up to 15 s. Once,
  with a whole run of the test suite beside it, 48 megapixels took 67 s.

**What was decided about limits** (31 December 2026).
- 16 GB of memory at least. 3.7 GB and 40 bytes for each pixel are counted for the work, by the numbers above, and 2 GB more have to be free. A photo of more than 24 megapixels is worked on in a copy of that size.
- No finer edge beside another large model: the finder by words, the cutters and the engine's fill, known by the names of their processes. The caller may put its own to rest first (`makeRoom`), and five seconds are given for that.
- The 30 % and 80 % for a part, and how much up and down counts as hair, were chosen on six cut-outs drawn for this, on the dog and with an eye on the seven photos above. So the table shows what the rules do, and is no blind proof of them.

**Licences.** BiRefNet_HR-matting is MIT. ViTMatte's code is MIT, and the numbers of this version are Apache-2.0 by their page. They were trained on Adobe's Composition-1k, whose pictures were given for research only; what that means for a
network made from them nobody has decided. The numbers are not in this repository and not in the app, and the person fetches them from the makers. `desktop/native/edgeNetworks/NOTICE.txt` says whose they are, and how the two programs that do
lie here were made.

**Known and left open.**
- The call in `cg.cutout`, and two lines in `cg` by which a program hears who drew the edge.
- A mask that a program draws itself, `cg.cutout(img, mask=mask)`, never comes here, for that call stays in the Python. Four such masks of the shoe, made by a threshold on its colors, had toothed rims; the same rules, run over them by hand,
  made them smooth. Whether such masks shall come this way is not decided: a mask may be meant to end where the photo shows no edge.
- The light of the old ground on the thing is no matter of its edge: the clear sole of the shoe keeps the green that it has in the photo.
- The packed Mac app has neither the helper nor the command. There a Mac has the networks only if somebody ran the command from a working copy.
- The Neural Engine was not tried, nor another Mac than one with an M5 Ultra.
- Where the thing has the ground's own color, something still goes: one gray thread before gray cloth is half clear, a patch of blond hair before oak was taken for an opening, and cream plush before a cream wall has a softer rim than it should.
  White down on white paper stays as coarse as the mask had it.
- Tried for that, and left out: parts given back by their colors alone brought ground back into fur; the edge drawn a second time, with the middle of the mask given as certain, was better with the stronger cutter's mask (81 for the shawls) and worse with
  today's (100 for the knit hat); the lines of the photo itself did not tell threads from fur.
- Nothing mends a mask that holds the wrong thing.
