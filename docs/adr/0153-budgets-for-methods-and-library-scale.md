# ADR 0153 — Budgets for project methods, library scale and Ask's on-device drafts

Status: Accepted — decided by the planning session under the owner's delegation, 2026-11-17.

## Decision

Install precache 1525 → 1535 kB gzip (measured 1528.3 kB), on-demand Agent Run 450 → 455 kB (measured 450.03 kB),
non-Agent on-demand 805 → 815 kB (measured 805.08 kB; agentic 810 → 820 kB, keeping its 5 kB mode allowance). Entry
and boot do not move.

## Reason

A bundle lane first moved saved-method execution and Ask's canvas extension behind first-use chunks and removed every
static import from installed code into a lazy chunk, without raising any fence (Agent Run ended at 449.99 kB). The
remaining growth is core work merged the same day: the project-thumbnail store that every offline library read uses
(ADR 0152), Ask's on-device drafts for engine-only requests, and method execution that loads on its first use (METH1).

## Consequences

The ADR 0145 rule stands: dormant or optional code never joins boot or install precache to fit a raised fence.
