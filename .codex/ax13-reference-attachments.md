# AX13 — Reference attachments: brief by example

**Written 2026-08-27 by the planning session (Claude), for implementation by Codex.**

An operator who wants a teal-and-orange grade currently has one instrument: a 2,000-character text
box. They type three hundred words describing a look they could have shown in one image, and the
provider guesses. Everywhere else in this app that problem is already solved — the AI Treatment lane
lets a person hand the planner an **Original** and a **Desired Result** and say "transfer this"
(`docs/AUTOMATION.md:199`, `:203`). Agent Run, the surface the AX program exists to make good at
receiving delegated work, has no attachment of any kind. The brief is a string.

This lane gives the Agent Run brief attachments: a strip on the composer where a style reference, a
before/after pair, or a worked example from a prior run can be attached, captioned, and — this is the
hard part — **disclosed honestly**. An attached image is user pixels of a document the operator is
*not editing*, possibly a file they never opened in the editor. That is a different class of
disclosure from anything the run has ever made, and ADR 0033 says so in its own threat paragraph
(`docs/adr/0033-multi-image-verify-turns.md:66-70`): "What changes is fidelity and framing of a
disclosure the operator explicitly opened … **not the class of data disclosed**."

So the lane splits. **Part A** ships the whole attachment experience with the pixels staying on the
device: a reference is *described* locally into bounded numbers the operator can read, and inserted
into their own goal text by their own click — the starter-chip gesture, not a rewrite. **Part B**
would put the pixels themselves on the wire, and it is fully designed here and **deliberately not
built**, because the north star's ADR table (§4) allocates no number to AX13 and this lane will not
mint one unilaterally.

## Binding lane rules (these override anything below them)

1. **READ FIRST**: `AGENTS.md`, then `docs/agents/spec-authoring.md`, then
   `.codex/north-star-agent-experience.md` (§2, §3, §4, §5, §7 are binding), then
   `docs/adr/0033-multi-image-verify-turns.md`, `docs/adr/0023-*`, `docs/adr/0031-*`,
   `docs/adr/0042-brand-kit-and-reference-board-assets.md`, and `docs/adr/0046-*`. Where this spec
   and `AGENTS.md` disagree, `AGENTS.md` wins and you stop and say so in your report.
2. **Rebase relationship — non-negotiable.** **AX0** (`.codex/imp61d-workspace-decomposition-scanner-first.md`)
   and **AX2** (`.codex/ax2-region-seam.md`) merge before this lane starts; **AX3**
   (`.codex/ax3-bundle-runway.md`) and **AX5** (`ax5-brief-object-and-queue.md`) merge before it too.
   **Rebase onto post-AX2/AX3/AX5 `main`.** Design against the run-state context AX2 provides
   (`runWorkspace/agentRunCoreContext.ts`, `useAgentRunCore()` — `ax2-region-seam.md:368-374`); do
   **not** re-derive prop drilling through `AgentRunIntakeRegion`'s 56-prop interface.
3. **Do NOT edit `PLAN.md`.** The orchestrator writes every entry. Hand back the paragraph you would
   have written, in the `## Agent-experience AX13 — <title> (<date>) <emoji>` heading form.
4. **Do not touch any file outside §4 File ownership.** In particular: not `vite.config.ts`, not
   `scripts/chunk-policy.ts`, not `scripts/check-bundle-budget.ts`, not `scripts/sw-build.ts` (AX3
   owns all four), and not `src/lib/automation/agent/agentRunProtocol.ts` (Part B only, and Part B is
   not built).
5. **Spec-then-falsify.** Every `file:line` below was read against the working tree at `main` @
   `102fb644` on 2026-08-27 and **is still a hypothesis**. When one dies on contact, record it here as
   a dated blockquote — `> **DEVIATION (implementation, 2026-08-27): …**` — with the true `file:line`
   and what you built instead. Do not silently substitute your own design.
6. **Never weaken a fail-closed test to make it pass.** `agentPreviewConsent.test.ts:47-71` pins the
   exact consent sentence; you extend that pin, you never relax it.
7. **Never delete an `eslint-disable` comment.**
8. **No new provider tool declaration.** `MAX_AGENT_PROVIDER_TOOL_DECLARATIONS_V1 = 20`
   (`agentProviderTurn.ts:502`), 18 in use. If you conclude this lane needs one, **STOP** and escalate.

---

## 1. Evidence

### 1A — The existing image channel, and why it has no seat for a reference

- **Roles are a closed five-value enum.** `agentRunProtocol.ts:136`:
  ```ts
  export const AGENT_PREVIEW_PART_ROLES_V1 = ['current', 'before', 'after', 'diff', 'crop'] as const;
  ```
  There is no `reference` role. `MAX_AGENT_PREVIEW_PARTS_V1 = 4` (`:138`), roles are unique
  (`parseAgentPreviewManifestV1`, `:534-561`), and the manifest must carry `cropRect` **exactly when**
  a `crop` part is present (`:560`).
- **The extras parser is narrower still.** `parsePreviewParts` (`agentRunProtocol.ts:968-984`) admits
  only `enumValue(r.role, ['before', 'diff', 'crop'] as const)` at `:974`, and at `:982-983` enforces a
  **bijection**: the set of extra parts must equal the manifest's extra roles exactly. So the wire
  today permits at most **3** extras beside the primary preview, drawn from a three-value set.
- **The wire budget is shared and hard.** `src/lib/automation/core/agentTurnWireBudget.ts:7,14`:
  `AGENT_TURN_MAX_REQUEST_WIRE_BYTES_V1 = 2_621_440` (2.5 MiB) and
  `AGENT_TURN_MAX_PREVIEW_DATA_URL_BYTES_V1 = 2_097_152` (2 MiB) for **all** image data-URL bytes in
  one request. `selectAgentPreviewPartsForWireBudgetV1` (`:33-49`) walks candidates in fidelity order
  and **omits** — never truncates, never renames — anything that does not fit, returning
  `reason: 'aggregate-wire-budget'`.
- **Per-image ceilings.** ≤1024 px on either edge (`MAX_AGENT_PREVIEW_EDGE_V1 = 1024`,
  `agentRunProtocol.ts:134`; ADR 0033 raised it from 768) and ≤1 MiB decoded PNG
  (`agentObservation.ts:10`, `MAX_PREVIEW_BYTES = 1024 * 1024`; re-checked on the wire at
  `agentRunProtocol.ts:579`, `byteLength = int(r.byteLength, 1, 1_048_576)`).
- **Four parts is the provider-side cap too.** `providerPreview` (`agentProviderTurn.ts:667-688`)
  loops `while … contexts.length < 4` (`:681`) and emits `inlineLabel: 'IMAGE n — <role>'`; a part
  whose stated dimensions disagree with its image is **skipped rather than mislabeled** (`:684`).
- **The instruction sentence enumerates the roles by name.** `agentProviderTurn.ts:139`:
  > 'A request may attach labeled image parts. observation.previewManifest states exactly which
  > parts ride, in order, each with a role — current, before, after, diff … or crop …'
