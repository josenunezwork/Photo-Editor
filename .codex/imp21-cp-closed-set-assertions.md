# IMP21 checkpoint — closed-set assertions + restore a lost safety proof

**Read `AGENTS.md` and `CLAUDE.md` first.** This is a checkpoint task on `imp21-integration` in
the primary checkout, not a lane. Three failing tests, and **one of them is not a stale
assertion** — read §3 before touching it.

Full suite at the merge point: **612/615 files, 7,960 passing, 2 skipped, 3 failing.**

## 1. `src/lib/automation/agent/agentLayerStack.test.ts`

`expected [ 'rename', 'set-lock', …(11) ] to have a length of 11 but got 13`

Lane A added `add-layer` and `add-adjustment-layer` to `AGENT_LAYER_STACK_ACTIONS_V1`.

Update the literal to the new closed set, **in registry order**, keeping the exact-array form.
Do not relax it to `toContain`, a length-only check, or a comparison against the registry
itself — a test that compares a registry to itself asserts nothing.

## 2. `src/lib/automation/recipe/toolCatalog.test.ts`

`expected [ 'vivid', 'dramatic', …(22) ] to deeply equal [ 'vivid', 'matte-fade', 'sepia' ]`

Lane C widened the carried portable looks from 3 to all 24 built-ins, and pinned the widening in
`aiTreatmentPlan.test.ts` with `expect(AI_TREATMENT_PORTABLE_LOOK_IDS).toEqual(OP_PRESETS.map((preset) => preset.id))`
— a derivation, which is the right shape.

Here, prefer **the same derivation** over re-listing 24 ids by hand: assert the catalog's look
enum equals the preset registry's ids. That keeps the "adding a preset carries it automatically,
or a test tells someone to decide" property. If the catalog legitimately carries a different set
than the registry, then list it exactly and say why in your final message.

## 3. `src/app/AutomationJobCoordinatorProvider.test.ts` — read this fully

Test: *"rejects generic-valid but canary-unsafe grammar and closed-policy looks before preflight."*

```
expected [Function] to throw error matching /supported portable look/i
but got 'Portable AI treatment look snapshot does not match the closed audited policy.'
```

The fixture pairs `presetId: 'clarity-pop'` with a deliberately unsupported look snapshot.
Before Lane C, `clarity-pop` was outside the three carried looks, so it was refused **by id**.
It is now a legitimately carried look, so the id check no longer fires — and the request is
still refused, by the **snapshot vs. audited policy** check instead. The guard held, by a
stronger mechanism than the one it replaced.

So this failure is a genuine behaviour change, not a stale literal, and it has a consequence
the failing message hides:

> **Lane C's widening removed the only end-to-end proof that an *unsupported look id* is
> refused.** That fixture was carrying that coverage, and it no longer can.

Do **both** of these:

1. **Update the existing case** to expect the snapshot/audited-policy rejection it now
   correctly produces. Keep it asserting a *rejection before preflight* — do not weaken it to
   "throws anything."
2. **Add a new case that restores the lost coverage**: a genuinely unsupported look id — one
   that is not in `OP_PRESETS` — must still be refused before preflight, with the
   unsupported-look error. Assert the specific error, not merely that it throws.

If you find that an unknown preset id is **not** refused, stop immediately and report it. That
would be a real defect introduced by the widening and it is exactly what this checkpoint is for.

## 4. Rules

- **Do not edit production code** to make a test pass. If a failure appears to require it, stop
  and report — it means the diagnosis is wrong. The one exception: §3.2 uncovering a genuine
  hole, which you report rather than paper over.
- Do not relax any assertion. Exact literals stay exact; prefer derivations where the source of
  truth is a registry.
- Do not touch `PLAN.md`, `CHANGELOG.md`, or the parity table.

## 5. Verification

```
npm run typecheck
npm run docs:check
npm run automation:check
npm run automation:artifacts:check
npm run ui:contract:check
npm run agent:parity:check
npx vitest run --no-file-parallelism
```

The suite must reach **0 failures**. The parity gate must report
**408 decisions · 170 agent-run · 159 reviewed-local · 79 manual-only**; if it reports anything
else, stop and say so rather than adjusting the parity table.

Do not run `npm run build`, Playwright, or `npm install`.

Final message: each file, the exact assertion changed, the result of §3.2's unsupported-id
check, and explicit confirmation that you changed no production code.
