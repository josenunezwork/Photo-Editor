# Landing guards and the generated pins they read (lv1a, 2026-12-05)

Landing = `landtrain.sh` / `landone.sh`: marker check, photo refusal, changed tests plus 7 fixed guards
(`methodLocalCatalog`, `recipes.surfacePin`, `recipes`, `editorStore.publicSurface`,
`implementation.process`, `installation.contract`, `source-closure`), `workerPacking`, `typecheck`,
`gate:runtime` (includes `typecheck:scripts` and rehearsal subsets), build + chunk evaluation, then
`npm run pins`. `GATE_SCOPE=scoped` is exported.

| Pin | Group | Reader | Kind | Runs at landing? |
|---|---|---|---|---|
| `src/ui/layout/MenuBar.menuTreePin.json` | generated | `MenuBar.menuTreePin.test.tsx` | equality | only when that test file changed |
| | | `askEditorCommands`, `commandPaletteRanking.magic2`, `paletteDisabledReason`, `intentCompiler.phrasingSurvey` tests | data | only when changed |
| `src/lib/automation/recipe/recipes.surfacePin.json` | generated | `recipes.surfacePin.test.ts` | equality | always (fixed guard) |
| `docs/generated/*.json`, `automation-agent-kit/**` | generated | `check-automation-artifacts.test.ts`, `agentKit.test.ts` | byte-copy rule, data | only when changed |
| | | `automation:artifacts:check` | equality | gate only |
| `docs/adr/README.md` | generated (ADR index) | `check-docs-indexes.test.ts` completeness | presence | no: skipped under `GATE_SCOPE=scoped`; gate:full / docs:check |
| `scripts/bundle-baseline.json` | heavy | `check-bundle-budget.ts` | byte match after build | no: gate only |
| | | `check-bundle-budget.test.ts` | synthetic temp repos | when changed; does not read the real pin |
| `scripts/featureProjects/workingSet/editor-source.json` | heavy | `entry.process.test.ts` "checks current released file and metadata pins" | equality with source bytes | no: `skipIf(GATE_SCOPE === 'scoped')`; full/nightly |
| | | `entry.process.test.ts` `workingSetIdentity` | digest shape only | when changed |
| | | `admission.process.test.ts` | copies the pin | skipped without `FEATURE_PROJECT_*` env |
| | | `engine-eval/run.ts`, `scoreScope.ts`, `resume.test.ts` | path names in exclusion lists | n/a |

No landing guard reads a heavy pin's freshness before the landing's final pins step, so nothing heavy
had to move ahead of the tests. Heavy pins are still regenerated at every landing after the tests
(`npm run pins`, full) until lane 4's heavy run takes them over.

## What the lander now does

- A conflict in a generated file or a heavy pin resolves to main's copy (`take_ours`). Any other
  conflict is still a real conflict.
- Before the tests, `npm run pins -- --only generated` and `node scripts/adr-drafts.mjs` run on the
  merged tree. A tree without `--only` gets one full `npm run pins` instead.
- A surface pin (menu tree, recipe surface) that merged cleanly is put back to the lanes' declared
  value after regeneration, so its own test still judges it. A conflicted surface pin keeps the
  regenerated value.

## Assertions moved (none deleted)

1. **Surface-pin equality when two lanes' pin edits conflict.** Before, the second lane was refused
   as a real conflict. Now the pin is regenerated, so at that landing the equality holds by
   construction. Where the check now lives: in each lane's own run of the test, plus the
   regeneration diff in the landing's `.gen` log. When the edits merge cleanly nothing changes: a
   stale lane pin still fails `recipes.surfacePin.test.ts` (dry run `run-one-a`).
2. **ADR index rows.** `docs:check` completeness still requires a row for every numbered record.
   Unnumbered `draft-*.md` files are exempt, because the lander numbers them and adds their rows.
