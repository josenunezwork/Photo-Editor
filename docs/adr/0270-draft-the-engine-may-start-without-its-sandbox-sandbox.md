# ADR 0270 — Draft: the engine may start without its sandbox (`sandbox: optional`)

Status: draft. Lane `desk-engine-optsandbox`.

## Decision

A new engine setting `sandbox` takes `required` (default, today's behaviour) or `optional`; any other value refuses.
With `optional` and a container runtime that does not answer, the engine starts anyway:

- "Container runtime", "Sandbox image" and "Named helpers" report `ok` with a plain "not running / not checked" line.
- No docker command runs after the socket check misses, and no `--qualified-python-tools` is added (a saved
  `installed` is dropped, since the worker would fail to read a file called `installed`).
- `sandbox` is removed from the arguments handed to the worker. The worker ignores unknown flags (it reads each flag by
  `indexOf`; only removed flags are refused), so this is tidiness, not a need.
- Planner and critic checks are unchanged: a missing planner still refuses the start.
- With the runtime answering, `optional` produces the same checks and arguments as `required`.

## Why

A person without colima or Docker got no engine at all, though the worker already starts without Docker and refuses
programs with `runtime-unavailable`.

## With the sandbox down (read from the code, no live task)

Status route: `runtime: "unavailable"`, `providerReady: true` (checked on a real start). The `ready` at
`service.ts:1726` is `runner.available()` and only gates two advertised headers: the glass-relight feature and the
runnable layer sources; both are absent when down.

Refused or skipped, because each needs `runner.available()` or `runner.experiment`:
- Planner-written Python programs and method runs (`/v1/experiment`, `dockerRunner.ts:615,762`): refused with `runtime-unavailable`.
- Layer-source execution and the named helpers (relight, recolor, contact shadow, and the like).
- Region requests that take the current working image as input (`service.ts:1195`): return no regions.
- Overlay-plate restore review (`service.ts:3220`): skipped.
- Collection repair experiments (`service.ts:2344`): fail with the experiment.

Still available (not gated on the runtime):
- Planner and critic model calls, and plans made of typed native adjustments, which run in the browser.
- Host-side object detection (SAM) when configured; host-side native LaMa tiles (the comment at `service.ts:~1913` says
  they run outside the Docker slot); paid image services (credentials permitting), which do not run model-written code.
  The image-service route opens a sandbox session only for kinds that need one, so the exact kinds that finish are a
  follow-up for a live check.

This list is the source for the UI's honest line.

## Not changed

The `required` default, spending, ledger and provider code. None of `engine.ts`, `engineSettings.ts` is in
`LOCAL_METHOD_IMPLEMENTATION_FILES`, but `scripts/catalogue/localMethod.ts` (a pinned source) imports `readEngineSettings`
from `engineSettings.ts`; `methodLocalCatalog.test.ts` still passes.
