# ADR 2165 — A held photo comes with a first cut-out

Decided 2026-12-28 by the builder of this change, and kept by the session that joined it, under the owner's delegation
for the fifth interface round.

## Decision

Every `npm run catalogue:release` now takes one more step by itself. A photo held only because its product could not be
outlined, or because it shows a room, gets a draft of the likeliest product in it
([firstOutline.ts](../../scripts/catalogue/firstOutline.ts)). The draft is on the review page, where a person accepts or
rejects it, or copies the command that picks another thing.

The step uses the object finder on this device. Its files lie in a new `first-outline` folder inside the release.

## What still may not happen

- Such a photo is never released by itself. It stays held until a person accepts that very picture.
- No draft is made where the person check finds somebody, or is not sure, in the photo or in the piece to be cut out.
- No draft is made of a thing the photo cuts off: in a room that is a strip of what fills the wall.
- A picture that a person accepted, or one from an outline that was paid for, is not replaced.
- Nothing is sent, paid or deleted.

## What follows

A release takes longer: about ten seconds for each held photo, measured on a busy Mac. Many drafts show the wrong thing,
which no check can see. That is why the page calls them a first cut-out and asks the person to check.
