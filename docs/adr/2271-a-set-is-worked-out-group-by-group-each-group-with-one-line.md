# ADR 2271 — A set is worked out group by group, each group with one line

Decided by the lane `projectgist`, 30 December 2026, on the owner's words of that day: a folder of photos is understood once and cheaply, and
then little is done per photo. Only behind **New Ask**, which is off by default. It changes `2257-hard-work-on-many-photos-is-worked-out-once-on-two-of-them.md`: that way stays as the way back.

**Before.** One program was written at the desk by the large model for all photos of a set, from the two that are least alike. For 20 photos with
stands, hands and three kinds of ground that program was 12 KB long, took $6.83 and 23 minutes, and most of it was code for the differences between
the photos.

**Now** (`askSet/byGroups.ts`, with `projectGist/`):

1. Code looks at every photo on this Mac: the mask of its thing, its ground, light, colors and sharpness, and groups them.
2. The small model sees all photos once, on one sheet, with what code found. It says which need the same work, what must come out alike with its
   exact values, and which photos the wish asks nothing of. Those stay as they are.
3. Each group gets one line in the words of the kit's front (`photo.find('the ring', own.box).ground('#e6dccb')`), all groups at once. What
   differs from photo to photo each photo brings itself, in `own`: nobody is asked for it.
4. The groups run side by side. The parts of the photos that the finder will be asked about are found while the questions are under way, and a
   run ends at a cut that is not there yet in place of going on with a stand-in.
5. As soon as two results of a group are there, code holds each against its photo and the large model looks at both pairs in one question.
6. Where three or more of a group, and at least half of it, come back, its line is told once what is wrong. What is wrong then goes to the desk
   photo by photo, to the small model first, as before.

When the look or no line can be read, the set goes the way of before. A set that was begun the way of before goes on that way.

**Kept.** The plan with all lines, each result under the print of its photo and its program, and each verdict. After Stop nothing is asked, made or
looked at twice. Nothing is kept in the project before the person presses Keep.

**What leaves the Mac.** Their words, small copies of the photos and results, and enlarged parts of them. The card says so before Send.

**What code cannot see is looked at by the large model, two pairs to a question.** With 24 pairs and 14 planted faults it found 13, the small one 9 to
11; code found 11 and together with the large one all 14.

**What cannot be told small is looked at once more, large,** before anything is mended: "I cannot tell" had gone to the desk at once, for up to
22 cents. The larger look costs half a cent.

**A single photo that comes back gets 12 cents and four minutes,** not 30 cents and eight. What is not better by then is named to the person. Its
later turns were dear and seldom helped.

**Several things in one photo.** Code gives each photo two boxes, one around all that stands there and one around the largest thing. Where they
differ, the one who writes the line is asked which of them the work is on: a mug turned green took its spoon along.

**On the card** the price is now about 20 cents and 3 cents for each photo, never more than $1.50 and 10 cents for each photo (before: $2 and 10, never
more than $4 and 15).

**A badge can be told to be small** (`{as: 'badge', small: true}`), an addition to the frozen front: each photo chose the largest that fits, and a
set showed eight sizes. It keeps one size and one corner over the set, and shrinks or moves only where the thing leaves no room. A badge fits into
the empty corner beside a cut-out thing: there the thing counts by its outline and no longer by its box.

**Three mends for any photo, not only in sets.** Each foot that stands gets its shadow, also one farther back (`kit/feet.ts`). The colored light of the
old room can be taken off a thing on a new ground, when asked: `newGround(photo, thing, color, {light: 'even'})`. And a new color leaves a tint of the
ground alone that was there before, as the brown shade of a curtain behind a bowl.
