# ADR 2276 — What programs keep for each other lies on one shelf, with a limit

Decided by the lead, 31 December 2026: one shelf for the short road and the desk. It adds to
[ADR 2244](2244-draft-hard-requests-are-worked-on-at-a-desk-that-the-model.md), [ADR 2273](2273-adr-draft-a-second-wish-goes-on-where-the-first-one-ended.md)
and to what a writer may read by [ADR 2202](2202-what-a-model-may-read-when-it-writes-a-program-for-the.md).

**What it is.** `programBox/keptShelf.ts` holds what the programs of one request keep for each other: pictures, masks, values, and the states of
lines, so that `kept('cup').light(-0.2)` still knows the thing, its outline and its place. A line that was refused leaves what it had before that
step as `kept('refused')`.

**What may now happen.**
- The desk keeps things under both fronts, as before. On the short road programs of front 4 keep things too.
- On the command line the shelf lies in a folder of the run, so the next line goes on from there, under both fronts, for the same photos and the
  same output folder, up to eight photos at once.
- A writer who mends is told what is kept: the name, the kind and the size of the newest twelve. No pixel, no value and no place is told. A name
  may repeat a word out of a file, so it is told as data, in one short line.

**The limits.**
- What programs keep may weigh half of what a box can hold. The `keep` that goes over is refused, and the largest things are named. The shelf itself
  lets the oldest picture go above 1.5 GB.
- A value has 400,000 letters at most.

**What still may not happen.**
- A kept thing is no result. No person gets it as a file, and no result may be called like one
  ([ADR 2292](2292-what-the-box-refuses-to-save-and-what-the-host-refuses-to.md)).
- In the app the shelf is memory of one request and nothing of it is written to a disk. On the command line the caller lends the folder; the shelf
  has no way to a disk of its own.
- No name that a program gave becomes the name of a file: pictures lie under numbers, and `shelf.json` says which is which. That list is a saved
  format from its first day, at version 1. A list of another kind or a later version is refused whole.
- Nothing is written over, and only what the shelf wrote itself is removed.

**What was measured.** Every test that runs a desk passed unchanged with the shelf in place of the desk's own code. In the real box a line that went
on from a kept thing gave the same bytes as one line with both steps.

**Not proven.** What the photo tools remember does not lie in the folder: a thing that is read back is handed to them as a plain file.
