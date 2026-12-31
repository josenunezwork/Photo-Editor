# ADR — Draft: A kept line runs again as a recipe, with no model, and nobody but a person keeps one

Status: draft, lane linerecipe, 31 December 2026. Decided by the lead on the work order for what is kept (wave 3, parts A and D), for the new
Ask, which is off by default. Built as new files that nothing calls yet: no program can say `recipe` before the box binds the four names.

**Why.** A line that worked was gone with its set after seven days, and the next photo of the same shop cost a model again.

**What a recipe is** (`src/lib/automation/lineRecipe/lineRecipe.ts`, rules in `src/lib/automation/programBox/lineRecipeRules.ts`).
- One function of the kit's front as text, `(photo, knobs) => …`, 4,000 letters at most, under a name by the rule of `keep`. What differs from
  photo to photo each photo brings itself, in `own`; a file by its name and a find by its number are refused.
- At most three knobs, each with a default. The kind is read off the default: a color, a size, an amount, a number, words, yes or no, a picture
  by its file name. A value of another kind, and a knob that is not there, are refused with a sentence, never left out.
- It holds up to six photos it came out right on as code measured them, without pixels and without names; who wrote it at which door from
  which request; what it calls outside of the box, found by running; and counts of the photos it ran on.
- `NAME.recipe.json`, version 1, is a saved format from its first day. A file that the reader does not know to its last field is refused whole:
  an unknown version, a front newer than the app's, an unknown field, counts that do not add up.

**What may now happen.**
1. A text that a model wrote and a person kept runs later on another photo, in the closed box, with nobody at the screen
   (`runLineRecipe.ts`). Code measures the photo and holds it against the photos the recipe was made on; one that is not like them is not run
   and is named with the reason. Then the recipe runs alone with that photo, and code holds what came out against the photo
   (`heldByCode.ts`). Three states: good (code found nothing), check (made, and something stands out), left (nothing made).
2. A program may declare a recipe, `recipe(name, line, knobs)`, call a kept one, `recipes[name](photo, {…})`, read the project's note and
   the brand, and note a plain value for the project, `project.learn(key, what)` (`programBox/kit/recipeNames.ts`). What it declares and what
   it learns leave the box as kept values that no person gets as a file. They are proposals: nothing here writes them anywhere.
3. A writer may be told of the recipes that fit its photos: name, knobs, how often each came out right, and the request each was made for,
   120 letters as data. And of what the project learned, as data. Both texts exist (`recipesPart`, `learnedTold`); what leaves the Mac changes
   only when a road sends them, and the card has to say so then.

**What still may not.**
- A recipe run asks no model, pays for nothing and sends nothing. Its tools are handed the finder and the fill of this Mac and no way to a
  model or to money, whatever the caller's hands hold. A recipe that needs a drawn picture is refused before a photo is read; where a text
  reaches the paid tool all the same, the tool draws nothing and the photo is left.
- No model keeps a recipe or a note. The shelf is a port that no program reaches (`recipeShelf.ts`): a recipe is kept on a person's word under
  a name that was free, no name is ever written over, and the only thing that changes in a kept one is its counts after a run. Ask keeping by
  itself what ran clean is a wider consent and is not built.
- A kept name is a key of `recipes` and nothing else: it cannot take the place of a name of the kit, and a program cannot declare one under
  such a name. A name cannot leave its folder.
- The text of a recipe is made into a function only inside the box. The app reads it as text.
- A recipe changes no original: it gives one picture for one photo, a draft in the app until Keep and a new file on the command line.
- What a project learns is plain values, 2,000 letters each and 40 keys: no pixels, nothing that runs. It reaches the note only when the run is
  kept. Brand values are read by a program and are not told to a writer.
- Nobody looked. "Good" means that code found nothing. Every summary of a run has to say so; the one sentence for it stands beside the runner
  (`RECIPE_RUN_SAYS`), and no door shows a run yet.

**Done otherwise than planned: the cut.** The plan was a port to models that answers "nobody". Tried on a drawn photo: with nobody to ask, the
cutting tool of the short road refuses every thing it finds, since it has each cut looked at, and so every recipe with `find` would leave every
photo. A recipe run therefore takes the cut of this Mac by the cutter's own measure (`cutByMeasure.ts`): what it calls good is used, what it
would have somebody look at is used and the photo comes out as check with that said, what it calls no good is refused.

**The note of a project, version 2** (`src/lib/automation/projectGist/note.ts`). A group names the kept recipe its photos take, or still holds
its bare line as long as nobody kept it; the note also holds what was learned. Version 1 still reads.

**What it costs.** Code alone found 11 of 14 planted faults where the large model found all (ADR 2271). What is held against a photo is read
off the steps a recipe calls; a step that is not known there may change anything, so less is held against it and no fault is named on a guess.

**Not tried.** Real photographs: how many cuts by measure come out as check, and whether a recipe that was good on its own photos is good on
like ones. A line that types a box of one photo is not refused by the rule it shares with the line of a group; proving it on other photos has
to catch that.
