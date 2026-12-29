# ADR draft — Ask looks for a named thing itself before it asks for a tap

- Status: accepted
- Date: 2026-12-29
- Decided by: lane askfind, on the owner's delegation

## Decision

In the Mac app with SAM 3.1 set up, a sentence to Ask that names a thing starts the finder: the app sends the open photo (at
most 1280 pixels long) and the words to its own model on this Mac (`models.segment` with `text`). Before, that model ran only
after a click. The person's sentence is the action that starts it; nothing runs while they type or before they ask.

`src/lib/segmentation/findNamedThing.ts` alone decides what the finds mean: **one** goes on, **ask** shows what fits, **none**
says so. A program calls the same function (`npm run photos:find`).

- A color or light wish with one sure find becomes a draft at once. Nothing is written before Keep.
- The named thing comes before the photo's main subject and before all of the photo. "Make the box darker" used to darken
  whatever the photo was of, and "brighten the cushion" all of it. Now the thing is looked for, and where it is not there Ask
  says so. "Brighten the hall" stays a wish for the photo: a name that is not found there, or is nearly all of it, is no thing.
- What the app has its own readers for (sky, face, hair, backdrop, cables) is served by them as before.
- A wish that this device could not place, and that went to the paid engine where one is connected, is now tried here first.
- A thing to be taken out is outlined first and goes only with **Take It Out**, its number or a click on it: that fill writes
  its History step at once, so it needs the person's own press.

## What still may not happen

Nothing leaves the Mac, and nothing is downloaded. The browser finds nothing by name and asks for the tap as before. The model
returns outlines only; it chooses no edit. A thing that is smaller than a speck, doubtful, or one of several is never changed
without a question.
