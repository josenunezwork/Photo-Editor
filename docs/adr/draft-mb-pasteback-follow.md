# Draft ADR (mb-pasteback): a paid removal zone may follow a shadow the reply lifted

Status: draft, not ready to land. It missed its bar (see Evidence). The integrator numbers it if it is accepted.

## Context

ADR 0228 stopped search boxes cutting the paid zone. A cast shadow longer than the zone is still cut, at the zone's
round edge, and the edge blend carries the dark source beside the cut inward.

## Decision

- The zone carries an allowance beside it (`PaidRemovalZone.follow`): outside the zone and protected parts, behind the
  containment fence, at most 128/1024 of the crop, fading out over the last quarter and at a crop side inside the photo.
- The allowance goes to the local worker only, as the blue channel of the soft-zone picture. The mask sent to the
  provider is the same, byte for byte. Protection wins over blue. Without blue, every side behaves as before.
- The worker follows only pixels the reply made lighter with the same colour, joined to a lifted pixel in the zone,
  whose gain does not rise above the gain at the zone's edge. A reply that relit the whole picture is not followed.
- The app locks the result to the sent mask plus the allowed pixels that changed, and counts those as edited in the
  checks, the local-against-paid comparison and Keep.

## Evidence

On 34 saved cut replies, 17 had a shadow to follow. Against the fixed walls alone, two blind judges preferred following
on 9; one judge preferred not following on 1 and the other on 4. Of 35 uncut replies 8 changed, and one judge found 2
of them slightly worse. No protected pixel changed.

## Open

In the two worse uncut replies the growth stepped off a contact shadow onto the rim of an unprotected object standing
against the target. Colour and gain do not tell that object from the surface behind it. It needs an object boundary
(the scene's other parts as protection), not another threshold.
