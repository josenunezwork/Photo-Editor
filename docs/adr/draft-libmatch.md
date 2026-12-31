# ADR — Draft: One photo like another, hard places laid flat, and a color with its surface

Status: draft, lane libmatch, 30 December 2026. Three calls for the program that answers a wish on a photo (ADR 2208), each as a command and as a step of a line (draft-toolmap). On trial: the guide does not tell models of them yet (`kit/lineFront.ts`, `Trial`).

**Why.** A set of photos looks like a set when light, tint and ground are the same. Until now a program could only guess at numbers for that. And print on a slanted or round face was worked on as it lay, so half of a word stayed or a patch showed.

**What.**
1. **`like`** (`kit/like.ts`): the light, the tint of the lamp and the ground of another photo, which leads and stays as it is. The ground is told from the rim of the photo and laid as a smooth field through its bare cells (`kit/evenField.ts`). It takes all of the difference; the thing takes the light and half of the tint, and that only along the line from amber to blue, for only that can be a lamp. Its own shadow stays and gets as deep as the other one's. Without a named thing, light and tint only.
2. **`flat`** (`kit/flat.ts`): a face by its 4 corners, a round one by 6 points, lies flat, straight and in even light while it is worked on, and goes back by the way of `through`. What nobody changed is the photo's own, to the byte.
3. **`{finish: 'matte' | 'satin' | 'gloss'}`** on a new color (`kit/finish.ts`): two curves on the light that `recolor` keeps. A gleam gets weak and wide, or narrow and strong.
4. **Every number can be named, and the parts are handed out.** `like` takes how much of the light, the tint and the shadow, and `.parts` has the bare ground and the thing in its light. `flat` without work gives its picture, `at`, `from` and `back`. A surface may be one's own: `{shine, wide, texture}`.

5. **`light({warmer: 0.3})`** (`kit/warmth.ts`), below 0 cooler: along the line from amber to blue on which lamps and the day differ. Gray takes all of it, a strong color a third, pure white nothing, and the light stays as strong as it was.
6. **`blur(0.4, {keep: found[1]})`** (`kit/blur.ts`): every spot of light becomes a disc, as in a lens. What stays sharp is left out of the sums, so its color stands nowhere as a glow. The ground is sharp at the foot of the thing and softer farther off; `{depth: false}` makes it even. `found[1].blur()` is refused, for it could mean the thing or all but it.
7. **`scale(1.2)` and `move(right, down)`** (`kit/moved.ts`): the thing in its own photo, with its own shadow, read as the light that is missing beside it. An even ground is told by its light (`kit/bareGroundOf.ts`), any other is filled as `away` does it. Larger than 1.6 times, a ground that could only be filled softly and shows, and a thing that leaves the picture stand in `wrong`, so a line does not save them by itself. A side that the photo cuts off may not come into the picture. Several such steps begin at the first photo, so nothing is enlarged or filled twice.

**What may now happen.** A photo may get a ground that was never in it: a smooth one, told from the other photo, with a drawn shadow, when its own was not even. The person is told so.

**What still may not.** A ground of another color is not taken for another lamp, so the thing keeps its colors. What does not fit is said, to the person as a fact and to the writer with the next step. No gleam is made where the photo has none. The photo that leads is never saved over. Nothing is sent and nothing is paid.

**Decided against.** Matching the spread of all colors from photo to photo: a red shoe would turn the ground of the next photo pink. Pulling the corners of a face to edges near them: on a book cover they went up to 240 pixels astray. `sure` for how near a photo came to the other one: on a picture that name means how well it was cut out, and the saving stopped.

**Left.** The calls are as good as the cut: where it misses a foot, the foot takes the ground's color. `flat` does not make `reword` better. Metal plates on a thing in matte get dimmer, too, unless they are named to stay.
