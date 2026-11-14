# 0105 — Ask Opens with a Photo

## Status

Accepted in the 2026-11-14 planning session under the owner's delegation. The
askdefault implementation brief assigns ADR 0105 to this decision. Implemented: imported photos reserve the desktop column before publication; Ask reveals after its idle chunk request succeeds.

## Decision

Opening a photo (a single raster layer imported from a file, drop or paste) shows
Ask beside it when the desktop row holds Ask, the panels and at least 560 px of
canvas, from a viewport width of 1280 px. Blank documents, layered projects and
narrow windows retain their existing behavior. Hidden panels and a person's
choice to put the dock away are respected.

One device-local preference, **Show Ask when a photo opens**, defaults on. Manual
close disables it; manual open enables it. Preferences can change it without
opening or closing the current workspace. An existing remembered open/closed
choice takes precedence over the new default.

The shell reserves Ask's column before the photo's initial fit. The optional
`agent-lazy` code is requested at idle priority after the photo opens. Automatic
opening reveals Ask only after that request succeeds; failure remains quiet and
the ordinary Ask button retains its explicit retry. The automatic path never
claims keyboard focus, submits a request, adds History or starts photo statistics.
No introduction, coach mark or tutorial is added: Enhance and the starting chips
are the first screen.

## Boundaries

This is presentation, not editing or sharing authority. [ADR 0101](0101-ask-only-ai-surface.md)
and the existing provider consent, recipient and spending boundaries still apply.
The optional chunk remains on demand and outside installation precache. No command
identifier, shortcut, document record or worker protocol changes.

## Consequences

The importer must identify an actual photo opening rather than infer it from a
project's layer count. Automatic opening needs a separate focus intent from a
manual Ask gesture. Tests and UI census tours set their desired preference
explicitly so unrelated journeys retain their intended layout.

## Implementation

`useDocumentIO` announces only the image-as-new-document path before publication.
`AppShell` reserves the shared row immediately and waits for the optional workspace
module at idle priority. Replaced documents, changed preferences, manual navigation
and ineligible layouts cancel the pending reveal. A failed request clears the
reservation without an error surface; the ordinary Ask button can retry.

The workspace distinguishes automatic presentation from manual focus intent.
Automatic sessions defer both the host thumbnail and canvas source/statistics
preparation until a starting-chip hover, composer focus or click. This preparation
neither binds the source nor submits a request.

Close Ask hides the column, disables the preference and restores the dock. The
host remains mounted so closing never silently deletes a draft or unsent words;
manual reopening returns to that session and enables the preference. Show Editor
Panels retains its separate dock-toggle behavior.

There is no persisted Ask open/closed state in this checkout to migrate. The
preference preserves explicit true/false values and defaults on only when absent.
