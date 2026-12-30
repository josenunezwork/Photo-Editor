# ADR 2199 — Ask is one bar under the photo

Status: draft, lane `askface`, 29 December 2026. Behind the Mac app's program switch, and not joined yet.

## Context
Ask had a panel, a program window, a live view and cards for steps. A person had to learn four places for one thing: say it, see it, keep it or say what is still wrong.

## Decision
- One bar stands under the photo and says one thing at a time: the wish, the plan with its price, the work, the result. All else is seen on the photo: lights on what is in hand, the names of the things before anything is paid, a close look beside the place that is in doubt. Files lie over the canvas as on a light table.
- It was chosen against a sheet beside the photo, as clickable pages, by a helper who saw only pictures (85 percent sure): one sentence is quicker to read than a list of ticks, and three hundred files need the whole canvas.
- The view knows no program and no model. It calls an `AskRoad` and shows its events (`src/lib/automation/askFace/askFace.ts`): those of the live view, and `plans`, `spent` and `did`. `askRoads.ts` is the one place where a road is plugged in; today that is the program box.
- Nothing is paid before a press on Send under the price. The keyboard never stands on that button by itself, so a held Enter buys nothing. What would cost more than was agreed comes back as a new plan.
- “Still wrong?”, an answer, “Fix This” and leaving a thing out are one call, `still(words, agreedUsd)`: the price that stood on the pressed button, 0 under plain words, so what costs more is shown as a plan first.
- What is in doubt is answered before Keep leads. Until then the button reads “Keep Anyway”. A file that is left out is not saved.

## Consequences
- The bar carries `data-ask-draft-bar`, so the photo makes room for it as for Ask's other bar, and nothing new measures the canvas.
- Saved buttons, a program written by hand and the choice between several connected models exist only in the older window until they have their place here.
