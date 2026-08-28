# AX32 — Procedure provenance: portable, signed, reviewable

**Written 2026-08-27 by the planning session (Claude), for implementation by Codex.**

A team's look should live in a file they own, not in one browser's IndexedDB. In this repo it already
does: a saved skill exports as literal `agent-procedure-v3` JSON, and any tab can paste or choose that
file back into the Reviewed Procedure tab, where it is re-parsed, re-compiled and re-audited before a
single role is bound. **The round trip is not this lane's delta.** It shipped, it is documented
(`docs/AUTOMATION.md:845-853`), and re-specifying it is the likeliest way to waste this lane (north
star §2, row "Procedure import/export with a review door").

What is missing is the *reading*. When a file arrives from a colleague, the importer sees one line —
review policy and source digest (`ReviewedProcedureWorkspaceV3.tsx:2147-2151`) — then a row of role
dropdowns. Nothing on the mounted surface says **which tools this procedure calls, which ADR 0010
capability class each sits in, what parameter values it will push, how many mutations it can make
before stopping for review, or which of those classes the importer's own operation policy has already
marked `ask` or `block`.** A component rendering almost exactly that inventory exists —
`ReviewedProcedureWorkspaceV3Audit`, `ReviewedProcedureWorkspace.tsx:1559-1772` — and is **dead code,
referenced nowhere in the repository** (§1.6a). The delta is narrow and real: compute a provenance
manifest from the admitted procedure, diff its capability classes against the importer's own policy,
name the gaps, and put it on the surface that actually mounts.

The other half of the ask — signing — this spec **recommends dropping** (§3.4). With no server and no
key distribution, a signature from a locally-minted key proves only that bytes have not changed since
somebody signed them: integrity, not identity, and a UI implying otherwise is worse than none. The
honest mechanism is already in the tree and unused —
`admitAgentProcedureVersionedWorkspacePolicy(input, expectedDigest)` rejects with `digest-mismatch`
(`agentProcedureVersionedWorkspacePolicy.ts:185-233`) and the UI passes one argument
(`ReviewedProcedureWorkspace.tsx:431-432`). This lane wires it.

## Binding lane rules (these override anything below them)

1. **READ FIRST**, in order: `AGENTS.md`; `.codex/north-star-agent-experience.md` §2/§3/§7;
   `docs/agents/spec-authoring.md`; `.codex/ax3-bundle-runway.md` §3.5 (the per-lane byte contract);
   `docs/AUTOMATION.md:845-853` and `:963`; the header of `src/ui/automation/reviewedProcedureArrays.ts:1-44`.
   Where this spec and `AGENTS.md` disagree, `AGENTS.md` wins, you stop, and you say so in the report.
2. **Do NOT edit `PLAN.md`** — the orchestrator writes every entry. Hand back the paragraph you would
   have written, in the `## Agent-experience AX32 — <title> (<date>) <emoji>` heading form.
3. **Do not touch any file outside §4.** In particular not `AgentRunWorkspace.tsx`, nothing under
   `src/ui/automation/runWorkspace/`, and not `AgentRunWorkspace.regions.test.ts`. Do not quote any of
   the 18 marker strings pinned at `AgentRunWorkspace.regions.test.ts:42-68` — **even in a comment**:
   `expectOwnedMounts` asserts an exact owner list, so a stray `<SaveRunAsProcedure` in prose turns
   that suite red.
4. **Spec-then-falsify.** Every `file:line` below was read against `main` @ `102fb644` on 2026-08-27
   and **is still a hypothesis**. When one dies on contact, record it *in this file* as a dated
   blockquote — `> **DEVIATION (implementation, 2026-08-27): …**` — with the true `file:line` and what
   you built instead. Do not silently build the specced design anyway; do not silently substitute your
   own.
5. **Never weaken a fail-closed test to make it pass.** This lane sits on a parser hardened against
   hostile proxies and polluted prototypes; every guard it touches ends stricter or identical.
6. **Never delete an `eslint-disable` comment.** Several carry hand-written justifications.
7. **Add no provider tool declaration** (north star §3.2; `MAX_AGENT_PROVIDER_TOOL_DECLARATIONS_V1 = 20`
   at `agentProviderTurn.ts:502`, 18 used). Nothing here goes near that file. If you think it does,
   you have misread the scope: **stop and escalate**.
8. **Nothing this lane computes may cross the wire.** The manifest is harness-side text derived from a
   local file and rendered locally — never a provider request, a Job, or a receipt.

---

## 1. Evidence

§1.1-§1.4 are the "what already ships" audit; **§1.5 shrinks the lane, §1.6 relocates the work.**

### 1.1 Export — ships, and is one line

`ProcedureSkillLibraryPanel.tsx:127-131`, verbatim:

```tsx
const exportSkill = useCallback((skill: ProcedureSkillVersionV1) => {
  const text = JSON.stringify(skill.procedure, null, 2);
  downloadBlob(new Blob([text], { type: 'application/json' }), `${skill.skillId}-v${skill.version}.procedure.json`);
  setMessage('Exported authored procedure source. It can contain your local role labels; no run authority was exported.');
}, []);
```

`downloadBlob` imported `:4` from `@/lib/export/encode` (definition `encode.ts:518`). Button
`Export Source` `:172`, beside `Load for Review` `:171` and `Delete Local Version` `:173`. Covered by
`ProcedureSkillLibraryPanel.test.tsx:67-90`, which mocks `downloadBlob` `:13` and asserts the
disclosure copy `:75`.

**The export drops a digest the exporter already holds.** `skill.sourceDigest` is minted at
`src/lib/automation/project/memory/types.ts:418` as `await digestAgentProcedureV3(procedure)` — the
same function producing `ir.sourceDigest` (`agentProcedureV3.ts:1440`, called `:1559`), which is what
the audit publishes and the importer sees. Written to IndexedDB, never to the file.

### 1.2 Import — ships: textarea, file route, byte fence in two places

`ReviewedProcedureWorkspace.tsx` is the single mounted admission shell (header `:1-26` explains why it
and `ReviewedProcedureWorkspaceV3.tsx` both exist; sole mount
`runWorkspace/ReviewedProcedureWorkspaceMount.tsx:27`).

- `MAX_IMPORT_BYTES = 262_144` `:97`; `admit(text, attempt, skillLineage)` `:416`; text-path fence
  `:423-429` (*"Procedure JSON exceeds the local import limit."*); admission call `:431-432`,
  **`await admitAgentProcedureVersionedWorkspacePolicy(text)` — one argument.**
