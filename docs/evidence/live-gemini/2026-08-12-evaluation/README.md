# Live Gemini Browser Evaluation — 2026-08-12

These are whole-window observations of three real Gemini-backed Agent Run journeys against one fixed generated
64 × 48 raster. They are dated evaluation evidence, not canonical manual fixtures. For each journey, the preview and
its bound goal left the device only after the test driver checked the visible transfer consent; the admitted
proposal then waited for a separate **Approve** action before one local mutation. The evaluator blocked every
non-evaluator network destination. Its semantic checks also proved that the local receipt omitted the goal, preview
bytes, provider output, IDs, reasoning, credentials, and paths.

> **Historical scope.** “Current,” “now,” “final,” and “still” below refer to evaluator revision
> `7750bd52b595dd39122dab9e180884cda4578072` and the product observed on 2026-08-12. They do not
> describe current evaluator wiring or prove the current billed entry point safe. IMP31R made no
> provider call.

The [machine-readable evidence manifest](evidence.json) pins the exact committed evaluator sources, model/profile,
fixed fixture, test title, companion-turn and upstream-dispatch counts, local proof summary, dimensions, byte size,
and SHA-256 of every retained frame. Each scenario directory was published only after all four frames and its
auto-generated `capture.json` existed; an exclusive scenario lock rejects duplicate publishers, path and inode checks
contain the write, and the helper removes its own staging output on failure without replacing an existing scenario.
Different scenarios must be published sequentially: concurrent cross-scenario writers fail closed rather than merge
or partially publish. These
checks protect against stale, crashed, and accidental local writes, not an actively malicious process racing the
final filesystem syscall.

The three first frames are byte-identical. That proves the app displayed the same preview candidate for all three
goals. Separately, the harness binds the outbound image payload to the same generated fixture; the pixels in a
screenshot alone cannot prove what was sent over the companion boundary.

## Opacity to 42 percent

[![Exact generated preview and unchecked Gemini transfer consent; the opacity goal is outside the captured viewport](opacity-42/opacity-42-01-preview-before-consent.jpg)](opacity-42/opacity-42-01-preview-before-consent.jpg)

*Visible: the generated preview, transfer disclosure, and unchecked consent. Harness assertions: the exact opacity
goal is bound to this preview, revision 1, History is empty, and no provider turn occurs before consent.*

[![Gemini opacity proposal waiting for the separate Approve action while the generated canvas remains unchanged](opacity-42/opacity-42-02-proposal-before-approval.jpg)](opacity-42/opacity-42-02-proposal-before-approval.jpg)

*Visible: a proposal for 42% opacity and a separate **Approve** action. Harness assertions: one companion turn, one
upstream Gemini dispatch, revision 1, empty History, and no mutation while approval waits.*

[![Dimmed opacity result awaiting the unsettled Agent Run result decision](opacity-42/opacity-42-03-result-awaiting-decision.jpg)](opacity-42/opacity-42-03-result-awaiting-decision.jpg)

*Visible: the dimmed canvas in **Review Result**. The actual **Keep Result** / **Undo** decision is below the captured
fold. Harness assertions: opacity `0.42`, revision 1 → 2, and History 0 → 1.*

[![Open Agent Run Ledger showing opacity execution and local visual-validation rows](opacity-42/opacity-42-04-receipt-ledger.jpg)](opacity-42/opacity-42-04-receipt-ledger.jpg)

*Visible: one `set_layer_properties` execution row, one local visual-validation row, and the interface label
“Provider requests 1.” In this UI that number is the companion-turn count; the manifest records the separate upstream
Gemini-dispatch count.*

## Flip the active raster horizontally

[![Exact generated preview and unchecked Gemini transfer consent; the horizontal-flip goal is outside the captured viewport](flip-horizontal/flip-horizontal-01-preview-before-consent.jpg)](flip-horizontal/flip-horizontal-01-preview-before-consent.jpg)

*Visible: the same generated preview, transfer disclosure, and fresh unchecked consent. Harness assertions: the
horizontal-flip goal is bound to this preview, revision 1, History is empty, and no provider turn occurs before
consent.*

[![Gemini horizontal-flip proposal waiting for approval over the unchanged asymmetric fixture](flip-horizontal/flip-horizontal-02-proposal-before-approval.jpg)](flip-horizontal/flip-horizontal-02-proposal-before-approval.jpg)

*Visible: the closed transform proposal and separate **Approve** action. Harness assertions: one companion turn, one
upstream dispatch, and no revision or History change before approval.*

