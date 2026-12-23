# Draft ADR — mb-er-ask-picture: an added image stays with its request, and words that mean one are not sent without it

Status: draft (lane mb-er-ask-picture, 2026-12-23), decided by the engine round's manager under the owner's delegation.

## Context

A person can add an image in Ask and write "Match the look of this image." The engine's panel takes that image once,
when its Send card opens. Only **Ask Again** gave it back after the card closed unsent. Every other way back opened a
new card from the words alone:

- The offer's button in the thread, and the same words sent again, lost the image and the words edited on the card. With
  a remembered setup both started the engine at once, paid, without the image.
- The part of a request that only the engine can do lost the image of the whole message.
- Ask Again lost it too when the card closed before the image had been read.

"Match the look of this image." with no image went to the engine as well, which was then paid to guess.

## Decision

- **One way back.** `unsentCardHandOff` in `host/engineHandOff.ts` is asked by every hand-off to the engine. When the
  words are those of a Send card that closed unsent, that card opens again as it was left: words, images and mark. It
  always opens for review. Sharing, cost and consent start over, as before.
- A card that held nothing but its unchanged words is left alone, so a plain request sent again still takes its usual
  route.
- The same words sent again are the same request, as typed now; a newly added image replaces the old one. Other words
  forget the card. A request never takes up an image added for another one.
- **No image, no send.** When the words mean an image that is not the open photo and there is none, nothing is handed
  over. The words stay where they are, and the box says "Add the image you mean first. Nothing was sent." beside
  **Add Image**, until an image is added or the words change. Reference photos saved for the project count as an image.
- `askReferenceWords.ts` decides from the words, on the device. People call the open photo "this image" too, so it says
  yes only where the picture is the source of the change ("match the look of", "use this photo as the background") and
  no in doubt: a wrong yes refuses a good request. The picture's name must end the phrase, so "change the background for
  this photo to white" goes through. A likeness must open the request, so "put it on a beach but keep the same angle as
  this photo" does too. With an area marked, "like this" means the mark. A request about several photos is never refused.
- **A follow-up on a kept result goes on.** Its task still has the image it began with, so "make it look more like this
  image" continues it. It is refused only when Ask knows there is none: the request left the box at once without one,
  was done on this device, or its task is gone.
- **A refusal ends nothing.** While a discarded result still offers Undo, such words stay in the box with the same line
  until an image is added, and the Undo stays.

Nothing changes in what leaves the device, prices, limits or consent. No stored data changes.

## Known gaps

- The Send card itself does not ask: an image taken off on the card, or words changed there to mean one, can still be
  sent from it. The card belongs to another branch at the moment; it needs one check with `askWordsNeedPicture`.
- A kept result whose request was sent from its Send card counts as having an image, because one may have been added
  there and the panel does not say. If none was, "make it look more like this image" still goes out without one, as before.
  A continuation the panel itself declines (its allowance is used up) starts a new request from the words alone, as before.
- "Add this logo" is not refused, because the logo may already be in the photo or be described in words.
- Only the last closed card is kept, in memory, for its photo. After another request, or a switch to another photo, an
  older line's Ask Again puts its words back in the box, without the image.
- The words are read in English only.
