# ADR 0159 — The Command Line Can Prepare a Saved Look, Never Keep It

Status: Accepted. Decided by the planning session under the owner's delegation on 2026-11-18.

## Decision

The project automation surface gains four commands for saved project looks.

Three are reads with side-effect class `none`: list a project's saved looks (name, version,
settings, whether the look matches the installed implementation, and coverage counts), read a
look's per-photo results with the reason sentence the screen shows, and read cached photo
measurements. They open read-only transactions only and return ids and words, never pixels.

One is an action, `run-project-look`, with side-effect class `project-library`. Its grammar is
`{projectId, methodId, version?, documentIds?}` with at most 256 targets. It accepts no keep,
provider, path or parameter override.

## Invariants of `run-project-look`

- It enqueues the existing `project-method-v1` job, always on the device (`browserOnly`).
- It writes only to the Jobs database. No Library photo, History entry or open document changes.
- It cannot Keep. Results are prepared; keeping stays a person's action in Review Results.
- It never contacts a provider or the paired local SAM worker. An engine-written look that names
  a product can therefore give different results from the screen, which may use that worker.
- A look that does not match the installed implementation is refused before any photo is read or
  any job is queued, with the sentence the screen shows.
- It may trigger the one-time on-device object model fetch that ADR 0157 allows for the screen.
- Linked files are read with query-only permission; it never prompts.

## Receipt and exit codes

The receipt is `{jobId, version, unreadableDocumentIds}` plus the durable job record. From the
command line the wait is bounded (900 seconds by default). Exit code 0 means the job finished with
at least one prepared result; 2 an unsuccessful job; 3 a refusal before queueing; 124 a timeout;
130 an interrupt; 1 a tool error. A timeout or interrupt sends no pause or cancel.

## Why

The owner drives the editor from the command line across many images. A look made at the screen
could not be listed, run or inspected there. Preparing is safe to automate because nothing changes
a photo; keeping is not, so it is left out. A separate keep command would need explicit
authorisation for the exact prepared results, a current-source check, and one History command with
exact Undo per photo.
