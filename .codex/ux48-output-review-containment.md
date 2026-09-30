# UX48 — Output Review Containment

Read AGENTS.md, PLAN.md and UX43–UX47. Reuse the attached agent-engine-ux
worktree after local UX47 b62cdf11. Root is the sole writer; independent
specialists are read-only and use GPT-6.1 Sol for Sol roles. The owner continues
tasteful UI/UX until Stop and says not to test until the end. Defer tests, quick,
type/lint/docs checks, builds, browsers, servers, smoke, installs and gates.
Published main b2ddd3c1 remains unchanged; this slice is a local candidate.

## Source evidence and accepted scope

AgentOutputWorkspace uses viewport sm: columns for declaration controls, advanced
limits and prepared artifacts. On a wide desktop viewport these columns remain
active in the narrower Agent pane. Exact target/source names, filename patterns
and artifact captions lack explicit long-text containment. The source-supported
overflow risk has not been reproduced in a rendered browser during this round.

Reuse the existing cq-inline, cq-grid-pair and cq-grid-thumbs helpers so columns
follow the available panel width. Advanced limits spans the actual grid with
col-span-full. Add min-w-0 at layout boundaries, overflow-wrap:anywhere on exact
review text and filenames, and max-w-full on local preview images. Preserve full
exact values without clipping or truncation. No new stylesheet primitive, state,
copy, hook, execution call or authority is needed. The component is outside
ADR 0068's large-file set.

Preserve declaration validation, separate encoding/download approvals, explicit
embedded-copy consent, local tab identity, final transaction witnesses, release
of prepared handles, History, Undo, Stop and provider boundaries. Inputs keep
their current labels, native semantics, touch targets and focus order.

## Ownership and deferred acceptance

Root owns AgentOutputWorkspace's presentation classes, changelog, this spec/index
and PLAN. Independent UX discovery supports the scope. Adversarial and product
source reviews follow implementation; all execution remains deferred.

At the authorized end, inspect a narrow Agent pane on a wide desktop viewport,
phone width, zoom, both sides of the existing 480/720 px container thresholds,
long document names, a valid 160-character filename pattern and long artifact
names. Exact values must stay readable within their cards, previews must fit,
Advanced limits must not create an implicit second column, and the page must
avoid horizontal overflow. Retain keyboard order, focus, announcements, separate
approvals and coordinator/release behavior. Existing behavior fixtures remain
unchanged; no class-mirroring fixture is added for this presentation slice.

All tests and emitted bundle checks are unrun. The last qualified Agent Run
headroom was only 0.29 kB; no current fit or runtime qualification is claimed.

## Local candidate and source review

The candidate changes presentation classes only. It reuses all three container
helpers, spans Advanced limits across the actual grid, allows controls/cards to
shrink, wraps full exact names and bounds preview widths. Independent product
and adversarial source reviews are CLEAR. Both traced existing helper behavior,
control semantics and approvals; the adversarial review also inspected the
route-effect source reader and checked transaction/release paths by reading.

No tests, checks, builds, browsers, servers, installs or gates ran. Native
containment, keyboard/zoom behavior and bundle fit remain deferred and unqualified.

Product and changelog staged diff SHA-256:
77effcd503f67a38e5797f5c1e8e8aeb4ffe348173e4c29cecb10a75a3601ff4.
