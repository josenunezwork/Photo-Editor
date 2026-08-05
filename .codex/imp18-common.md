# IMP18 — common contract for every lane agent (read this + AGENTS.md before your lane spec)

Round context: IMP18 is the **agent-harness parity round** — the next generation of the Agent
Run harness (IMP11 legibility → IMP12 friction → IMP15 workbench → **IMP18 parity, policy, and
trust**). Candidates were generated and adversarially vetted twice (24 proposals → 16 keeps →
8-verifier re-check against the post-IMP16/17 tree); PLAN.md's IMP18 section is the
authoritative round record. IMP16 (brushes, smart selection, perspective quad, vector paths,
photo merges) and IMP17 (nine-lane sweep remediation) landed immediately before this round with
**suite verification waived** — line anchors in your spec were verified at planning time but the
owner's first full-suite run has NOT happened. **Your first task is re-verification**: open
every cited file, confirm the finding still holds, and record drift in your spec file's
DEVIATIONS section before writing code (spec-then-falsify, `docs/agents/spec-authoring.md`).

## Binding rules for this round (owner directives, 2026-08-05)

- **Verification is waived — implementation only.** Do NOT run vitest, Playwright, builds, or
  dev servers — the owner runs everything afterward. `npm run typecheck` from your worktree is
  allowed and encouraged (run it before your final commit). Still WRITE the unit tests your
  spec calls for — they ship unrun and are labeled as such in your report.
- **Never weaken a fail-closed test or invariant** (provider-unavailable, consent, budget,
  witness, quarantine, pinned-list, persistence-prohibition). If one blocks you, stop that item
  and flag it in your report. In particular: the allowlist persistence-prohibition test
  (`agentOperationAllowlist.test.ts`) stays byte-meaningful — Lane F adds a *separate* policy
  store; it does not touch allowlist durability.
- Your worktree shares `node_modules` with the main checkout via an NTFS junction: never run
  `npm install`, never run anything that writes into `node_modules`.
- Do NOT edit `PLAN.md` or `CHANGELOG.md` (the orchestrator applies both at merge). Do NOT edit
  files outside the OWNED SURFACE list in your lane spec — if an edit outside it is truly
  unavoidable, make the minimal change and flag it prominently in your report.
- Do NOT push. Commit on your branch in coherent chunks with conventional messages
  (`feat(...)`/`fix(...)`/`docs(...)`), ending with:
  Co-Authored-By: Claude Opus 5 <noreply@anthropic.com>
- Copy conventions (AGENTS.md) bind every new user-facing string: Unicode `…`, Title Case
  menus/dialogs, sentence-case tooltips (no trailing period), curly quotes, toasts end with a
  period, bare `rounded` never `rounded-md`, product name "GIMPshop Web".
- Regenerate, never hand-edit, `docs/generated/*` and `automation-agent-kit/*`
  (`npm run automation:manifest && npm run automation:agent-kit`) if your lane touches the
  command surface.

## Subsystem boundaries (inherited from IMP15 — they bind this round identically)

- **100% client-side. No new npm dependencies of any kind** — production OR dev. Lane G
  hand-rolls its protocol subset; nobody adds an SDK.
- **No new outbound content, ever.** Nothing your lane adds may be placed in a provider
  request, a companion POST, a fetch, or any network call beyond what already exists. If your
  lane cannot be built without sending something new, stop and report that instead.
- **Zero authority creep.** Nothing you add may approve a proposal, grant consent, mint or
  extend a budget, bypass a checkpoint, skip a witness, or widen an allowlist on its own.
  Review-*timing* changes (Lane C plan approval, Lane F policy) follow ADR 0010's shape:
  human gestures stay human gestures, and policy only ever *tightens*.
- **Receipt redaction is untouched.** `AgentRunReceiptV1` must not gain goal text, identifiers,
  paths, pixels, provider output, `intent`, or `expectation`. Digests of local structures
  (plan digest, policy digest) are permitted only if your lane spec explicitly argues why a
  digest cannot leak content; richer per-run data goes in in-tab memory or the existing
  local-only IndexedDB history DB.
- **Fail closed, everywhere.** Every parse, boundary, and uncertain state resolves to a coded
  refusal from a **closed** set — never a guess, a repair, or a silent truncation.
- **Determinism and bounds.** Closed unions, explicit caps, integer/basis-point math,
  injectable clocks (`now?: () => number`) in pure modules.
- **Purity split.** Logic lives in pure `src/lib/automation/agent/*.ts` modules (no DOM, no
  React, no I/O); React components are thin renderers over frozen view-models.

## Round-shared contract: the parity decisions module (Lane A owns it)

Lane A creates `src/lib/automation/agent/agentCommandParityDecisions.ts`: a single exported
frozen record mapping **every** id in `editorCommandCatalogPin.ts` to
`{ tier: 'agent-run' | 'reviewed-local' | 'manual-only', rationale: string }` (one line each),
plus `scripts/check-agent-parity.ts` enforcing it. **No other lane edits this file.** If your
lane makes a command agent-reachable (Lane E does), your final report lists the exact entries
to flip (`id → tier + rationale`); the orchestrator applies them at merge and the gate proves
them consistent.

## Execution model (orchestrator runs this; lanes just need to know their track)

Six parallel tracks in worktrees under `C:\Users\jnunez\.gimpshop-worktrees\imp18-<lane>`
(junction-shared read-only `node_modules`, IMP17 pattern), branched from the round-open commit:

| Track | Lane(s) | Size | Notes |
|-------|---------|------|-------|
| T1 | A — parity gate | S | owns the decisions module + gate |
| T2 | B — cassette corpus | M | scripts + literal consolidation; `src` edits are import-swaps only |
| T3 | F — agent policy, **then** C — plan mode (serial, same branch) | M+L | both touch the execution-policy seam and `AgentRunWorkspace.tsx`; C branches from F's tip |
| T4 | D — checkpoint rewind | M | rollback + history persistence |
| T5 | E — structured params | M | editor-command surface + selection agent ops |
| T6 | G — MCP companion | L | scripts-side; browser stays sole executor |

Predicted conflicts (orchestrator hand-merges; keep your additions self-contained):
`package.json` scripts block + `.github/workflows/ci.yml` step list (A and B both add entries);
`AgentRunWorkspace.tsx` (C and D — function-level ownership: C owns the plan card region, D
owns the checkpoint list region; neither reformats shared code); regenerated
`docs/generated/*` / `automation-agent-kit/*` (E and G — orchestrator regenerates once per
merge instead of resolving textual conflicts); `docs/AUTOMATION.md` (nearly every lane
documents there — add ONE new self-contained subsection at the end of the section your feature
extends, never rewrite neighbouring prose, so merges stay append-shaped).

Merge train into `imp18-integration` (full gate sweep between merges is DEFERRED to the owner;
orchestrator runs only `npm run typecheck`, `npm run docs:check`, `npm run automation:check`,
`npm run ui:contract:check` after each merge): **A → B → E → D → T3(F+C) → G**, then
CHANGELOG/PLAN closeout, then owner verification.

## Final report format (your last message)

(1) status per work item (shipped / deviated / dropped + why); (2) DEVIATIONS summary (also
recorded as dated blockquotes in your spec file); (3) parity-decision deltas (Lane E
especially); (4) proposed CHANGELOG `[Unreleased]` entry text; (5) files touched; (6)
typecheck result.
