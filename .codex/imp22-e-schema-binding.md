# IMP22 Lane E — Provider-schema binding, compile-locked (finish IMP21-E)

**Read `.codex/imp22-common.md` first**, then `agentToolSurface.ts` in full, the IMP21 Lane E
final report section of `PLAN.md`, and `AGENTS.md` §"Automation boundaries". Branch: `imp22-e`.

## 1. Why this lane exists

IMP21-E's honest closing statement, recorded in `PLAN.md`:

> IMP20's Lane A defect class is structurally impossible going forward; the Lane C class (a
> parameter landing on the wrong tool's schema) remains **test-detected rather than
> compile-prevented.**

The Lane C defect was real and expensive: Color Range's `combine`/`criterion`/`feather` landed
on `AGENT_PROVIDER_PHOTO_ACTION_SCHEMA` instead of `AGENT_MANAGE_SELECTION_SCHEMA`, shipping a
feature unreachable through the provider surface, under green gates. `AGENT_TOOL_SURFACE_V1`
now *carries* each tool's provider schema, but the schema constants in `agentProviderTurn.ts`
are still free-standing objects that the table *references* — nothing stops the next lane from
editing the wrong constant, which is precisely how the defect happened.

**Three lanes (A, B, C) are editing those schema constants concurrently right now.** This lane
closes the hole they are all walking past.

## 2. What you are building

Invert the ownership: each tool's provider schema is **defined at its `AGENT_TOOL_SURFACE_V1`
entry**, and `agentProviderTurn.ts`'s exports become derived readers over the table. After this
lane, "edit tool X's schema" has exactly one location, and that location is keyed by
`AgentToolNameV1` — a parameter physically cannot land on another tool's schema without editing
another tool's entry.

Method — behaviour-preserving, prove it, same discipline as IMP21-E:

1. **Survey first.** List every exported schema constant, every import site, and which table
   entry references it. Write it down before editing.
2. **One schema per commit** where the wiring differs; batch identical mechanical moves. Gates
   green after every commit.
3. **Public API stable.** The exported constant names in `agentProviderTurn.ts` are imported
   across the tree and pinned by tests — keep them as `export const X = AGENT_TOOL_SURFACE_V1['gimpshop.y'].providerSchema`-style
   readers. Do not chase call sites.
4. **Byte-identical wire.** The serialized schema the provider receives must not change — pin it
   with a snapshot comparison before you start (serialize all schemas, commit the fixture, prove
   equality after). A restructure that changes the wire is a failed restructure.
5. **Keep the guard tests.** The provider-schema assertions in `agentProviderTurn.test.ts` stay,
   verbatim where possible — a type can be widened by a later edit; a test cannot be silently
   satisfied. Belt and braces, same as IMP21-E's ruling.
6. **Declination rule.** If some schema genuinely cannot move (shared sub-schema, circular
   import, type erosion), decline it with the reason recorded. A goal-family or shared-fragment
   constant may legitimately stay shared — say which and why.

## 3. The acceptance proof

Demonstrate, the honest way: pick one tool, move one of its parameters onto a *different*
tool's entry, and show what fails — ideally a compile error, at minimum the schema snapshot
test. Then restore it and say you did. State plainly which defect classes are now
compile-prevented vs test-detected; do not claim "fully derived" unless it is literally true.

## 4. This lane merges LAST

Lanes A, B, C are adding schema content concurrently. You merge after all of them and fold
their additions into the table-owned form at merge time. Do not anticipate their content; the
orchestrator hands you their deltas. Your pre-merge work happens against today's `main`.

## 5. Files

**Own (restructure rights):** `agentToolSurface.ts`, `agentProviderTurn.ts`, their tests, the
new schema-snapshot fixture.

**Do not touch:** `agentCommandParityDecisions.ts` (one-way rule), `agentCapabilityCatalog.ts`,
budget constants, per-tool executors, any lane A/B/C/D-owned module, `playwright.config.ts`.

**Parity: exactly unchanged** at your branch point (408 · 170 · 159 · 79). This is a
restructure; if parity moves you changed behaviour — revert.

No new ADR — no authority changes. If you conclude otherwise, stop and say so.

## 6. Verification

Six gates after **every** commit. RULE 1's three files after every commit that touches a schema.
Then the authorized wider run: `npx vitest run src/lib/automation/agent`.
No Playwright, no build, no full suite.

Final message: the survey, the byte-identical wire proof, the moved-parameter experiment and its
failure mode, what is now compile-prevented vs test-detected (the IMP21-E sentence, updated
honestly), and any declined schemas with reasons.
