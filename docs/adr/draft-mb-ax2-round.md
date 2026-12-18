# ADR draft — Ask is one panel beside the photo: it offers, it keeps one stack of steps, the draft is judged on the photo, and the image engine has one door

## Status

Proposed by the mb-ax2 round, decided under the owner's delegation on 2026-12-17. Amends
[0097](0097-engine-connection-for-the-tab.md), [0107](0107-engine-result-is-keepable-on-arrival.md),
[0127](0127-non-blocking-full-size-engine-keep.md), [0154](0154-ask-and-hub-round-decisions.md),
[0171](0171-ask-sets-follow-the-requested-photos-and-review.md),
[0175](0175-project-look-choices-carry-through-review-and-export.md),
[0182](0182-keep-native-partial-surgical-repair.md),
[0225](0225-draft-one-next-step-per-engine-state-lane-enginepanel.md) and
[0291](0291-adr-draft-ask-and-the-image-engine-share-one-drawn-glyph.md). Keeps
[0193](0193-a-held-photo-is-reported-as-held.md) and [0238](0238-draft-adr-energy-outside-ask-look-runs-keep-samples-being.md).

## Context

A walk through Ask, the image engine and project screens as a shop owner found too many places to look and too many
ways to say the same thing: a starting-points grid, a rotating placeholder, a `/` menu and next-step chips all
suggested edits; each turn took two rows; the draft's controls sat in the panel while the draft sat on the photo; the
engine had a status line, a menu group, a fix row and a Terminal command in several places; and a request the device
could not serve was answered by a substitute draft nobody had asked for. Thirty-eight lanes built one experience from
these findings; this record states what the merged code now does.

## Decision

**One panel, one suggestion surface.** Ask stays a panel beside the photo. Before a request, and while typing, the job
list above the box is the only list of suggestions (`AskJobList`; moods open in place as a strip). After Keep there is
one Next row. Under a draft that has not been kept or discarded there are no new-edit chips at all. The
starting-points grid, the rotating placeholder examples with Right Arrow accept, and the `/` quick-verb menu are gone.

**Ask offers; the person picks.** A request the device cannot do is answered with offers, each a chip; picking one is
the person's choice, drawn as the chip's pill. Ask no longer puts an on-device substitute on the photo by itself.
Turn On Engine and Send to Engine stay the engine's primary actions. The cannot-do reply says in one sentence what Ask
cannot do here, then the engine's offer, and never quotes the request ("Ask can't make this change on this device. The
image engine can try it in a few minutes, and nothing is sent until you choose."), with one "Turn On Image Engine…"
button; the button no longer names Docker
(the door explains what the engine needs). A removal Ask cannot do offers only the Healing Brush beside that button,
not look chips. A job picked from the list, or from the mark's menu, is a new request and drafts at once, whether or
not words were typed to filter the list and whether or not Ask has opened the photo yet. After a kept Ask edit,
"blur the background" still drafts.

**One stack of steps.** A settled turn is one row in an "On this photo" stack (its mark, what it reads as, one state
word: Kept, Replaced, Undone, Not kept), opening in place to the exact words, the whole reply and Ask Again; one turn
in progress sits below it. Rows carry Undo and Redo where they apply. What a draft has not done is listed as "Not done
yet". Nothing in Ask is clamped.

**The draft is judged on the photo.** The versions strip, the refine row and the result bar stack on the photo; the
bar names a draft of two or more operations by its parts and Keep is always "Keep". A request after a Keep builds on
the kept graph, so while that Keep stands the bar names and counts only the operations it does not already hold. An
image-engine result's refine row has no "Only here": no engine correction can be scoped to a mark yet. The newest version is shown on
arrival only when the person was already on the newest. Keeping leaves a Kept pill on the photo that carries Undo while that Undo is available; the
just-kept turn keeps a quiet Undo on its line until the next request turns it into a step row, whose Undo (and, once
undone, Redo) takes over. A kept crop refits the view to the new frame;
discarding leaves "Not kept" with Bring Back until the next request, another photo or the end of Ask, and a device
draft held for Bring Back is released as soon as another photo opens, so it can never come back onto the wrong photo.

