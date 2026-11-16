# ADR 0145 — Boot and install budgets carry the fast stroke path

Status: Accepted — decided by the planning session under the owner's delegation.

## Decision

The boot fence moves from 680 kB to 695 kB gzip and install precache from 1,460 kB to 1,495 kB. Entry stays at
320 kB and the on-demand fences are unchanged.

## Reason

Brushing on 24–50 MP photographs became fast by keeping stroke backups demand-paged, batching dabs per frame and
committing tiles without blocking. That code runs on the first stroke, synchronously, so moving it to first use would
make the first stroke wait or change its result. Attribution from production sourcemaps put 14.3 kB of the 17.2 kB boot
growth since the morning of 2026-11-16 in that path; the rest is a few small dialogs and hooks. The GPU dab evaluator,
which is not needed for a correct stroke, was moved to a first-use root (`gpu-paint-lazy/`): a stroke that starts before
it loads paints on the CPU path.

Install precache also gains the look photo analysis (about 6 kB), which menu looks need when Ask has never been opened.

## Consequences

Measured on Node 24.20.0: entry 278.38 kB, boot 689.49 kB, install precache 1,485.33 kB. A person offline who has never
chosen a paint tool online paints on the CPU path until the evaluator has been fetched once. The earlier rule stands:
dormant or optional code never joins boot to fit under a raised fence.
