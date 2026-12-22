# Draft ADR (fin-pasteback): a followed shadow gets its light back, and keeps what lies in it

Status: draft. The integrator numbers it. Extends ADR 0288. Decided by the lane under the owner's word to finish the branch.

## Context

A cast shadow longer than a paid removal's paste area was cut at the edge of that area, which left a dark stump with a
straight edge. Following the shadow was built but off: it pasted the reply over the whole shadow, so a word, a crumb or a
hair in the shadow that the reply had erased went too, though nobody asked for that.

## Decision

- Following is on for every regional paid removal whose app sent where it is allowed. There is no switch.
- The followed pixels are the photo's own, brightened by the light the reply gave back, averaged over a wide box
  (`relight` in `followShadow.ts`). The reply's pixels are used only along the edge of a deep shadow.
- A region is judged with the reply's own colour drift taken out (`replyDrift.ts`), and ground the model drew anew is
  accepted when its grain is like the ground beside it.
- A region with a spot that its light does not explain is not followed at all (stop code 12).
- The receipt has `followedShadowPixels`, and `followedShadowStop` with the rule that stopped it.

## Consequences

- A soft, even, faint stain inside the shadow can still go with it. It has no edge or detail that tells it from shadow.
- Next to a thing the reply erased or repainted, the shadow stays cut as before.
- Nothing that is sent, held or charged changes.
