# ADR 2348 — A Gleam Is No Thing, and a Search That Broke Off Says So

- Status: accepted
- Decided by: the builder of this change, on an order to make `find` right in all cases

`find` told the light on a glossy ball as a thing of its own, threw away the whole search when one thin part came out empty, and whoever called it went
on as if nothing stood in the photo.

**What was decided.**
- A piece that lies wholly on another thing and is only its light is no thing. It is known by its rim: light adds to every color and dies out softly,
  a thing in front of another begins at a line. `foundGleams.ts` measures the mean color at each step from the middle of the piece outward; the way from
  full light to none must be at least 4 pixels of the copy and half the size of the light itself.
- A part of which the second look leaves nothing is not found: `coverInBox` gives null, never an empty cover. The other parts stay.
- A search that failed, or whose finder gave no answer, comes back with words that say so (`searched.ts`). They reach whoever writes the program.

**What must hold.**
- In doubt a piece stays a thing. So a light with a sharp line (a window on a mug) is still told as a thing, and so are some round soft lamps: they
  cannot be told from a button out of focus by their rim.
- The size is taken from where half of the light is gone, not from the line of the piece: a finder draws that line at any distance.
- The mean all round its rim hides a thing that is lit from one side: lighter than what is behind it here, darker there. So the rim is looked at in six
  directions, too. Where it gets lighter outward in one of them, or begins at a line in two, it is a thing. This costs some lights with a hard side, which
  are told as things; a lost thing weighs more.
- Its bright middle is often a piece of its own, and the light around it a ring. Holes are filled before it is judged.
- That the finder gave no answer is a mark on the list of things itself (`lacksFinder`), so that it comes out of the worker and through the search ahead
  of a wish. Whoever makes a new list of it takes the mark along.
- `searched` throws on when the person stopped. Any other failure is told, never an empty list alone.

**Left out.** A test that nothing around a gleam may be brighter in any one color. It was built for a thing of two colors that is far out of focus, whose
lighter half is now lost when there is no finder; it did not bring that half back.
