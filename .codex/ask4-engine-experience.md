# ASK4 — the rest of the engine experience

Owner direction, 2026-11-12 ("do all 5 and the smaller 2"). One round, seven bounded changes; each is presentation
or routing except the connection, which has its own record.

| Change | What | Boundary |
| --- | --- | --- |
| Work on the photo | While a task plans, edits or checks, the canvas area shows the step in plain words, the time left, **Stop**, and the newest attempt over the photo with **Show Photo**. | DOM layer only, as ASK3. |
| Start screen | The drop area is the first and largest element. | No button added, removed or reordered. |
| Calmer editor | The Layers panel's selection launchers sit in one **Layer Tools** disclosure that opens itself while a tool is in use and stays open afterwards. A quiet **Jobs** launcher is its icon alone in the editor. | Same buttons, names, refs and seats. |
| After Keep | **Do the Same to Other Photos** hands the kept request to the existing collection entry. | Existing handoff. |
| First run | **Try a Sample** in Ask when no photo is open. | Existing sample action. |
| Connection | Tab-kept setup and the worker's own link. | [ADR 0097](../docs/adr/0097-engine-connection-for-the-tab.md). |
| One assistant | The Agent Run exit is always inside **Advanced Details**. | Same button and guard. |

Not done here: retiring Agent Run or Ask's on-device route (an owner decision about features, not layout); moving
**Jobs** into the top bar (its seat is pinned by canary geometry that this round did not run); recent photos on the
Start screen.

## ASK5 addendum (same day)

The pre-task form is three parts — connect, request, what is shared — with **More Options** and **More Ways to
Work** holding the rest; photo capture stays an explicit action and the form carries no step numbers, both existing
rules. Ask shows an on-device picture of the open photo before a first request and states the time and spending
limits once the engine is connected. The engine stays out of the standalone artifact; development builds without it
say how to start it.

Proof: unit tests per change; placement and the Start, Layers and Jobs changes checked in the browser. No live
engine task and no browser suite has been run.
