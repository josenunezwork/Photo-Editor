# One sentence for a whole project: the doubtful photos stand first on the grid

Status: draft. Lane projectask, 29 December 2026.

## What was wrong
One doubtful photo took the whole set off the project's grid and into Ask's narrow panel, one photo to a row. The panel's
count and the thread's count disagreed. "Tell me which are doubtful" was read as work for the image engine.

## What holds now
- **The set stays on the grid.** Once every draft is made, the photos in doubt come first, each with its reason in a few words.
  While drafts are still being made nothing changes its place.
- **Keep takes the good ones.** A draft in doubt is not ticked by itself, and Keep All does not tick it.
- **One set, one Keep, one Undo.** A sentence for some of the photos ("just crop them square") is held in the same set
  (`photoWishes`), so what was good stays, and Undo All takes back everything kept with one press.
- **One by One** opens the old list in Ask; **On the Grid** comes back.
- **The suggested look rests** while a set of Ask's is open in the project, and begins again after.
- **The worker draws the full-size background at Keep**, with the same code as before (`askSetFullSizeFill.ts`), so the
  window stays free. Without a worker the page draws it itself.

## Not chosen
A second set beside the first for the photos in doubt: it would have had its own Keep and its own Undo.