- Textarea `aria-label="Reviewed procedure JSON"` `:1199-1206`; file route `:1207-1247` with its own
  `file.size > MAX_IMPORT_BYTES` fence `:1222`.
- Version dispatch `:1130-1159`: V2 → in-file `ReviewedProcedureWorkspaceV2` (`:1803`); V3 →
  `<ReviewedProcedureWorkspaceV3 key={v3Admission.audit.executionDigest} …>` `:1148`, with
  `<ProcedureSkillLibraryPanel procedure={v3Admission.procedure} …>` beneath `:1157`.
  `loadProcedureSkillForReview` `:1109-1113` feeds the library's Load button back through `admit`, so
  library load and file import share one door.

### 1.3 The review door and the audit re-check — ship

- The door is `Load for Review` (`ProcedureSkillLibraryPanel.tsx:171`), handler `load` `:116-125`,
  which re-instantiates and hands **fresh source text** to the host; the panel header `:62-65` states
  it "never returns a role binding, preview, lease, or execution permit".
- The audit re-check is `ReviewedProcedureWorkspaceV3.tsx:541-564`: it recompiles and, if
  `compiled.sourceDigest !== audit.sourceDigest || compiled.executionDigest !== audit.executionDigest`,
  sets `attention-required` — *"The compiled Procedure V3 audit no longer matches this import."*
  (`:554-556`).
- `docs/AUTOMATION.md:845-853` documents the run→procedure round trip (targets become symbolic roles,
  "no layer id, name, index, or handle appears in the output", "the goal text is never exported");
  `:963` documents the skill library.

**Say this in the report: the round trip is NOT the delta.**

### 1.4 The known leak — real, and understated by its own copy

`ProcedureSkillLibraryPanel.tsx:130` warns the export "can contain your local role labels". True and
incomplete. V3 carries **four** kinds of human-authored free text, all inside the digested source:

| field | declaration | note |
| --- | --- | --- |
| `procedure.title` | `agentProcedureV3.ts:430` | parsed `:1053`, charged to the text budget `:1074` |
| `role.label` (≤16) | `:345-347`, cap `:22` | rendered to the importer as `Bind {role.label}` |
| `targetSet.label` (≤16) | `:349-352`, cap `:23` | |
| `node.title`, every node | `:380`, `:388`, `:410`, `:418` | `safeText(source.title)` `:859`; the only human description of a step |

Total free text is bounded by `MAX_AGENT_PROCEDURE_V3_TEXT = 131_072` (`:21`). A file mailed to a
colleague can carry up to 128 KiB of the sender's prose; the warning names one of four sources.

### 1.5 The validation surface an importer already applies — and the premise correction

- **Version dispatch is closed and proxy-hardened.** `agentProcedureVersionedWorkspacePolicy.ts:185-233`
  selects one parser from a literal version read through property *descriptors*, never property reads
  (`ordinaryVersion`, `:96-162`); a non-plain root, any own symbol, any accessor, or a descriptor that
  changes between reads → `null` → `unsupported-version` (`:192`). Raw string input is capped before
  `JSON.parse` at `:164-179` against `MAX_RAW_IMPORT_BYTES` (`:48-52`).
- **Per-tool facts**: `agentToolSurface.ts:147-166`, one entry per tool, with
  `stepCapabilityClass: AgentOperationClassV1 | null` and `sideEffect` (`:134-141`). The two entries
  this lane needs: `'gimpshop.inspect_image'` `:149` (`inspect-document`, `none`) and
  `'gimpshop.set_layer_properties'` `:153` (`layer-properties`, `mutation`).
- **The operation policy** is ADR 0014's tighten-only class map: `agentOperationPolicy.ts:69-77`,
  states `allow|ask|block` `:40-46`, strictness rank `:52-55`, over the 23 closed class ids at
  `agentOperationAllowlist.ts:21-45`. Loaded by `loadAgentOperationPolicyV1`
  (`agentOperationPolicyStore.ts:56`) from `localStorage` key `gimpshop:agentOperationPolicy` (`:26`);
  **reading never writes** (`:52-55`).

> **The premise correction that shrinks this lane.** Procedure V3's tool surface is **two literal tool
> names, not the eighteen-name agent surface.** `AgentProcedureV3InspectNode.tool` is the literal type
> `'gimpshop.inspect_image'` (`agentProcedureV3.ts:382`) and `AgentProcedureV3CallNode.tool` is
> `'gimpshop.set_layer_properties'` (`:389`); the parser enforces both (`:872`, `:906`). A call node's
> whole argument grammar is `{ visible?: boolean; opacityBps?: number; blendMode?: string }`
> (`:394-398`). **So "which tools" is a two-valued fact and "which capability classes" is at most 2 of
> 23.** The manifest is still worth building — a read-only procedure and a mutating one are genuinely
> different things to receive, and the *parameter ranges*, *worst-case counts* and *policy diff* carry
> the real information — but do not build a general tool scanner for a closed pair, and do not let the
> UI imply one.

- **The audit already computes most of the raw material.** `AgentProcedureWorkspaceAuditV3`
  (`agentProcedureWorkspacePolicyV3.ts:33-79`) carries `roles`, `targetSets`, both digests,
  `sourceNodeCount`, `expandedPrimitiveCount`, `worstCase{PrimitiveExecutions,Mutations,Inspections,
  Assertions,Instructions,Reviews}`, `reviewPolicy`, `assertionFailurePolicy`, and `compiledSteps[]`
  with `{ id, title, tool, canonicalArgsJson, sourceNodeId, kind, targetRole? }`. **The manifest is a
  projection of the audit plus one table lookup, not a new analysis.**

### 1.6 The three findings that decide where the work goes

**(a) The rich audit renderer is dead code.** `ReviewedProcedureWorkspaceV3Audit`
(`ReviewedProcedureWorkspace.tsx:1559-1772`) renders symbolic roles, target sets, compiled scope,
worst-case bounds, expanded instructions, every compiled primitive with tool and canonical args, and
both digests. `grep -rn "ReviewedProcedureWorkspaceV3Audit" . --exclude-dir=node_modules
--exclude-dir=.git --exclude-dir=dist` returns **exactly one hit: its own declaration.** Its inner
copy says "This legacy projection does not expose controls" (`:1595`). **Do not revive it and do not
delete it** (§5.7).

