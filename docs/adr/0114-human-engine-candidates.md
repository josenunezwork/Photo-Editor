# 0114 — A Person Chooses Their Image Options

## Status

Accepted 2026-11-14, decided by the planning session under the owner's delegation.
Amends the optional image-variants amendment in [0093](0093-general-image-task-loop.md)
for explicitly requested human choices, following [0107](0107-engine-result-is-keepable-on-arrival.md).

## Decision

Ask offers one or three engine options, with one as the default. Only this count is remembered
on the device. Choosing three discloses the multiplied image cost and time. The existing image
recipient, sharing choice and spending limits remain explicit; choosing three grants none of them.

The host and worker admit all three image ceilings before any image dispatch. Human choice does
not require model-review or selector holds. OpenAI uses its native `n=3` image-edit option;
services without native multiple output run three attempts within the existing image scheduler.
The existing reviewed, model-selected variants path remains available to automation.

Each completed option reaches the browser with its own output identity and integrity proof.
The human-choice extension uses an explicitly negotiated, bounded newline-delimited response on
the existing variants endpoint. The protocol remains `general-image-v13`; `humanSelection: true`
is optional in the variants capability, generation request and result. Old requests retain their
JSON response. No command id, saved project or recipe format changes.

A thumbnail, hover or Left/Right and 1–3 selects temporary pixels over the source photo.
Before compares the selected option to the original. Keep freezes that option and goes through
the existing one-command publication and exact Undo path. Keeping an early arrival cancels the
remaining work. Other options are released, never added to the document or device storage.
Try 3 More is a fresh explicit action within the remaining assignment limit, not a new allowance.

## Provider evidence

The [OpenAI image-edit reference](https://developers.openai.com/api/reference/resources/images/methods/edit)
and [official SDK schema](https://github.com/openai/openai-node/blob/main/src/resources/images.ts)
document `n` for multiple edited images. The current Gemini Interactions adapter has a singular
image response and exposes no native multiple-output operation, so its worker attempts use the
scheduler. Neither provider is enabled by this decision.

## Bounds

Candidate and transport memory limits remain enforced before dispatch. The existing engine capture
admits at most 4,194,304 pixels, and task assets plus retained candidates must fit 8,388,608 pixels.
The engine currently refuses a 12 MP original at capture; this decision does not enlarge those
limits or qualify full-resolution generative image quality. Model-selected variant review guards
remain unchanged.
