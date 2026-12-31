# Taking a thing away gives the ground its own light back, and says what still shows

Status: proposed, lane cleanaway, 30 December 2026. It works only in the new Ask, which is off unless a person turns it on.

## Why
A faint patch stayed where a thing had been. Measured on twelve grounds with known truth (wood, walls, linen, folds, sand, carpet, stone, a dark
glossy table, a slope of light, paper, marble, a table edge), each cleared by a box, an outline and a mask: every way left the thing's soft shadow
standing outside of the mark, and the filling took its light from there. A mask of a whole thing was the worst, 10 to 28 levels of 255 off on ten of the twelve,
because it went the way of letters and scratches, with a woven grain of its own.

## What was decided
- **The soft shadow beside the mark gets its light back** (`programBox/kit/lightBack.ts`), and is not painted over: the ground is in the photo, only dimmer. For
  each stretch of the rim a shadow is fitted that is darkest at the mark and ends in view. It counts only if it stands out of the grain, its neighbors
  agree, and no edge lies in between. On ground with veins or boards it has to lie along a sixth of the rim, for each false one lay along less. No place gets
  lighter than the open ground beside it.
- **The light of a filling is carried on from all around** (`askRoad/carriedLight.ts`). A filling copies its grain from elsewhere and brings the light of that
  place along. The grain stays, the slow light is replaced. Where the ground varies much, less of it, and on folds nothing.
- **A smooth filling gets the grain of the photo's own ground** (`askRoad/grainBack.ts`): where many pieces were averaged, the threads and boards of a piece nearby are laid in, as
  strong as right beside the place. Only ground without an edge or a mark lends any.
- **A line that runs behind the thing is carried on** (`programBox/kit/crossed.ts`): the back edge of a table was wiped out before. A wide band is a strap or
  a pole that runs on past the place, and is refused as before.
- **A mask of a whole thing goes the way of an outline** (`programBox/kit/maskLines.ts`). Letters, lines and small marks go to the pixel as before.
- **A box first finds the thing it was drawn around** (`askRoad/tracedMark.ts`): the free finder looks into it, and what it sees goes the way of a mask; the
  ground in the box stays the photo's own. Only when it sees nothing that fits, or nothing sound comes of it, the box goes as it was drawn. What the finder leaves
  out and hangs on the thing (a white tip on light sand) goes, too. An outline that holds much ground, like one around the loops of a cable, is read as a box.
- **What goes on past the mark** goes along when it is short, up to 12 percent of the thing: the end of a cable, the tip of a brim. More is another thing that
  touches it, and stays: two caps that touch are one for the finder. A shadow is no such thing: it is told by being most of the ground around with less light on it.
- **What a filling cuts off** (`askRoad/brokenOff.ts`) and what ends close by goes along, and the place is filled once more; it counts only if less breaks off then. A crack or a
  board goes on farther and stays.
- **A shadow must end to its sides, too**: with its light back the ground along the rim has to be more even than before. In all cases tried it was, or it changed by hardly anything; a wall that begins
  behind the thing made it less even by 6 to 80 percent, and is none.
- **The foot of a shadow** is read a second time by itself, for it is darker there; and where no shadow can be told on rough ground, a rim of 0.12 of the thing's thickness goes along,
  but never into ground that was named as staying.
- **A box given by its four corners is a box**, of what goes and of what stays: small models write it that way.
- **Ways are tried on a small copy**, and only the best is made in the size of the photo and judged again there.
- **Boxes that lie over each other are one place** (`askRoad/clearAway.ts`): each took the other's thing for a neighbor, and a piece of it stayed.
- **Where nothing sound comes out, all is tried once more without the light given back**: of all cases tried none that was done before is refused now.
- **`clear` prints what an eye at full size still sees** (`programBox/kit/clearTold.ts`): so many percent darker or lighter than the ground around it, wiped of its
  grain, or something cut off at the rim, with the place. A small model sees a small picture and does not notice a faint patch. Nothing is printed where all is well.

## What was tried and left out
- The ground's light taken from far out: wrong on every slope and on marble.
- Less light carried on over rough ground, or only what is more than the ground varies by itself. On the made carpet a box comes out 3 of 255 too light (8.1, before 5.1),
  though its flat blob is gone. Each of three other settings mended that box and made the carpet by a mask worse than before (6.7 to 9.4, before 6.2; now 5.8), and most of
  them the stone floor and the boards. So the setting stayed.
- One shadow laid through the whole rim at once: false shadows of up to 8 levels on ground without one. Wider rims on rough ground (0.15 to 0.45): they mend one place and spoil the next.
- The seven other fills (selection fill and its worker, the rest of a thing, healing along a line, specks, old photos, cables): the light given back changes ground *outside* of
  the mark, and those tools promise to touch only what was marked. One call would not serve them, so they stay as they are.
- The new parts loaded only when they are needed: a worker is built as one file here, so it saves nothing.
- A leftover piece found by its color alone: a false alarm on 12 of 36. What counts now is that the thing ran on over the rim before and breaks off there now.

## What it costs
Nothing is sent anywhere, nothing is stored. Time on a busy Mac: even ground about a second; uneven ground 2 to 8 seconds, up to 14 where one way after the other is refused; each look of the finder is about 1.2 of it. The cable at 25 megapixels
takes 8.5 seconds of a free core (13.2 before the work on speed): 2.4 the fill at full size, 0.8 two fills on the copy, 1.4 the finder. Less than 3 needs a faster fill at full size
(`lib/fill/textureFill.ts`), not more work here.
Two workers of Ask, loaded only when a thing is taken away or a picture is looked over, grow past their limits in `scripts/worker-closure-guard.ts`, and the owner allowed to raise these two:
`clearAway` from 21 to 35 kB, `overLook` from 41 to 45. The measured sizes stand beside the limits.
