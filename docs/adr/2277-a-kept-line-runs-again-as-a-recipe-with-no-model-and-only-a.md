# ADR 2277 — A kept line runs again as a recipe with no model, and only a person keeps one

Decided by the lead, 31 December 2026: what a recipe is, that Ask may propose one and a person keeps it, and that a run pays nothing, ever. The cut
by measure was decided by the lane that built it. On the command line it works today. The app keeps no recipes yet.

**Why.** A line that worked was gone with its set after seven days, and the next photo of the same kind cost a model again.

**What a recipe is** (`lineRecipe/lineRecipe.ts`). One function as text, `(photo, knobs) => …`, of 4,000 letters at most, with up to three knobs that
have defaults. What differs from photo to photo each photo brings itself, in `own`. It holds up to six photos that it came out right on, as code
measured them, without pixels and without names, and counts of the photos it ran on. `NAME.recipe.json` is a saved format from its first day, at
version 1. A file that the reader does not know to its last field is refused whole.

**What may now happen.**
- A text that a model or a person wrote, and a person kept, runs later on any number of other photos, each alone in the closed box, with nobody at
  the screen.
- Code holds each photo against those the recipe was made on. One like photo is enough: held against most of them, a recipe made on four grounds
  refused all four. A photo that is like none of them is left, with the reason.
- With nobody to look at a cut, the cut is taken by the cutter's own measure. What it doubts is used, and the photo is to look at.
- Three states come out: **good** (code found nothing against it), **check** (made, and something stands out), **left** (nothing made). All photos
  of a folder come out in one size.
- A program may declare a recipe and note a plain value for its project. Both are proposals that leave the box as kept values.

**What still may not happen.**
- A recipe run asks no model, pays nothing and sends nothing. Its tools are handed no way to a model or to money, whatever the caller holds. A recipe
  that needs a drawn picture is refused before a photo is read.
- No model keeps a recipe or a note. A recipe is kept on a person's word, under a name that was free. Only its counts change after that. Ask keeping by
  itself what ran clean would be a wider consent, and is not built.
- The app reads the text of a recipe as text. It becomes a function only inside the box.
- "Good" may not be told as if somebody had looked. Every summary says that nobody but code did.
- No original changes: one new picture for one photo.

**The note of a project** is at version 2 (`projectGist/note.ts`): it can name the recipe of a group and hold what was learned, as plain values of
2,000 letters each and 40 keys at most. Version 1 still reads.

**What was measured.** Two recipes, a brand ground and white, on 29 unlike product photos that builders had seen before, judged by a model at full
size. On the first run 5 of 9 called good on the brand ground were not, and 4 of 9 on white. After the mends of
[ADR 2288](2288-a-cut-out-knows-hair-closed-gaps-and-clear-parts-and-code.md) none was: 7 of 7 on each. A photo takes 4 to 8 seconds.

**Not proven.** A folder of hundreds: 500 photos are reckoned at about an hour and were not run. A gap in deep shade that the cutter took for solid is
neither cleared nor named. So a person looks through a run before it is used
([ADR 2283](2283-the-command-line-makes-cards-from-a-list-and-serves-a-page.md)).
