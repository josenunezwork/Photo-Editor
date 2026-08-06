# ADR 0015: MCP Endpoint On The Local Dev Companion

## Status

Accepted. This ADR **extends the transport surface** of the development-only
local companion described in [ADR 0004](0004-agent-runs.md). It grants no new
authority: it adds an inbound, loopback-only discovery and submission channel
whose every submitted command still reaches pixels through the same visible,
human-gated Agent Command inbox that a pasted command uses today. Nothing in
[ADR 0008](0008-graduated-agent-authority.md) (graduated authority) or
[ADR 0010](0010-session-operation-allowlists.md) (review timing) changes.

## Context

An external agent process running on the same machine — Claude Code, Cowork, an
editor plugin — has no way to discover or drive a GIMPshop Web tab. Every
existing companion route is browser-initiated: the tab POSTs its own provider
turns and the Node companion answers. There is no push, poll, WebSocket, or SSE
channel by which work can reach the tab from outside it. The only external
command surface is the visible **Agent Command** box in the AI & Automation
panel, which a human pastes JSON into and clicks **Run Agent Command**.

Meanwhile the automation command surface is already a single mechanical source
of truth (`src/lib/automation/recipe/commandManifest.ts`) and is already
published as a generated artifact
(`docs/generated/gimpshop-automation-tools.json`). Everything a tool list would
need to say is therefore already public and already derived.

The ask is a *standards-shaped* front door: Model Context Protocol, so an
external agent can `tools/list` the surface and `tools/call` a command without
the operator hand-copying JSON between two windows.

The risk is that a "server" is exactly the thing this project does not have. An
MCP endpoint that executed anything companion-side would reverse ADR 0004's
explicit rejection of *"Let the Node companion own the agent loop"*: the browser
is the only component that can observe the open document, preserve
undo/history, display the exact preview, obtain consent, and apply the local
execution policy.

## Decision

### The companion stays a dumb relay; the browser stays the sole executor

The MCP endpoint **parses, bounds, queues, and answers**. It never executes a
command, never evaluates policy or an allowlist, never approves, never mints or
spends budget, never touches consent, and never reads or writes a document.
`tools/call` on a command tool performs exactly three steps — bound-check the
request, parse it with the browser's own `parseAutomationCommand`, and enqueue
it — then returns immediately.

A queued command becomes visible only when the AI & Automation panel is open in
a tab: the panel polls the companion, renders arrivals as a labeled
**External · MCP** list, and the operator clicks **Load Into Agent Command** to
put the JSON in the existing textarea. From there it is byte-identical to a
pasted command: the same Run button, the same parser, the same
preview/confirmation/allowlist/policy gates, the same result pane. No gesture is
synthesized and none is skipped.

There is deliberately **no auto-run**, not even for read-only commands like
`get-status`. An asymmetry that let some external commands run without a click
would be minted authority, and the boundary between "safe" and "unsafe" would
then live in the companion — precisely where this project refuses to put it.

### Who may connect: loopback socket + loopback Host + no Origin at all

The endpoint is registered only when `GIMPSHOP_MCP=1` *and* `GIMPSHOP_LOCAL_AI=1`
(the second is what installs the plugin at all), inside a `apply: "serve"`
plugin, so it cannot exist in any build. Per request it re-checks three things
and refuses otherwise:

1. **Loopback socket address** — `127.0.0.1`, `::1`, or `::ffff:127.0.0.1`.
2. **Loopback `Host` header** — the DNS-rebinding defense the MCP specification
   itself requires. A browser on the machine can be pointed at
   `http://evil.example/` resolving to `127.0.0.1`; the socket check alone would
   pass, the Host check will not.
3. **No `Origin` header at all.**

