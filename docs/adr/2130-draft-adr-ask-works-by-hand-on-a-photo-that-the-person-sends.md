# ADR 2130 — Draft ADR: Ask works by hand on a photo that the person sends

Date: 2026-12-26. Status: accepted; the owner asked that AI should be able to use the freehand tools, and the limits
below were decided while it was built. It opens the door that `draft-hand` left closed.

## Context

"Take the cable away" or "write mine next to it" ended in "I can't", or in a paid new picture, though a few strokes would
do. The app has a hand that plays strokes (`draft-hand`), but nobody could use it inside the app. To say where strokes
go, a model has to see the photo. Ask can already show a photo to a model: on one press of Send, with the person's own
key (ADR 0046), under an agreement with fixed limits.

## Decision

- **What the hand takes.** A wish for one place that strokes do better than Ask's other edits: thin things and marks to
  take away, light and color of one place, drawing and writing. Where an edit on this device serves the wish well, that
  one goes first and nothing is sent. Words that only ask for less or more move the sliders, and nothing is sent either.
  Where the model says that strokes cannot do it, the person can go on to the image engine from there; its own card asks
  before anything is sent to it.
- **One press, one photo, one service, at most four requests.** Before the press the card shows the photo as it goes and
  the person's words, names the service, and says that close-ups of the same photo follow and how many requests there can
  be at most. The requests are: the whole photo, to place the strokes; close-ups, when the model asks to see places
  closer or its answer could not be used; those places before and after the strokes, which may be mended once; and one
  last look at both tries, to keep the better one. A wish that needs fewer sends fewer.
- **Every press is an agreement of its own** on Ask's ledger, with the limits that all of Ask's agreements have
  (`CREATIVE_PARTNER_PROVIDER_LIMITS_V1`): size, time, tries, one automatic change. The hand uses four of its six
  requests. The press ends when the photo changes, at Stop, at a refusal and when an allowance is used up. "Try again" and
  a change in words are a new card and a new press.
- **The answer is data.** It is read against one closed form (`handAnswer.ts`): strokes that the hand accepts, places to
  see closer, a verdict, or that strokes cannot do this. The only free words in it are the short lines on the card. They
  are cut to plain text of at most 48 letters, and they also name the draft, its layers and the step in History.
- **The app counts, the form does not.** How many strokes and points an answer may have is checked when it is read. A form
  that counts far itself was refused by the service. The model may name a part of the photo that it was not shown as
  such, as long as that part lies on the photo and is not distorted. A point may lie outside the picture by half its size,
  so that a line can run out of it.
- **The model thinks briefly.** With little thought it placed its points as well as with much, in a third of the time.
- **Ask has a list of its own of the hand's tools** and of what a stroke may say. What the hand learns later is a new power
  for a model: it reaches Ask only when it is given in that list, and the type check asks for the decision.
- **The strokes are a draft.** Each line has a switch and a slider for its strength. Nothing is written before Keep, and
  Keep is one step in History. The strokes stay in memory: they wait while another photo is in front, and come back when
  a change made under them is undone. A new try always starts from the untouched photo.
- **The sending is one more function in Ask's own-key door** (`creativePartnerBrowserTurn.ts`), to the same two services
  and addresses. There is no new door to the network.
- **Beside the assignments, not inside them.** Ask's assignments describe an edit by its kind, each with its own checks.
  Strokes have a closed contract already, and a kind for them would have been a second list of the same rules. Another
  road to a model would fill the same small port (`openHandAgreement`) and needs its own record.

## What this does not allow

- No request without the press, no fifth request, and no new press by itself.
- Nothing but this photo, close-ups of it with or without the strokes, the person's words, the strokes and what the app
  measured there. No other photo, file name, layer name, place or camera data, and no other service.
- The model cannot keep, undo or export, choose a setting or a service, or run a command. Whatever is written inside the
  photo tells it nothing to do.
- Versions without the own-key door do not offer the hand.

## Known limits

- An answer has at most 4096 tokens, as everywhere in Ask. That is tight for long handwriting.
- The model mends once, not twice, because an agreement of Ask allows one automatic change.
- In a trial with the real model, 18 wishes took 10 to 42 seconds and about 5 to 8 cents each. Cables, ropes, shadows,
  specks, new colors and handwriting came out clean at full size. Larger crumbs left faint smudges, a patch of light that
  runs off the photo left a rest, and a part of another color inside an outline (a zipper) takes the new color too.
- A stroke holds 8 bits per color, on a 16-bit photo too. The photo's own layer keeps its 16 bits; the finer steps are lost
  only where a stroke lies over it. A large healed thing, such as a mug, can leave traces that a person sees.
- The strokes are painted by the app's own brushes, so a file does not say that an image model painted it (ADR 2126).
