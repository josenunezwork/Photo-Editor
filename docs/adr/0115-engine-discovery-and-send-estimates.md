# 0115 — Find the Engine Beside Ask

## Status

Accepted 2026-11-14, decided by the planning session under the owner's delegation.
Amends ADR 0097's link-only connection; ADR 0107's Keep and review behavior is unchanged.

## Decision

Ask probes the fixed loopback worker when it opens, on window focus, periodically while mounted, and when a request
needs it. A running worker offers one **Connect to the Engine on This Computer** button. Discovery returns only a
30-second random challenge; that button exchanges it once for a separate random bearer, valid for this worker run.
The existing `#engine=` link still works. Neither connection path grants permission to share or spend.

The first engine request opens the existing send card, naming the provider, what is shared and the spending limit.
The person's send button chooses whether previews go to the planning provider. The card discloses the named
image service and its limit separately. [ADR 0181](0181-paid-image-generation-default.md) supersedes this
decision’s original opt-in default. Subsequent requests in the same tab can reuse confirmed choices.
A changed image service still requires review. Worker budget enforcement remains authoritative; a forecast
never increases an allowance.

One small status sits beside Ask's composer: connected, working, or the exact copyable `npm run engine` command when
absent. While a request owns the composer, the same status fits in Ask’s existing header without taking space
from the request or its actions. Engine starting points follow Quick fixes in Ask's tile style, so the engine is visible before the decorative finishing controls. Unsupported typed requests retain the editor-tool alternatives
and connection action. A chip before sending gives a time estimate from completed requests on this device, otherwise
“about a minute”. Cost is omitted until comparable completed tasks have worker model-usage reports; ceilings are not
prices. The bounded history stays in this tab's session storage and contains no photo, request words or credential.

## Threat model (five lines)

- An arbitrary website cannot discover, connect or drive the worker: every route checks the exact configured Origin, loopback peer and Host before handling it.
- A legitimate editor gets a short-lived nonce; only its explicit Connect action exchanges the single-use nonce for a separate 256-bit bearer over JSON POST.
- All operational routes still require that bearer or the legacy link secret; no credential appears in discovery, URLs, logs or provider requests.
- Provider keys remain worker-only; pairing responses contain only the protocol revision and nonce or bearer, never backend settings or status.
- Trusted-origin script compromise and another local process are outside this browser-origin boundary; connecting grants no sharing or spending consent, and worker limits still hold.

## Note — 2026-12-22: an automatic open never starts

When Ask's own reply is that it cannot make the change on this device, Ask still opens the engine with the person's
words, once per send. That open now always stops at the Send card, also when the tab remembers a setup. Before, a
remembered setup let it start at once and send the words, and the previews if they had been shared earlier, although
the line under the box could have said the request stays on this device. "Subsequent requests in the same
tab can reuse confirmed choices" holds for the person's own press only.
Decided under the owner's delegation by the lane that built it.
