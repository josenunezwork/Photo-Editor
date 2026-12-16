# ADR 0228 — Draft ADR (w3-flow2): a paid removal zone may cross a box hint, never a containment fence

Status: draft, decided by the integrator on the w3-flow2 lane's proposal. The integrator numbers it.

## Context

A paid regional removal is admitted with a removal zone: the target and any attached cast shadow, a halo, and a
relight band, minus protected parts, products, people and permissions (`buildRemovalZone`). After the provider
returned, the runner and the measured check both clipped that zone again to the target part's own write scope.

For a text find, that write scope is built from two different things (`sceneModelBuilder.makeWriteScope`): the
planner's `near` box, which says where to look, and a `within` part or permission, which says where the edit must
stay. The clip treated both as fences. On a live watch photo (live check 10, runs L4–L7) the plug's shadow ran past
the planner's box, so the paid result stopped in a straight line across the shadow. A layer-program test ("measured
paid removal before review") pinned the old behaviour: the paid mask never left the box.

## Decision

- A write scope records which part of it is a containment fence (`withContainmentFence`, read with
  `containmentFenceOf`). `makeWriteScope` marks a `near` box as a hint and a `within` part or permission as the fence;
  combined scopes combine their fences. A scope with no record is all fence, so unmarked bounds clip as before.
- A paid layer admitted with a removal zone is written and checked through `paidZoneWriteScope`: the zone is the
  positive extent, bounded by the target's containment fence, the layer's protected parts, other protected parts and
  products, and every permission. The box hint no longer clips it.
- The test's hint modes now expect the zone to cross the box; its "query fence" mode treats the box as a containment
  fence and asserts every sent mask pixel stays inside it (break-and-restore checked).

## What does not change

When a paid call happens, its consent, allowance, people check and per-layer spend. The provider crop. Protected
parts, products, people and permissions. Non-paid layers and paid sources without a removal zone keep the full write
scope.

## Amendment, 2026-12-16: the walls of a combined target

The decision above said combined scopes combine their fences. They did not: `matteWriteScope` returned a new, unmarked
scope for a union or an intersection, and an unmarked scope is all fence. So every combined target ("the cable and its
shadow") was still cut at the search boxes of its parts. In saved paid replies, 34 combined targets had a straight cut
across a shadow, and the edge blend carried the dark source just outside the cut inward as a dark block.

- A union keeps each part's own wall. When only some parts have one, pixels nearer to a part without a wall are open and
  the rest stay behind the walls, so a free part never opens its neighbour's wall.
- An intersection holds every wall, and the coverage of a branch without a scope (`not` a part to keep).
- When no part has a wall, the combination has none. A subtraction keeps the left side's walls, as before.
- An authored rectangle has no record, so it stays a wall for its own side.

Proof, recomposed offline from 34 saved cut replies: two blind judges each preferred the new result on 28, saw no
difference on 5 and preferred the old one on 1. No protected pixel changed. In that one case the wider zone changes the
colour calibration ring, the whole-picture drift correction then applies instead of skipping, and dark wood turns
slightly grey. Targets whose zone no box had cut keep the same zone.

Not covered: a cast shadow that reaches past the zone itself is still cut at the zone's round edge.
