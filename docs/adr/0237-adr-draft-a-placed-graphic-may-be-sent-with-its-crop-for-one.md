# ADR 0237 — ADR — Draft: A placed graphic may be sent with its crop for one paid print, shown only when it passes

Decided by the graphicwire lane (Claude Fable 5.2), 2026-12-08, on the orchestrator's stated decisions for this
lane. No cap, hold, price row or consent text changes.

## Context

"Put this logo on the mug" places the person's graphic on the device. The paid print route
(`graphicPrintRoute.ts`, `graphicSubstrate.ts`, `graphicFidelity.ts`) was proven offline but nothing called it.
Until now an approved reference (ADR 0164) travelled only on a whole-photo call; a crop-only call with a reference
was refused by the protocol, so a removal or repair could never carry one.

## Decision

- **Order.** The on-device placement always renders first. It is the reference for judging and the fallback. Then
  the surface check; then one paid call with the tight outline; then the fidelity judge. The paid print replaces
  the placement only when the judge accepts it. Otherwise the placement is shown and an activity line says why.
- **What may now leave the device.** One request shape, and only that shape: a crop-only `add-integrate` call
  with a mask, a soft zone, and exactly one approved reference. It carries the crop around the outline, the
  outline mask, and the one graphic that the layer places, flattened on white. The graphic is sent only when the
  person ticked that same attachment for sending (same id, size and pixels). An attachment that was placed on the
  device but not approved is never sent.
- **What still may not.** Every other crop-only call with a reference stays refused (removals, clean plates,
  repairs, relights, pastes, outpaints), as does a crop-only call with more than one reference. The whole photo is
  not sent for a print. A reframed stage is not sent; a person's own area may ride along only unreframed.
- **Money.** The call uses the existing paid port, the existing regional hold and the existing settlement from
  reported usage. The graphic's input tokens are added to the existing price bound; when the hold cannot cover the
  bound the call is refused before sending and the placement is shown. A reply that is discarded was still
  charged and stays in the receipts as spent; the activity line says so.
- **Free refusals.** A graphic whose ink is too close in colour to the surface (the existing ΔE00 ≤ 12 on at
  least 15% rule) is never sent. Decals, mark replacement, corner insets and the plain flat paste are not offered.
- **Pixel lock.** The service writes the reply only inside the outline, refuses a reply whose ink spills past it
  (charged, discarded), and the existing runtime lock and the source hook each re-check that nothing outside the
  outline changed.
- **Switch.** *Amended 2026-12-08 by `0247-adr-draft-the-paid-graphic-print-is-on-by-default-only-a.md`: the step is now on unless a task is created with
  `paidGraphicPrint: false`.* As first decided: the step is off unless a task is created with `paidGraphicPrint`;
  nothing in the app sets it, so a graphic is placed on the device and nothing is sent.
- **Retry.** *Amended 2026-12-09 by `0250-adr-draft-the-paid-graphic-print-asks-for-the-graphic-at-its.md`: the second request adds one sentence naming what the first reply got wrong, a
  reply the service charged and refused counts as a try, and the outline margin, request wording and three
  fidelity limits changed.* After a rejected reply the step asks once more, then keeps the on-device placement. For that, a task
  with the switch on may make one more paid image call per turn. Each call reserves its own hold before sending
  and settles from reported usage; a call the task ceiling cannot cover is refused unsent. The limit is not removed
  for other tasks: the paid control's disclosed image count and hold are computed from it.
- **Colour.** A real print takes its surface's cast (green reads olive on terracotta, inks grey a little on
  steel). The colour check therefore also passes a print when one tint toward the surface's own colour and one
  share of surface showing through explain every ink together. One ink swapped for another hue, more cast than a
  surface gives, or a lighter repaint is still rejected.
- **Bow.** A bowed baseline must come with the end foreshortening a real wrap has; a wavy print does not pass.
- **Model.** Only the reviewed Nano Banana 3 route takes the request; any other model refuses it unsent.
- **Replay.** An accepted print carries no on-device replay descriptor, so Keep applies the accepted pixels. A
  saved Look or a catalogue run has no paid port and places on the device exactly as before.

## Limits

- Flat prints only; no deep wraps.
- The soft zone's memory bound refuses the paid step (free, placement shown) when the working photo is larger than
  about 2.79 MP, or about 2.09 MP with a person's own area.
- An ink changed to another hue family is rejected even when the print otherwise looks right.

## Consequences

A print request costs at most two regional calls per turn. The request shape is a guard: widening it to any other
patch kind would let a reference travel with a removal, so the shape predicate has its own tests.
