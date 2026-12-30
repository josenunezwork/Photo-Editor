# ADR 2226 — No photo of a set is called good while something in it is plainly wrong

Status: draft. Lane setlook, 29 December 2026. Off: only in the Mac app started with `--program-box`.

## What was wrong
The set's one look at its results shows three products to a sheet. It let a missing drum through, and so did the cutter, which
called such a cut clean when its finder had never seen the drum. Single photos had a close look at each cut; sets had none.

## What holds now
1. **Each cut of a set gets the close look of a single photo** (`cutTool/cutEye.ts`, called by `askSet/lookAtCut.ts`), at the
   cut the set really works with, whichever way it was found. Three photos go into one question, each with its own full pictures.
2. **Code says where to look.** The look alone misses what is small or far from the cut. So places inside the cut that have the
   ground's color, and pieces beside it that an even ground cannot explain, are asked about by themselves, near and with more
   around. Only what is said twice counts.
3. **Old ground in an opening is taken out**, as in a single photo. The photo is then made again with the mended cut.
4. **A fault seen at a cut stays until another cut has passed twice.** Asked again about the same cut, the look says "nothing"
   now and then: that is luck, not a mended cut. The second look is told what was wrong with the old cut. Without that it let a
   clear stand through whenever the product's name said "on stand" (0 of 3 named), with it it did not (3 of 3).
5. **A cut found along the color of its ground goes to the person.** Thin rests along its edge get past both looks.
6. **Where the sheet of three has a fault and the close look has none, that photo is shown alone.** The sheet mixes its rows up.
7. **Nothing waits that need not.** Each dozen is sorted and looked at while the next is being cut out; each three results are
   looked at while others are made; each photo goes its own way to its second try. What came of it counts when all are made.
8. What only holds a thing up for the photo is no longer a part of its name, or the look takes a clear stand for the product.

9. **A cut that passes is looked at once more where the cutter itself doubts it.** One look misses a fault now and then.
   On two such cuts the second look named it 16 times of 16, and it doubted 1 of 33 looks at good ones.
10. **What cannot come out better is neither made nor asked about**: the same cut again, or a second cut that is wrong again.

## What it costs
Sixty photos, before this and now, run side by side with the signed-in command, nothing answered before, four questions at a time,
2.2 seconds waited for each first cut: 281, 256, 290 and 298 seconds before; 262, 263, 246 and 278 now
(the last pair with all of the above). 3 cents before, 13 to 15 now; 37 to 41 questions before, 124 to 149 now. The command wrote each picture into a cache that nobody reads again: without that the same sets took 9 cents.
So for a question whose page has fewer than 4,000 characters nothing is kept (`PAGE_WORTH_KEEPING`): only the page is the same in two questions.
The long page of the program's writer is kept as before. On twenty photos a question then cost 0.064 cents, not 0.095. Sixty photos: 9.0 cents for 123 questions in 180 seconds, on a Mac that cuts several at once. The card says 9.

## Turned down
- **Only the cuts that doubt themselves.** The worst ones, a missing cymbal and a clear stand, were called clean by the cutter.
- **One small sheet with several products for the close look.** That is what missed the drum. Three photos in one question, each
  with its own full pictures, found as much as one question each (28 of 28 both), and that is what is used.
- **Filling in a piece that was left behind.** On white, a white part near it stays lost, and the sign for it would be gone.
- **The places of three photos in one question.** The engine takes 12 pictures in one question. Within that it saved none (35 and 36 questions, 33 to 37 before).
- **A closer look that may clear a doubted photo.** Of 21 doubted ones the judge called 18 wrong and 3 right. Two of the 3 were
  small photos, which is measured and not seen, so there was one to win and 18 to lose.
- **More than four questions at a time.** The engine refused the fifth. Since then it takes as many as the Mac's memory allows (`asksAtOnce`).
- **Half see-through patches inside a cut as a sign.** Good cuts have larger ones than the faulty one it was meant for.
