# 0101 — Ask Is the AI Surface

## Status

Accepted 2026-11-13 under the owner's decision that Ask is the sole AI surface. This supersedes [ADR 0087](0087-agent-autopilot-task.md) and [ADR 0088](0088-one-agent-surface.md) for the retired Autopilot and reviewed-run workspace.

## Decision

Ask presents the on-device assistant and the optional image engine in one experience. A person describes a change, reviews its checked draft and explicitly chooses Keep; native Undo reverses a kept edit. A draft does not create a History entry. Optional provider and image-service routes retain their existing disclosure, recipient, consent and spending boundaries.

The legacy reviewed Agent Run workspace, Autopilot task grants, its pace, Mark and Steps intake, and the workspace's per-run review and recovery controls are retired. Their presence in earlier ADRs describes historical decisions, not current UI or authority. This decision grants no new model, file, export, cloud or automatic document-mutation authority.

Shared components and contracts used by Ask, the image engine and Jobs remain, including provider controls, source selection and the project brief editor. Existing command identifiers, record schemas and worker protocol are unchanged; `editor.window.agent-run` continues to open Ask. Retirement introduces no storage migration or deletion: records with no remaining reader remain on the device, and existing Jobs maintenance and AutomationMemoryDatabase expiry pruning continue unchanged.

## Consequences

People use [Ask](../manual/ask.md) to prepare and review edits. The old reviewed-run and procedure workspace cannot be opened or resumed. Existing local records are not evidence of a resumable grant. Historical ADRs and evidence remain available for audit; current availability is described by the [capability matrix](../CAPABILITY_MATRIX.md).