**Keys.** Enter in an empty box keeps the draft in view and Esc discards it. On an image-engine result, Enter keeps
only a draft that has been in view for a moment, counted from the later of when it became keepable and when the
person last sent words, so a double Enter after sending never keeps the old draft. For an image-engine result whose
Discard cannot be brought back, a first Esc on a draft that cost money or took longer than 20 seconds asks for a
second Esc within four seconds; where Bring Back exists one Esc is enough.

**Marking.** With Ask open on Move, the photo answers hover and clicks without arming a mode: hovering outlines what a
click would mark, and a click marks it; while the object finder loads, the box says "Finding what you clicked (first time only)". A
right-click on the photo marks too, before anything is marked, instead of opening the layer picker. Point is armed by its chord; Brush is the one area button in the composer.
The quick-pick matte warms on the first pointer entry to the canvas, never because a photo is merely shown. A request
that came back with a draft never arms a pick on its own. A mark carries a small menu (Remove, Recolor…, Brighter,
More); Brighter drafts at once, More moves to the job list, and Remove carries the paid badge only while the paid image
route is open. The Ask · Brush options bar is gone. Ask's header no longer names the scope ("This Photo", the photo's
name or the set).

**The image engine.** Every sentence says "the image engine"; the short "Engine on / working / off" is only the
chip and the door's title, except that the door of an engine that is off or was never connected is headed "Turn on
the image engine". The chip is absent for a browser that has never had an engine. Opening Ask checks the
engine once on a browser that has had one; the check talks only to the loopback engine address and sends nothing
about the photo. The engine has one door: More Options' "Engine…" row, the chip, and a job row open it as its own
popover, never inside the menu. A door in a popover shows a Terminal command only when the person asks for it, or when
copying it fails. "Enter Address" is gone; the address lives only inside the door's fix states. Every engine failure is
one card: what happened, "Your photo is unchanged.", one button, at most one quiet second action, and Details
collapsed; the paused hand-off is that card. The engine's progress is one live line whose body opens to the step rail;
Stop is in the send button. Results on the canvas have one compare, the divider. While a run is live in the thread,
the separate engine request box is hidden; the engine still needs the person's own Start.

**More Options is at most three rows:** Start Fresh, Apply to Other Photos… and Engine…. Apply to Other Photos is
one row, shown only while a kept look exists (never as a disabled row). While the menu has its own Engine… row the thread shows no second engine entry beside
it. Reuse launchers that hold a review (Reviewed Areas…, Follow This Edit…) follow without a heading.

**Projects.** The suggested look is one strip with no text field; look words typed in Ask revise it on the page, and
anything else goes to project Ask. Project Ask opens on where the project stands, with the band's own next step, and a
project photo keeps that standing row pinned above its thread. Using a look stays on the grid: tiles turn to their
After, held photos gather by reason, and Keep is in the band; look results no longer go through Review. Ask Set drafts
paint onto the same grid instead of an in-panel review when the grid is on screen. A kept fix on one held photo can be
repeated on the others held for the same reason, from the line directly under the Next row ("Try the same on the other
N held for …"); the Next row's own "Same on other photos…" stays the kept look's route. Project Ask writes a fix kept
on one of its photos back as "<photo name>: <change> · Kept", and the save line after that Keep is one quiet row in the
thread, never above Ask's header and never on the project page. Ask Set is no longer the answer to every project request.

**Final fix pass (look3 and the final review).** Right-click on the photo marks the object under it wherever Ask's photo
overlay is mounted; with no overlay the layer picker opens as before. Keep again (Redo) is the editor's own Redo of
the undone Keep: it stays offered on the undone step row while that Keep is on top of Redo, past the next request, and
"Undone." carries it as a quiet word. Once a newer Keep is undone, the step row's Undo takes the Ask Keep now on top of
History (the step Edit > Undo would take); the just-kept line's Undo is unchanged. A step that Less or More refined is
folded into the refine's row, so the record names the amount kept and shows one Undo. The header reads "Ask" alone in
every state, projects and sets included; the photo's name and the set's line stay for assistive technology. The
project write-back names the change as the step row does. The project save line sits in the thread's note. While a
set paints on the project grid, a photo draft keeps as with no set; only the set's own review in the panel holds
Keep; "the same on the other photos" still answers that the set has its drafts. The repeat offer repeats every request
the Keep settled. With Ask open, the photo's keyboard focus ring after Esc is a one-pixel accent hairline.

**First download.** Ask's surfaces that are not needed to paint the panel (the versions strip, refine row, kept pill,
crop draft, reference pill, mark menu, before preview and engine door) load right after Ask paints, each behind its own
lazy seat with a chunk-policy entry; the agent-run chunk is back under its per-chunk ceiling.