- **ADR 0033 confines multi-part to verify turns.** `docs/adr/0033-multi-image-verify-turns.md:34-36`:
  "A verify turn may carry up to 3 labeled image parts … **Non-verify observation turns keep their
  single `current` part.**" The intake turn — the one a brief attachment would ride — is precisely a
  non-verify observation turn.
- **Assembly is verify-shaped end to end.** `runWorkspace/verifyPreviewParts.ts:105-152`
  (`assembleAgentVerifyPreviewPartsV1`) accepts only `{ after, before?, diff?, crop? }` (`:56-66`) and
  returns null when none of the three extras is present (`:111`). Its header (`:12-15`) records the
  pinned budget decision: "a multi-part observation is ONE consented visual observation".

> **CONSEQUENCE, stated plainly:** the north star's own lane-map line for AX13 — "riding the existing
> labeled multi-part preview channel" (`north-star-agent-experience.md:205`) — **is falsified**. The
> channel has no seat for a reference image, and creating one is a protocol edit plus an ADR 0033
> amendment. §2 escalates; §3 Part A builds the lane without it.

### 1B — The consent surface a change here must satisfy

- **The enumerating sentence lives in a `.ts` file** — `runWorkspace/agentPreviewConsent.ts:38-56`,
  `agentPreviewConsentPartsSentenceV1`, whose header (`:26-30`) states the rule this lane inherits:
  "**the consent copy must name what rides**". It renders at
  `runWorkspace/AgentRunStreamRegion.tsx:265-277`, inside `data-testid="agent-run-consent-parts"`.
- **It is pinned verbatim.** `runWorkspace/agentPreviewConsent.test.ts:47-71` asserts four exact
  strings, including
  `'This review sends the current image, the pre-edit image, a change heatmap, and a close-up crop of the 300 × 200 px rectangle at (10, 20) to the provider.'`
- **Three provider-recipient paragraphs and three checkbox labels** sit at
  `AgentRunStreamRegion.tsx:235-241` (local planner), `:243-251` (hosted), `:252-263` (BYO-key),
  `:305-315` / `:315-326` / `:326-337` (labels), and the detail block `:339-364`. Two of them
  currently end "Do not send sensitive imagery." (`:250`, `:262`).
- **`providerRecipientCopy.test.ts` is a source-text scanner and WILL bind your change.** It walks
  **every non-test `.tsx` under `src/`** (`:47-61`) and asserts (a) five inline-company-name regexes
  never reappear (`:67-79`) and (b) production source contains `agentRunProviderRecipientLabelV1(`
  and `providerRecipientLabel` (`:81-85`). **Any new consent sentence you write must route its
  recipient through `agentRunProviderRecipientLabelV1` and must never spell "Google Gemini" inline.**
  Note the scanner walks `.tsx` only — logic you put in a `.ts` module is unguarded by it, which is
  §3.4 of the north star and the reason AX0 runs first.

### 1C — "Match a Before & After" already ships. Here is exactly what, and what does not.

The skeptic is right, and the delta is narrower than the lane goal implies. **In the AI Treatment
lane** (`docs/AUTOMATION.md:199-207`, `src/ui/automation/AiTreatmentWorkspace.tsx`, 4,992 lines):

| already shipping there | site |
| --- | --- |
| A **Match a Before & After** route with two distinct teaching roles, Original and Desired Result | `docs/AUTOMATION.md:199`, `:203` |
| Each role may be an **uploaded PNG/JPEG/WebP** *or* a **previewable project thumbnail** | `docs/AUTOMATION.md:203`; `AiTreatmentWorkspace.tsx:722` (`originalExampleInputRef`), `:1780-1797` (`selectTeachingProjectRef`), `:546-547`, `:799-813` |
| Teaching images are auto-removed from rollout targets, canary, approval, and the Jobs request | `docs/AUTOMATION.md:203`; `AiTreatmentWorkspace.tsx:807-818` |
| **Generic provider-bound labels** — "Original example", "Desired result example", "Planning target" — so no filename or title crosses | `docs/AUTOMATION.md:207` |
| A ~1 MB aggregate request budget over up to six images, 1024 px cap (default 768), with WebP/JPEG quality fallbacks | `docs/AUTOMATION.md:209` |
| **Header-only pre-decode validation**: magic + encoded dimensions from a bounded prefix; >16,384 px edge or >64 MP refused locally | `docs/AUTOMATION.md:205`; `src/lib/image/encodedDimensions.ts:6-23`, `:228` (`probeAiExampleEncodedDimensions`) |