**(b) The mounted V3 surface shows almost none of this.** `ReviewedProcedureWorkspaceV3.tsx`'s return
begins `:2125`; between the heading (`:2137-2145`) and the role-binding fieldset (`:2152-2186`) there
is exactly one informational line, `:2147-2151`: review policy (plus, in the milestone posture,
`maxUncheckedMutations` and the checked-invariant kinds) and `source <code>{audit.sourceDigest}</code>`.

**(c) The operation policy has one consumer, and it is not this surface.**
`grep -rn "loadAgentOperationPolicyV1" src` (minus tests) returns `AgentRunWorkspace.tsx:108` and
`:881` plus the definition; `grep -n "OperationPolicy\|allowlist" src/ui/automation/ReviewedProcedureWorkspace*.tsx`
returns nothing. **The diff this lane renders is therefore advisory** — it compares a received file
against a preference governing a different surface. §3.3 makes the UI say exactly that.

### 1.7 The house rule this lane must obey when it builds arrays

`src/ui/automation/reviewedProcedureArrays.ts:34-40`, binding:

> The rule is: *do not build an array from untrusted procedure IR with `Array.prototype` attached, and
> do not render one through an `Array.prototype` instance method.*

It has teeth here for a second reason: `agentProcedureWorkspacePolicyV3.ts:100`'s `freeze` helper runs
`if (Array.isArray(value)) Object.setPrototypeOf(value, null);` over the whole audit. **Every array on
`audit` — `compiledSteps`, `roles`, `targetSets`, `instructions` — has a null prototype and no `.map`,
`.filter`, `.sort` or `.join` at all.** A builder written with `.map()` over `audit.compiledSteps`
does not merely break a convention; it throws. `ReviewedProcedureWorkspaceV3.tsx:177-185` (`mapArray`)
and `:201-205` (`arrayContains`) are the hand-rolled loops that exist for this.

### 1.8 Bundle position

The surface is reached via `runWorkspace/ReviewedProcedureWorkspaceMount.tsx` from
`runWorkspace/AgentRunPreRunChrome.tsx:14,77`, inside the Agent Run graph. AX3
(`.codex/ax3-bundle-runway.md` §3.2) reserves `agent-learn-lazy/` and names "AX32 provenance" in it;
§3.5 rule 2 gives the arithmetic (~19.6 kB across ~30 lanes ≈ **0.65 kB per lane**; escalate above
**2 kB**), rule 4 the one-directional static-import boundary (`check-bundle-budget.ts:842-876`), rule 5
the exact `MANUAL_CHUNK_SOURCE_PINS` requirement (`vite.config.ts:204-297`), added only once files
exist. *Unverified hypothesis, flagged as such:* that these modules currently land in `agent-lazy/`
rather than a precached Automation chunk. This lane did not trace the emitted graph. **Measure, do not
assume** (§6.9).

---

## 2. Authority

**No ADR. This lane is in charter.** North star §4 assigns `0058-0065` to eight named authority
questions — the Assignment, cost disclosure, per-document review, segment consent, pre-authorized
repair, region briefs, goal composition, trust graduation. **None is a provenance decision, and AX32
must not take one.** `0047-0053` are RESERVED for Frontier M2-M7; `0054` released; `0055`
conditionally IMP61D's; `0056`/`0057` Accepted. AX32 mints nothing. Why nothing is owed:

1. **No new capability.** Every manifest value is a projection of data already shown or held: the audit
   (`agentProcedureWorkspacePolicyV3.ts:33-79`), the per-tool table (`agentToolSurface.ts:147-166`),
   the local policy document (`agentOperationPolicyStore.ts:56`).
2. **No authority moves either way.** The card is read-only: it gates nothing, defers no review, grants
   no allowlist. ADR 0014's tighten-only invariant is untouched because this lane never *applies* a
   policy — it displays one. §3.3's advisory copy is what keeps that true.
3. **No wire field, provider tool, Job, or receipt** (lane rules 7-8).
4. **The envelope adds no parser authority.** Its only privileged act is calling the already-shipped
   `expectedDigest` path (`agentProcedureVersionedWorkspacePolicy.ts:185-188` →
   `agentProcedureWorkspacePolicyV3.ts:163-199`, codes `:29-31`). Using a shipped fail-closed
   comparison the UI currently declines to use is a tightening.
5. **Signing is dropped** (§3.4), so the trust affordance that *would* have needed an ADR is not built.
   If a later round wants it, that is its own ADR — say so in the report.

**If on contact you conclude any part of this lane relaxes a review, a fence, or a parser: stop and
escalate.** Do not mint an ADR yourself.

---

## 3. The decision

### 3.1 A provenance manifest — a pure projection, in the existing procedure directory

New pure module **`src/lib/automation/procedure/agentProcedureProvenanceV1.ts`**.

> **Directory choice is load-bearing, not taste.** `scripts/check-docs.ts:13-36` documents `src/` two
> levels deep **plus one extra level under `src/lib/automation`**, so a new
> `src/lib/automation/provenance/` would force an `AGENTS.md` "Directory layout" edit — a file this
> lane does not own and a conflict magnet. `procedure/` already exists and is already documented.

*Suggested* shape (deviate with a recorded blockquote):

```ts
export const AGENT_PROCEDURE_PROVENANCE_VERSION = 'agent-procedure-provenance-v1' as const;
export interface AgentProcedureProvenanceManifestV1 {
  readonly version: typeof AGENT_PROCEDURE_PROVENANCE_VERSION;
  readonly sourceDigest: string; readonly executionDigest: string;
  readonly tools: readonly AgentToolNameV1[];                   // AGENT_TOOL_NAMES order, never sorted
  readonly capabilityClasses: readonly AgentOperationClassV1[]; // AGENT_OPERATION_CLASS_IDS_V1 order
  readonly mutating: boolean;
  readonly worstCase: Readonly<{ executions: number; mutations: number; inspections: number;
                                 assertions: number; reviews: number; instructions: number }>;
  readonly reviewPolicy: AgentProcedureWorkspaceAuditV3['reviewPolicy'];
  readonly assertionFailurePolicy: AgentProcedureWorkspaceAuditV3['assertionFailurePolicy'];
  readonly roleAccepts: readonly string[];
  readonly parameterRanges: Readonly<{
    readonly opacityBps: Readonly<{ min: number; max: number }> | null;
    readonly blendModes: readonly string[];  // AGENT_LAYER_BLEND_MODE_IDS order
    readonly visible: readonly boolean[] }>; // [] | [false] | [true] | [false, true]
  readonly humanAuthoredText: readonly string[]; // every string that will travel, document order
}
export function buildAgentProcedureProvenanceManifestV1(
  procedure: AgentProcedureV3, audit: AgentProcedureWorkspaceAuditV3,
): AgentProcedureProvenanceManifestV1;
```

