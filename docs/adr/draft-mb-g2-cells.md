# ADR draft — An Ask set belongs to the project on screen, and closes only when the person is in another project

Status: draft (lane mb-g2-cells, 2026-12-18). Decided by the owner, who approved replacing the set scope rule Ask
shipped with the place rule below, and approved that how a set was started stops mattering. Builds on
[ADR 0308](0308-the-ask-set-controller-may-be-split-so-the-set-s-scope-rule.md), which gave the rule one owner,
`src/ui/automation/agentRun/creative/partner/scope/askSetScope.ts`. The integrator numbers it.

## Context

Ask works on several photos at once as a set. Which project a set belongs to, and when a live set closes, used to be
decided by two watchers that disagreed, plus Ask's remembered project scope, which could outrank the photo on screen.
The person saw sets bind a project they had left, vanish as they appeared, or stay live on another project's page.

## Decision

1. A set belongs to one project, or to the open tabs. A new set's project comes from what is on screen: the offer's
   own project, else the hub's project page, else the project of the photo in the editor. A photo of no project
   makes a set request about the open tabs. Ask's remembered scope never outranks what is on screen.
2. A set stays while the person is in its project, or while Ask's own work holds the editor. It closes only for
   another project's page or photo, a photo of no project, or a deleted project.
3. A set is never closed by the facts it was opened under.
4. Closing only stops work. It sends nothing, spends nothing, keeps nothing and undoes nothing. Nothing about what is
   sent to the image engine, the approval before a group run, Stop, spend limits, Keep or Undo changes.

## What changed for the person, one fix at a time

- W1: with Ask still carrying one project and a photo of another project (or of none) open, "all of these" now means
  that photo's project (or the open tabs) and the set stays; before, it bound the old project and vanished before it
  showed. A request for the open tabs made while Ask is seated on a project now stays open; before, it closed at once.
- W2: when the hub moves to another project's page, a set on the first project closes, even with one of its photos
  open behind the hub; before, it stayed live but hidden, and Ask's header still named it. A set asked for on a
  project's page belongs to that page's project, even if Ask still carried another one.
- W3: closing the last photo tab no longer closes a set; before, it closed whenever the hub happened to remember
  another project, or none, stopping any engine run on it.
- W8: the hub showing Start or another section no longer closes a set; before, it closed if Ask's seat or a photo
  behind the hub named another project. The set still closes once another project's page or photo is shown.
- W6: while Ask's own work holds the editor (a Keep, the 100% view, the engine reading a source), a set no longer
  closes because the hub remembers another project, or because a photo of no project is shown for a moment. It
  still closes if the person opens another project's page or photo then, including during a hub-held Keep, where
  before it stayed: the engine must not go on sending the first project's photos unseen. Busy tiles in the review
  no longer count as Ask's own work; there is one definition of it.
- W7: how a set was started no longer matters. A set asked for beside a project's page in the hub now stays when a
  photo of that project is opened from Review; before, it closed at once, stopping any engine run on it without a
  word, while a set started beside a photo survived the same step.

The old rules, and the copy of them the tests compared against, are gone: the state table in
`scope/askSetScope.test.ts` is the specification, and the place rule is also written out there on its own and checked
on every combination of facts. `useAskSetScope.ts` still passes a third argument naming the old rules; the module
accepts and ignores it until that file next changes.

## What still may not happen

- A set may not stay live on another project's photo while its engine sends go on to its own project's photos unseen.
- Closing a set may not send, spend, keep or undo anything.
