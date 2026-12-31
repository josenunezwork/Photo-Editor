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
- **A new color replaces only as much of the old one as a pixel has.** A cut is often a little wider than its thing. At its rim the old color was taken off as far as the cut said, and its
  opposite was left: green along a pink cardigan, bright blue around a clay mug. A strong color tells how much of the thing is there, and the new one gives way; a faint one, such as cream on
  white, does not, so there only the tint goes that cannot be.
- **What lies in the same mask but is of another stuff keeps its color**, told by how far its hue is turned away from that of the thing: the wooden hanger in the neck of a cardigan.
- **One table says what a model costs** (`askWay.ts`), for the card, the caps and the runner. Haiku costs five times as much for the whole question past 100,000 tokens, so its desk drops old
  steps before it gets there.
- **In a set the program is written once, straight into the tool that runs it on both photos.** Tried first as a text of its own it was written twice, and writing is what a set costs. A mask goes
  wherever a thing goes, in every program: each refusal was a step paid for.
- **A photo of a set that came back goes to the small model first.** The stricter eye looks at what it hands in, and the large one goes on where it is stuck. The strongest is not asked in a set
  any more. Limits for the writing, for its second round and for one photo: 1 dollar, 50 and 30 cents (were 3, 1.50 and 1).
- **With the Claude plan the strongest model goes on at the desk from what stands and what was tried**, not from the whole talk, and only once the desk is stuck, as before. The early sign and an
  adviser stay off. With a person's own key nobody stronger is asked.
- **The Mac app's own types belong to every merge's check.** They were red in C4 and nobody saw it before the full release check.

With the plan nothing more is sent, paid, stored or deleted than before. With a key of the person's own, picked by the person, requests go to the Claude API and are paid by it. Nothing is on
by default: the new Ask stays off.

**Open.** Taking a large thing away on uneven ground: the small model leaves a pale patch, and the look says so. With the larger model leading, both that were tried again were clean.
Whether the larger model always leads for such wishes is not decided here.

## Wishes about photos are written as lines (30 December, C5)

The lead decided that the new Ask, which itself stays off by default, writes a wish about photos as a line of steps (`kit/photoChain.ts`, front version 2) and no longer with the page of commands.

- **One switch:** `IN_LINES` in `program/programTask.ts`. False gives the page as before, to compare the two. In the bench it is `runRoad.ts --chain`.
- **What goes out more than before:** where one photo is given, this Mac looks for what stands in it after the press on Ask. The small picture then goes to the same writer a second time, with a number on each thing, and a line for each: number, place, color. The card and the first text that is shown before say so. The masks stay on this Mac: the box reads them as files that only it knows (`askRoad/foundFirst.ts`).
- **No new offer:** where the cut-out model is not on the Mac, nothing is numbered, for the photo's own edges are not sure enough. A cut-out offers the model as before. At the desk it is offered before the work, as before.
- **Not in lines:** wishes about lists or layered files alone, and those about more than eight photos. They never went over the photo road.
