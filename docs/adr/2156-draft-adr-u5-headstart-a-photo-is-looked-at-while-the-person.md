# ADR 2156 — Draft ADR (u5-headstart) — A photo is looked at while the person is still thinking

Status: proposed (lane u5-headstart, 2026-12-27). Widens the background part of
[ADR 0319](0319-the-look-model-downloads-only-on-the-person-s-yes.md); its rule about downloads stays. Asked for in the
lane's item; the details were decided by the lane.

## Context

Most of the wait after Select Subject, Replace Background or "remove the background" in Ask depends on nothing but the
photo: starting the models, reading the photo, finding the thing in it, fitting its edge. Until now an idle photo got a
quick cut-out only, which the press threw away where the object model is on the device, and any pointer move stopped it.

## Decision

1. **When.** One and a half seconds after the last press, key or wheel, for the photo in front, once for each state of
   it. Never above 40 megapixels, while the page is hidden, while a Save waits, or on a device with 4 GB of memory.
2. **What.** The full look a press would take, Ask's own last look at the cut-out, and the object finder's reading of the
   photo, in this order. The press gets byte for byte the answer it would have made itself.
3. **Only stored models.** The request to the object worker says so, and the worker then refuses to download, also for a
   damaged copy. Where the model is allowed but not here yet, nothing is prepared: the press fetches it and finds more.
4. **A press takes over.** A tool that wants what is being prepared gets the running work. Any other press lets the
   running step end and no other begin. Ask waits for a cut-out that is being made, too, and nothing goes on beside its
   draft. Another photo, a change to its pixels or a hidden page throws the work away.
5. **Small and unseen.** Full-size masks are packed, three megabytes each at most, for three states, and leave with the
   photo. Nothing is published, said, drawn or written to History.
6. **A switch.** The work takes seconds of a processor, so Preferences has "Prepare photos while idle", on by default.
   The choice stays on this device.

## Consequences

Ask's drafts still start from the small cut-out until a person has asked for the full one, so the prepared full mask is
shared only at the press.
