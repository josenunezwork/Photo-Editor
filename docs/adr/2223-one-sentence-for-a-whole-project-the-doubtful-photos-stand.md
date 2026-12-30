# ADR 2223 — One sentence for a whole project: the doubtful photos stand first on the grid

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
- **A set waits while another project or photo is open.** It goes on drafting, unseen, and stands there on return. The rule
  that says which place a set belongs to (`judgeAskSet`) is unchanged; `askSetLeftBehind` only says that such a set may wait.
  A set whose work goes to the image engine still stops at once, as before. A new wish elsewhere is answered with where Ask
  is still working, never by dropping the drafts.
- **During a Keep the list of projects stays in reach.** A press on a project's card goes through, nothing else there does.
- **During a Keep the project stays in view.** Ask borrows the editor for each photo; the "Opening…" cover and the note about a
  photo's colors, which are for a photo a person opens, stay away. A smaller copy is still told.
- **The words for a doubt come with the set** (`why` on each result). The page and the bridge do not import the list of words,
  which would bring a Look's whole code into every Ask.
- **Two drafts at a time** in a large set, where no photo leans on another (`SET_LANES`). The drafts are the same as one at a time.
- **One of the first three is an easy one** when the wish is a new background, so the person sees the usual result too.
- **Closing the window asks first** from ten unkept drafts on. Unkept drafts are held in memory only and do not survive it.

## Not chosen
A second set beside the first for the photos in doubt: it would have had its own Keep and its own Undo.
