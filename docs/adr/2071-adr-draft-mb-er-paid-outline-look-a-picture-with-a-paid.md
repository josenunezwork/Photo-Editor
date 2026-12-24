# ADR 2071 — ADR draft (mb-er-paid-outline-look): a picture with a paid outline is a draft, never a release

- Status: accepted (decided by the lane under the owner's delegation of product decisions)
- Date: 2026-12-23
- Amends: [ADR 0241](0241-catalogue-release-a-last-on-device-outline-and-an-opt-in.md), decision 2

## Context

`catalogue:release --paid-outline` released a photo as soon as Method's checks passed the picture cut out with the
service's outline. The row's `paidOutline: true` was only a note, so the package took the picture and the run could
exit 0. Those checks measure the outline's edge, size and pieces. They cannot tell that part of the product is missing.

## Decision

- The photo stays held, with the reasons it had. The picture is its draft, with stage `outline`. This is the state a held
  photo with a finished picture already has; there is no new one.
- The row's `advisory` tells a person or an agent what to look for. The photo counts as held, so the run exits 2.
- The package leaves it out until it is accepted on the review page. That answer is a person's to give.
- A report from before this change lists such a picture as released. The review page and the package treat it as a picture
  that still needs a look.
- In `run-v1`, an admitted outline means "look", not "pass".

What is sent, its price, cap and consent, and the files in `outline/` are unchanged. A release without `--paid-outline`
gives the same report as before.
