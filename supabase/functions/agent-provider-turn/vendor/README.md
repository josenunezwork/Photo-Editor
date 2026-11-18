# `agent-provider-turn/vendor/` — the generated provider-turn core

Two generated files, imported by `../logic.ts` and executed by `../vendor.test.ts` under Deno:

| File | What it is |
|---|---|
| `hosted_agent_turn_core.mjs` | An esbuild bundle of `src/lib/automation/provider/hostedAgentTurnCore.ts` and its whole import graph, in ESM, platform-neutral. |
| `hosted_agent_turn_core.d.ts` | The hand-maintained Deno-facing declaration for that bundle's exports. |

**Never hand-edit the `.mjs`.** It carries the same generated-file rule as `docs/generated/`
(ADR 0029 § "The proxy reuses the companion's cognition byte-for-byte"), and `deno.json` excludes
this directory from `deno fmt` and `deno lint` so a formatter cannot rewrite it either.

## Regenerate

From the repository root, with the npm dependencies from that revision's
`package-lock.json` installed:

```bash
npx -y deno@2.5.6 task --config supabase/functions/deno.json bundle:agent-provider-turn
npx -y deno@2.5.6 task --config supabase/functions/deno.json verify
```

The task is `bundle:agent-provider-turn` in `supabase/functions/deno.json`; it pins
`npm:esbuild@0.25.12`, builds with `--format=esm --platform=neutral`, defines
`process.env.NODE_ENV` as `"production"`, and writes the banner that is line 1 of the output.
`docs/HOSTED_DEPLOYMENT.md` § "Regenerate and verify" is the deploy-time procedure.

After regenerating, update the pinned digest in `scripts/check-vendor-bundle-digest.ts` in the
same commit — that pin is what makes a silent edit of the bundle fail the unit gate. Update the
`.d.ts` too if the source's exported surface changed; `vendor.test.ts` pins the constants it
declares.

## Provenance

The bundle entered the tree in `bb79b680` (2026-08-13, the hosted proxy).
The build immediately before the ADR 0156 refresh reproduces byte-for-byte from
`720b2f637` using the task above. Rebuilding from a later revision includes every
intervening change in the source import graph. To verify an older artifact, use
the source revision that generated it.
