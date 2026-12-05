# Draft (pmheld): a held photo is reported as held, not as ready to keep

- Status: Draft
- Date: 2026-12-05

## Context

Hold keeps a Ready draft out of Keep All Ready. The project strip and the Review tab still counted
that draft as ready: after Keep All Ready with one Hold, the strip said "1 ready to keep" and the
tab said "Ready (1)", while the Review footer said "1 held".

## Decision

- The project strip subtracts held drafts from its ready count. When every unkept draft of a run is
  held, it says "N held" and still opens Review at the Ready section. Mixed runs keep "N ready to
  keep" for the drafts that are not held.
- Review keeps held cards inside the Ready section, where the Hold button is. The Ready tab counts
  only the drafts Keep All Ready would keep and adds a suffix: "Ready (2) · 1 held". With no Hold
  the published copy is unchanged.
- The Hold store (`projectMethodReviewHolds.ts`) moves from `project-methods-lazy/` to
  `src/ui/projects/` so the eager waiting model can read it. Its storage key and record shape are
  unchanged. It gains `subscribeHolds`, so the strip updates when Review saves or releases a Hold.

## Consequences

- The Hold store (about 0.5 kB, no imports) joins the eager project graph.
- A Hold that cannot be read from storage is treated as no Hold on the strip, as before.
