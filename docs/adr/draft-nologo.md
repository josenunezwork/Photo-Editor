# Draft ADR — A photo is asked for a logo when its folder shares none

Status — draft, decided 2026-12-28 by the builder of this change under the owner's item “a folder without a logo”.
Amends [ADR 0191](0191-catalogue-method-removes-corner-logos.md).

## Decision

A Look that removes or replaces logos used to hold every photo of a folder that shares no logo. Now each such photo is
searched for one ([methodLocalLogoSigns.ts](../../src/lib/automation/generalImage/methodLocalLogoSigns.ts)). Where nothing
is seen the photo goes through and its receipt says `logoSeen: none`. Where something is seen, or the outline may have
taken a badge in, it is held as `logo-uncertain`.

On the release route the second try with the keep policy stays, with one exception: a logo that reaches the product, or
may have been taken into its outline, holds the photo. The cut-out would keep it. A photo released after a logo was seen
beside the product carries a note to look for what is left of it.

What still may not happen: a photo with a seen sign is never reported as having none, and nothing is painted over.
