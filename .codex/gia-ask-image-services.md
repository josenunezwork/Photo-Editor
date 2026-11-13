# GIA Ask image services — scenes and removals from Ask's own box, and what a task spent

Evidence (2026-11-12, three live tasks with the image service on, no object detection): placing a product in a room
(44 s) and completing a cut-off product (45 s) were accepted on the first attempt; removing a label was accepted on
the third (156 s) after the reviewer twice caught the image model altering unrelated stitching. The engine's own
code cannot do any of the three. Today the one-box path remembers only setups with image services off, so Ask cannot
reach them, and no screen or receipt says what a task spent.

## Decisions (owner approved "do all", 2026-11-12)

1. **Consent once per tab, in plain words.** When the connected engine offers an image service, the setup form's
   **What Is Shared** part carries a second choice beside visual evidence: let the image service edit the photo, with
   one sentence saying the photo itself is sent to the named service, and a per-task image limit (default $1.00).
   The full disclosure stays under More Options. Off remains the default.
2. **The remembered setup includes that choice and limit**, so a request from Ask's box uses the image service exactly
   when the person's own first task allowed it. ADR 0097 gets a dated note; nothing is stored beyond the tab.
3. **Starting points follow what is allowed.** With the engine connected and the image service allowed, Ask adds
   **Place in a Scene…** and **Remove…**; without it they are absent.
4. **What it spent.** While a task runs and after it ends the panel shows the model and image amounts reserved so
   far against their limits, in plain words and labelled as upper bounds (the provider decides the final charge).
   Ask's connected line names both limits.
5. **The live-task tool** takes an image allowance and writes the amounts and per-step seconds into its receipt.
   `npm run engine`'s startup check says whether an image service is on.

## Proof

Unit tests for the remembered choice, the express start with and without it, the starters, the spend lines and the
tool's receipt; a browser check of the setup form and Ask. Live: the integration owner runs one scene task from Ask's
box in the app.
