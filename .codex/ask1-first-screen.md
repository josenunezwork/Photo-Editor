# ASK1: the first Ask screen is a photo, a box and a button (2026-11-12)

Owner direction, 2026-11-12: the current Ask panel is heavy. Before a first request it showed three body tabs, Show
Editor Panels, a pacing disclosure, two source buttons, an Agent Run paragraph with its own button, an explainer card
and an Advanced Details disclosure above the composer: eleven controls and three blocks of copy for "pick a photo and
say what you want". The owner approved four directions: Ask becomes photo, box, button; one primary action per screen;
plain words; results shown as the image. This spec is the first slice, the empty state only.

## Scope

Only the state `AskExperience` already calls `simplifiedEmpty` (no brief and no messages), outside a task workspace.
Every other state, every label that still appears, and every control's behaviour are unchanged.

## Changes

1. **Header.** In the empty state the secondary band (body switcher, Show Editor Panels, View Photo, involvement) sits
   inside one closed `<details>` named More Options. The switcher buttons, their `aria-current`, the involvement
   control and its refusal line are the same elements as before. The separate "Choose How Ask Helps" disclosure is not
   rendered in this state; outside it nothing changes.
2. **Photo target.** With no source, the two bare buttons become one dashed target that says a photo can be dropped
   anywhere, with Open Photo… as its action and Create Document as the quiet alternative. Dropping is the editor's
   existing global drop; this is the invitation, not a second drop handler.
3. **Starters.** With an empty composer, three chips fill it with a first request for the owner's target jobs: a white
   background, a contact shadow, and a recolour. A chip only writes the draft through `onDraftChange` and focuses the
   composer; it sends nothing.
4. **Empty conversation.** The bordered explainer card becomes one line saying nothing changes until Keep. The longer
   primer stays where it already was, inside Advanced Details.
5. **Agent Run offer.** The host passes the legacy Agent Run section as its own slot, `legacySwitch`. In the empty state
   it renders inside Advanced Details; otherwise where it was. The image-task entry stays on the first screen.

## Not in this slice

Renaming the remaining machinery terms, the Start screen's button weights, the floating Jobs button, the before/after
result view, and the running-task view. Each is its own slice.

## Acceptance

- The empty Ask panel shows, above the composer: the title block, More Options, the photo target, the image-task entry
  and the starters. No body tabs, no Agent Run paragraph and no explainer card are visible until asked for.
- Every control that left the first screen is reachable in at most one disclosure, with its previous name.
- Unit tests cover the collapsed header, the starters and the relocated offer; the UI contract, copy and docs checks
  pass; the census baseline is updated for the changed empty state.