Binding implementation constraints:

1. **Never call an `Array.prototype` method on `procedure.*` or `audit.*`** (§1.7 — no prototype).
   Hand-rolled `for` loops only, shaped like `ReviewedProcedureWorkspaceV3.tsx:177-185`.
2. **Never sort.** Derive `tools`, `capabilityClasses`, `blendModes`, `roleAccepts` by iterating the
   **closed constant** (`AGENT_TOOL_NAMES`, `AGENT_OPERATION_CLASS_IDS_V1`,
   `AGENT_LAYER_BLEND_MODE_IDS`) and testing membership: deterministic order for free, no
   `Array.prototype.sort`, no comparator to get wrong.
3. **Classes come from the table, never the name.** `agentToolSurfaceV1(tool).stepCapabilityClass`,
   skipping `null`. Never derive a class from id spelling (`docs/agents/spec-authoring.md:73-79`).
4. **No identity enters the manifest** — no layer id, name, index, handle, run id, goal text, skill id
   or timestamp; roles and target sets are symbolic (§6.4 pins it). **Output arrays are ours**: build
   through the null-prototype window of `mapReviewedProcedureArray` (`reviewedProcedureArrays.ts:52-66`)
   or an equivalent local loop, then `Object.freeze`. **Pure and synchronous**: no storage, clock, DOM
   or `crypto`; digests are copied, never recomputed.

### 3.2 The diff against the importer's own policy

Same module (no UI dependency):

```ts
export type AgentProcedureProvenanceGapKindV1 = 'blocked-class' | 'ask-class' | 'policy-unreadable';

export interface AgentProcedureProvenanceDiffV1 {
  readonly rows: readonly Readonly<{ operationClass: AgentOperationClassV1;
                                     state: AgentOperationPolicyStateV1 | null }>[];
  readonly gaps: readonly Readonly<{ kind: AgentProcedureProvenanceGapKindV1;
                                     operationClass: AgentOperationClassV1 | null }>[];
  readonly clean: boolean;
}
export function diffAgentProcedureProvenanceAgainstPolicyV1(
  manifest: AgentProcedureProvenanceManifestV1, resolution: AgentOperationPolicyResolutionV1,
): AgentProcedureProvenanceDiffV1;
```

**Fail closed on an unreadable policy.** `loadAgentOperationPolicyV1` can resolve to
`unreadableAgentOperationPolicyResolutionV1(…)` (`agentOperationPolicyStore.ts:59`). Then `state` is
`null` on every row, `gaps` holds exactly one `policy-unreadable` entry, and **`clean` is `false`**.
An unreadable policy must never render as "no gaps" — that is what §7 M4 proves. `clean` is `true`
only when the policy is readable **and** every class the manifest uses is `allow`; `block` yields
`blocked-class`, `ask` yields `ask-class`. Copy must not call a gap a refusal (§3.3).

### 3.3 The import review card — on the mounted surface, behind a first-use gesture

New component **`src/ui/automation/ProcedureProvenanceCard.tsx`** (plus test), rendered by
`ReviewedProcedureWorkspaceV3.tsx` immediately after `:2151` and **before** the role-binding fieldset
at `:2152`, inside a collapsed `<details>` whose summary is a real control (`min-h-11`, `focus-ring`,
matching `ProcedureSkillLibraryPanel.tsx:165`).

- **`React.lazy` + `Suspense`, never a static import.** This is a byte requirement (§3.7) *and
  possibly a gate requirement*: a static edge from a precached chunk into an on-demand root trips
  `evaluatePrecacheStaticImportBoundary` (`check-bundle-budget.ts:842-876`), and §1.8 does not know
  which side this file is on. Precedent: `runWorkspace/AgentRunWorkspaceOverlays.tsx:25-27` lazily
  imports `AgentOperationPolicyEditor`. Copy that shape (but do not edit that file).
- Renders, in order: **what it calls** (tools, plus the plain sentence that V3 procedures can only
  inspect and set layer properties — §1.5); **capability classes with the importer's own policy state
  per class**; **parameter ranges**; **worst-case bounds and review policy**; **both digests**; and
  **the human-authored text inventory** (§3.5) behind a nested disclosure.
- **The advisory sentence is binding copy.** Something equivalent to: *"Your operation policy is an
  Agent Run preference. It is shown here for comparison; this procedure still reviews every
  mutation."* Wording is the implementer's, subject to: it must not imply the policy blocks, gates or
  defers anything on this surface (§1.6c), and must not imply a verified author (§3.4). One sentence.
- **Gap copy names the class and the state, never a verdict.** "`layer-properties` — your policy:
  block" is honest; "This procedure is not allowed" is not.
- **One live region only.** The panel already has `role="status"` at `ProcedureSkillLibraryPanel.tsx:177`
  and the workspace has `data-agent-procedure-v3-live-status` (`:2305`). Do not add a third.
- Render manifest arrays through `mapReviewedProcedureArray` / `joinReviewedProcedureArray`.

### 3.4 Signing — recommended **DROPPED** for v1; ship the digest instead

**Recommendation: do not build WebCrypto signing.** In order of weight:

1. **It would prove the wrong thing.** With no server and no key distribution, a locally-minted key
   establishes *integrity* — the bytes are unchanged since somebody signed them — and says nothing
   about *who*. No channel exists by which a recipient learns a public key belongs to a colleague, so
   any "Verified" affordance is a claim the app cannot support. IMP61F §8.6 names this failure mode
   ("the copy reads as a capability promise").
2. **The honest mechanism exists and is unused.** `expectedDigest` is compared against
   `compiled.sourceDigest` and rejected as `digest-mismatch` (`agentProcedureWorkspacePolicyV3.ts:198-199`),
   with `invalid-expected-digest` / `digest-unavailable` beside it (`:29-31`, guards `:170-179`); the
   UI passes one argument (`ReviewedProcedureWorkspace.tsx:431-432`). **A digest travelling inside the
   file proves nothing an editor could not reproduce; a digest travelling out-of-band — a message, a
   README, a ticket — is the check with content.** Wiring the shipped parameter is worth more than a
   self-referential signature and costs one text input.
3. **Bytes.** Key generation, storage, export/import UI and verify would blow past ~0.65 kB/lane and
   probably past the 2 kB escalation line on their own.
