# ADR 2246 — Version C of the new Ask: what is joined, what is gone, and who may hand over many files

Decided by the lane `joinround5`, 30 December 2026.

- **Goal lists and forced steps are gone** (`askRoad/loop.ts`, `record.ts`, `goals.ts`, `goalChecks.ts`). What one program does not get right goes to the desk, where the model leads. Of
  their checks the desk keeps the three a script can say for certain: size, shape and ground (`askDesk/asNamed.ts`).
- **At the desk the better result stays.** What is handed in later takes the place of the one that stands only by the rule of `askRoad/whatStands.ts`, and photos that are done stay done when
  one of them is worked on again.
- **A layered file with a list that fills it never goes to the desk.** At the desk pictures are kept and not saved, so the many files of `variants` would be lost while the model says that they
  are made. Such a set goes to one program, as it was built and tried, and called at the desk all the same the command says why it cannot.
- **When the look at the first three photos failed, the end does not say that anybody looked.**
- **How masks are mended stands on the desk's page only.** The small model with one program got 1 more of 24 right by it; the short road's page stays short.

- **At the desk the person's own key pays no more than the card named.** What the short road has used of it is taken off first. With a key no strongest model leads, because
  its price is not known to the app; an unknown price is refused before anything is sent.
- **A line that lies right stays.** `toEdge` moves a line only where the step of color at the new place is clearly larger than at the old one, looked at over fifteen pixels.
- **The price of a picture stands in one place** (`src/lib/automation/askChain/picturePrice.ts`): the price table, Ask's reckoning and Power's words take it from there. Power says
  about 5 cents, one large picture by itself; Ask counts 7 cents, with what is told, shown and thought, and holds 10 until the price is known.
- **A saved Claude key can be forgotten in Power while the new Ask is off.** Only a saved key is shown there; without one the screen is as it was.
- **The ceiling of `pixelPreparation.worker` is 348 kB** (was 338). The plain build was always under it; the build for the Mac app was never measured, and there the shared pixel code
  keeps the page's half as well (344.17 kB).
- **Programs for many photos run in several closed boxes side by side.** Each program still has a process, a session and an end of its own, and each box its whole limit (6 GB, at most a
  quarter of the Mac's memory). All of them together may take no more than that quarter: a Mac with less than 48 GB keeps one box, one with 96 GB has four. The page picks a box by its number;
  how many there may be the main process counts for itself. A single wish keeps the first box.
- **Of hard work on many photos up to four photos, and four that are mended one by one, are under way at once**, two on a small Mac as before. Near the most a set may cost no more than two
  answers of a desk are open: what an answer costs is known only afterwards, and it can be 31 cents.

With the plan nothing more is sent, paid, stored or deleted than before. With a key of the person's own, picked by the person, requests go to the Claude API and are paid by it. Nothing is on
by default: the new Ask stays off.

**Open.** Taking a large thing away on uneven ground: the small model leaves a pale patch, and the look says so. With the larger model leading, both that were tried again were clean.
Whether the larger model always leads for such wishes is not decided here.
