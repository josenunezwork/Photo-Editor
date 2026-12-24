# ADR 2107 — Draft ADR: a removal's second paid try says what was wrong with the first

Status: draft, 24 December 2026 (lane pq-second-try). Amends ADR 2049.

A removal shown as "up to 2 tries" sent the first request's words again. Where a wider zone did not change what the
service is told, the app then stopped the second try as a repeat, so on the default model it rarely went out.

- When the app's own check names what was wrong with the first picture, the second request adds one fixed sentence: the
  object is still there, other details changed, something new was drawn, the tones changed, or a shadow was left
  (`paidPatchPrompt.ts`). The check result picks the sentence. No model text and none of the person's words reach it.
- The sentence is read back when the plug-in and the worker rebuild the request, as the frame-edge sentence is. The
  request stays within 480 characters, and the sentence never costs a name or the surface the first request had: filler
  ("together with any shadow", "already visible around it") goes first, then the sentence is shortened, then left out.
  Without it the request is the old one, and the repeat checks decide whether it is sent.
- A result that names no single cause adds nothing, and the second try behaves as before, repeat check included. The
  service's reason alone is often not enough, so the check named in its failure detail is read too: of the checks behind
  `misaligned-candidate` only the drift check names one fault: a tone difference in place, which a large shift can
  also cause. The others refuse a moved, a darker and a partly redrawn picture alike, so nothing is said to have moved.
- A named reason makes the request new, so it is sent even when the zone cannot grow. Nothing else changes: one second
  try per removal, never a third, inside the hold already shown, with the same recipient, photo crop and mask.
- When the second picture is not used either, the task's activity has one line for it, headed "Image edit not used": why,
  that it was charged if it was, and that nothing more was sent for this removal. Where a
  first picture, or one picture for several marks, has a line saying a check turned it down, that line has the same
  heading (lane pw-ask-true-lines). "Request declined" is for a request that was not sent or brought no picture back.

Trade-off: a turn whose first picture fails will use its second call more often, at about $0.04. How often the second
picture then wins has not been measured live.
