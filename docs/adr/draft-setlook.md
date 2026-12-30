# No photo of a set is called good while something in it is plainly wrong

Status: draft. Lane setlook, 29 December 2026. Off: only in the Mac app started with `--program-box`.

## What was wrong
The set's one look at its results shows three products to a sheet. It let a missing drum through, and so did the cutter, which
called such a cut clean when its finder had never seen the drum. Single photos had a close look at each cut; sets had none.

## What holds now
1. **Each cut of a set gets the close look of a single photo** (`cutTool/cutEye.ts`, called by `askSet/lookAtCut.ts`), at the
   cut the set really works with, whichever way it was found. What it names stays, also when the sheet of three sees nothing.
2. **Code says where to look.** The look alone misses what is small or far from the cut. So places inside the cut that have the
   ground's color, and pieces beside it that an even ground cannot explain, are asked about by themselves, near and with more
   around. Only what is said twice counts.
3. **Old ground in an opening is taken out**, as in a single photo. The photo is then made again with the mended cut.
4. **Where the sheet of three has a fault and the close look has none, that photo is shown alone.** The sheet mixes its rows up.
5. **Asking does not wait for cutting.** Each dozen is sorted and looked at while the next is being cut out.
6. What only holds a thing up for the photo is no longer a part of its name, or the look takes a clear stand for the product.

## Turned down
- **Only the cuts that doubt themselves.** The worst ones, a missing cymbal and a clear stand, were called clean by the cutter.
- **Several products on one sheet for the close look.** That is what missed the drum.
- **Filling in a piece that was left behind.** On white, a white part near it stays lost, and the sign for it would be gone.