## What may now happen, and what still may not

- Nothing in this round sends more off the device, spends, pairs with an engine, or changes consent, recipients,
  stored data, or what Keep, Discard and Undo mean. The engine check on opening Ask is loopback only.
- Ask may put a draft on the photo only when the person sent words or picked an offer.
- A Discard that cannot be brought back may not be done by one stray Esc on a costly or long result.

## Overturned

- [0154](0154-ask-and-hub-round-decisions.md) decision 1 (an automatic on-device substitute), its "Kept." reply line
  carrying Export (Export is in the Next row; Undo stays a quiet word on the just-kept line, and is on the pill and the
  step row), and its "the answer names the request" copy, for set drafts and for the cannot-do reply.
- The connect button's "(needs Docker)" and the rule that it names Docker before setup: Docker is explained only in
  the engine door.
- [0097](0097-engine-connection-for-the-tab.md): the separate engine request box while a run is live (Start stays), and
  the pasted address as an open-panel field (it is inside the door only).
- [0107](0107-engine-result-is-keepable-on-arrival.md): "newest shown on arrival" (keepable on arrival stays).
- [0127](0127-non-blocking-full-size-engine-keep.md) and [0225](0225-draft-one-next-step-per-engine-state-lane-enginepanel.md):
  the engine Compare toggle and range slider, and the one-command fix row on every surface.
- [0171](0171-ask-sets-follow-the-requested-photos-and-review.md) where Ask Set answers every project request.
- [0175](0175-project-look-choices-carry-through-review-and-export.md) where look results go through Review.
- [0182](0182-keep-native-partial-surgical-repair.md): the "Keep Supported Changes" label (Keep on a partial result
  behaves as before).
- [0291](0291-adr-draft-ask-and-the-image-engine-share-one-drawn-glyph.md): "Not checked yet" / "Checking" on the chip,
  the chip that never checks by itself, the seven-kind chip, and the composer's `/` list and example requests.
- Earlier rules with no record of their own: MAGIC1 A1 (two-row turns) and A2 (− / +, the per-cent readout, next words
  after a draft, the strength of the newest request); CP1 §3 status word and §8 "Partial Draft" / "Still to Address";
  hover "Ask this again"; engine starters hidden while the engine is off; the starting-points grid; "Keep only
  reachable off the field"; the photo marked only while Point or Brush is armed; the one-click subject confirmation
  for a low-confidence matte; "Ask adjusts light and colour only" for product crops; the second Esc for every costly
  result (kept only where Bring Back does not exist); the pinned step rail as default progress; the engine task
  owning Ask's body; the always-on project engine indicator; the look proposal's own field and "Change…" → Looks; the
  check strip; the running stage's "View"; fixed project starter tiles; "project thread only with no photo open" and
  the always-on save line; the in-panel Set Draft Review; three-tab More Options; the header naming the scope; a
geometry Keep leaving the view where it was after the aspect changed; "Only here" on image-engine results; a set's
visible count line in the header; Keep refused on a photo while any set is live (now only while its panel review is
open).

## Consequences

- Tests that pinned the overturned surfaces were rewritten to the rules above; the photo-judge harness types each
  starter's words, since there are no starter tiles to click.
- Follow-ups left by the round: the Send card still mounts the old fix row; the door opened from More Options does not
  close itself once the engine connects; the repeat offer's label does not show the price (the set's spend prompt one
  press later does); the step-row glide clip, the pill taking the bar's seat on Discard and the quieter focus ring are
  not yet seen in a real browser; the draft bar can still nudge the photo when it stacks to two rows, and the zoom bar
  can show under the arriving bar for a frame; a kept crop still shows the editor's own "Crop applied" toast; the
  project write-back is still an Ask line, not a step row; cut-out edges on the built-in samples; the project page at
  1280×720 with Ask open; Ask on a bar under the photo is its own later round.
