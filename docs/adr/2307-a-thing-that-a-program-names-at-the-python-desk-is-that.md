# ADR 2307 — A thing that a program names at the Python desk is that thing, or nothing

Decided by the lane that built it, 31 December 2026, on the owner's word: "the mug" returns the mug, and without a finder it says so instead of returning something else.
It adds to [the Python desk](2303-on-the-mac-ask-s-hard-work-may-run-as-python-in-a-locked.md) and uses the rule of [ADR 2200](2200-ask-looks-for-a-named-thing-itself-before-it-asks-for-a-tap.md) for what a name means.

**Why.** The command line opened the desk without a finder by words. `cg.find(img, "the mug")` and `cg.cutout(img, "the mug")` then gave whatever stood out, and only a word in `.why` said so.

**What may now happen.**
- `finderByWordsHere` (`desktop/scripts/askHarness/shellModels.ts`) opens SAM 3.1 where this Mac has it set up: as the Mac app's `desktop.json` says, else as the engine's settings say, which `npm run photos:find` reads already.
  It runs through the app's own models section, which checks the sums of its code before each start and of the weights as they load. The model starts with the first question.
- Words give the things of that name, each by itself, the likeliest first. `.sure` is true for the one that was meant, and for each of a plural ("the mugs"). Where one was named and several fit, or the finder is not certain, it is false and `.why` says which.
- `cg.cutout` with words cuts out that thing. Where the finer cut turns out to be of something else, the mug where its handle was named, the finder's own outline is taken and `.sure` is false.
- What is not in the picture gives an empty list, and `cg.cutout` raises `cg.NothingFound`.
- Without a finder, or where it gives no answer, words raise `cg.NoFinder`, which names what works instead. It is not a kind of `NothingFound`: nobody looked. Such an answer is not kept. The guide says it in the line of `cg.find`.
- A picture that came cut out is held to the same rule: its own see-through part is no answer to a name that nobody looked for.

**What still may not happen.** Nothing is fetched and nothing leaves the Mac. No other tool stands in for the finder.

**What was decided on the way.**
- SAM is not on the app's list of models that it fetches, so the command line cannot fetch it. That would take 3.5 GB of weights, which their maker gives out only after a person has agreed to its licence, about 0.85 GB for a Python with
  torch, 9 MB of code, a place in the app's list with their sums, and a person's yes.
- The other finders of the project know no words: the free cut-out model, the stronger one of the harness, and the search by edges and colors say only what stands out.
- With SAM at the desk, a cut without words goes the way of [ADR 2231](2231-sam-goes-first-and-gives-way-where-it-doubts-itself-most-and.md), too.

**What was measured.** 69 questions on the seven sample photos and on six pictures put together from them, with two to four things each whose places are known. Right is an overlap of 0.8 or more, 0.7 for a part.

| | `cg.find` | `cg.cutout` |
|---|---|---|
| one thing that is there | 35 of 38 | 35 of 38 |
| several of a kind | 5 of 5 | 5 of 5 |
| not there | 26 of 26 nothing | 26 of 26 nothing |

The three misses gave nothing: "the dish" and "the pot" for a bowl, "the bottle" for a vase. The outlines of the things that were put together came from cuts of the same tools, so the numbers speak for finding the thing and little for its rim.
On a busy Mac the first question took 12 to 35 s, with the start of the model in it, later ones 0.5 s, and a cut-out by words 1 to 10 s. SAM takes up to 4 GB of memory beside the desk's own.

**What stays open.** The pictures were put together, and the photos are plain product photos: a crowded real room was not tried.
