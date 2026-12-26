# Draft ADR: one sentence in Ask is one picture by Google, made from the whole photo at the press of Send

Status: draft, 25 December 2026 (lane quickedit). The owner decided on that day that the whole photo goes to Google when a
person presses Send. How the rest is built was decided by the lane. The integrator numbers it. Amends, for this one way only,
[ADR 0163](0163-an-image-model-edit-is-locked-to-the-approved-area.md) rule 2,
[ADR 0242](0242-adr-draft-a-paid-turn-is-shown-as-one-image-and-its-tries.md) (a marked request stops and asks before the
whole photo goes) and [ADR 0181](0181-paid-image-generation-default.md) (what is set aside for a picture).

## Why

Taking a person out of a photo took nearly three minutes, planned step by step, asked for no picture and left the person there.
Google's image model, given the same photo and the same words, sent a clean picture in 14 seconds for 5.5 cents.

## Decision

For words that need new picture (take out, put in, replace, change what something is, a new scene) Ask makes **one call**: the
photo and the person's own words, to `gemini-nano-banana-3`, with no planner before it.

- **The press of Send takes the whole photo**, with a mark or without. The card says so in a line of its own above the button:
  "Your whole photo goes to Google, with your words." With a mark it adds "and the place you marked": the mark itself is
  never sent, only one point of it in words.
- **One constant decides this**, `DIRECT_PICTURE_WHOLE_PHOTO` in `directPicture.ts`: `with-send`, or `own-click`, where the
  whole photo takes a button of its own. The card, the run and the engine read the same one, and both are tested.
- **With a mark the card also offers "Only this part".** The card draws on the photo the box that goes, the mark and some room
  around it, and exactly that box is sent. Where it would be nearly the whole photo, the card says that the mark is too large
  and offers "Send the whole photo", a press of its own. A run for a part without such a box does not start. A change stops
  softly before it reaches the border of the box.
- **The press is the yes, for this photo, these words and this one call.** Only the button's own handler can make one. The
  engine holds it in memory with the digests of the photo and the words, uses it up with the call, and refuses a call
  without it. A press on a card whose photo was changed in the meantime does nothing, and the card says why.
- **Only what changed is laid into the photo.** The rest is the photo itself, at its full size. A new colour counts as a
  change also where it is soft, so a wall or a product on white takes it whole. A product before a new background stays what
  it was, and no patch of the old background stays where the two happen to be alike, or in the gap of a handle. Where the rest
  of the reply is no longer the photo, in its light or in its fine detail, the whole picture is new: it is shown whole and Ask
  says so.
- **What a mark allows is read from the words, and the card says which it is.** "Remove this", "put a cat here", "make this
  wall blue": the mark points at the thing, which is taken whole; a change anywhere else is not shown, and where the model
  made all of the picture lighter or darker along with it, that is taken back out. "Make this blue": the picture changes only
  where it is marked. A change may pass such a mark by 3.5% of the photo's long side if it then stays whole; otherwise it is
  cut at the mark, and Ask says so. A new scene takes no mark. Nor does "make the background a beach" when the whole photo
  goes: it means all of the background, the card says so, and the marked place is not sent.
- **The next sentence works on the result.** Sending it keeps the waiting picture or draft first, as its own step with its own
  Undo, and the line under the box says so before the press. Then a new card stands there: nothing goes out without its press.
- **"Another one" makes one more picture of the same words**, after a press of its own. The earlier picture stays among the
  drafts and can still be kept, also when the new one is refused or stopped.
- **What the words ask to take out or change is not judged as lost.** The check of people and products does not run on this way.
  The person sees the picture, and only Keep applies it.

## Money

- The card says what a picture really costs, about 6 cents, and what is set aside until the bill is in: 56 cents. That is the
  most the call can cost by the published prices: the photo, the words, one 2K picture, and the model's whole answer limit as
  thoughts, because this model takes no lower limit.
- A limit too small for that is told on the card, before Send, with a button that raises it.
- **No second call by itself.** A refused, empty, broken or unchanged picture is one line with its cost, and the run ends. The
  planner's way stands beside it as a button that says what it may cost, except where it would meet the same refusal: an
  account limit at Google, a key it does not accept, or the engine's own spending limit.
- Where Google sent no bill, the line says "It may have cost up to" what was booked, not "It cost".

## What stays as it was

- Batches, sets, projects, the command line and every other service. Beside a mark, the planner's way still sends only the part
  and asks before it sends the whole photo.
- No planner, retry, effect, saved request or restored tab can make a yes.
- Another photo, a frame or a set along with the request takes the planner's way.
- Photos and words go only to the service the card names, and the key stays in the engine.

## Consequences

- One picture needs a key from Google and paid pictures turned on, but neither Docker nor a planner.
- A marked "remove this" now offers Google's picture first; this device's own free fill is one press away on the same card.
- A new scene is this one picture or nothing. The planner cannot make one, so the card says when it cannot be had.
- On a photo above 4 megapixels the new part is softer than the photo around it, and Ask says so.
- A file saved after Keep says that a part was made with AI, by the same mark on the layer as a picture of the planner's way.
- A reply with more than one picture is not ruled out by anything Google writes. Its bill would be booked as it is, and could be
  above what was set aside from about the eleventh picture on. No call so far sent more than one.
