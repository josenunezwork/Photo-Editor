# ADR 2148 — ADR draft (pw-vaguewords): a vague request never darkens the photo open in Ask

- Status: accepted (decided by lane pw-vaguewords under the owner's delegation of product decisions)
- Date: 2026-12-24
- Amends: [ADR 0103](0103-on-device-ask-reads-the-photo.md), the exposure rule for the photo open in Ask, and
  [ADR 0108](0108-bounded-local-catalogue-tone.md), which shares one correction rule between Ask and batches

## Context

“Fix this”, “enhance” and the Clean up button darkened dim photos on white paper. The median of such a photo is its
backdrop, so a photo 0.75 to 1.25 stops too dark was read as too bright and lost up to one more stop. The product it
showed was dark all along. “Whiten it” washed out the product, and “something is off” got no answer.

## Decision

- A vague request lowers the exposure only when at least 5% of the photo is blown out. “It's too bright” still darkens.
- On an even backdrop the product decides, never the backdrop: a dim white backdrop and a grey one measure the same. A
  product that measures dark is lifted up to the highlight limit, by one stop at most. Otherwise the light stays, and
  **Brighter** is offered.
- “Clean it up” and unnamed complaints (“something is off”) make the Clean up button's correction.
- “Whiten it” on a light backdrop whitens the backdrop. On any other photo Ask asks which part.
- “Tidy the background” goes ahead without a click on a light backdrop, or when one subject is already found. **Inspect
  Edges** on the draft bar shows where the area ends. No outline is drawn over a draft, where it reads as a halo.
- Other readings are chips in the next-words row: **Brighter**, and **Straighten** when the level check is sure of at least
  half a degree. They stand under the open draft, under an answer that changed nothing, and after Discard. After Keep the
  row still offers one edit step. An open draft gets no other new-edit chips.
- An amount the open draft already holds is not added again, so saying “fix this” twice does not double it.

The new rule needs measurements that only the photo open in Ask carries (`exposureEvidence`, one more pass over the same
sample of at most 256 pixels, on the device, never stored or sent). Catalogue tone, project sets and reference looks carry
none, so they keep the old rule and the old readings. In a set, an unserved phrase goes to the image engine photo by
photo, so a new phrase there would also be a new cost.

## Which words lead where

One rule reads each sentence, in this order. All of them read one measurement of the photo open in Ask, and what the open
draft already does is counted in it, so nothing is lifted, darkened or stretched twice.

| Words | What Ask does | Read by |
| --- | --- | --- |
| "Why is it so gray?", "why does she look so dark?" | Changes nothing. Says what the measurement shows, with one button for the change | `whyQuestion.ts` |
| "It is faded", "it has yellowed", "remove the scratches", "crop it out of the album page" | Offers **Restore Old Photo** | `oldPhotoRequest.ts` |
| A fault with a name: "too dark", "too bright", "washed out", "foggy", "too yellow", "one side is in shade" | The measured cure of that one fault ([ADR draft u5-colorfix](2146-ask-mends-haze-faded-color-lamp-light-cut-off-light-and.md)) | `namedProblems.ts` |
| No name for the fault: "fix this", "enhance", "clean it up", "something is off", "make it nicer" | The rule above | `vagueAskReading.ts` |
| "Whiten it", "tidy the background" | The backdrop, or the question which part | `vagueAskReading.ts` |
| A look or an effect: "make it faded", "matte look", "soft glow, about 30 percent" | That look. A named amount is the amount set; for a look of several steps it is the share of every step | `spokenAmount.ts` |

- A limit ("not in the face", "leave the sky alone") is kept where Ask can find the part. Where it cannot, it says so in one
  line and changes nothing; **Change the Whole Photo** is a press of its own.
- Praise before a complaint ("I like it but it is too warm") is not a request.
- The same complaint said twice asks for one step more. Only after a wish ("make it warmer", "too warm") is it a step back.
- A why question and a worn print are always answered on the device, also with an image engine connected.
- "It is washed out" stays the measured cure, because haze looks the same. Only a print that is called one is sent to
  Restore Old Photo by these words.

## Not covered

- Batches still darken dim photos on white paper. How common those are among real shop photos was not measured; measure
  that before moving batches to this rule.
- A black product on a truly grey wall is also lifted, by up to a stop.
- Removing dust: Ask has no such step yet, so it is not offered.
- The reply does not say that the backdrop may be dim white paper.