[![Horizontally mirrored generated raster awaiting the unsettled Agent Run result decision](flip-horizontal/flip-horizontal-03-result-awaiting-decision.jpg)](flip-horizontal/flip-horizontal-03-result-awaiting-decision.jpg)

*Visible: the asymmetric raster mirrored in **Review Result**; **Keep Result** / **Undo** is below the captured fold.
Harness assertions: exact row-local pixel mirroring, revision 1 → 2, and one native History command.*

[![Open Agent Run Ledger showing transform execution and local visual review for horizontal flip](flip-horizontal/flip-horizontal-04-receipt-ledger.jpg)](flip-horizontal/flip-horizontal-04-receipt-ledger.jpg)

*Visible: `transform_raster_layer` execution followed by local visual validation. The interface’s one-request label
counts the companion turn; the manifest independently records one upstream Gemini dispatch.*

## Add non-destructive Gaussian Blur at 2 pixels

[![Exact generated preview and unchecked Gemini transfer consent; the Gaussian Blur goal is outside the captured viewport](gaussian-blur-2/gaussian-blur-2-01-preview-before-consent.jpg)](gaussian-blur-2/gaussian-blur-2-01-preview-before-consent.jpg)

*Visible: the same generated preview, transfer disclosure, and fresh unchecked consent. Harness assertions: the exact
2 px blur goal is bound to this preview, revision 1, History is empty, and no provider turn occurs before consent.*

[![Gemini Gaussian Blur proposal waiting for approval with radius 2 pixels stated in the goal](gaussian-blur-2/gaussian-blur-2-02-proposal-before-approval.jpg)](gaussian-blur-2/gaussian-blur-2-02-proposal-before-approval.jpg)

*Visible: one reversible Gaussian Blur proposal and a separate **Approve** action. Harness assertions: one companion
turn, two bounded upstream Gemini dispatches, and no mutation before approval.*

[![Visibly blurred generated canvas awaiting the unsettled Agent Run result decision](gaussian-blur-2/gaussian-blur-2-03-result-awaiting-decision.jpg)](gaussian-blur-2/gaussian-blur-2-03-result-awaiting-decision.jpg)

*Visible: the blurred canvas in **Review Result**; **Keep Result** / **Undo** is below the captured fold. Harness
assertions: one enabled `gaussian-blur` node at X/Y 2, revision 1 → 2, and exact native Undo/Redo restoration.*

[![Open Agent Run Ledger showing Gaussian Blur execution and local visual-validation receipt rows](gaussian-blur-2/gaussian-blur-2-04-receipt-ledger.jpg)](gaussian-blur-2/gaussian-blur-2-04-receipt-ledger.jpg)

*Visible: `manage_effect` execution, local visual validation, and “Provider requests 1.” The label counts one browser
companion turn, while the committed capture record proves that turn required two upstream Gemini dispatches.*

## Product improvements exposed by the frames

- The result banner still says to approve the next turn while the real next choice is **Keep Result** or **Undo**, and
  those decision controls sit below the 900 px captured viewport.
- **Provider requests** conflates a browser-to-companion turn with upstream Gemini dispatches. The blur case visibly
  reports one while the evaluator recorded two upstream dispatches, so it is not reliable cost language.
- The long single-column flow separates the goal and transfer boundary from later proposal and result decisions.
- The consent checkbox authorizes the “displayed goal,” but none of the consent frames keeps that exact goal visible
  beside the checkbox. A compact goal summary should remain adjacent to the transfer decision.
- The Gaussian Blur proposal narration echoes the opaque internal handle `layer-1`. User-facing narration should map
  such handles to **active layer** or the layer's local display name without changing the checked command target.
- The fixed **Jobs** launcher overlaps the Status Bar in every retained frame.
- Proposal rationale is compact muted text. Source-token review measured its current combination below the 4.5:1
  contrast target for normal text; this needs a mounted accessibility fix, not a caption workaround.

These findings and their acceptance gates are tracked in the
[IMP31 refinement plan](../../../../.codex/imp31-detail-refinement.md).

## What the frames do not prove

They do not prove broad image quality, arbitrary prompts, product-wide Agent Run reliability, Plan Mode, mask
authoring, repair loops, spatial work, files, exports, project batching, Jobs execution, provider availability, price,
retention, deployment, or secure redaction. The fixture is deliberately small so the tests can compare exact pixels;
its 1554% canvas zoom is not representative of a normal photo-editing view. Plan Mode remains an available product
path under ADR 0021, but it was intentionally excluded from this strict billed evaluator pending an explicit
retain-or-tighten decision about plan-scoped parameter authority.
