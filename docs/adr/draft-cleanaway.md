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
- **Boxes that lie over each other are one place** (`askRoad/clearAway.ts`): each took the other's thing for a neighbor, and a piece of it stayed.
- **Where nothing sound comes out, all is tried once more without the light given back**: of all cases tried none that was done before is refused now.
- **`clear` prints what an eye at full size still sees** (`programBox/kit/clearTold.ts`): so many percent darker or lighter than the ground around it, wiped of its
  grain, or something cut off at the rim, with the place. A small model sees a small picture and does not notice a faint patch. Nothing is printed where all is well.

## What was tried and left out
- The ground's light taken from far out: wrong on every slope and on marble.
- Less light carried on over rough ground, or only what is more than the ground varies by itself. On the made carpet a box comes out 3 of 255 too light (8.1, before 5.1),
  though its flat blob is gone. Each of three other settings mended that box and made the carpet by a mask worse than before (6.7 to 9.4, before 6.2; now 5.8), and most of
  them the stone floor and the boards. So the setting stayed.
- The new parts loaded only when they are needed: a worker is built as one file here, so it saves nothing.
- A leftover piece found by its color alone: a false alarm on 12 of 36. What counts now is that the thing ran on over the rim before and breaks off there now.

## What it costs
Nothing is sent anywhere, nothing is stored. Time, with six runs at once on one Mac: a box or an outline 1 to 12 seconds, one and a half times to twice as long as
before on uneven ground, about a second on even ground. A mask of a whole thing took a tenth of a second and takes 1 to 12 now: that is the price of true boards and threads
in place of a made-up weave. At 25 megapixels 4 and 13 seconds.
Two workers of Ask, loaded only when a thing is taken away or a picture is looked over, grow past their limits in `scripts/worker-closure-guard.ts`: `clearAway` 25.95 kB of
21, `overLook` 41.84 kB of 41. The limits were raised to 27 and 43 kB.