4. **It would need an ADR.** A locally-minted signing identity is a new trust affordance; §2 argues
   this lane is ADR-free precisely because it builds none.

So **ship manifest + diff + two integrity affordances**, and state in the report that signing was
considered and declined with reasons:

- **The envelope carries the exporter's digest** (§3.6), catching accidental corruption and honest
  post-export edits, checked through the shipped `expectedDigest` path.
- **An optional "Expected source digest" input** on the import surface (64 lowercase hex) passed as
  `expectedDigest`. Empty means "not checked", and the copy must say so — an empty field must never
  render as a passed check.

### 3.5 Sanitization — recommended **NO default stripping**; disclose instead

**The export must not strip role labels (or titles) by default.** Three reasons, the first two
decisive:

1. **Stripping destroys the tamper-evidence this lane builds.** Labels and titles are inside the
   digested source: `digestAgentProcedureV3` (`agentProcedureV3.ts:1440`) produces both
   `skill.sourceDigest` (`memory/types.ts:418`) and `ir.sourceDigest` (`:1559`). Rewrite a label and
   the digest changes, so the file matches neither the saved skill row nor any `expectedDigest` the
   sender communicated. **Sanitize-on-export and digest continuity are mutually exclusive.**
2. **Stripping makes the import unreviewable — a safety regression in a privacy costume.**
   `role.label` is the importer's only handle on what to bind: it is the visible label and the
   accessible name at `ReviewedProcedureWorkspaceV3.tsx:2158-2163`
   (``aria-label={`Bind ${role.label}`}``). Replaced with `role-1`, the person binds blind. Node
   titles are the only human description of a step anywhere in the audit.
3. **It is not the app's call.** These are the person's own words about their own document.

**Build disclosure at the moment of export instead.** Before the download, the panel shows
`manifest.humanAuthoredText` — the exact strings that will travel — and `:130`'s copy is replaced by a
sentence naming all four kinds (procedure title, role labels, target-set labels, step titles) rather
than only role labels (§1.4). Rename-then-export stays the sanitization path: the person's edit, made
before saving, so the digest is minted over what they meant to send.

**Deliberately NOT done:** no "Strip labels" toggle, no automatic redaction, no preview of a stripped
variant. Each re-introduces reason 1 by a side door.

### 3.6 The envelope — additive, unwrapped before admission, never trusted

New module **`src/lib/automation/procedure/agentProcedureEnvelopeV1.ts`**:

```ts
export const AGENT_PROCEDURE_ENVELOPE_VERSION = 'agent-procedure-envelope-v1' as const;
// exact key set: version, sourceDigest, manifest, procedure
export function parseAgentProcedureEnvelopeV1(value: unknown): Readonly<{
  readonly sourceDigest: string;
  readonly declaredManifest: unknown;  // a claim, rendered as such, never trusted
  readonly procedure: unknown;         // handed straight to the shipped admission call
}> | null;
```

- **Written with `agentProcedureVersionedWorkspacePolicy.ts:96-162`'s discipline**: plain root only, no
  own symbols, descriptor-based reads, exact key set, every uncertain outcome → `null`.
- **It does not become a fourth version in the dispatcher.** Do not edit
  `agentProcedureVersionedWorkspacePolicy.ts`. The shell unwraps first, then calls the *unchanged*
  `admitAgentProcedureVersionedWorkspacePolicy(envelope.procedure, envelope.sourceDigest)`. A
  non-envelope input takes today's path, so `unsupported-version` stays the fail-closed floor for
  anything the envelope parser refuses.
- **The byte fence stays in front.** `ReviewedProcedureWorkspace.tsx:423-429` and `:1222` bound the
  whole file text before anything parses. `agentProcedureVersionedWorkspacePolicy.ts:164-166` caps only
  *string* input, so handing it a parsed sub-value skips that second cap — the UI fence is load-bearing
  and must not move. §6.6 pins it.
- **The declared manifest is a claim, not evidence.** The card always renders the manifest it
  **recomputed** from the admitted procedure; where a declared manifest differs it adds a discrepancy
  line. It must never source a rendered class, count or range. §7 M3 proves it.
- **Export**: keep `Export Source` (`ProcedureSkillLibraryPanel.tsx:172`) **byte-identical** and add a
  second button, *Export with Provenance*, writing `${skillId}-v${version}.procedure-envelope.json`.
  Two buttons rather than one changed button because (a) the shipped round trip and its test
  (`ProcedureSkillLibraryPanel.test.tsx:67-90`) stay green **unmodified**, itself evidence the change
  is additive, and (b) a stale service-worker tab still receives a file it can import.

### 3.7 Bundle placement

The three new modules are pinned into the AX3-reserved **`agent-learn`** chunk by exact
`MANUAL_CHUNK_SOURCE_PINS` entries (`vite.config.ts:204-297`), reached only through §3.3's
`React.lazy` boundary and an `await import()` at the export gesture. **If `agent-learn` is not reserved
on your rebase base, STOP and escalate** — reserving a root is AX3's five-file transaction
(`.codex/ax3-bundle-runway.md` §3.5 rule 6). Ceiling: **≤ 2.0 kB gzip** growth on the Agent on-demand
family total; **0.00 kB** on install-precache and boot. Above 2 kB: stop and escalate; never raise a
fence (`AGENTS.md:435-443`).

---

## 4. Scope — file ownership

An implementer lane may create or edit **only** these:

- `src/lib/automation/procedure/agentProcedureProvenanceV1.ts` *(new)*
- `src/lib/automation/procedure/agentProcedureProvenanceV1.test.ts` *(new)*
- `src/lib/automation/procedure/agentProcedureEnvelopeV1.ts` *(new)*
- `src/lib/automation/procedure/agentProcedureEnvelopeV1.test.ts` *(new)*
- `src/ui/automation/ProcedureProvenanceCard.tsx` *(new)*
- `src/ui/automation/ProcedureProvenanceCard.test.tsx` *(new)*
- `src/ui/automation/ProcedureSkillLibraryPanel.tsx`
- `src/ui/automation/ProcedureSkillLibraryPanel.test.tsx`
- `src/ui/automation/ReviewedProcedureWorkspace.tsx`
- `src/ui/automation/ReviewedProcedureWorkspace.test.tsx`
- `src/ui/automation/ReviewedProcedureWorkspaceV3.tsx`
- `src/ui/automation/ReviewedProcedureWorkspaceV3.provenance.test.tsx` *(new)*
- `vite.config.ts` *(`MANUAL_CHUNK_SOURCE_PINS` additions ONLY — no other line)*
- `docs/AUTOMATION.md`
- `CHANGELOG.md` *(`[Unreleased]`; the export button and the import card are operator-visible)*
- `.codex/ax32-procedure-provenance.md` *(this file — dated `> **DEVIATION …**` blockquotes only)*

