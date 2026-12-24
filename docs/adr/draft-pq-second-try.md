# Draft ADR: a removal's second paid try says what was wrong with the first

Status: draft, 24 December 2026 (lane pq-second-try). Amends ADR 2049.

A removal shown as "up to 2 tries" sent the first request's words again. Where a wider zone did not change what the
service is told, the app then stopped the second try as a repeat, so on the default model it rarely went out.

- When the app's own check names what was wrong with the first picture, the second request adds one fixed sentence: the
  object is still there, other details changed, something new was drawn, the picture moved, or a shadow was left
  (`paidPatchPrompt.ts`). The check result picks the sentence. No model text and none of the person's words reach it.
- The sentence is read back when the plug-in and the worker rebuild the request, as the frame-edge sentence is. The
  request stays within 480 characters: neighbours' names go first, then the described surface, then the end of a long
  object name.
- A result that names no single cause adds nothing, and the second try behaves as before, repeat check included. One
  such result is `protected-product-check-failed` from OpenAI, which can mean an invented detail or a changed surround.
- A named reason makes the request new, so it is sent even when the zone cannot grow. Nothing else changes: one second
  try per removal, never a third, inside the hold already shown, with the same recipient, photo crop and mask.
- When the second picture is not used either, the task's activity says why in plain words and that nothing more was sent
  for this removal.

Trade-off: a turn whose first picture fails will use its second call more often, at about $0.04. How often the second
picture then wins has not been measured live.
