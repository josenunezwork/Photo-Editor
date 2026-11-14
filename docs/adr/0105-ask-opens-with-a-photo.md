# 0105 — Ask Opens with a Photo

## Status

Accepted in the 2026-11-14 planning session under the owner's delegation. The
askdefault implementation brief assigns ADR 0105 to this decision. Implementation is partial:
the preference is available, but automatic opening is not connected.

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

## Implementation handoff

The imported-photo signal belongs immediately before `setLoadedDocument` in
`src/ui/canvas/hooks/useDocumentIO.ts`'s `openImage` path. The shell must reserve
the column before publication without waiting for the optional chunk. It must
also cancel a pending reservation on document replacement, manual navigation,
preference change, or an ineligible viewport.

`src/ui/automation/agentRun/workspace/AgentWorkspaceShell.tsx` currently claims
opening focus unconditionally. It needs an explicit automatic-open opt-out.
`src/ui/automation/agentRun/creative/partner/host/CreativePartnerWorkspaceHost.tsx`
intentionally supplies no close action, so a real close control must be wired to
the shell close callback before the remembered-close journey is available.
`src/ui/canvas/agent/partner/creativePartnerCanvasHost.ts` currently prepares source
pixels and statistics when its session starts; automatic opening must defer that
work until a person's click or typed input. These files are outside the assigned
implementation ownership and were not edited.

There is no persisted Ask open/closed state in this checkout to migrate. The new
preference preserves explicit true/false values and defaults on only when absent.