The third is the unusual one and is deliberate. The companion's existing
same-origin gate pairs an `Origin`/`sec-fetch-site` check with a per-server
nonce injected into `index.html`; that nonce is what makes browser-originated
traffic safe on the other routes. An MCP client is not a browser: Node `fetch`
and `claude mcp add --transport http` send no `Origin` and no `sec-fetch-site`.
So the existing helper would reject every legitimate client, and any request
that *does* carry an `Origin` came from a browser context this route cannot
protect with a nonce (the client has no way to read the tab's HTML). Rather than
weaken the check into "any loopback caller", the route inverts it: **a present
`Origin` is itself the refusal**. Browser-originated traffic is refused
wholesale on `/__gimpshop/mcp`; browsers use the nonce-gated routes instead.

The existing `isSameOriginCompanionRequest` is therefore **not** reused here and
**not** widened — it stays exactly as it is for the routes it already guards.

### Sessions are required, though the revision makes them optional

The 2025-03-26 streamable-HTTP revision allows a server to omit
`Mcp-Session-Id`. This endpoint requires one after `initialize`, which is a
deliberate tightening: it bounds concurrent clients (4 live sessions), gives
idle sessions a TTL (30 minutes), makes `DELETE` a real "I am done" signal, and
scopes every queued request to the session that submitted it, so one client can
never poll or cancel another's work.

### Batching is refused

JSON-RPC batch arrays are optional in the revision and are refused with `-32600`
and a message naming the supported subset. A batch would let one request fan out
into many enqueues under one bound check; refusing it keeps every cap
per-request and keeps the framing small enough to hand-roll with confidence.
Supported methods are exactly `initialize`, `notifications/initialized`,
`tools/list`, `tools/call`, and `ping`; anything else is `-32601`, malformed
JSON is `-32700`, and `GET` is `405` (there is no server-initiated stream and no
SSE).

### What a connected client can see

- **The tool list** is generated, never authored: one pure function maps
  manifest rows plus a per-payload-binding schema table to MCP tools. It carries
  only metadata that is already published in
  `docs/generated/gimpshop-automation-tools.json`. It contains no document
  state, no file paths, no pixels, and no provider configuration.
- **Results** are the text the operator already sees in the Agent Command result
  pane, posted back by the browser *after a human ran that command*. Nothing is
  returned before that; a `tools/call` result before then is only
  `pending-human-review` plus an opaque request id.
- **Attribution is decided by the run, never by a lingering flag.** The panel
  reports a result only when the run it just performed belongs to the arrival:
  the arrival is loaded, still parked in the poll snapshot, and still verbatim
  in the textarea, and no other gesture wrote the result pane meanwhile. The
  result pane has several other writers — most notably the AI-edit harness,
  whose summary carries provider response ids, the model name, and document
  names — and none of them may ever be reported to a client that did not cause
  them. A run that produces no outcome of its own reports nothing and leaves the
  arrival parked until it expires. This is an outbound-content boundary, so it
  fails closed in every direction: when in doubt, report nothing.
- Rows without the `visible-fallback` transport are **omitted** from the tool
  list. Four are window-API-only (two fixed-instruction smoke helpers that take
  no payload, and two that need live user activation for a
  `FileSystemFileHandle`), and two are retired provider stubs kept parseable
  only so callers get a stable "removed" error. None of them can ride the inbox
  at all, so listing them would advertise calls that can never succeed on this
  transport. **Omission here is transport truth, not policy.**
- Tier questions — which editor commands an agent may reach, and which are
  destructive or manual-only — live at the editor-command layer inside
  `run-editor-command`'s argument space, where the browser gates and the parity
  decisions module already decide. The MCP layer must not pre-empt them. Tier
  honesty is carried by tool annotations and the `instructions` text; refusals
  for gated ids keep coming from the browser, unchanged.

### Commands expire unseen if the panel is never opened

Arrival is poll-only and the poll runs **only while the AI & Automation panel is
mounted**. If the operator never opens the panel, queued commands reach their
TTL and expire; the client observes `expired`, never a silent success. This is
the honest consequence of "the browser is the sole executor and a human must
see the work": there is no background delivery, no notification, and no way for
the companion to wake a tab. An external agent that submits work and gets
`expired` learned something true — nobody was looking.

### Bounds

Every limit is an explicit constant, and every parse and boundary resolves to a
coded refusal from a closed set. Nothing is repaired, guessed, or truncated: an
oversized parked result is refused as `result-too-large`, not stored as a
prefix.

| Bound | Value |
|---|---|
| Request body | 2.5 MiB (the companion's existing cap, so `open-image-data-url` stays viable) |
| Enqueued command JSON | 1 MiB |
| Queue depth (per companion) | 8 |
| Pending TTL | 10 minutes |
| Parked results | 16 × ≤ 256 KiB × 10 minutes |
| Retained terminal entries | 16, oldest-first eviction |
| Live sessions | 4, 30-minute idle TTL |
| Statuses | `queued` `delivered` `completed` `dismissed` `cancelled` `expired` |

Every terminal state gets the same bounded retention window, expiry included,
and the retention cap counts every terminal entry rather than only the ones
carrying result text. A cancelled or expired request still holds its command
JSON, so a ceiling that counted only results would never bind on the paths a
scripted client can drive fastest, and the queue would grow for the life of the
dev server.

`tools/call` on `gimpshop-request-cancel` only ever removes not-yet-run work.
Removing work is the one always-safe direction: it can waste an external
agent's time, never the operator's pixels.

### Why this does not add outbound content

The round's binding rule is that nothing may be placed in a provider request, a
companion POST, a fetch, or any network call beyond what already exists. This
lane adds an **inbound** loopback transport. The provider-bound surface is
byte-identical before and after: no prompt, no request body, no header, and no
model configuration changes, and no MCP-derived value is ever forwarded to a
provider. `AgentRunReceiptV1` and its redaction are untouched — this lane adds
no receipt field, not even a digest.

## Consequences

- An external same-device agent gains discovery and submission. It does not gain
  execution: the human gesture count per command is unchanged (one), and the
  gates that gesture passes through are unchanged.
- The failure mode of an unattended tab is expiry, which is visible to the
  client and silent to nobody.
- The tool list cannot drift: it is generated from the manifest, its schema table
  is keyed on the closed payload-binding union (a new binding is a compile
  error), its effect classification is keyed on the closed visible-fallback
  command union (a new row is a compile error until classified), and a staleness
  check in the `automation:artifacts:check` family compares the committed
  artifact to the function's output.
- The endpoint is structurally absent from every build: `apply: "serve"`, a
  Node-only env flag re-checked per request, a compile-time define for the
  browser-side poll, and a `dist` inspection seam that fails if either route
  prefix ever appears in a shipped artifact.

## Alternatives considered

### Depend on the official MCP SDK

Rejected. [`AGENTS.md`](../../AGENTS.md) and the round contract forbid new npm
dependencies, production or dev. The subset needed here — five methods over
JSON-RPC 2.0 with a JSON reply instead of SSE — is small enough to hand-roll and
to test exhaustively, and hand-rolling keeps the refusal taxonomy closed.

### Let the MCP endpoint execute read-only commands directly

Rejected twice over. The companion cannot observe the open document, so it
cannot answer `get-status` truthfully; and the moment "safe" and "unsafe" are
distinguished companion-side, the companion owns a policy decision that ADR 0004
placed in the browser.

### Deliver commands by holding the socket until a human clicks

Rejected. A long-poll makes an external client's timeout the operator's
deadline, and an operator who steps away turns into a hung request. Every
`tools/call` returns immediately and the client polls for terminal state.

### Reuse the existing same-origin helper for the MCP route

Rejected — it rejects every real MCP client (no `Origin`, no `sec-fetch-site`),
and relaxing it to accept them would relax it for the nonce-gated routes too.
See "Who may connect" above.

## References

- [ADR 0004 — Agent Runs](0004-agent-runs.md) — the dumb-relay decision.
- [ADR 0008 — Graduated Agent Authority](0008-graduated-agent-authority.md).
- [ADR 0010 — Session Operation Allowlists](0010-session-operation-allowlists.md).
- [`docs/AUTOMATION.md`](../AUTOMATION.md) — the operator-facing description and
  the client setup one-liner.
- [`AGENTS.md`](../../AGENTS.md) — automation boundaries and the dependency rule.
