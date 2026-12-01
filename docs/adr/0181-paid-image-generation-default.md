# ADR 0181 — Offer Paid Image Generation by Default

Accepted 2026-12-01. The owner decided: “paid gen should be on by default”.
This supersedes the default in [ADR 0092](0092-general-image-services.md) and
[ADR 0115](0115-engine-discovery-and-send-estimates.md).

Ask offers the available image service on a new request and shows the named recipient,
the possibility of sending the whole photo or a crop, and the allowance before Send.
Send or Start grants permission for that request. The Preferences toggle is saved on
this device. An existing saved Off is preserved because older tabs used the same
value for the previous default and an opt-out. A tab without a saved choice gets
the new default. Attached reference photos retain their own per-request approval.

Normal engine startup offers OpenAI with a $0.50 per-image reservation, or uses
$1.50 when Gemini is selected. Launch options can set the provider and ceiling or
explicitly choose `--image-provider none`. The doctor reports when missing image
credentials make a run local-only. The raw worker still requires its explicit
configuration.

[ADR 0150](0150-paid-images-reserve-the-cap.md) governs reservations and settlement.
Task, assignment, session and rolling 24-hour limits still apply. Paid failure or
refusal can fall through to local editing. Keep remains the person's action.
