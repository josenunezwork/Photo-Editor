# ADR draft — Scheduled runs start on any screen, and catch up once

Date: 2026-12-22

Status: Draft. Decided by the lane under the owner's delegation of product decisions.

## Context

The desktop scheduler was made by the schedule dialog, which only a project page mounts. After a relaunch that stayed on
the Projects list or went to the editor, a due run waited until a project was opened. Ticking *Run when the app next
opens if missed* for several nights started one run for each of them, all on the same photos.

## Decision

- The app shell starts the scheduler, on any screen, once the job runner and the project list are ready and the page is
  idle. It loads no schedule code when no schedule is saved, and never in a browser, where runs cannot be scheduled.
- Several missed runs of one look in one project become one catch-up run, the newest. The others are stored as `missed`,
  with no notice. Runs of other looks or projects each keep their own.
- A tab looks at the schedule only while it holds a Web Lock, so one entry starts once. The desktop app has one window;
  the lock covers any other way two pages come to share the schedule.
- A project with photos this version cannot read, or whose own record it cannot read, is refused as unreadable. Before,
  the second was reported as deleted.

## What does not change

A schedule approves nothing. The run needs the person's tick, has limits of nothing sent and nothing spent, uses the
on-device subject finder only, never downloads a model, and makes drafts. The stored schedule keeps its format.
