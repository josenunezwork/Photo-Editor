# UX45 — Reversal Focus

Read AGENTS.md, PLAN.md and UX43/UX44. The active worktree is
agent-engine-ux at local 1dab2cdc; published main remains b2ddd3c1. The owner
continues tasteful UI/UX until Stop and says not to test until the end. Defer
tests, quick/type/lint/docs checks, builds, browsers, smoke, servers, installs
and landing gates. Root is the sole writer; specialists are read-only and use
GPT-6.1 Sol for Sol roles. Keep coherent local candidates, without qualification.

## Source evidence and intended result

RunRollbackControl and RunCheckpointRow replace their focused reveal button
when entering confirmation. Explicit Cancel replaces its focused button again.
Both already handle plan withdrawal and asynchronous outcome focus; neither
handles these local gesture transitions. Their current fixtures assert restored
controls and untouched execution ports, but not the local focus destination.
The isolated keyboard fixture manually tabs after reveal, masking that gap.
Rendered behavior has not been reproduced in this round.

Open either confirmation onto its safe Cancel control. Explicit Cancel returns
to the corresponding reveal button. Move focus only for a gesture that owned
focus, and only while focus remains on its origin, absent, on body or disconnected.
Preserve any newer connected focus owner. Keep the two explicit presses, exact
plan fences, existing withdrawal/result focus, undo/history and execution ports.
Do not add an icon, copy, notification, timer or store access.

## Accepted design and ownership

Root owns RunRollbackControl, RunCheckpointList, their existing assertion seams,
changelog, this spec, index and PLAN. Add local reveal/Cancel button refs and a
one-use pending gesture handoff. An existing layout effect consumes the handoff
even when declined, and focuses only an available plan's exact requested phase
with no settled outcome. Executing and automatic idle transitions request no
local focus. Retain the existing confirmation-detachment refusal latch and
asynchronous verdict focus. New hooks remain unconditional before render returns;
existing hooks keep their relative order. These small presentation components
are outside ADR 0068's large-file set; no execution boundary is extracted.

## Deferred acceptance

Enter and Space reveal each confirmation onto Cancel with zero execution calls.
Cancel returns to its own reveal button; explicit confirmation remains required
and executes once. A gesture without focus ownership causes no focus move.
A newer connected control preserves focus, and a declined handoff never replays
after plan reavailability. Unavailable-plan withdrawal retains owned-refusal
focus and preserves external focus. Async verdict, unmount and sibling checkpoint
isolation remain usable. Confirm mounted-workspace visible focus, phone layout
and assistive-technology behavior at the end. Run one shared frozen gate only
after authorization with fixed budgets. Recorded Agent Run headroom is 0.29 kB;
emitted fit remains unknown.

## Implemented candidate and source review

Both controls retain their existing withdrawal latch and verdict effect. Their
layout effect consumes a local gesture request before checking available plan,
requested phase, absent outcome and current focus ownership. The request is
captured only from the focused gesture button. Reveal targets Cancel; Cancel
targets that row's reveal. Normal focus allows the browser to bring it into view.
No executing or automatic phase change requests a handoff. Ref hooks remain
unconditional and existing hooks keep their relative order.

The existing Cancel fixtures now assert safe entry and exact local return with
untouched ports. The whole-run keyboard fixture covers Enter and Space reveal,
Cancel, return, zero early execution and one explicit confirmation. These edits
are unrun. Independent UX and adversarial source reviews are CLEAR; rendered
focus, StrictMode/interleaving acceptance, source guards and bundle fit remain
unqualified. All dynamic checks continue to be deferred by the owner.
Product/test/changelog diff SHA-256:
bdc0ef7181f06e5c7f8cfb016d2648cb337fd5befb8310b01ec830cb23fa70d6.
