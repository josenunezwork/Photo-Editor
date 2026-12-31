# Draft ADR: a set verb is a plan that the host carries out, and what code measured of a set is kept by content

Status: proposed, 31 December 2026. Decided by the lane `setplans` on the lead's answers to the work order for what is kept (wave 3, part F):
pictures for all variants, a look only where code doubts as a mode a person chooses, odd by what a person sees side by side. Only behind
**New Ask**, which is off by default. It changes [ADR 2271](2271-a-set-is-worked-out-group-by-group-each-group-with-one-line.md) only by
adding a chosen mode, and the default of [ADR 2262](2262-many-finished-files-come-from-one-layered-file-by-code-and.md).

A folder has efficiencies that one photo has not. Until now a set measured its photos, grouped them, and threw the table away; every photo was
read and cut out again on the next run; and a program over many photos ran them one after the other in one box, where one failed photo lost the others.

## The table of a set (`askSet/factsTable.ts`)

- Each photo is measured once, and its row and the mask of its thing are kept under the print of the photo's bytes. An unchanged photo is not
  read, measured or cut out again, in this run or the next; a changed one is.
- Two tiers. Size, light, sharpness, the color at the rim and the small copy need no mask and never wait for one. Box, share, foot, ground and
  the thing's colors come when the mask is there.
- The key holds a version of the rows and the name of the finder, so a mask of another finder is never taken for one of this. Where nobody
  found a thing, nothing of it is kept and it is asked for again. Whatever cannot be read is measured anew, so all of it may be deleted.
- The table never leaves the Mac. What a program is told of a set are measures and words: the row of each photo, and what is usual, odd and
  alike in the set, reckoned by the set's own maths (`usualOf`, `offIn`, `isOddSize`, `standsOut`, `groupsOf`). There is no second way to these numbers.

## A set verb is a plan (`programBox/kit/setPlan.ts`, `askSet/runPlan.ts`, `askSet/eachPhoto.ts`)

- Up to 8 photos a verb is done at once, in the box its program was written for. Of more, the box only notes the stages and the names: a
  target as plain values, a function as its text. The plan leaves the box as one file, which is no file for a person.
- The host reads the plan as data. One stage that cannot be read refuses all of it. Then each photo goes alone through a box, where the very
  same words run at once on a set of one, with the number it had among all.
- A few samples first: of each group the photo most like the others and the one a line will stumble over. Then one question. Nothing of the
  rest is made before the yes. A yes is kept for these very samples of this very plan, so a plan that goes on after a stop does not ask
  again; a no is never kept.
- Each result is kept under the print of photo and program. After a stop nothing is made twice.
- Nobody but code looks at what a plan made, and its last sentence says so.

**What may now happen.** A function that a program wrote runs again, in the same closed box and with the same tools, over the other photos of
the same request, each alone. **What still may not.** The host never runs that text outside the box. Nothing new leaves the Mac, nothing is
paid that the photo tools would not ask for one photo alone, and nothing is kept in the project before the person says so.

## Who looks: one more mode, chosen by a person (`askSet/byGroups.ts`)

The default stands as ADR 2271 has it: every result is looked at by the large model, two pairs to a question.

A person may choose that only what code doubts is looked at. Then code holds every result against its photo, as before, and only those are
shown to the model against which code or the run itself says something, and of each group the two photos its line was tried on. Every
other result is handed on with the word that nobody has looked at it, and whoever calls it right says that only code did.

**What it costs in missed faults.** Of 14 planted faults code alone named 11, the large model 13, both together all 14 (ADR 2271). So of the
faults that the default finds, about one in five can go into the shop unseen in this mode, unless it lies on one of the two photos of its
group that are looked at in any case. For 300 photos it asks about 15 questions in place of 150. The choice is made for each run, with this
said beside it; it is never the default, and a line that a model has just written is looked at as today.

The groups now also hand out what was thrown away: what code measured of each photo, what the one look said, and the line of each group as it
stood at the end with the photos it did not get right. That is what a recipe and the project's note are written from.

## Many variants (`programBox/kit/variants.ts`, `programBox/kit/variantChunks.ts`)

- Out comes a picture for each row. A layered file for each comes only when asked: `as: ['psd', 'jpg']`. Before, both came, and 500 rows
  were more results than one program may give.
- Rows that name the same photo are made one after the other, and the last few photos stay in hand, so a photo is read once. What is told
  of the files stays in the order of the list.
- A long list goes over several boxes, 100 variants a program. A part is a list of rows by their place in the whole list, and names and the
  pairing of columns and layers are reckoned from the whole list in every box. So each file is the one that a single program gives, byte for byte.
- The key of one file for the record holds the pattern, the pairing, the row, the size, the name and the prints of its photos: one changed
  price makes one file anew.

## Not built here

The lines that join these files to the set in the box, to the guide and to the older road of a set are their owners'. Until then no program
reaches a plan, and the default of every existing run is as it was, except the formats of `variants`. The project's note is not read here.
No model was asked and no real box was run for this change.
