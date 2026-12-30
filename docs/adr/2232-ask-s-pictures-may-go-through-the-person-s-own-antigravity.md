# ADR 2232 — Ask's pictures may go through the person's own Antigravity

Status: proposed, lane agypaint, 30 December 2026. The owner asked for it: Google's picture service by key is out for some days.
Goes with [2084](2084-draft-adr-image-edits-through-the-person-s-own-agy-sign-in.md),
[2097](2097-draft-adr-when-agy-is-full-used-up-or-too-small-for-an-edit.md) and
[2110](2110-draft-adr-the-mac-app-offers-the-person-s-own-antigravity.md).

## What may now happen
- **Where Antigravity is already chosen for pictures, the photo tools of Ask draw through it, too.** The setting is the one that is
  there. Nothing is on by default that was not. Where only a key is set up, all is as before.
- **It is the same service** (`agyImageService.ts`, `draw`): the version list, the sign-in, the choice file, the private folder, the
  gate and the check afterwards run for each picture, and none of them is loosened. The mask is laid on by the app: outside of it every
  pixel is the photo's.
- **A yes on a card before every picture,** though it costs no money. The card names what goes, that it goes to Google through the
  person's Antigravity sign-in, the terms of 2110, and that their own rules and hooks apply. It names no price and says nothing is free.
  At most six pictures go for one wish.
- **With the engine off, the saved choice counts.** Where Antigravity or a Google key is chosen for pictures, Ask says so before the
  wish goes, offers to turn the engine on when a picture is wanted, and only then shows the card for the picture. Not Now draws none.
- **An edit that comes back softer than the photo is not refused here, but the card says so.** 2097 refuses it where no card can say it.
- **A picture made once is kept** under the same name as one from Google, and serves both.

## What still may not
- **No service takes the other's place.** The question says whose way the person agreed to, and the engine refuses it when that way is
  closed. When Google turns the key away, new wishes are offered Antigravity for 15 minutes, on a card of their own.
- **After a picture may have left, that question is over** for both services. Only a new attempt with its own yes is sent. After one
  that left without its check, or a refusal at 429 or 503, the wish asks for no more pictures.
- agy's small model copies the words into the call, and now and then changes one. The gate refuses that call, so nothing has left; the
  service then asks agy once more under the same yes, and no third time.
- agy rests 15 minutes after 429 and 90 seconds after 503. Ask counts its rests apart from the engine's other pictures.
- Stop ends the waiting, not a picture that has left: it is kept for the next time, as with Google.
- A no to one more picture is no word against the one that is drawn: the program is told to use it again by the same words, for nothing.

## Consequences
- An engine from before this refuses nothing and offers nothing new: it does not say `by`, so the app never asks it for Antigravity.
- agy's image tool takes seven shapes and refuses a call with another one, unsent. Ask and the older photo edits send what goes to agy in one of those
  (`PLAN_SHAPES`), so a photo in 5:4 or 4:5 is squeezed by some 7 %, one in 21:9 by almost a third, and drawn back into its own shape, and a picture kept from Google in one of
  these three is not found again for agy. The engine refuses such a shape before it starts agy. In the older edits
  the photo and its mask are squeezed alike in `agyImageService.ts`; a photo as long as 4:1 is not sent, and whether an edit comes back too soft is told by what agy really draws.
- Only agy 1.6.4 and 1.6.6 may draw (`AGY_IMAGE_VERSIONS`). When agy updates itself, Ask's pictures stop with that sentence until the gate is
  tried on the new version and it is added by hand. `npm run engine:agy-gate -- --pictures` tries it with made-up pictures (three are drawn
  on the plan) and prints what held; it adds nothing.
