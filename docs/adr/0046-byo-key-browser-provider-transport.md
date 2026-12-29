# ADR 0046: BYO-Key Browser Provider Transport And The `agentic` Artifact

## Status

Accepted for the frontier-agency program (`.codex/north-star-frontier-agency.md`),
milestone 1 (`.codex/fa1-browser-provider-transport.md`). This ADR **amends
AGENTS.md's provider-credential rule** and introduces a third build artifact. It
amends neither ADR 0024 (whose keyless standalone build is untouched) nor ADR
0029/0041 (whose propose-only provider posture this milestone preserves exactly).

Written before any code, per the ADR-first rule for network authority and
consent-model changes.

## Context

Agent Run's shipped planner is a deterministic lexicon matcher. Every path to a
real model has been closed by the same rule:

> Provider credentials and network transports remain Node or same-device
> loopback concerns. Browser/static code may prepare reviewed payloads but must
> not contain provider credentials or a direct provider transport.

That rule was written for a real threat — a credential compiled into a static
artifact is readable by anyone who can read the artifact — and it has held
correctly for every design attempted so far. The hosted control plane routes
around it with a backend; the local companion routes around it with loopback.
Both require infrastructure the standalone artifact does not have and, per the
program's guardrails, must never acquire.

What changed is not the threat model but the ownership of the credential.
OpenAI and Google both support browser-originated requests authenticated with a
key the **user** supplies and holds. The key is never in the bundle; it is
pasted by the operator into their own browser and spends their own quota. That
is a materially different object from a shipped credential, and the existing
rule does not distinguish them because, until now, nothing needed it to.

Three further facts, measured in the tree at `a0d4b56`, decide the shape:

- **The transports already exist and are pure.** The harness speaks one
  internal wire and each vendor has a request translator, a bounded response
  normalizer, and a `fetch`-seamed responder. `hostedAgentTurnCore.ts` proves
  the whole turn core is environment-neutral: the identical bytes already run
  under Node and Deno. A browser responder swaps the `fetch` seam and the
  credential source; it does not fork the protocol.
- **CSP is a build-time artifact, not a runtime setting.** The policy is baked
  into `public/_headers` and the injected `<meta>`. A per-user consent gesture
  **cannot** widen it. So "opt-in egress" cannot be enforced by CSP at all: CSP
  either permits the egress for everyone holding that artifact, or for no one.
- **The repo already solved this shape once.** `CspBuildMode` is mode-aware
  with per-mode `connect-src` sets. A third mode is the idiomatic move; widening
  the existing one is not.

## Decision

### 1. A third artifact, not a wider default

`CspBuildMode` gains **`agentic`**. Its `connect-src` is standalone's plus
exactly two origins — `https://api.openai.com` and
`https://generativelanguage.googleapis.com`. It inherits standalone's
`script-src` (`'self' 'wasm-unsafe-eval'`, never `'unsafe-eval'`) and gets
neither Supabase nor Turnstile. `agentic` and `hosted` are mutually exclusive
builds; requesting both fails the build.

`standalone` and `hosted` are **unchanged**. A user who wants the absolute
offline guarantee keeps it by running the standalone artifact, which is what
`npm run build` still produces by default.

Every browser-provider module sits behind the `__AGENTIC_PROVIDERS__`
compile-time define, false in standalone and hosted, so the capability is
dead-code-eliminated out of those artifacts rather than merely unreachable.

### 2. The credential distinction, stated exactly

- **A shipped key — a credential in the bundle — remains forbidden, in every
  mode, absolutely.** This is not relaxed, narrowed, or made conditional. A new
  build-time rule fails any artifact containing a key-shaped literal, in
  `standalone`, `hosted`, and `agentic` alike, and a test pins that failure.
- **A user-supplied key** — pasted by the operator, held in their browser, used
  for their own requests — is permitted in the `agentic` artifact only.

Storage: the client-only library IndexedDB scope. The key is never written to a
project file, a recipe, a run report, an Agent Run receipt, an export, or a
cloud backup, and is never synced. It joins the list of things that never leave
the device under any circumstances — with the single, purposeful exception that
it travels to the provider the user pointed it at. A dedicated test proves each
of those five surfaces with a sentinel value. Account-level erase empties the
store; an explicit Forget control does the same on demand.

Values are validated as bounded opaque strings, never logged, and never
included in a thrown error or a returned value.

### 3. What the transport may do — nothing new

A browser-provider turn has **exactly the authority of a companion or hosted
turn: none**. It proposes; the human reviews. Validation, consent, exact
preview, review, checkpoint, witness, telemetry, receipt, and history are the
identical code paths, because the browser responder returns the same normalized
envelope the Node responders return.

Failures collapse onto the **existing closed hosted taxonomy** — no code is
added to it. Provider error prose never reaches the UI; it is discarded at the
normalizer boundary, as it already is under Node.

### 4. Consent: a stored key is storage, not permission

Two separate gestures, deliberately:

- **Storing a key** grants nothing. It makes a source *selectable*.
- **Arming a run** mints a fresh, process-local, one-use grant (the
  export-authority idiom: a public descriptor whose parsing never creates
  consent, plus a secret held out of band). It is consumed at that run's first
  outbound turn, never persisted, and voided when the source or the document
  changes.

`auto` source resolution can **never** select a browser provider. Spending the
user's key and sending their goal text off-device is always an explicit act.

### 5. The cost, bought knowingly

**In the `agentic` artifact, CSP stops being the privacy backstop.**

Today CSP's value is defense in depth: even an endpoint that the build-time
regex scan failed to catch would still be blocked by the browser at request
time. In `agentic`, two provider origins are permitted, so that second wall is
gone for them and the app's own consent gate is the only enforcement.

This is the actual price of the capability. It is bought deliberately, it is
confined to an artifact a user must choose to run, and it is recorded here so
it cannot later be discovered as a surprise.

### 6. Accepted risk

A key in browser storage is readable by a successful XSS. The app's
`script-src 'self' 'wasm-unsafe-eval'` with no `unsafe-inline` mitigates this
substantially, and the key is the user's own, under their own spend limits and
revocable by them at any time. This is the accepted risk profile of every
BYO-key client application, and it is why the shipped-key prohibition stays
absolute: the two cases have different owners and different blast radii.

### 7. Kill path

Delete the key (Forget, or account-level erase), or run the standalone
artifact — which is unchanged, and remains the default build.

## Consequences

- The frontier-model capability lands with **no backend, no vendor account, and
  no deploy dependency**, in a build that anyone can produce locally.
- The privacy inspector becomes mode-aware. This is a real weakening of a
  build-time guarantee for one artifact, and is why the shipped-key rule was
  added to *all* modes in the same change: the gate that matters most gets
  stronger while the endpoint gate gets scoped.
- Anthropic's transport stays wired and unused. Adding it later is a key and a
  source member, not a design.
  (Removed on 2026-12-28, because nothing called it; adding it
  later starts with a transport.)
- No provider-quality claim is made. Whether a frontier model produces good
  photo edits is unmeasured; the program's benchmark milestone exists precisely
  because at higher authority that question stops being academic.

## Amendments

> **Amendment — ADR 0087 Autopilot provider binding (2026-09-12).**
>
> An Autopilot task binds the selected BYO route, provider, model, recipient and
> task before dispatch. A key or mode selection alone grants nothing, and an
> unavailable or drifting route terminates the task without fallback. This ADR's
> agentic-only and shipped-key restrictions remain unchanged.
