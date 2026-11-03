# 0090 — Optional Sandboxed Image Compute

## Status

Accepted for implementation under the owner’s 2026-10-25 instruction. GIA-A is assigned 0090 by the [General Image Agent program schedule](../../.codex/north-star-general-image-agent.md). Implementation and qualification status are recorded in PLAN.md; this record does not certify runtime availability.

## Decision and invariants

The owner selected a browser editor with an optional sandboxed local worker and then requested implementation. The worker is a separate, opt-in image-compute service, not an extension of the development relay or hosted control plane. Existing recipes, Autopilot, Ask, and project storage retain their authority boundaries.

The agentic artifact alone may connect to a manually paired loopback service. Pairing uses an unpredictable memory-only bearer token, exact configured Origin and Host checks, no ambient cookies, and bounded JSON. Pairing performs a metadata-only health check. The token never enters history, a provider request, project files, persistence, or logs. Static and hosted artifacts do not acquire the transport.

A fixed protocol admits status, model proposals, bounded image experiments, optional image editing, and cancellation. Input assets are explicitly selected byte buffers with roles and limits. No host path, shell command, arbitrary URL, package-install request, or editor capability is an input. Task and job identities are opaque. Generated Python is data submitted to a fixed isolated interpreter, never executed by Node or the host Python.

The supported compute backend is a fixed OCI image inside a local Linux VM through a verified Unix Docker socket. Remote Docker endpoints and ambient runtime options are refused. Each job uses a fresh non-root container, no network, read-only root, dropped capabilities, no-new-privileges, bounded memory/CPU/PIDs/tmpfs, no devices or host namespaces, and no credentials or runtime socket. Only approved immutable inputs enter. Outputs leave through a bounded supervisor channel. No host interpreter fallback exists. Missing runtime refuses execution.

The supervisor reserves limits before dispatch, kills the exact container on abort/deadline, removes it, and rejects late results. Runtime configuration and isolation must be tested on the supported host before claiming qualified execution. Treat every result as untrusted: closed shape, dimensions, byte length and numerical bounds are independently checked. Partial, malformed, interrupted and unknown results cannot publish. The browser remains the sole publication authority.

Receipts contain task/job outcomes, measured checks and cost reservations, never tokens, host paths or hidden project bytes. Tests must cover hostile origins/hosts/tokens, cancellation races, resource exhaustion, unavailable runtime and output validation. Actual isolation tests supplement command-argument unit tests; mocks do not prove confinement.

## Investigation amendment — 2026-10-25

The owner authorized the review-follow-up implementation. Protocol V2 distinguishes candidate, observation-only and refused experiment outcomes. Observations spend the same compute allowance and cannot publish. Fixed supervisor diagnostics contain closed categories and optional generated-code lines, never arbitrary exception messages, host paths or raw output. Reports remain untrusted and bounded. V1 pairing requires an update, with no weaker fallback.

Implementation and qualification follow [the feedback milestone](../../.codex/gia-feedback-investigation.md).


## Assignment protocol amendment — 2026-10-25

The owner authorized Fable-planned multi-task improvements. The browser/worker protocol is
`general-image-v3`; V1 and V2 pairing and operation requests return the existing explicit
update-required response. The isolated program result contract and OCI image are unchanged.
Each explicit continuation has a fresh task id and grant; the previous grant is retired
before new work. Assignment state does not give the worker additional filesystem, network,
concurrent-execution or publication authority. See the [assignment contract](../../.codex/gia-multitask-assignments.md).

## Region protocol amendment — 2026-10-31

[ADR 0096](0096-task-bound-sam-regions.md) authorizes the current
`general-image-v4` protocol. V1, V2 and V3 peers require an update; no operation
falls back to an older grant. Task-bound segmentation uses fixed native inference,
while generated programs retain the unchanged OCI isolation boundary. Derived
regions remain separate from admitted original assets and bind exact source bytes,
intent lifetime, model identity and preservation support. The browser alone stages
and publishes closed native compositions under the original task's review rules.


## Closed same-task image concurrency cross-reference — 2026-11-03

[ADR 0093's optional variant operation](0093-general-image-task-loop.md#optional-same-task-image-variants-amendment--2026-11-03)
is the narrow exception to ordered same-task remote image sends: one admitted
ordinary action may run two or three sends inside one existing task FIFO lease,
using the existing image resource pool and aggregate pre-dispatch reservations.
Other task turns and local native/isolated compute remain ordered under their
existing limits. Stop/shutdown must revoke and drain every child operation before
releasing ownership. No extra task, concurrent generated-code execution, host
access, network recipient, budget or publication authority is granted. This
authorizes implementation only; source and executable qualification remain separate.
