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