Everything else is out of bounds, including `PLAN.md`, `AGENTS.md`, `docs/adr/**`, `scripts/**`,
`tests/e2e/**`, `src/ui/automation/AgentRunWorkspace.tsx`, everything under
`src/ui/automation/runWorkspace/`, and every module under `src/lib/automation/agent/`. If you believe
one must change, **stop and say so in the report** rather than editing it.

## 5. Out of scope — with reasons

1. **Signing, key generation, key storage, any "verified" badge.** §3.4 — integrity is not identity,
   and the affordance would overclaim. A later round may take it, with its own ADR.
2. **Editing `agentProcedureVersionedWorkspacePolicy.ts` or any `agentProcedureWorkspacePolicy*.ts`.**
   The envelope is unwrapped *before* the dispatcher and reuses the shipped `expectedDigest` path
   (§3.6). Touching a proxy-hardened closed dispatcher for an additive wrapper is the wrong trade.
3. **Enforcing the operation policy on this surface.** One consumer today
   (`AgentRunWorkspace.tsx:108,881`, §1.6c). Making it gate a second surface is authority movement on a
   surface ADR 0014 does not describe — even in the tightening direction — and is a lane of its own.
4. **Widening the manifest beyond the closed V3 grammar.** V3 calls two tools (§1.5); a general scanner
   would be dead generality. When V3 grows a tool, the manifest grows with the constant it iterates.
5. **Stripping, redacting or transforming exported source.** §3.5, reasons 1 and 2.
6. **Any change to the library panel's save/load/delete paths or the outcome-memory wiring.** Only the
   export half moves.
7. **Deleting or reviving `ReviewedProcedureWorkspaceV3Audit`** (`ReviewedProcedureWorkspace.tsx:1559-1772`).
   Dead (§1.6a) and a real cleanup — but ~215 lines of deletion mixed into a feature lane in a file
   this lane is also editing is the change a reviewer cannot separate. **Report it as a follow-up.**
8. **The "21 operation classes" comment drift.** `agentOperationPolicy.ts:1-18` and
   `agentOperationPolicyStore.ts:10` say 21; the byte-cap comment at `agentOperationPolicy.ts:32-38`
   says 23 and `AGENT_OPERATION_CLASS_IDS_V1` (`agentOperationAllowlist.ts:21-45`) has 23. Real,
   harmless, in files this lane does not own. **Report it.**
9. **Any provider tool declaration, wire field, or provider-facing string.** Lane rules 7-8.
10. **`test:e2e:agent-run:live`.** Billed; never run it. `npm run test:e2e:agent-run` is this lane's
    suite — `playwright.agent.config.ts:11-13` shows its `testMatch` includes
    `reviewed-procedure-v3.browser.spec.ts`, so a mount regression surfaces there.

## 6. Acceptance criteria

1. **The manifest is a pure projection and touches no untrusted array method.** *Check:*
   `grep -nE "\.(map|filter|sort|join|forEach|reduce)\(" src/lib/automation/procedure/agentProcedureProvenanceV1.ts`
   shows no receiver of the form `procedure.*` / `audit.*`; the unit suite feeds a fixture whose arrays
   were `Object.setPrototypeOf(arr, null)`-ed and still produces a full manifest.
2. **Tools and classes come from closed constants, in declaration order, with no sort.** *Check:*
   `grep -n "sort(" …ProvenanceV1.ts` is empty; a test asserts `capabilityClasses` equals
   `['inspect-document', 'layer-properties']` for a procedure with both node kinds and
   `['layer-properties']` for a call-only one.
3. **`mutating` is read from the tool table, not the name.** *Check:* an inspect-only procedure yields
   `mutating === false`, `worstCase.mutations === 0`, via `agentToolSurfaceV1`.
4. **No identity leaks into the manifest.** *Check:* build from a procedure whose role labels contain
   `Layer 3`; assert no manifest key matches `layer|handle|id|goal|skill|createdAt`, and that those
   *strings* appear only inside `humanAuthoredText`.
5. **The diff fails closed on an unreadable policy.** *Check:* pass
   `unreadableAgentOperationPolicyResolutionV1('policy-storage-unavailable')`; assert `clean === false`,
   exactly one `policy-unreadable` gap, `state === null` on every row.
6. **The envelope is unwrapped ahead of the unchanged dispatcher, behind the unchanged byte fence.**
   *Check:* `git diff …/agentProcedureVersionedWorkspacePolicy.ts` is empty;
   `grep -n "MAX_IMPORT_BYTES" src/ui/automation/ReviewedProcedureWorkspace.tsx` still shows three
   sites; a test feeds an envelope whose `procedure` was edited after `sourceDigest` was computed and
   asserts rejection with `digest-mismatch`.
7. **The card is on the mounted surface, before role binding, behind a `React.lazy` boundary.**
   *Check:* `grep -n "ProcedureProvenanceCard" src/ui/automation/ReviewedProcedureWorkspaceV3.tsx`
   shows a `lazy(` form and no static named import; the new provenance test renders the workspace,
   opens the disclosure, and finds the tool list, the class rows, and the advisory sentence.
8. **`Export Source` is byte-identical and its test is unmodified.** *Check:*
   `git diff src/ui/automation/ProcedureSkillLibraryPanel.test.tsx` shows only **additions**, and the
   `downloadBlob` line inside `exportSkill` shows no change.
9. **Bundle: measured, attributed, under the ceiling.** *Check:* `npm run build` then
   `npx vite-node scripts/check-bundle-budget.ts` before the first edit and after the last; report all
   five numbers verbatim from the gate's output plus per-axis delta. Agent family growth **≤ 2.0 kB
   gzip**; install-precache and boot deltas **0.00 kB**; `dist/agent-learn-lazy/` holds the chunk and
   it is **absent** from `dist/precache-manifest.json`.
10. **Docs and changelog.** `docs/AUTOMATION.md` gains a paragraph in the reviewed-procedure section
    saying what the manifest contains, that the policy comparison is advisory, that no signature is
    claimed, and that the export carries the person's own text; `CHANGELOG.md` `[Unreleased]` gains one
    entry. *Check:* `npm run docs:check`.
