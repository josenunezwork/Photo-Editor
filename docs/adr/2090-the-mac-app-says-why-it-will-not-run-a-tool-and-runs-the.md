# ADR 2090 — The Mac app says why it will not run a tool, and runs the copy it checked

- Status: accepted
- Date: 2026-12-24
- Decided by: the lane, within the owner's delegation. Amends ADR 2082 and the version-manager rule of `aiCliCatalog.ts`.

## Context

The app runs an AI tool only when no other account can change it or anything on the way to it. A copy that failed this was
shown as "Not installed". The engine's setup used a weaker test of its own, so it could be given a copy that Ask refuses.
An old usage-limit line in Antigravity's shared error output could also name a later failure that had nothing to do with it.

## Decision

- **A refused tool says what is open.** `accounts.list` may carry `refusedAt`: the first folder, link or file on the way to
  the tool that another account can change, with the home folder written `~`
  and the account name left out. No other path crosses. It is sent only when a program that could run is there, so a
  leftover link is still "Not installed". The rule is unchanged.
  When the access lists cannot be read, nothing is named, because nothing is known to be open.
- **The page asks for it.** An older page reads the list as an exact record and would lose all of it to an unknown field, so
  the shell adds the field only for a page that sends `refusals: true`. An older shell refuses that request, and the page
  asks again without it.
- **One rule for AI tools.** The engine's setup uses `canRunCli`. docker and colima keep the check of the file alone,
  since they are not AI tools and Homebrew's folders are normally open to the admin group.
- **Each engine start gets the path that was checked**, so an npm copy finds the `node` beside it, under the same rule for
  that folder.
- **A turn is judged by its own error output.** For Antigravity that is what was written since the turn took the server, and since the
  server's start when the turn started it.

## Consequences

- An unrelated Antigravity failure after an old limit line is now tried once more, as every unrelated failure is.
- Two turns that run at the same time still share the output written while both run.
- A copy of a tool that the engine used until now, in a folder others can change, is no longer offered for Thinking.
