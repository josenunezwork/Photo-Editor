# North star — Frontier agency

**Opened 2026-08-20.** Owner-directed program: raise Agent Run from a bounded photo-editing
assistant to a frontier general agent for image work — "Claude Code for GIMP". This supersedes the
scope of `.codex/imp57-on-device-cognition-and-autonomy.md`, which stays as the on-device/fallback
lane inside it.

## Owner decisions taken (do not re-litigate)

1. **Frontier cognition via direct browser API, BYO key.** No backend. The user supplies their own
   provider key; calls go browser → provider.
2. **Providers: OpenAI and Gemini** (the keys the owner holds). Anthropic's transport already exists
   and stays wired, unused until a key exists.
3. **Network egress is allowed, behind explicit user opt-in.** Including agent web fetch.
4. **Python execution** (Pyodide) as the agent's general-compute tool.
5. **Filesystem and multi-document scope**, opt-in.
6. **Autonomy raised** — but see the sequencing constraint below; this one is gated on engineering,
   not on permission.

## What this program changes about the product

The premise moves from *"nothing leaves the device, ever"* to **"nothing leaves the device unless
you opt in, per capability."** That is a real change and it is deliberate. What must NOT change is
that the default build behaves exactly as it does today: no key, no egress, no Python, no
filesystem — the locked offline editor.

## The one thing that is not a permission question

**The undo net does not scale past 8 mutations, and autonomy cannot exceed it.** Measured:

| failure | site |
| --- | --- |
| ledger > `MAX_AGENT_MUTATIONS` (8) → `ledger-malformed` → **no run-level revert at all** | `agentRunRollback.ts:288` |
| whole-run revert refused mid-run (`run-not-terminal`) | `agentRunRollback.ts:391` |
| single checkpoint slot — agent can only undo its own last mutation | `AgentRunWorkspace.tsx:2452` |
| history trim (512 MB / depth 120) can evict the run's commands, silently revoking revert | `history.ts:641-667` |
| any human edit during the run voids revertibility at every index | `agentRunRollback.ts:414` |
| reload → empty undo stack → ledger refuses | `agentRunRewindLedger.ts:19-28` |

A high-autonomy run that goes wrong on mutation 2 of 30 currently has **no way back**. Raising the
budget before fixing this ships a cliff. Containment precedes autonomy — this is the program's one
hard ordering constraint.

## CSP is build-time, not runtime — and that decides the architecture

A per-user consent gesture **cannot** widen a Content-Security-Policy: the policy is baked into
`public/_headers` and the injected `<meta>` at build time. So "opt-in network egress" cannot be
enforced by CSP at all; it has to be enforced by the app, and CSP either permits the egress for
everyone in that artifact or for no one.

The repo already solved this shape once. `CspBuildMode` (`cspPolicy.ts:6`) is
`'standalone' | 'hosted'`, with `STANDALONE_CONNECT_SOURCES = ["'self'"]` and a widened
`HOSTED_CONNECT_SOURCES`. **Add a third mode rather than widening the existing one:**

| mode | `connect-src` | who it is for |
| --- | --- | --- |
| `standalone` | `'self'` — unchanged | the locked offline PWA; the privacy guarantee stays absolute |
| `hosted` | + Supabase, Turnstile — unchanged | the commercial control plane |
| **`agentic`** (new) | + provider endpoints, + `https:` for opt-in web fetch | the frontier-agent artifact |

This keeps today's guarantee intact for users who want it, makes the trade explicit in the artifact
rather than implicit in a setting, and reuses machinery that already exists and is already tested.

**State this plainly in the ADR:** in the `agentic` artifact, CSP stops being the privacy backstop.
Today its value is that even an obfuscated endpoint the regex scan missed would still be blocked by
the browser. In `agentic` that second wall is gone and the app's own consent gate is the only
enforcement. That is the actual cost of the capability, and it should be bought knowingly.

## Credential handling

The distinction the amended guardrail must draw:

- **A shipped key** — a credential in the bundle — stays **forbidden**, absolutely. Anyone who can
  read the artifact can steal it.
- **A user-supplied key** — pasted by the user, held in their browser, used for their own requests —
  is permitted in the `agentic` artifact only.

Storage rules: IndexedDB in the client-only `gimpshop-library` scope, never in a project file, never
in a recipe, never in a receipt, never in an export, never synced by Cloud backup. It joins the
`AGENTS.md` list of things that "never leave the device under any circumstances" — the key travels
only to the provider the user pointed it at.

`AGENTS.md:143-145` is amended for exactly this and no more. The privacy inspector
(`inspect-client-privacy-dist.ts:5`) becomes mode-aware: provider endpoint strings remain a build
failure in `standalone`, are permitted in `agentic`, and **a literal key-shaped constant remains a
build failure in every mode** — with a test proving the shipped-key case still fails.

*Accepted risk, stated once:* a key in browser storage is readable by a successful XSS. The app's
`script-src 'self' 'wasm-unsafe-eval'` with no `unsafe-inline` mitigates this substantially, and the
key is the user's own with their own spend limits. This is the accepted risk profile of every
BYO-key client application.

## Milestones

Ordered by unblocked-ness, then value. **1–3 need no ADR and no vendor account.**

| # | milestone | notes |
| --- | --- | --- |
| **1** | **Browser provider transport (OpenAI + Gemini), BYO key** | the pure request translators and response normalizers already exist and are tested; a browser responder swaps the `fetch` seam and the credential source. Add `agentic` CSP mode + key storage + consent UI. |
| **2** | **Python tool (Pyodide)** | `wasm-unsafe-eval` is already in the CSP (added for LiteRT); lands in an on-demand segment like `litert-wasm/`, so **zero install bytes**; sandboxed worker, no network, no DOM. Ships to the FREE build. |
| **3** | **Scale the undo net** | durable pre-run project snapshot (reuse the lossless project-pixels writer from `a0d4b56`), bounded checkpoint stack addressable by journal action id, mid-run abort, ledger ceiling above 8, selective revert that preserves interleaved human edits. **Prerequisite for #5.** |
| 4 | Web fetch tool | opt-in; `agentic` mode only; every fetched byte is untrusted content, never instructions — the existing prompt rule already says this for images and must extend verbatim. |
| 5 | Autonomy tier + parameter bands | ADR-first (`AGENTS.md:315-317`). Must supersede "a value the operator never typed can never execute" **by name** — it is stated verbatim in 6+ places, and ADR 0034 pre-rejected the two obvious designs. Replacement: per-parameter `agentBand` in the op registry, opt-in, provably a strict subset of the physical range, plus mandatory pre-execution value rendering reusing ADR 0034's card. |
| 6 | Filesystem + multi-document | FSA plumbing exists in 8 files; directory-scoped, permission-bounded. |
| 7 | Task-success benchmark | **not optional at tier 5's authority.** The project has never measured whether the agent's edits are good; at run-level proof that gap becomes the risk. |

## Out of scope, permanently

**General computer use.** A browser tab cannot drive other applications. Reaching it requires
Electron or native, which `AGENTS.md:352` forbids outright. This is a platform fact, not a decision
to revisit; everything else on the Claude Code feature list is reachable without it.

## Non-claim

No provider-quality claim is made by any milestone here. Whether a frontier model produces good
photo edits is unmeasured, and milestone 7 exists precisely because at high authority that question
stops being academic.
