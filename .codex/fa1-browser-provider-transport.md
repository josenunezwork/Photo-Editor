# FA1 — Browser provider transport (OpenAI + Gemini), BYO key, `agentic` build

**Opened 2026-08-20.** Milestone 1 of the frontier-agency program
(`.codex/north-star-frontier-agency.md`; plan: `.codex/north-star-frontier-agency-plan.md`).

## Goal

In a new **`agentic`** build artifact, the user pastes their own OpenAI or Gemini API key and Agent
Run calls the provider directly from the browser — no backend, no companion, no hosted control
plane. The **standalone** artifact keeps today's behavior exactly: no key, no egress, fail closed.

## Why this needs almost no new wire code

The harness speaks one internal wire (`OpenAiResponsesRequest`) and each vendor already has a pure
request translator, a pure bounded response normalizer, and a `fetch`-seamed responder. The turn
core `runAgentProviderTurnV1` is environment-neutral by construction — `hostedAgentTurnCore.ts`
proves the identical bytes already run under Node and Deno. A browser responder therefore swaps
exactly two things: **the `fetch` seam** and **the credential source**.

## The invariants this milestone must not touch

- **Standalone behavior identity.** No egress, no key surface, no new capability. Enforced by the
  mode-aware privacy inspector, the unchanged fail-closed suites, and the unchanged bundle budgets.
  (Byte-identity is *not* claimed — dead-code-eliminated branches still shift shared-chunk bytes.)
- **A shipped credential stays forbidden in every mode.** The new key-shaped-literal rule fails the
  build in `standalone`, `hosted`, **and** `agentic`.
- **`auto` never resolves to a browser provider.** Spending the user's key is always explicit.
- **A stored key is storage, not consent.** Each run consumes a fresh one-use grant.
- **Authority is unchanged.** A browser-provider proposal has exactly the authority of a companion
  or hosted one — none. Same validation, consent, preview, review, checkpoint, witness, receipt.
- **The closed failure taxonomy is reused, not extended.** Browser failures collapse onto the six
  hosted codes so every downstream surface is untouched.

## Stages

### A — ADR + guardrail amendment (lands first, no code)

`AGENTS.md`'s ADR-first rule covers network authority and consent-model changes, so the ADR is
strictly first. It records: the first direct browser→provider egress; that **in the `agentic`
artifact CSP stops being the privacy backstop** and the app's consent gate becomes the sole
enforcement; shipped-key-forbidden vs user-key-permitted; storage and erase rules; the per-run
one-use grant; the kill path (delete the key, or run the standalone artifact).

`AGENTS.md` amendments, scoped to exactly this: the credential rule, the `provider/` directory
comment, and the never-leaves list.

### B — `agentic` CspBuildMode, build plumbing, mode-aware privacy inspector

- `CspBuildMode` becomes `'standalone' | 'hosted' | 'agentic'`; `AGENTIC_CONNECT_SOURCES` adds
  **exactly the two provider origins** — no `https:` wildcard (that is milestone 4). `cspDirectives`
  moves from a `hosted` boolean to a mode switch; agentic inherits standalone's `script-src` and
  gets no Turnstile `frame-src`.
- `VITE_AGENTIC_BUILD=true` selects the mode; agentic + hosted together fails the build loudly.
- `__AGENTIC_PROVIDERS__` compile-time define (vite define **and the vitest define mirror**, plus
  `src/vite-env.d.ts`) dead-code-eliminates every browser-provider module out of the other modes.
- Privacy inspector becomes mode-aware: provider endpoints stay a **failure** in standalone and
  hosted, are permitted in agentic; a **key-shaped literal fails in every mode**.
- Additive npm scripts only: `agentic:build`, `agentic:inspect:dist`.

### C — BYO-key store in the client-only library scope

`libraryDb` gains a `providerKeys` object store (DB version bump). Values are validated opaque
strings, never logged, never included in a thrown error. Account-level erase empties the store in
place (the existing recents side-table pattern). A dedicated **never-leaves** suite proves a
sentinel key appears in none of: the project file, a recipe/run report, an Agent Run receipt, an
export, or the cloud-backup payload.

### D — Browser provider turn

`agentBrowserProviderTurn.ts`: the browser sibling of `hostedAgentTurnCore.ts`, running
`runAgentProviderTurnV1` with a responder built from the existing Node transports' translators and
normalizers. Failures collapse onto the six hosted codes (**including `invalid-plan`**). It must
not import `providerResponderFactory.ts` — that module is Node-only and would drag the Anthropic
transport into the browser graph. Anthropic stays wired and unused until a key exists.

### E — Consent, source resolution, key UI, workspace dispatch

New sources `'openai-browser'` and `'gemini-browser'` (explicit choice only). A per-run one-use
grant on the export-authority idiom, minted by an explicit arming gesture, consumed at the first
outbound turn, never persisted, voided when the source or document changes. Masked key paste /
forget UI that never echoes a stored value. A third dispatch arm beside hosted and companion.

### F — Agentic Playwright project, docs

A dedicated config and spec exercising the real built artifact: key-absent parity, the arming gate,
an intercepted provider round-trip, and the served CSP. The existing shipped-artifact suite is
re-run **unchanged** as the standalone-parity proof.

## Verification

`npm run lint` · `npm run typecheck` · `npm run build` · `npx vitest run --no-file-parallelism` ·
`npx vite-node scripts/check-bundle-budget.ts` (no budget raised — the standalone build is what it
measures) · `npm run privacy:inspect:dist` (green, and the standalone dist contains **zero**
provider endpoint strings) · `npm run agentic:build && npm run agentic:inspect:dist` ·
`npm run docs:check` · the shipped agent e2e suite with **zero spec edits** · the new agentic e2e
suite · a live in-browser run against a real provider with the owner's key.
