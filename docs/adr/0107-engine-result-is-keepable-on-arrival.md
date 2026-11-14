# 0107 — An Engine Result Is Keepable When It Arrives

## Status

Accepted 2026-11-14, decided by the planning session under the owner's delegation. Implemented with the existing task cancellation and checked native publication paths. It **amends**
[0091](0091-general-image-native-candidates.md) where a result is keepable only after the model's review accepts it or
through an explicit held human review.

## Context

In two live requests the first result was on the photo after roughly 27 to 66 seconds and the remaining 30 to 60
seconds were the model checking its own work. The person is looking at the result and can judge it; the check is
advice to them, not a gate they need.

## Decision

1. When a result is on the photo, **Keep** is offered at once. Nothing is added to the document until that click, and
   one Undo removes it, exactly as before.
2. The model's review continues in the background. If it finishes while the result is showing, its verdict appears as
   one line of advice beside the result (and as a quiet note after a Keep it would have questioned, with Undo). A
   check the **browser** performs on the result's integrity still blocks Keep; a model's opinion does not.
3. Keeping stops the in-flight review through task cancellation to save further cost; a late reply cannot change the kept result. A person may also stop the request; the request's spending limit is unchanged and still enforced by the
   worker.
4. Consent, recipients, spending defaults and the connection token are unchanged.

## Open, and the owner's to decide

Whether the engine may send the photo to an image model by default (today that service is off unless chosen), and
whether a hosted engine should exist so no local worker is needed. Both involve the owner's spend and photographs
leaving the device; neither is decided here.
