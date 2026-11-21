# ADR 0169 — Relight the Contents Before a Paid Glass Fallback

Status — Accepted, pending integration. This was decided by the planning session under the owner's delegation on 2026-11-20.

For a request to make items behind glass look real, the engine uses the local contents mode
when the paired worker advertises it. The mode matches the cubby's light, softens cutout
edges and adds shelf contact and back-wall shadows. Existing programs retain the legacy
mode. Native-scale review checks whether the items look seated and lit by the cubby, and
treats unrequested haze, frost, streaks or reflections as defects.

For automatic fallback with a bounded area, two distinct failed local attempts in the
current direction are required before a paid reservation. One authorized draft can use an
original-source crop of a single cubby and the worker erodes the pane mask before dispatch.
The result is composited within that eroded area under
[ADR 0163](0163-an-image-model-edit-is-locked-to-the-approved-area.md). The paid path
keeps the existing consent, ceiling and Stop settlement. Explicit three-option requests
keep their separate dispatch path. A whole-photo proposal still needs the person's click
recorded for the task and turn, which permits that separate scope.

At `00fbaf41d`, main guides the planner toward local glass work. The contents mode and
enforced fallback are in `477c89cef`. The branch's mocked-provider checks covered early
dispatch, late settlement after Stop and exact preservation outside an OpenAI pane crop.
