# ADR 2287 — A new ground keeps the shadow the thing has in the photo

Decided by the lead, 31 December 2026, for lines under both fronts, and first by the lane for rims in `newGround`. **A changed default**: the same line gives
another picture than the day before. In the app only behind **New Ask**, which is off by default.

**What may now happen.**
- A thing that stays where it stood keeps the shadow it has in the photo when it gets a new ground (`kit/ownShadow.ts`). Before, a new shadow was always
  cast. This holds for `.ground('#fff')` in a line of front 3, `background` under front 4, and `newGround`.
- Where the photo's own shadow cannot be told, a new one is cast. The result says which of the two it is, and why.
- `{on: 'floor'}` or `{on: 'wall'}` asks for a new one, `{on: false}` for none.

**What still may not happen.**
- The shade of a wall beside a thing is not taken for its shadow. Such shade lies high up beside the thing, apart from it, faint, and as deep far off as
  close by. A shadow cast to the side, or one that runs up along the thing, is kept.
- A thing that was moved, or that its photo cuts off at the bottom, does not keep the old shadow.

**What was measured.** Of 20 own shadows 17 were good by a model's eye, and the other 3 said why they could not be kept. A first rule against wall shade
also refused ordinary shadows and was taken back within half an hour. The one that stands found the smudge beside two women, and none on four bags and six
sample photos. Each of its four limits has a drawn picture that needs it.

**Not proven.** The rule for wall shade rests on few photos: a case of another kind can still leave a gray smudge.
