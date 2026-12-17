# ADR 0251 — Draft ADR g-nearmissui: the near-miss second call is on in the product screens

Status: draft (lane g-nearmissui, 2026-12-09). Amends draft ADR w7-nearmiss / g-nearmiss, which left the screens off.

## Decision

The task controllers the screens build (GeneralImageTaskHost) run with `nearMissSecondPaid: 'auto'`, from one
exported object, `GENERAL_IMAGE_SCREEN_PAID_ROUTES` (`paidActionDisclosure.ts`). The panel words every paid control
with the same object, and the slots a turn declares come from one function, `paidTurnExtraSlots`, which the controller
also calls. A control therefore shows the slots its turn is planned with.

- Start, Send card, Retry, Let It See, Start again and Continue: one image, "up to 2 tries", with the near-miss hold
  (the regional hold, at most $0.20) added to the line, when the remaining allowance covers it.
- Follow-up chips, Send on a finished draft, and a correction: a follow-up pass is a fresh Start of a new
  controller, so these show the follow-up pass's slots (`followupPassExtraSlots`) in the same way.
- A follow-up sent from Ask's composer after a Keep has no paid line of its own, so it is a one-call pass: the follow-up
  controller asks its factory for a controller with the near-miss call off (`send(text, true)`).
- The controller default (option absent) stays 'off'; scripts, the Ask set tiles and tests keep their behaviour.

## Why

The owner asked for near-miss results to be refined (2026-11-20) and approved paid spend for this week (2026-12-07).
Review round 1 of g-nearmiss refused turning it on while follow-up controls still showed one image.

## Trade-off

A correction or a continuation that cannot make the near-miss call is still shown "up to 2 tries" when the control
cannot tell it apart from a follow-up pass. Showing more than can be sent is allowed; showing less is not.
