# ADR 2031 — Draft ADR: a saved Look run no longer holds the editor lock

Date: 2026-12-22

Status: Draft

## Context

One Web Lock per origin meant two things: "a job is running" and "something is changing an open document". The job
runner held it for a whole run. Opening or placing a photo, publishing an engine result and some Ask Keeps wait on the
same lock, in every tab. In the real app, opening a photo during a 33-photo Look run waited 5.6 to 6.9 seconds, and
14.3 seconds during a 138-photo run: each time, until the run ended.

A saved Look does not need the open document. Its photos are made off the page and stored as results to review.

## Decision

- There are two locks. `run-host` is held by the one tab that runs jobs, across recovery, claim and the whole run. The
  editor lock keeps its old name and is held only while a document changes.
- The runner also takes the editor lock to recover, clean up and claim. A Look run then lets it go. Every other kind of
  job drives the editor and keeps it for the whole run, as before.
- Lock order is `run-host`, then editor, never the reverse. It is stated at `AutomationExecutionLock`.
- There is no new lock per photo. Storing a result checks that the photo is unchanged in the same step, and Keep checks
  it again when it publishes. Those checks already covered ordinary saves, which never took the old lock.

## Consequences

- Open, place, publish and Keep proceed during a Look run. They still wait for other jobs that drive the editor.
- Two tabs still cannot run a job at once, and a run whose tab closed still continues in the next tab.
- A tab left open on an older build knows only the editor lock. A new tab waits for its run. The other way round, the
  older tab can take over a new tab's Look run: the lease stops the new tab from writing, and the run continues in the
  older tab. This ends when the older tab is reloaded.
