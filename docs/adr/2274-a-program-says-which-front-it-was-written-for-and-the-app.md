# ADR 2274 — A program says which front it was written for, and the app says front 3

Decided by the lead, 31 December 2026. Built by several lanes and joined by the lead. Only behind **New Ask**, which is off by default, and on the
command line.

**What a front is.** The set of names that a program in the closed box finds, and the words by which a line knows its steps. Front 3 is the one
that [ADR 2272](2272-adr-draft-a-wish-in-one-line-with-a-guide-that-is-the-same.md) tells a writer. Front 4 is a second one beside it:

- Ten steps have another first word, chosen by a count over 832 saved programs: `text`, `erase`, `recolor`, `background`, `rotate`, `feather`,
  `replaceText`, `match`, `place`, `cutout`.
- Whoever writes for it may write more than the guide tells. Another word that means exactly one step does that step: the word of front 3, and
  common ones such as `delete`, `colour` or `mirror`. The program then prints one short note with the first word, for its writer alone. A word that
  counts the other way (`darken`) or could be two steps (`crop`) is refused with what to write. A refusal costs a turn and teaches less than that.
- It has more steps: sliders from -1 to 1, effects, words and pictures set under, above, beside or on a thing, names and arrows for parts.
- `photos` is one value ([ADR 2278](2278-many-photos-are-one-value-and-above-eight-the-host-carries.md)), and `recipe` and `recipes` are in scope
  ([ADR 2277](2277-a-kept-line-runs-again-as-a-recipe-with-no-model-and-only-a.md)).
- The older commands, such as `cutOut` or `newGround`, are out of reach. Their names are bound only to refuse, each with what to write in its place.
  Taking another word for a step changes nothing in this: it is about names on a line, and none of them reaches a command.

**What may now happen.**
- Whoever starts a program says its front with the start (`BoxStart` in `programBox/programBox.ts`). Without a word it is 3. A program cannot
  choose its own.
- One value decides it for the app: `ASK_FRONT` in `program/askFront.ts`, and it is 3. The guide, the size a photo is shown at, what a place counts
  and what the box takes a program for are all read from it, so they change together or not at all.
- On the command line a person may say `--front 4` for `look`, `guide`, `line` and a wish. A recipe runs in the front it was written in.

**One unit for a place.** A number typed on a line counts the photo as its writer was shown it: the longer side is 640 under front 3 and 1000 under
front 4, and a smaller photo counts its own pixels. `programBox/seenUnit.ts` is the only place that reckons this. In code of the program's own a
picture counts its own pixels. What code measured is handed on as a value and never typed again. Under front 4 a place that lies more than 12
percent outside is refused with the size of the photo as seen.

**What still may not happen.**
- The app may not speak front 4 before the lead changes that one value, in a change of its own with the full gate. It changes what is sent:
  the short road would send a large photo with its longer side at 1000 in place of 640, which is 2.4 times the pixels.
- A door may not say one front for the guide and another for the box.
- An old test is not edited to pass under front 4. Front 3 keeps its tests as the record that it runs as before.

**What was measured.**
- 84 wishes on the app's seven sample photos, both fronts on the same code, the small model in every seat, judged blind by one model. **62 were
  usable with front 4 and 60 with front 3. That is no difference.** Wrong and called done: 9 against 15. Median time to the end: 44 seconds
  against 35. The median program had 203 letters against 352, but a wish took two programs against one.
- The box sent back 105 programs of front 4 in the first run and 47 of front 3. That is why more of its wishes went on to the slower desk.
- Where a verdict differed the wish was asked a second time: front 4 stayed better on two wishes and front 3 on four.
- The guide of front 4 had been shaped on findings from these same wishes, so the numbers flatter it if anything.
- Reading places off a photo: 60 made cases with a known truth. The middle error of a side was 0.72 percent at 640 and 0.55 percent at 1000.

- A second comparison in the same way, on 84 wishes that no builder had seen: **50 were usable with front 4 and 54 with front 3.** Front 4 was
  better in 10 and worse in 14, which is no difference by the rule of the measure. Wrong and called done: 18 against 16. Median time to the end:
  62 seconds against 54.
- There the kit sent back 115 programs of front 4 and 54 of front 3. The largest cause, 19 of them, was a fault of the kit: it held its own words
  for the one thing of a photo against the program. That and the other named causes were mended afterwards, in the kit or in the guide.
- The saved programs of front 4 that had been sent back were run again with no model and a simple stand-in for the cutter. 96 of the 115 refusals
  came again on the code as it was. On the mended code 35 of those are gone; three of these programs then stop at something else.

**Not proven.** That front 4 is better: neither comparison shows it, so it stays off in the app. What the mends are worth in usable pictures has not
been measured. The second asking of the second comparison is not whole. Only the small model has written all wishes by its guide, and on sample
photos alone.
