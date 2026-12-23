# ADR 0177 — Image Sets Share One Approved Allowance

Status — Accepted, pending integration. This was decided by the planning session under the owner's delegation on 2026-11-20.
Amended by the [draft on unconfirmed charges](2052-an-unconfirmed-charge-stops-a-spending-limit-and-the-person.md): the person may go on with what is left after such a stop.

An engine-backed Ask set confirms its recipients, preview size and one shared allowance before
preparation. Each photo has its own draft, answers and whole-photo approval when required.
Keep recaptures the exact target and delegates publication to the existing canvas checks.
The batch path admits raster results. Native adjustments, editable compositions and canonical
region staging still require the single-image path.

A Collection starts with one canary. After Continue, it can run up to four photos within the
remaining model, image and shared allowances. The worker reserves calls atomically and waits
if an unsettled hold is the only constraint. Unconfirmed spending or an overage stops new
sibling dispatch. A shared assignment uses ledger v3, whose reader accepts older ledgers.
An older worker rejects the new format before accounting against it. These rules extend
[ADR 0150](0150-paid-images-reserve-the-cap.md) without increasing approved allowances.

The branch implementation is at `2014e0422`. Main at `00fbaf41d` has worker compute pooling.
The shared ledger and Ask raster set execution await integration. The branch's timing comparisons
used mocked responses and do not establish live provider throughput.
