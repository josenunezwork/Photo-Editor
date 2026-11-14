# 0103 — On-Device Ask Reads the Photo

## Status

Accepted 2026-11-14 by the planning session under the owner's delegation.
The implementation assignment reserves ADR 0103 for this decision.

## Decision

On-device Ask may compute simple statistics from a composite downsample whose
longest edge is at most 256 pixels. The pure planner receives these as optional
`photoStatistics` input; it never reads a renderer, store or global. Samples and
statistics stay on the device and never enter a model request or persisted record.

General correction requests select values for existing exposure, contrast,
temperature/tint and vibrance operations. Exposure uses linear-light midtones,
within ±1 EV, capped by the 99.5th percentile of the brightest RGB channel.
Contrast only increases a narrow tonal range. Colour balancing uses a conservative,
half-strength neutral-pixel estimate; highly saturated scenes and insufficient
neutral evidence disable it. Vibrance only lifts weak but present colour.
A balanced photo yields no operations and an honest balanced-photo reply.

The canvas host prepares statistics away from Send, once for each current source
and selection. It samples the full composite, including layered documents, rather
than a selected layer. Accepted regions use only their supported correction kinds;
ordinary selections use only their covered pixels. Stale or unreadable samples
are discarded. A first request may wait briefly for preparation; without statistics
the existing unserved response remains. The model route never serves these words.

## Boundaries

This adds no operation kind, worker protocol, command ID, persisted format,
provider permission or spending default. Statistics are estimates, not a claim
of semantic understanding or full-resolution preservation. Strong intentional
colour is preserved conservatively; this does not infer faces, sky or objects.
Search Commands retains the editor's existing Image → Auto commands.

The result is an ordinary visible, steerable draft. More, Less and Strength adjust
its same fields. No draft writes History. Only the person's explicit Keep publishes
the checked frame, and the existing Undo command restores the document.

## Verification

Synthetic-image tests cover dark, bright, flat, colour-cast, saturated, balanced
and transparent inputs, highlight bounds, local-only interpretation and missing
statistics. Host tests cover cache lifetime, selected pixels and read failures.
The implementation report records mounted browser timings and Keep/Undo evidence.