**What is genuinely new in AX13, and nothing more:** (1) the Agent Run **interactive composer** has
no attachment of any kind — no strip, no descriptor, no caption; `agentWorkspaceGoalDraft.ts` (at
`src/lib/`, 96 lines — **not** the path the north star's `:22` row implies) carries exactly
`{ goalText: string; seq: number }` (`:37-42`). (2) AI Treatment's route is whole-image colour/tone
transfer across a **batch**, "never a subject or composition" (`docs/AUTOMATION.md:199`), planned once
into a closed recipe; Agent Run is a supervised interactive loop over one open document. (3) AI
Treatment sends pixels; AX13 Part A deliberately does not.

> A lane that re-implements a Before/After uploader inside Agent Run has wasted itself. The reusable
> parts are `probeAiExampleEncodedDimensions` and the generic-label discipline — take those; leave
> `AiTreatmentWorkspace.tsx` alone (§5).

### 1D — There is already a shipped "describe a reference locally" vocabulary

This is the finding that makes Part A possible without an ADR.

- `src/lib/automation/studio/references/referenceFacts.ts` (231 lines) declares `ReferenceFactsV1`
  (`:74-92`): digest, role, width/height, `aspectBp`, a ≤8-entry palette of `{ rank, hex, coverageBp }`
  (`:30-33`, `:39-45`), `luminance {meanBp,p05Bp,p50Bp,p95Bp}` (`:47-52`), a `contrastClass`
  (`low|medium|high`), a signed `warmthBp`, saturation percentiles, and an optional permille saliency
  box. Every field is a bounded integer, a closed enum, or a `#rrggbb`.
- `computeReferenceFacts.ts:212` — `computeReferenceFactsV1(sample)`: deterministic median-cut over
  ≤16,384 samples (`:39-52`), "no `Math.random`, no time, no locale" (`:12-21`), and **refusal, never
  repair** (`:22-25`). The producer hands its own result to `parseReferenceFactsV1` before returning.
- **These numbers already go to a provider as text.** `referenceFacts.ts:215-231`,
  `describeReferenceFactsV1`, renders one line per reference; `council/designCouncilPrompt.ts:176`
  puts those lines in a provider prompt's `references` section. `REFERENCE_FACTS_LEGEND_V1`
  (`referenceFacts.ts:102-104`) is documented as "The legend that must accompany any model-facing
  rendering of these numbers." Precedent, under ADR 0042, shipped.
- **The bundle hazard is real and specific.** Neither `references/referenceFacts.ts` nor
  `computeReferenceFacts.ts` appears in `vite.config.ts`'s exact-path pin table (`:253-282`), so they
  fall to Rollup's default placement. Today they land with the studio graph. An import from the Agent
  Run graph makes them **shared between two lazy families**, and Rollup's usual answer to a
  two-family shared module is a chunk under `dist/assets/` — which is **install-precached**, where
  headroom is **0.34 kB** (1117.30 / 1118). Measure before you import (§3, §8.2).

### 1E — Library and tab sources: what they can actually supply

- `src/lib/library/types.ts:24-85` — `LibraryDocumentRef` carries `id`, `title`, `width`, `height`,
  `layerCount`, and `thumbnail: string | null` (`:35`), "capped at ~48 KB
  (`MAX_LIBRARY_THUMBNAIL_BYTES`)" — `libraryDb.ts:66`, `48 * 1024`. Its edge comes from
  `thumbnailSizing.ts:9`, `LIBRARY_THUMBNAIL_CANDIDATE_EDGES = [192, 160, 128, 96, 64, 48, 32]`:
  **at most 192 px on the long edge**, an eighth of the 1024 px the preview channel allows, and a weak
  style reference. Say so in the UI.
- `LibraryDocumentRef.versions` (`types.ts:77`); `:69-76` states the two facts that matter — there is
  **deliberately NO per-version thumbnail**, and versions are "**LOCAL-ONLY: history-class data never
  leaves the device**"; pixels live as a full tile copy in `gimpshop-library-tiles` (`:120-126`).
  **A Library *version* is therefore not an attachable reference in this lane.**
- Open document tabs: `src/state/documentTabsStore.ts:11-28` holds `tabs` and `savedDocumentByTabId`,
  and **no thumbnails**. Pixels for a *non-active* tab mean compositing a document the WebGL renderer
  is not bound to. **Hypothesis, unverified:** no cheap non-active-document composite path exists.
  Verify before promising the source; if it holds, restrict the tab source to the **active** document
  and route every other open document through its Library thumbnail.

### 1F — "Remember kept result" exists; here is precisely what consumes it

The checkbox is `AgentPlanningExampleOptIn`, declared at
`runWorkspace/AgentRunDecisionPresentation.tsx:84-112`, mounted at
`runWorkspace/AgentRunDecisionRegion.tsx:377-382`; its copy (`:104-109`) says it "Stores only closed
local capability/action classifications and fixed result counts for future local planning; never your
goal, provider text, document IDs, pixels, previews, or receipts." State at
`AgentRunWorkspace.tsx:738`, passed at `:7982`. **The only consumer** is `keepReviewedResult`
(`:6286-6336`): false → `CHECKPOINT_STATUS_COPY['result-kept-memory-off']` and return (`:6286-6294`);
true → `recordInteractiveRunOutcome({…})` (`:6296-6318`) with `parameters: []` and the comment "Only
fixed, closed classifications enter memory." **It feeds the local-planner outcome-memory database. It
is not a worked-example store, and it records no parameters.**

### 1G — Run history has no parameter deltas

The lane brief asks for "a prior run's **parameter deltas** from run history". They do not exist.
An entry (`agentRunHistoryStore.ts:117-148`) is `{ schemaVersion, id, endedAt, terminalStatus,
receipt, goalText, telemetry, rewind?, outcome? }`. The **receipt**'s journal is
`Pick<AgentJournalEntryV1, 'turn'|'kind'|'tool'|'outcome'|'sideEffect'|'revisionBefore'|'revisionAfter'
|'summaryCode'|'errorCode'>` (`agentRunReceipt.ts:44-57`) — no `actionId`, **no parameters**. The
**rewind ledger** holds "an action id, a closed-vocabulary tool name, two revision integers, and a
minted command id" (`:21-29`) — no parameters. The **outcome record**
(`agentOutcomeRecord.ts:86-90`, assertions `:75-84`) holds, per assertion, a closed metric,
comparator, expected range, before/after bp observations, a signed `deltaBp`, `ok`, `unverifiable`.
`goalText` is "**LOCAL-ONLY, user-authored**" and "**never uploaded**" (`:9-19`). Caps: 50 entries
(`:92`), 64 KiB canonical bytes per entry (`:94`), 2,000 goal chars (`:95`).

> **The only "delta" run history holds is the outcome record's signed `deltaBp` per closed metric.**
> That is what a worked-example brief can quote. §3 designs to it and §5 refuses the invented shape.

---

## 2. Authority

**Part A needs no ADR. Part B needs one this program has not allocated, and this lane must not mint
it.**

**Part A — in charter. The argument, and its weakest joint.**

Part A adds no capability, mints no tool, sends no new field, and moves no byte to any recipient that
was not already going there. Concretely: attached pixels are decoded locally, described by a
deterministic local function into bounded closed values, and rendered as text **into the operator's
own goal textarea, by the operator's own click**. What leaves the device is goal text the operator
read and can edit — the same channel `safeGoalText(r.goal, 1, 2000)` (`agentRunProtocol.ts:1013`)
already carries.

Three precedents hold it up: (1) **starter chips already insert catalog text into the goal**
(`GoalComposer.tsx` header `:44-47`) — the one thing they get wrong, *overwriting* the textarea
(north star §2 row 9; `GoalComposer.tsx:642-647` against the header contract at `:52-53`), is the
thing Part A must not copy; (2) **reference facts already reach a provider as text** under ADR 0042
(`designCouncilPrompt.ts:176`); (3) **refusing without truncation at a request limit is the app's
shipped idiom** — "if the full fragment would exceed the request limit, the app refuses it without
truncation" (`docs/AUTOMATION.md:213`).

*The weakest joint, stated so a reviewer can attack it:* facts derived from a private image are
**information about that image**, even though they cannot reconstruct it — 8 palette entries and a
handful of percentiles from ≥16k samples. Part A's answer is that the operator sees the exact
sentence before it enters their goal, and can delete it. **If the orchestrator judges that
insufficient, Part A stops at the strip and the local preview and ships no insertion.** Say which you
built.

**Part B — STOP AND ESCALATE. Do not build it in this lane.**

Putting attachment pixels on the wire requires all of: a `reference` value in
`AGENT_PREVIEW_PART_ROLES_V1` (`agentRunProtocol.ts:136`); admitting it in `parsePreviewParts`
(`:974`) and in the bijection at `:982`; widening `AgentPreviewWireCandidateV1['role']`
(`agentTurnWireBudget.ts:20`); a non-verify assembler beside `assembleAgentVerifyPreviewPartsV1`;
a new label branch and instruction sentence (`agentProviderTurn.ts:139`, `:667-688`); and an
amendment to ADR 0033's decision 1 ("Non-verify observation turns keep their single `current` part")
and to its threat paragraph (`:66-70`), which explicitly claims *no new class of data*.

**The north star §4 ADR table allocates 0058–0065 and gives AX13 none of them.** 0047–0053 are
reserved for Frontier M2–M7 and must never be taken. This lane therefore:

- **does not mint any ADR**;
- **proposes `0066` provisionally**, and states in the report that Part B is blocked pending an
  orchestrator assignment, exactly as `imp61f-proposal-identity-and-grammar.md:242-246` handles a
  contested number;
- writes the **decision list the ADR would have to settle**, numbered, so the orchestrator can hand it
  to a later lane unchanged:
  1. That an operator-attached image is a **new disclosure class** — pixels of a document not under
     edit — and that ADR 0033's "not the class of data disclosed" sentence is amended by name.
  2. That a `reference` part may ride **only the first observation of a segment**, never a verify turn,
     and **at most one** per request, so it can never displace `before`/`diff`/`crop`.
  3. That the aggregate ceiling is unchanged (`AGENT_TURN_MAX_PREVIEW_DATA_URL_BYTES_V1`), that a
     reference is the **lowest** fidelity priority in `selectAgentPreviewPartsForWireBudgetV1`, and
     that exceeding the ceiling **omits the reference with a stated reason**, never the document.
  4. Whether a **caption** — operator-authored text about a third image — may cross the wire, against
     `docs/AUTOMATION.md:1468` ("no user-authored text travels provider-ward" — verified; it is
     scoped there to saved-selection names, while the goal itself plainly does cross, so the rule
     needs restating rather than citing).
  5. That the reference is **never** an outcome target: nothing may assert "match the reference"
     against `agentOutcomeAssertion.ts:94-100`, whose histogram/chroma exclusions at `:90-93` are
     deliberate.
  6. That consent for a reference is **separate and per-attachment**, not folded into the existing
     preview checkbox.

---

## 3. The decision

### 3.1 Shape (all *suggested* unless marked binding; deviate with a recorded blockquote)

**Binding:** every new module lands under the `agent-brief-lazy` chunk family AX3 reserved
(`ax3-bundle-runway.md:328`, which names AX13 by name). **Binding:** nothing this lane adds may be
reachable from the boot graph or from `src/lib/agentWorkspaceGoalDraft.ts`, whose header (`:20-25`)
forbids importing `src/lib/automation/agent/**` or `src/ui/automation/**`.

*Suggested modules:*

- `agentBriefAttachment.ts` — the descriptor codec. **Consume AX5's attachment descriptor type; do not
  invent a parallel shape.** If post-rebase AX5 has no attachment field, define the minimum shape
  here, mark it `@see ax5`, and **report it as the contract AX5 must adopt** — never a second store.
  *Suggested:* `{ id, source: 'active-document'|'library-thumbnail'|'file-drop'|'run-history',
  role: 'style-reference'|'before-example'|'after-example'|'worked-example', caption, width, height,
  byteLength, sha256, facts | null }`.
- `agentBriefAttachmentFacts.ts` — local description. **Decide by measurement**: import ADR 0042's
  `computeReferenceFactsV1`/`describeReferenceFactsV1`, or write a narrower agent-owned computation.
  Import only if `npx vite-node scripts/check-bundle-budget.ts` shows **no** growth in the
  install-precached total (0.34 kB headroom); otherwise write the narrow one and say so. Either way
  the rendered text carries a unit legend, per `REFERENCE_FACTS_LEGEND_V1`'s stated requirement.
- `AgentBriefAttachmentStrip.tsx` — the strip. Sources per §1E: the **active** document, Library
  thumbnails (labelled with their real ≤192 px edge), and file drop. Every dropped file goes through
  `probeAiExampleEncodedDimensions` (`src/lib/image/encodedDimensions.ts:228`) **before any decoder
  sees it**. Bounded per-attachment caption input; per-attachment remove.
- `agentBriefAttachmentBudget.ts` — the byte ledger (§3.3).
- `agentBriefAttachmentDisclosure.ts` — the **disclosure sentence builder** (§3.4).

All under `src/ui/automation/agentBrief/`. Mount the strip in `AgentRunIntakeRegion.tsx`, reading run
state through `useAgentRunCore()`.

### 3.2 The insertion gesture (this is the lane's product)

Attach → the strip shows a local thumbnail and the computed facts, verbatim, in the operator's own
view → a button **"Add this description to my goal"** appends the sentence at the end of the existing
goal text through the workspace's ordinary `onChange` path.

Binding constraints on that button:
1. It **appends**; it never replaces or truncates (`GoalComposer.tsx:52-53`).
2. If the result would exceed 2,000 chars (`AGENT_WORKSPACE_GOAL_DRAFT_CHAR_CAP`,
   `agentWorkspaceGoalDraft.ts:35`; `safeGoalText(…, 1, 2000)`, `agentRunProtocol.ts:1013`) it
   **refuses with honest copy and inserts nothing**. No truncation.
3. Inserted text is **deduplicated** against what is already in the box (the `docs/AUTOMATION.md:213`
   idiom).
4. It carries **no filename, no document title, no path, no Library id** — the AI Treatment
   generic-label discipline (`docs/AUTOMATION.md:207`). The operator's caption is theirs and travels
   as their own words because they put it there.
5. Insertion is an **ordinary goal edit**: it invalidates a prepared preview and revokes consent
   exactly as typing does. Verify that the workspace's goal handler does this and do not bypass it.

### 3.3 Budget — enforced, displayed, fail-closed

Because Part A sends no pixels, the **wire** ceilings do not bind it. Two local ceilings do, and both
must be enforced and shown:

1. **Per-attachment, pre-decode:** the `encodedDimensions` probe's own limits — PNG/JPEG/WebP only
   (`:6-10`), ≤16,384 px per edge (`:14`), ≤64 MP (`:15`), header scan bounded to 512 KiB / 1,024
   segments (`:22-23`). A refusal names which limit and offers no retry-with-truncation.
2. **Per-brief aggregate:** a cap the lane declares and displays as a running ledger — *suggested* 4
   attachments and 8 MiB of decoded source, chosen so the strip cannot become an unbounded in-memory
   image store in a tab that also holds a document. When the next attachment would exceed it, the
   strip **refuses the attachment** and says which limit was hit and by how much. It never silently
   drops an earlier one.

**Part B's numbers, recorded here so the later lane does not re-derive them:** ≤1024 px edge, ≤1 MiB
PNG per part, ≤2,097,152 bytes of data-URL across the whole request, ≤4 parts total and ≤3 extras,
roles unique, and a reference is last in fidelity priority so
`selectAgentPreviewPartsForWireBudgetV1` omits it before it omits the document.

### 3.4 Disclosure — the lane's hardest constraint and its acceptance criterion

The consent surface must **enumerate what leaves the device, per attachment**. In Part A the honest
enumeration is a *negative* one, and it must be exact rather than reassuring:

*Suggested copy, wording is the implementer's subject to the constraints below:*
> Attachments stay on this device. N attached images were described locally; nothing of their pixels
> is sent. The description you added to your goal travels as part of your goal text, like anything
> else you type.

Binding constraints:
1. It must state a **count**, and the count must be the live number of attachments.
2. It must distinguish **pixels (not sent)** from **the description you inserted (sent, as goal
   text)**. A sentence that says only "attachments stay on this device" while a derived description
   rides the goal is a consent surface that misleads — the exact failure
   `providerRecipientCopy.test.ts:16-21` exists to prevent.
3. Any recipient name goes through `agentRunProviderRecipientLabelV1(` (`:81-85`). **Never** spell a
   company inline in a consent or transfer sentence.
4. Extend `agentPreviewConsentPartsSentenceV1`'s pinned strings by **adding** cases; do not alter the
   four existing expectations at `agentPreviewConsent.test.ts:47-71`. *Suggested:* keep that function
   about image parts and add a **sibling** builder in
   `agentBriefAttachmentDisclosure.ts`, so the ADR 0033 sentence stays exactly what ADR 0033 pinned.
5. Render it inside the intake region beside the strip **and** in the review consent block, so it is
   visible at the moment of consent, not only at the moment of attaching.

### 3.5 Worked-example briefs

From Run History (`agentRunHistoryStore.ts`), a finished entry with an `outcome` record may be
attached as a `worked-example`. Its rendered structured text is built **only** from
`AgentOutcomeRecordV1` (`agentOutcomeRecord.ts:86-90`): per assertion, the closed metric, comparator,
expected range, before/after bp, signed `deltaBp`, and `ok`. Add the terminal status and the journal's
closed-vocabulary tool names from the receipt if useful.

**Never** include `goalText` from a history entry: it is pinned LOCAL-ONLY at
`agentRunHistoryStore.ts:9-19`, and inserting it into a new goal would put a *different* run's
user-authored text on the wire without the operator having typed it. If the operator wants it, Run
History's existing "Use as New Goal" already does that under their own click.

### 3.6 What is deliberately NOT done

- No pixels on the wire (Part B, ADR-blocked).
- No `reference` role, no protocol edit, no `agentRunProtocol.ts` change.
- No new provider tool declaration.
- No change to `rememberKeptResult` or the outcome-memory database (§1F): it is a local-planner
  memory, not an example store, and re-purposing it is a different lane.
- No Library **version** as an attachment source (§1E: no per-version thumbnail; history-class data is
  pinned local-only).
- No "match the reference" outcome assertion (§2 Part B decision 5).

---

## 4. Scope — file ownership

An implementer lane may create or edit **only** these:

- `src/ui/automation/agentBrief/agentBriefAttachment.ts` *(new)*
- `src/ui/automation/agentBrief/agentBriefAttachment.test.ts` *(new)*
- `src/ui/automation/agentBrief/agentBriefAttachmentFacts.ts` *(new)*
- `src/ui/automation/agentBrief/agentBriefAttachmentFacts.test.ts` *(new)*
- `src/ui/automation/agentBrief/agentBriefAttachmentBudget.ts` *(new)*
- `src/ui/automation/agentBrief/agentBriefAttachmentBudget.test.ts` *(new)*
- `src/ui/automation/agentBrief/agentBriefAttachmentDisclosure.ts` *(new)*
- `src/ui/automation/agentBrief/agentBriefAttachmentDisclosure.test.ts` *(new)*
- `src/ui/automation/agentBrief/AgentBriefAttachmentStrip.tsx` *(new)*
- `src/ui/automation/agentBrief/AgentBriefAttachmentStrip.test.tsx` *(new)*
- `src/ui/automation/runWorkspace/AgentRunIntakeRegion.tsx` *(mount + wiring only)*
- `src/ui/automation/runWorkspace/AgentRunStreamRegion.tsx` *(the disclosure line in the consent block only)*
- `src/ui/automation/runWorkspace/agentPreviewConsent.test.ts` *(added cases only; the four pinned strings are untouched)*
- `docs/AUTOMATION.md` *(one subsection under the Agent Run material)*
- `docs/USER_GUIDE.md` *(the operator-facing paragraph)*
- `CHANGELOG.md` *(`[Unreleased]`)*
- `.codex/ax13-reference-attachments.md` *(this file — dated `> **DEVIATION …**` blockquotes only)*

Everything else is out of bounds. Named explicitly because they will be tempting:
`PLAN.md`, `AGENTS.md`, `vite.config.ts`, `scripts/chunk-policy.ts`, `scripts/check-bundle-budget.ts`,
`scripts/sw-build.ts`, `src/lib/automation/agent/agentRunProtocol.ts`,
`src/lib/automation/agent/agentProviderTurn.ts`, `src/lib/automation/core/agentTurnWireBudget.ts`,
`src/ui/automation/runWorkspace/verifyPreviewParts.ts`,
`src/ui/automation/runWorkspace/agentPreviewConsent.ts`,
`src/ui/automation/runWorkspace/providerRecipientCopy.test.ts`,
`src/ui/automation/AgentRunWorkspace.tsx`, `src/ui/automation/AgentRunWorkspace.regions.test.ts`,
`src/ui/automation/AiTreatmentWorkspace.tsx`, `src/lib/automation/studio/**`,
`src/lib/library/**`, `src/lib/image/encodedDimensions.ts`, `docs/adr/**`.
If you believe one must change, **stop and say so in the report**.

**The `agent-brief-lazy` routing dependency.** AX3 reserves the chunk *name* and its emitted root
(`ax3-bundle-runway.md:328`, `:388`), but the source→chunk assignment in `vite.config.ts`'s
`manualChunks` uses an **exact-path pin table** (`vite.config.ts:253-282`, consumed at `:451-467`).
Post-rebase, check whether AX3 landed a path rule that captures `src/ui/automation/agentBrief/**`.
If it did not, **do not edit `vite.config.ts`** — report it as a blocking dependency on AX3 and state
where your bytes actually landed, measured.

## 5. Out of scope — with reasons

1. **Any wire change (Part B).** §2: no ADR number is allocated to AX13 and this lane will not mint
   one. Design recorded; code not written.
2. **`AiTreatmentWorkspace.tsx` and the Match-a-Before-&-After route.** It ships (§1C); 4,992 lines of
   batch-planning surface with its own consent and canary machinery. Import `encodedDimensions.ts`;
   change nothing there.
3. **Library `versions` as a source.** `types.ts:69-76` — no per-version thumbnail, and history-class
   data pinned "never leaves the device". Two positions to cross for one source.
4. **Non-active document tabs.** §1E hypothesis. Verify; if it holds, Library thumbnails cover the
   case at 192 px and the lane says so honestly.
5. **`rememberKeptResult` / the outcome-memory database.** §1F — closed classifications and
   `parameters: []`, feeding the local planner. Repurposing it changes what a shipped checkbox means.
6. **Any outcome assertion over a reference.** `agentOutcomeAssertion.ts:90-93` excludes histogram and
   chroma deliberately; widening needs an ADR amendment, not a lane.
7. **Rewriting the operator's goal.** `GoalComposer.tsx:52-53`, ADR 0064, AX10's. AX13 appends on an
   explicit click and refuses at the cap.
8. **Starter-chip overwrite behaviour** (`GoalComposer.tsx:642-647`). A real defect, out of bounds
   here; put it in the report.
9. **Attachment persistence across sessions.** AX5 owns brief durability; a second persistence path is
   the parallel shape lane rule 2 forbids.
10. **Correcting the north star's `agentWorkspaceGoalDraft.ts` path and its "riding the existing
    channel" line.** Both wrong (§1A, §1C); the orchestrator owns those documents.

## 6. Acceptance criteria

1. No file outside §4 is modified. *Check:* `git diff --name-only main...HEAD` matches §4 exactly.
2. No new provider tool declaration. *Check:* `git diff main...HEAD -- src/lib/automation/agent/` is
   empty; `npx vitest run src/lib/automation/agent/agentProviderTurn.test.ts` passes unchanged.
3. Every dropped file passes `probeAiExampleEncodedDimensions` before any decode. *Check:* the grep
   returns a hit in the drop path, and a unit test feeds a 20,000 px-wide header and asserts refusal
   **without decode**.
4. The aggregate ledger fails closed. *Check:* an `agentBriefAttachmentBudget.test.ts` case attaches
   past the declared cap and asserts the new attachment is **refused** with a reason naming the limit,
   and that no previously accepted attachment was dropped.
5. Goal insertion appends, dedupes, and refuses at the cap without truncating. *Check:* three
   assertions in `AgentBriefAttachmentStrip.test.tsx` — append preserves prior text byte-for-byte; a
   repeat insert is a no-op; an insert that would exceed 2,000 chars leaves the goal unchanged and
   surfaces the refusal.
6. The disclosure states a live count and distinguishes pixels from the inserted description.
   *Check:* `agentBriefAttachmentDisclosure.test.ts` asserts the exact string for 0, 1, and 3
   attachments, plus a clause-level assertion for both the "stay on this device" clause and the clause
   naming the inserted description as goal text.
7. No company name inline in any consent/transfer sentence this lane adds. *Check:*
   `npx vitest run src/ui/automation/runWorkspace/providerRecipientCopy.test.ts` green **and**
   `grep -rn "Gemini\|OpenAI" src/ui/automation/agentBrief/` empty.
8. The four pinned ADR 0033 consent strings are byte-identical. *Check:*
   `git diff main...HEAD -- .../agentPreviewConsent.test.ts` shows additions only, nothing inside
   lines 47-71.
9. No history entry's `goalText` reaches an attachment. *Check:*
   `grep -rn "goalText" src/ui/automation/agentBrief/` returns nothing.
10. Bundle: `npm run build` then `npx vite-node scripts/check-bundle-budget.ts` green, with the report
    stating **measured** gzip deltas for the Agent on-demand family and install-precache against
    280.40/300 kB and 1117.30/1118 kB. **There is no npm alias for that script.** If install-precache
    grew at all, the reference-facts import is the suspect (§1D): report the number and take the
    narrow local computation.
11. `npm run lint` 0 errors and **≤33 warnings**; `typecheck`, `build`,
    `npx vitest run --no-file-parallelism`, `docs:check`, `automation:check`,
    `automation:artifacts:check`, `agent:parity:check`, `ui:contract:check`, and
    `npm run test:e2e:agent-run` green. Baseline 871 files / ~11,158 tests / 1 skip.
    **Never run `test:e2e:agent-run:live`** — it is billed.
12. `docs/AUTOMATION.md`, `docs/USER_GUIDE.md`, and a `CHANGELOG.md` `[Unreleased]` entry describe the
    behaviour, including that attachment pixels are not sent.

## 7. Verification

Mutations. Break the source, require the named red, restore **byte-identically**, record the sha256 of
the restored file.

- **M1 — the pre-decode probe is bypassed.** In the drop path, remove the
  `probeAiExampleEncodedDimensions` call and accept the file directly.
  **Expected red:** criterion 3's oversized-header test fails, asserting refusal.
- **M2 — the aggregate ledger silently evicts.** In `agentBriefAttachmentBudget.ts`, change the
  over-cap branch from refusing the new attachment to dropping the oldest.
  **Expected red:** criterion 4's test fails on "no previously accepted attachment was dropped".
- **M3 — insertion truncates instead of refusing.** Change the cap branch to
  `next.slice(0, 2000)`. **Expected red:** criterion 5's third assertion fails — the goal changed.
- **M4 — insertion replaces instead of appends.** Change the append to an assignment.
  **Expected red:** criterion 5's first assertion fails — the prior text is gone.
- **M5 — the disclosure count is hard-coded.** Replace the live count with the literal `1`.
  **Expected red:** the 0-attachment and 3-attachment cases in criterion 6.
- **M6 — the disclosure drops the "description travels as goal text" clause.**
  **Expected red:** criterion 6's clause assertion. **If it does NOT go red, the disclosure test is
  asserting a whole string with no clause-level pin, and criterion 2 of §3.4 is proven only by
  reading. Say so in the report; do not paper over it.**
- **M7 — a company name inline.** Write `to Google Gemini` into the new disclosure sentence.
  **Expected red:** `providerRecipientCopy.test.ts:63-79`. **This only goes red if the sentence lives
  in a `.tsx` file** — the scanner walks `.tsx` only (`:53`). If your sentence is in a `.ts` module and
  M7 stays green, **that is the §3.4 blind spot; report it explicitly** rather than moving the module
  to make a scanner happy.
- **M8 — a history goal leaks.** Include `entry.goalText` in the worked-example rendering.
  **Expected red:** criterion 9's grep, and a unit assertion in `agentBriefAttachment.test.ts` that
  the rendered worked example contains none of a fixture entry's goal words. Add that assertion if it
  does not exist; a grep alone is not a test.
- **M9 — a marker collision.** Add the literal text `<GoalComposer` in a comment inside
  `AgentBriefAttachmentStrip.tsx`. **Expected red:** `AgentRunWorkspace.regions.test.ts` —
  `expectOwnedMounts` at `:82-104` does `toEqual([expectedPath])` over the *exact* owner list, so a
  second production `.tsx` containing that marker fails with "`<GoalComposer` has unexpected
  production owners". Restore. **This mutation exists to prove you understand the trap, not to change
  anything.** Note also that `:114-118` counts `<AgentRunRegion` across every production `.tsx` under
  `runWorkspace/` and requires exactly 3 — never write that string in a new module.

**What this proof does NOT establish — restate these as non-claims in the report:**

- It does not show that a locally computed description helps a provider produce a better edit.
  Nothing in this repo measures provider output quality; FA7 is the only instrument and it has few
  measurements (north star §9).
- It does not prove the palette/luminance description is non-identifying. It proves only that the
  values are bounded and closed. Whether ≥16k-sample statistics about a private image are an
  acceptable disclosure is the §2 judgement call, and it is the orchestrator's, not the lane's.
- It says nothing about Part B. No wire path was built, no manifest role exists, and no ADR was
  written.
- Green unit and `agent-run` Playwright suites do not mean the `shipped` / `live` / `agentic` configs
  are green; they are separate configs and were not run.
- A green bundle gate proves the family totals, not that Rollup placed your modules where you
  intended. Read the actual emitted paths and quote them.

## 8. Risks / known failure modes

1. **Re-implementing AI Treatment's uploader.** §1C. The tell is a diff growing a second
   Original/Desired pair. The reusable parts are one probe function and one labelling discipline.
2. **The install-precache cliff.** 0.34 kB of headroom (1117.30/1118). Importing
   `studio/references/**` from the agent graph is the single most likely way to red-gate this lane:
   the module is unpinned in `vite.config.ts:253-282` and would become shared between two lazy
   families. Measure first; take the narrow local computation if it moves.
3. **A disclosure that reassures instead of enumerating.** "Attachments stay on this device" is true
   and, alone, misleading once a derived description rides the goal. A consent surface the person
   believes is exactly the failure `providerRecipientCopy.test.ts:16-21` was written after.
4. **Waiting on AX5.** If the brief object has no attachment field post-rebase, the temptation is a
   private store. Do not. Define the shape, mark it, report the contract.
5. **The 192 px Library thumbnail** (`thumbnailSizing.ts:9`) is a bad style reference and the UI must
   not pretend otherwise; label the source with its real resolution.
6. **The non-active-tab composite** is a hypothesis (§1E). Find a cheap path and record the deviation;
   otherwise say the source is the active document only.
7. **`REGION_MEMBERSHIP` and the `<AgentRunRegion` count.** M9 exists for this; a comment is enough to
   turn the suite red.
8. **Scope creep into the goal composer.** The starter-chip overwrite bug looks like a two-line fix
   once the insertion path is open. It crosses `GoalComposer.tsx:52-53` and belongs to AX10.
9. **Hand-editing generated files.** `docs/generated/*` and `automation-agent-kit/*` are regenerated
   (`npm run automation:manifest && npm run automation:agent-kit`), never hand-edited, and are not in
   §4. If a gate demands they change, stop and report.

## 9. Report

Return, in this order:

1. The per-file diff summary.
2. **Which half you built** — Part A in full, or Part A minus the insertion gesture if §2's weakest
   joint was judged insufficient — and why.
3. The nine mutation results, each with the quoted failing assertion text; for M6 and M7, the explicit
   statement if nothing went red and what that leaves unproven.
4. **Measured** bundle numbers: Agent on-demand family gzip before/after against 300 kB;
   install-precache before/after against 1118 kB; boot before/after against 522 kB; and the actual
   emitted paths of your new chunks. State whether `vite.config.ts` routing captured
   `src/ui/automation/agentBrief/**` or whether AX3 must add the pin.
5. Every deviation you recorded as a dated blockquote in §1.
6. Every non-claim from §7, restated in your own words.
7. The exact `PLAN.md` paragraph the orchestrator should apply, including:
   - the correction that the north star's AX13 row (`:205`) "riding the existing labeled multi-part
     preview channel" **is false** — the extras role enum is closed to `before|diff|crop`
     (`agentRunProtocol.ts:974`) and ADR 0033 confines multi-part to verify turns (`:34-36`);
   - the correction that `agentWorkspaceGoalDraft.ts` is at `src/lib/`, not `runWorkspace/`;
   - the statement that run history holds **no parameter deltas** (§1G), only outcome-assertion
     `deltaBp`;
   - the request that the orchestrator assign an ADR number for Part B (this lane proposes **0066**
     provisionally and minted nothing), with §2's six numbered decisions attached.
8. The starter-chip overwrite defect (`GoalComposer.tsx:642-647` vs `:52-53`), handed to AX10.

Do not claim any suite is green that you did not run, and do not run `test:e2e:agent-run:live`.

---

> **ORCHESTRATOR AMENDMENT (2026-08-27) — binding, and it overrides acceptance criterion 3.**
>
> A forecast pass measured this lane at ~5.5 kB Agent (fine — the fence is 355 now) and found a
> **precache hazard the spec does not name**. Criterion 3 mandates `probeAiExampleEncodedDimensions`
> in the drop path and greps for it. That function lives **only** inside the install-precached
> `ProjectAutomationWorkspace` chunk. An `agent-lazy` importer makes it a two-family shared module,
> and Rollup's answer is a new `assets/` chunk — which is precached. Net **+0.15 to +0.50 kB** of
> install-precache against **0.18 kB of headroom**. The lane cannot pin its way out: both
> `vite.config.ts` and the image module are outside its §4.
>
> **The required different answer: do NOT import it. Write a narrow local header probe inside your
> own `agentBrief/` tree** — enough to reject a non-image, an oversized edge, an oversized pixel
> count, and an oversized scan, and no more. Criterion 3's grep is hereby replaced by: the drop path
> refuses all four limits before any decode, proven by test, with **zero import from
> `src/lib/image/encodedDimensions.ts`**.
>
> **Your precache delta must be 0.00 kB.** Measure it as a same-HEAD pair and quote both gate lines.
> If you cannot reach 0.00, stop and escalate before landing — do not spend the 0.18 kB.
>
> Two further corrections. **Your §3.1 binding to `agent-brief-lazy` will not hold**: the only pin
> into that root is `prefix: src/lib/automation/agent/agentBrief`, your files are `src/ui/…`, and the
> sibling `src/ui/automation/Agent` prefix is **case-sensitive** so it does not match lowercase
> `agentBrief/`. Your modules will fold into `agent-run` under `agent-lazy/`. That is not a budget
> problem — all five roots sum against the one fence — but report the failed binding rather than
> claiming the root. **And do not mint a new pinned root to fix it:** AX19 measured that a new pinned
> chunk costs ~**+0.11 kB of install-precache** in preload-edge strings alone, and that a pinned chunk
> with value imports hoisted `agentLocalPlanner` into a shared precached chunk, taking the gate **RED
> at 1146.68 kB**.

> **DEVIATION (implementation, 2026-08-28):** §1B and M7 say the recipient-copy scanner walks only non-test `.tsx`. The current walker admits both `.ts` and `.tsx` at `src/ui/automation/runWorkspace/providerRecipientCopy.test.ts:46-64`. Its five offender expressions remain deliberately narrow at `:66-81`; the mutation result records whether the prescribed new sentence is covered rather than treating extension coverage as proof.

> **DEVIATION (implementation, 2026-08-28):** M9's prescribed marker-collision red is unreachable. The shared membership walker scans only `runWorkspace/**` plus `AgentRunWorkspace.tsx` (`src/test/agentRunRegionMembership.ts:23-56`), while `AgentBriefAttachmentStrip.tsx` is a sibling under `agentBrief/`; comment prose is also blanked before ownership checks at `:58-80`. The implementation retains the prescribed mutation and records its actual result without widening an out-of-scope scanner.

> **DEVIATION (implementation, 2026-08-28):** §2 and the requested PLAN handoff provisionally propose ADR 0066, but that number is not free. `docs/adr/0066-centaur-turn-human-step.md:1-22` assigns and accepts it for AX31, while `.codex/north-star-agent-experience.md:238-249` assigns 0067 to AX22. AX13 minted and proposed no number; Part B remains blocked until the orchestrator supplies a program-scheduled assignment with this spec's six decisions attached unchanged.

> **DEVIATION (implementation, 2026-08-28):** The starter-chip evidence and AX10 handoff cite shifted lines and overstate the current header. `src/ui/automation/runWorkspace/GoalComposer.tsx:53-67` promises append-only behavior only for AX10 clarifier chips, not starter chips. The three current starter paths still replace the goal at `:953-960`, `:979-986`, and `:1009-1022`. AX13 uses its own append/refuse helper through the ordinary `updateGoal` path at `src/ui/automation/AgentRunWorkspace.tsx:5972-6020` and hands the remaining starter overwrite behavior to AX10.

> **DEVIATION (implementation, 2026-08-28):** AX5 did land an attachment reference, but it is only `{ kind, ref }` at `src/lib/automation/agent/agentBrief.ts:76-80`; it cannot encode an image role, caption, local facts, byte ledger, or outcome-only worked example. Part A consumes that type for session-local image handles while keeping a document-bound ephemeral resolved view under `agentBrief/`; it does not populate the durable brief inbox, persist attachment pixels, or invent a second durable codec. Worked examples remain session-only with no AX5 reference.

> **DEVIATION (implementation, 2026-08-28):** §3.3 suggests one 8 MiB aggregate described as “decoded source.” The implementation makes the meanings explicit and independently fail-closed: 8 MiB of admitted encoded source bytes and 8 MiB of full decoded RGBA accounting, both shown in the ledger. This rejects an image whose full browser decode would exceed the decoded cap even though only a bounded 256-edge sample is retained; it does not present encoded bytes as a bound on decoder allocation.

> **DEVIATION (implementation, 2026-08-28):** §2's weakest-joint example describes eight palette entries from at least 16k samples. The lane-owned computation is narrower: at most 16,384 deterministic browser-display samples and five 5-bit histogram palette entries, plus bounded luminance, contrast, warmth, and chroma values with an explicit basis-point legend. This is a bounded descriptive grammar, not colour-management or non-identification evidence.

> **DEVIATION (implementation, 2026-08-28):** §3.1 says to mount the complete strip immediately after `GoalComposer`. The existing 390 × 720 first-screen contract requires **Prepare Exact Preview** to remain the next visible action. The integration therefore mounts one collapsed **Local Reference Descriptions** disclosure immediately after the Prepare action and its guidance; expanding it reveals the full source, ledger, exact-text, and consent surfaces. This keeps the optional feature discoverable without moving the primary success path below the fold.

> **DEVIATION (implementation, 2026-08-28):** §1E's non-active-tab composite remains unavailable at this boundary. Part A's active source is the already prepared current-document preview; other Library documents contribute only their stored local thumbnails, capped at 192 px on the longest edge by `src/lib/library/thumbnailSizing.ts:9`. No non-active tab, Library version, or original Library archive is resolved or decoded.

> **DEVIATION (mutation audit, 2026-08-28):** M7's prescribed generic `to Google Gemini` mutation did not make `providerRecipientCopy.test.ts` red: all 6 scanner tests stayed green. The current scanner admits `.ts` and `.tsx` (`src/ui/automation/runWorkspace/providerRecipientCopy.test.ts:46-64`) but matches only five exact offender expressions at `:66-81`, none of which covers that generic phrase. The same mutation was still caught by the exact disclosure unit and by grep; restoration returned the disclosure source byte-for-byte before both checks went green again.

> **DEVIATION (mutation audit, 2026-08-28):** M9's literal `<GoalComposer` comment left all 5 region-membership tests green rather than producing the promised unexpected-owner failure. The actual ownership universe is `runWorkspace/**` plus `AgentRunWorkspace.tsx` (`src/test/agentRunRegionMembership.ts:23-56`), and it blanks comment prose at `:58-80`; the prescribed sibling file and marker therefore cannot enter the owner set. Restoration returned the Strip source byte-for-byte before the region suite was rerun green.

> **DEVIATION (source audit, 2026-08-28):** The north-star claim that AX13 can ride the existing labeled multi-part channel is false for ordinary Agent Run turns. The manifest's broad role type includes `current|before|after|diff|crop` at `src/lib/automation/agent/agentRunProtocol.ts:133-139`, but the transported extras parser is closed to `before|diff|crop` at `:968-980`; ADR 0033 keeps non-verify turns to one `current` part at `docs/adr/0033-multi-image-verify-turns.md:31-35`. Part A therefore sends no reference pixel or new image role.

> **DEVIATION (source audit, 2026-08-28):** The cited goal-draft module is not under `runWorkspace/`; it is the deliberately tiny eager seam `src/lib/agentWorkspaceGoalDraft.ts` (`:1-25`). AX13 does not import from or modify that seam.

> **DEVIATION (source audit, 2026-08-28):** Run History supplies no prior action-parameter deltas. The adjacent accepted-outcome memory call deliberately records `parameters: []` at `src/ui/automation/AgentRunWorkspace.tsx:6291-6305`; the outcome record exposes only closed assertion fields, including signed `deltaBp`, at `src/lib/automation/agent/agentOutcomeRecord.ts:72-84`. Worked examples therefore contain outcome assertion numbers only.

> **DEVIATION (verification, 2026-08-28):** Criterion 11's 871-file / ~11,158-test baseline is stale. The fixed-HEAD baseline supplied for this lane was 935 files / 12,049 tests. The final serial run discovered 940 files and 12,084 tests: 939 files and 12,083 tests passed, with the existing LUT parity file/test skipped. The five new files add 35 tests.

> **DEVIATION (bundle, 2026-08-28):** The amendment's ~5.5 kB Agent-family forecast was falsified. Against a detached clean build of fixed HEAD `c878e98ebfb65671c08b74e86a73344f67d9ea9f`, Agent on-demand measured 305.22 → 315.74 kB (+10.52 kB), still green under the amendment's 355.00 kB fence but above the generic AX playbook's >2 kB stop-and-escalate threshold. No fence or routing file was changed. The same-HEAD install-precache gate lines both display 1117.80 kB (exact gzip bytes 1,117,799 → 1,117,801, a displayed 0.00 kB delta); entry stayed 298.10 kB, boot stayed 521.14 kB, and non-Agent on-demand moved 214.69 → 214.70 kB from hash/compression noise.

> **DEVIATION (bundle routing, 2026-08-28):** §3.1's `agent-brief-lazy` binding did not capture the new UI sources. The final sourcemap places all five `src/ui/automation/agentBrief/**` production modules in `dist/agent-lazy/agentRunReplay-BzdoNlB0.js`; `dist/agent-brief-lazy/agent-brief-Onpb4MeH.js` still contains only the four existing AX5 library modules. No new root, `assets/` chunk, manual pin, or install-precache dependency was added.
