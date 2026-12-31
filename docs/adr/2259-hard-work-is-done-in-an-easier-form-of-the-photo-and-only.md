# ADR 2259 — Hard work is done in an easier form of the photo, and only the edit comes back

Decided by the lane `thereback`, 30 December 2026, on the owner's page "Change the picture into a form in which the work is easy,
do it there, and carry only the edit back."

**Before.** A program of the new Ask worked on the photo as it stood. Words on a leaning label, a jar or a box were painted over with a
patch and written again in a plain type, level, in the wrong place. A logo on cloth ran over seams, and "large" or "small" counted for little.

**Now.** Three commands of the kit, all free and on the device:

- `through(photo, form, work)` gives the work a slanted face seen from the front, or a round body rolled out, and carries back only what is
  different. A pixel of the photo that the edit does not touch is never written, so it is the same to the byte. Where the edit leaves the
  fine detail in (a new color or light), the detail that the way there and back would cost is laid on again. The form is plain numbers, so a
  stage can write it down and open it again.
- `reword(photo, place, old, new)` puts other words in the place of printed ones, or takes them off. It finds the words near the place that
  was named, reads their lean and bow off the print, compares each letter with the types of the Mac, and sets the new words in the
  nearest one, as large, as far apart, in the same ink and light. It reads nothing: the model says what stands there.
- `printOn` takes `size` as the wish says it, keeps a print on cloth on one free piece of it, upright to the thing and in its middle.

**Proof.** 24 fresh requests through the cheapest model, the kit before and after, judged by eye at 100 %: six are right that were refused or
plainly wrong, none that was right was lost, and nothing changed outside the edits. Six more were refused both before and after, because the
guide's rule on what is said to buyers was read strictly.

**What it costs in sharpness.** Four photos, the whole face taken there and back: the usual way keeps 31 to 63 % of the fine detail,
`through` 100 % when only the light changes, and no byte outside the face differs. New lettering is as sharp as the old print was.

**When in doubt it stops.** Words that are not found, no room, a pattern under the words, or a type too far from the old one: the program
gets one sentence that says so, and asks the person. Hand lettering can be taken off, not set anew.

**Not built.** A leaning thing set upright, a part enlarged, light apart from color, even light for finding and folds apart from
print are no forms of their own: no request of the trial failed for want of one. `through` therefore has no form that cannot go back.

**Open.** A Mac has some twenty types that suit; a rare one is replaced by its neighbor, and the program is told. Words on a small tag of
another color, and one word in two types, are refused.
