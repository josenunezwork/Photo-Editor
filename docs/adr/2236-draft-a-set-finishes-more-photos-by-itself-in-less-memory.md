# ADR 2236 — Draft: A set finishes more photos by itself, in less memory

Status: draft, lane setsure, 30 December 2026. Decided by the lane, for the item "a set in the new Ask finishes more photos by itself, just as safely, in less memory". Only in One look for a set of the new Ask, which is off by default.

**Why.** A set left about half of its photos to the person. Looked at by hand at 200 %, most of those it doubted were truly cut badly, and the largest class were photos on a plain ground: a thin leg lost, a line of the old white along the edge, or a good cut doubted because it was found along the color of its ground (ADR 2226, rule 5).

**What.**
1. **A second cut along a plain ground** (`askSet/plainCut.ts`). The model's cut stays, gets back every part with a hard edge that it lost, and loses the old ground that lies thinly along its line. Its rim is worked out from the ground: laid on the old ground it gives the photo again. It takes no question and no model run.
2. It is tried **before the person or the asker** where the first cut is at fault and the ground is even, and at once where the first cut was found along the ground's color. It counts only after both looks, the one at the cut and the one at the result, find nothing. If not, everything goes on as before.
3. **It goes to the person, as before,** where the thing is as light as its ground along more than 0.3 of its line, or where more than 0.2 of what came back may be nothing but a shadow: the ground in less light, as smooth.
4. **Before a photo is left out as no product** although the device cut a whole thing out of it, it is shown once more, large and alone. On the small sheet a T-shirt was "a person".
5. The size a program is told to use for the photos no longer makes the smallest of them "soft": the measure and the advice had two limits (`kit.ts`, `three.ts`). The limit itself is as it was.
6. Of two tries the one with less wrong stays.

**Proof.** Old and new code over the same photos, with Haiku as the asker. A second blind eye (Sonnet, told neither the run nor the verdict) judged every finished picture, and the lane looked at them, too. What should come out was written down before each run.

| Photos not used to tune | Ready, before and now | of these right | of these wrong |
|---|---|---|---|
| 40, first proof | 16, 21 | 13, 17 | 3, **4** |
| the same, after point 3 got its rule about shadows | 16, 20 | 13, 17 | 3, 3 |
| 40 others, code frozen | 20, 19 | 17, 16 | 3, 3 |
| 29 more, code frozen | 15, 17 | 11, 15 | 4, 2 |

**The first proof missed its bar:** one of its new ready photos was wrong, an old shadow with a hard edge had come along. The rule about shadows answers that, so the second row is no proof any more. The second proof showed no gain: few of its photos were of the kind that is mended, and a look raised a false alarm on one good cut. The two frozen proofs together: ready 35, now 36; right 28, now 31; wrong 7, now 5. On the 120 photos of the working sets, which were used to tune: ready 52, now 64.

So the gain is real where a set has photos on a plain ground, and small elsewhere. What is ready differs by one or two photos from run to run, because the asker answers in other words: three photos of the working sets that were ready before went to the person for that reason alone.

**What a set may take of the memory.** Measured in the Mac app with 20 photos, as Activity Monitor counts it (earlier figures counted shared pages several times). The cut-out model is most of it: 2.9 GB for each copy, against about 0.35 GB for a photo that is being cut out and 1.1 to 1.3 GB for the app at rest. Up to five copies ran, and the page's own stayed for three minutes after its last use. Now there is **one copy for all photos of a set, and it goes four seconds after nobody asks for it**. It loads again from this device in about a second. On a Mac with 96 GB:

| 20 photos | Most memory | While Claude looks | Cutting out | The whole set |
|---|---|---|---|---|
| before: 8 at once, 4 copies | 16.9 GB | 13.5 to 15 GB | 31 s | 144 to 153 s |
| now: 3 at once, 1 copy (four runs) | 5.9 to 6.1 GB | 1.5 to 2.6 GB | 55 s | 133, 134, 233 and 242 s |
| now on a smaller Mac: 2 at once, 1 copy | 5.8 GB | 1.3 to 2.3 GB | 86 s | 217 s |

**The price is time:** cutting out takes about twice as long, and a set in which much is mended can take a minute and a half more. Other work ran on that Mac, so the times are rough. Every cut that was made before and now, 22 or 23 in each run, is the same to the byte.

Three at once from 32 GB and 13 cores on, two below that. No smaller Mac was at hand: what follows is reckoned from the last row. **A Mac with 16 GB** has room for that beside other apps. **A Mac with 8 GB** did two at once before as well and still does: while photos are cut out it is nearly full and slows down, between that it is not. One at a time would save only 0.35 GB, for the model is the large part; a smaller model would be needed.

The Mac app also checked the model against the processor at every start, because the place that remembers the check refused the app's own address. It is remembered there now for seven days, as in the browser. So in the Mac app the first photo after a start now gets the graphics chip's answer, as every later one always did; before, it got the processor's. The cuts were the same to the byte.

The cut along a plain ground has a small worker of its own (4 kB), which starts only for a photo that needs it: the worker that cuts out stays under its size limit.

**What is sent, paid and kept.** The same kinds of pictures to the same provider with the same sign-in, after the same Send. At most one more small question for each photo that would be left out. Kept cuts of older versions are not used again (`MADE_BY`).

**Turned down.**
- *Loosening the rule for cuts found along the ground.* The line of old ground along their edge is there; it is now taken off instead.
- *Judging smallness by how sharp a photo really is.* Some photos doubted as small look as sharp as others. It would let more through on a new measure that nobody has proven, so the limit stands.
- *Filling every thin gap that the second cut leaves.* A bright line on a thing and an open gap look alike on white.

**What it still does not do.** Clear stands, white on white (a sticker, a white sole on a pale ground), photos on a busy ground with small flaws at one place.