11. **The full battery is green and the ceilings held:** `npm run lint` (0 errors, **≤ 33** warnings) ·
    `typecheck` · `build` · `npx vitest run --no-file-parallelism` (baseline 871 files / ~11,158 tests /
    1 skip — report actuals) · `npx vite-node scripts/check-bundle-budget.ts` · `docs:check` ·
    `automation:check` · `automation:artifacts:check` · `agent:parity:check` · `ui:contract:check` ·
    `npm run test:e2e:agent-run`. **Never** `test:e2e:agent-run:live`.
12. **Agent parity is untouched.** No editor command is added, removed or re-keyed, so no
    `agentCommandParityDecisions.ts` row moves (`docs/agents/spec-authoring.md:56-88`). *Check:*
    `agent:parity:check` green with an empty diff on that file — say so explicitly.
13. **Every §7 mutation was performed, produced the named red, and was restored byte-identically** with
    a recorded `sha256`. *Check:* the report quotes the failing assertion text for each.

## 7. Verification

**The mutation script. An assertion that has never been red is not a proof.** For each: make the exact
edit, run the named command, confirm the named red, then **restore byte-identically** and record the
file's `sha256`.

- **M1 — class derived from the name instead of the table.** Replace the
  `agentToolSurfaceV1(tool).stepCapabilityClass` lookup with a hard-coded `'layer-properties'`.
  **Expected red:** criterion 2's
  `expect(manifest.capabilityClasses).toEqual(['inspect-document', 'layer-properties'])`, received
  `['layer-properties']`. Proves the class is read, not guessed.
- **M2 — an `Array.prototype` method over the audit.** Replace one hand-rolled loop over
  `audit.compiledSteps` with `audit.compiledSteps.map(…)`. **Expected red:** criterion 1's
  null-prototype test throws `TypeError: audit.compiledSteps.map is not a function`. **If it does NOT
  go red, the fixture is not null-prototyped and criterion 1 is vacuous — fix the fixture, do not
  accept the green** (`agentProcedureWorkspacePolicyV3.ts:100` is what makes this real).
- **M3 — the card trusts the declared manifest.** Render `envelope.declaredManifest` instead of the
  recomputed one. **Expected red:** the `ProcedureProvenanceCard.test.tsx` case supplying an envelope
  declaring `capabilityClasses: ['inspect-document']` for a mutating procedure — the card shows
  `inspect-document` alone and the discrepancy line vanishes. Proves the file's claims are decoration.
- **M4 — unreadable policy renders clean.** Return `clean: true` on the unreadable branch of
  `diffAgentProcedureProvenanceAgainstPolicyV1`. **Expected red:** criterion 5's
  `expect(diff.clean).toBe(false)` — the exact false assurance this lane exists to avoid.
- **M5 — the digest is not passed.** Call
  `admitAgentProcedureVersionedWorkspacePolicy(envelope.procedure)` with one argument. **Expected red:**
  criterion 6's tampered-envelope test stops seeing `digest-mismatch` and admits the edited procedure.
  Proves the integrity check is wired rather than described.
- **M6 — the card mounts statically.** Replace `lazy(…)` with a static import; rebuild and re-run the
  gate. **Expected red:** the module leaves `agent-learn-lazy/`. **Report the measured number either
  way**: if the gate stays green, say so and state that the lazy boundary is then a byte-attribution
  choice rather than a gate requirement — §1.8's hypothesis dies either way and which way is a finding.
- **M7 — the export disclosure stops naming the text.** Delete `manifest.humanAuthoredText` from the
  pre-download disclosure. **Expected red:** the new `ProcedureSkillLibraryPanel.test.tsx` case
  asserting the four kinds are named. **Beware the equivalent mutant:** if the copy alone carries the
  proof and the inventory is decorative, this survives — neutralise the copy assertion too and report
  which single guard was carrying it. The same caution applies to M1/M2, which sit over a type-level
  lookup *and* a runtime prototype: if removing one leaves the suite green, neutralise the other and
  report which was load-bearing rather than concluding the guard is unnecessary.

**What this proof does NOT establish — restate each as a non-claim, in your own words:**

- **No signature, no author, no trust.** Nothing here establishes who made a file. The envelope digest
  and the expected-digest field establish only that bytes did not change between two points; an
  out-of-band digest is the only version of that with content, and the app cannot verify the sender is
  who they say. If any shipped copy reads as "verified author", the copy is wrong.
- **The policy diff enforces nothing.** It compares an imported procedure against a preference that
  governs a different surface (§1.6c). A `block` row does not block; the V3 workspace's own
  per-mutation review is what gates execution.
- **The manifest describes the *file*, not the *outcome*.** Worst-case counts are compile-time bounds;
  nothing predicts what the edits look like, and no AX lane measures photo quality (north star §9).
- **`humanAuthoredText` is not a privacy guarantee.** It inventories the free-text fields V3 defines
  today; it does not prove nothing identifying is encoded elsewhere — which is exactly why it is shown
  rather than filtered.
- **A green `npx vitest run` says nothing about the Playwright `shipped`, `live` or `agentic` configs**,
  and the billed live config was not run at all. **The bundle measurement is one build on one machine**:
  it attributes bytes to a family, it does not prove any later AX lane fits.

## 8. Risks / known failure modes

1. **`.map` on the audit throws in production but not in a lazy unit test.** Audit arrays have no
   prototype (`agentProcedureWorkspacePolicyV3.ts:100`); a hand-built fixture has one. The fixture must
   null-prototype its arrays or M2 is an equivalent mutant and the card crashes for the first real
   importer. The single most likely way to ship a broken card.
2. **Reviving the dead audit renderer.** `ReviewedProcedureWorkspaceV3Audit` (`:1559-1772`) renders
   nearly the card this lane wants, a hundred lines away in a file the lane is editing. It is dead,
   legacy-shaped (`:1595`), and mounting it would put a second uncontrolled projection on the surface.
3. **Over-promising in copy.** Three invitations: "verified" for a digest, "blocked" for an advisory
   row, "no gaps" for an unreadable policy. M3/M4 cover the last two; the first is a review rule — keep
   the word *digest* and never the word *signed*.
4. **The envelope becoming a fourth procedure version.** The pull toward adding
   `'agent-procedure-envelope-v1'` to `ordinaryVersion`'s literal set
   (`agentProcedureVersionedWorkspacePolicy.ts:143-148`) is strong and wrong: that file is hardened
   against hostile proxies and its closed set is the reason. Unwrap outside; admit unchanged.
5. **Moving the byte fence "because the envelope is bigger".** It is not: a few hundred bytes against a
   document already capped at 262,144. If a real file trips `:423`, the file is too big.
