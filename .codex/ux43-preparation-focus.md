# UX43 — Preparation Focus

## Owner direction and baseline

The owner resumed tasteful UI and UX improvements until Stop, then explicitly
said “also dont test until end.” Defer tests, quick checks, type/lint/docs checks,
builds, browser checks, smoke, installs and landing gates until they say the round
is done or authorize testing. Use source inspection and independent review;
record unrun acceptance and keep coherent local commits. No qualification is
implied by a source-reviewed candidate. Read AGENTS.md, PLAN.md and UX42 first.

Reuse the clean attached agent-engine-ux worktree at published
b2ddd3c18cad99ff3353c9f11f2af382e8aff411. Primary main stays unchanged until an
authorized shared gate passes on the combined frozen tree. The improvement
heartbeat resumes with the same testing deferral. Keep this resumed work local.

## Source evidence and intended result

UX42 recorded that manual Prepare's null continuation can restore Prepare focus
after a stale capture even while a newer connected source radio owns focus.
The existing focus registry protects text editing and open focus layers, but a
radio is neither. The finished-state fallback schedules a fixed afterFrame target
without checking the later focus owner. Runtime reproduction remains deferred.

Preserve the current focus owner when it is connected and meaningful. Restore
Prepare or the finished continuation action only when focus is absent, on body,
or disconnected. Recheck that condition inside any scheduled frame. Keep normal
successful review focus and genuine failure recovery usable; preserve mounted,
portal and registry protections. Add no component, dependency or authority.

## Ownership and review

Root is the sole writer in this checkout and owns documentation, source changes
and coherent commits. The architect traces the exact lifecycle and existing
assertion seam; an independent reviewer checks the bounded diff. Another UX
reviewer may inspect the independent result-saving issue from UX42 read-only,
but implementation of that issue belongs to its own later spec and writer slot.
Use GPT-6.1 Sol for Sol specialist work. No test process or server may start.

## Deferred acceptance

Hold a real capture, change source and focus its radio, then release the stale
capture: recapture guidance and the newer focus remain, with no stale preview,
consent, execution or provider request. Repeat with another connected control.
For genuine failure with focus dropped to body, require the existing Prepare
recovery. For a finished fallback, move focus before the scheduled frame and
require it to remain. Preserve normal successful preview focus, unmount and
open focus-layer behavior. Execute the selected existing fixtures and shared
frozen-tree gate only after the owner authorizes testing; keep bundle caps fixed.

## Implemented candidate and source review

The null-result continuation now restores focus only when the active element is
null, body or disconnected. The finished fallback resolves a thunk inside its
scheduled frame and declines if the workspace has left finished or another
connected control owns focus. Shared focus policy and successful review focus
remain unchanged. Architect and independent reviewer find no source blocker.

The existing delayed source-switch fixture now establishes focus on its selected
radio before capture release and checks that focus remains afterward. Its status,
preview/consent, mutation/request and fresh-Prepare assertions are retained.
The genuine-failure fixture is unchanged. These assertions have not run; neither
runtime behavior nor bundle fit is qualified. All dynamic checks remain deferred.
Product/test/changelog diff SHA-256:
9d36b8656210405e0acdffe43e29f57fa847387d8669d91be54c587c796c0f38.
