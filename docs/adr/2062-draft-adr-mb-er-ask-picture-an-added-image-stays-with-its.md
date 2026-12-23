# ADR 2062 — Draft ADR — mb-er-ask-picture: an added image stays with its request, and words that mean one are not sent without it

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
  forget the card.
- **A request never takes up an image added for another one.** The image in the box goes with the words in the box, with
  the message it was sent with, or with the request the box asked for it for. Send Again, Ask Again and the button for
  the part Ask could not do leave it there when it is for other words; otherwise those words would later start without
  it. With nothing written in the box no words claim the image, so there a request that cannot go without one takes it,
  and so does a closed card whose own image was taken off. A request that only takes something from an image, asked for
  while the image is there for other words, is not sent: the box says "This image goes with the words in the box. To use
  it for that request, clear them first. Nothing was sent."
- **No image, no send.** When the words mean an image that is not the open photo and there is none, nothing is handed
  over. The words stay where they are, and the box says "Add the image you mean, or say what to change. Nothing was
  sent." beside **Add Image**, until an image is added or the words change. Reference photos saved for the project count
  as an image.
- `askReferenceWords.ts` decides from the words, on the device. People call the open photo "this image" and "the
  reference image" too, and no word tells the two apart. So only a request that says nothing else, from its first word to
  its last, means an added image: "match the look of this image", "use this photo as the background". Anything more and
  it goes through, because it may be about the open photo: "use this photo as the background, and add a big title",
  "brighten the reference image". A wrong yes refuses a good request; a wrong no does what Ask did before. With an area
  marked, "like this" means the mark.
- When the person chose a use for an added image, the words in the box then mean that image, whatever else they say. If
  the image is removed and those words are sent unchanged, Ask asks for it.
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
- A longer request that does mean an image which was never added still goes out without one, as before: "match the look
  of this image but keep the mug sharp". So does "add this logo", because the logo may already be in the photo.
- An image added with nothing written in the box does not go with an earlier longer request sent again, even when that
  one meant it, as before. It stays in the box; it can be added on the Send card, or the words sent again with it.
- "Make it look like this photo" on its own is refused, even when the person meant the open photo. The line says what to
  do instead: say what to change.
- Only the last closed card is kept, in memory, for its photo. After another request, or a switch to another photo, an
  older line's Ask Again puts its words back in the box, without the image.
- The words are read in English only.