6. **`vite.config.ts` scope creep.** Owned for `MANUAL_CHUNK_SOURCE_PINS` additions only; a dead pin
   fails `evaluateSourcePathPinExistence` (`check-bundle-budget.ts:398-417`), so add pins **after** the
   files exist and add nothing else.
7. **Splitting to save bytes.** Three small modules behind a lazy boundary can cost more than they save
   (`docs/agents/bundle-audit.md:49-52`). If the measurement says so, **report the number and ask** —
   do not silently inline into `agent-lazy` and do not raise a fence.
8. **Assuming the policy is readable.** `loadAgentOperationPolicyV1` resolves unreadable on a browser
   blocking storage (`agentOperationPolicyStore.ts:38-45`) — the likeliest state for a first-time
   importer in a private window.

## 9. Report

Return, in this order:

1. Diff summary per file, plus an explicit statement that
   `agentProcedureVersionedWorkspacePolicy.ts` and every `agentProcedureWorkspacePolicy*.ts` are
   untouched.
2. **What already ships**, from your own reading — import (textarea, file route, both byte fences),
   export, the review door, the audit re-check, the documented round trip — with true `file:line` for
   each, and the sentence "the round trip is not this lane's delta".
3. The **known leak** as you found it: the four free-text kinds and the exact copy you shipped.
4. Your **signing recommendation as landed**. This spec recommends dropping it: if you agree, say what
   you shipped instead; if you disagree, say why, and stop before building it.
5. Your **sanitization recommendation as landed**, with the digest-continuity argument in your words.
6. The **seven mutation results (M1-M7)** with quoted failing assertion text — or, where one did not go
   red, that fact and which guard carried the proof. Do not paper over a survivor.
7. The **two gate outputs quoted verbatim** (baseline, closing), the five-row delta table, the emitted
   `dist/agent-learn-lazy/` path and gzip size, and its absence from `dist/precache-manifest.json`.
8. The **full battery result** with actual lint warning count and Vitest file/test/skip counts, and an
   explicit statement that `test:e2e:agent-run:live` was not run.
9. The exact **`PLAN.md` paragraph**, in the `## Agent-experience AX32 — <title> (2026-08-27) ✅` form;
   then **every deviation** blockquote restated; then **every §7 non-claim** in your own words.
10. **Findings handed off, not fixed**: the dead `ReviewedProcedureWorkspaceV3Audit` (§5.7), the
    "21 vs 23 operation classes" drift (§5.8), and anything else you deliberately left alone.

---

## Deviations recorded on implementation (2026-08-28)

> **DEVIATION (implementation, 2026-08-28): `main` moved between the spec's read and this lane's
> read, so most `file:line` citations above have drifted by a handful of lines** (for example the
> info line documented at `ReviewedProcedureWorkspaceV3.tsx:2147-2151` was at `:2172-2176` by
> implementation time, and `ReviewedProcedureWorkspaceV3Audit` had moved from
> `ReviewedProcedureWorkspace.tsx:1559-1772` to `:1592-1785`). Every citation was re-derived by grep
> before acting on it, per binding rule 4. No cited *fact* was wrong — only line numbers.

> **DEVIATION (implementation, 2026-08-28): the inherited `agentProcedureProvenanceV1.test.ts` fixture
> had a real, pre-commit bug this lane found and fixed, not a spec deviation but worth recording as a
> system property.** `agentProcedureV2.ts`'s `allRolesReferenced` (the V2 compatibility oracle
> `compileAgentProcedureV3` round-trips through, `agentProcedureV2.ts:182`) requires every declared V3
> role to be the target of at least one `call` node, and V3's only `call` tool
> (`gimpshop.set_layer_properties`) is always a mutation (`agentToolSurface.ts:153`). **A real admitted
> V3 procedure can therefore never be inspect-only** — five of the inherited test's fixtures declared a
> role no body node referenced, so `admitAgentProcedureWorkspacePolicyV3` rejected them with
> `compilation-rejected` regardless of the manifest logic under test. Four were fixed by narrowing the
> fixture's declared roles (or adding the missing reference) so real admission succeeds; the
> "inspect-only, `mutating === false`" case (criterion 3) is fixed by building its `(procedure, audit)`
> pair directly — `procedure` via the real `parseAgentProcedureV3` (which, unlike the full admission
> path, does not enforce `allRolesReferenced`) and a hand-built `audit` in the same shape
> `admitAgentProcedureWorkspacePolicyV3` would have produced — since that specific input shape is
> real-world unreachable through the live admission pipeline. See
> `src/lib/automation/procedure/agentProcedureProvenanceV1.test.ts`'s `inspectOnlyFixture()` and its
> doc comment.

> **DEVIATION (implementation, 2026-08-28): §3.4's "drop the envelope half takes it to ~4.7 kB" forecast
> was measured, not assumed, and the saving is smaller than that framing suggests.** Disabling both
> `agentProcedureEnvelopeV1.ts` call sites (the shell's admit-time unwrap and the export button's
> wrapping) and rebuilding measured on-demand Agent Run at **302.85 kB** gzip against this lane's full
> **303.42 kB** — a **0.57 kB** saving, not the ~0.9 kB the forecast's arithmetic implied. Dropping the
> envelope leaves the family **4.26 kB over baseline**, still more than double the 2.0 kB stop line. The
> manifest-plus-card feature (not the envelope) is the dominant, unavoidable cost. This lane did not
> drop the envelope on the strength of that number — see §9 of the report for the reasoning.

> **DEVIATION (implementation, 2026-08-28): M6 falls the *opposite* way from a naive reading, and
> surfaces a second, more important finding.** Replacing the `React.lazy(...)` card boundary with a
> static import and rebuilding did **not** move the module out of `dist/agent-learn-lazy/` — the
> `MANUAL_CHUNK_SOURCE_PINS` entry, not the lazy boundary, is what keeps it there, and the gate stayed
> green with a negligible byte change (303.23 kB vs. 303.42 kB). §1.8's hypothesis (that the lazy
> boundary is what keeps this off the precached path) is therefore not quite right: the pin is doing
> that work. **What the static import *did* introduce is a Rollup "Circular chunk: agentRunReplay ->
> agent-learn -> agentRunReplay" build warning**, absent with the lazy boundary restored — a real
> structural argument for keeping `React.lazy` here that the spec's own M6 write-up did not anticipate.
> The mutation was restored byte-identically (sha256 recorded in the report) after the measurement.
