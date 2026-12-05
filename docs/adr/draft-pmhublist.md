# ADR draft (pmhublist) — Session-Only Continuity For The Projects List

Status — Draft. Decided in lane cx/pmhublist under the owner's delegation; the integrator numbers it.

## Decision

The Projects list keeps the sort order, the selected colour tags and the place in the list for the
lifetime of the current tab. Visiting another hub section, or opening a project and coming back,
returns to the same list. The bookmark is a module-level value in
`src/ui/hub/projectHubBrowseState.ts`: sort order, colour tags, the first visible project (id and
`createdAt`), that card's offset from the top of the list, and the scroll position as a fallback.

Nothing is written to browser storage, and no persisted format changes: `hubSection` stays
ephemeral, and per-project grid state is untouched. A reload starts at Updated, every colour, the top.

Restoring only scrolls. It runs once per showing of the list, after the Library is read and the
cards are laid out. It never focuses a card, selects a project or opens anything, so the existing
detail-return focus and a hub search target keep the last word. An anchor whose project was deleted,
archived, filtered out or recreated under the same id is ignored and the saved scroll position is
used, clamped to what the list can scroll. Colour tags no longer in use are dropped once the
Library is read.

## Why

IMP8 rejected persisting hub view state, and the list therefore reset on every mount. With dozens
of projects, a look at Recents cost the person their sort, filter and scroll position. Keeping the
bookmark in memory restores continuity within a sitting without making hub view state durable,
which is what the earlier rejection was about.

## Consequences

- The earlier comment in `ProjectsSection.tsx` ("reset each hub visit") is replaced.
- Tests that mount `ProjectsSection` more than once share the bookmark unless they call
  `resetProjectHubBrowseState()`.
