# RH1 Playwright consumer audit

Auditor: `audit_playwright`; commands were limited to `rg`, `sed`, `nl`, `ls`, and `git`-safe
read-only inspection. No build, test, Playwright run, or `npm run verify` was executed.

## Config inventory

The root glob `playwright*.config.ts` contains seven configs, matching the spec's claim. Three
additional configs exist under `experiments/` and are intentionally out of the generated-root
relocation surface: their outputs are absolute `/private/tmp/...` paths or experiment-local build
fixtures.

| file:line | exact literal / expression | role | recommendation / pending old → new | found-by |
|---|---|---|---|---|
| `playwright.agent-colocation.config.ts:10` | `outputDir: 'test-results/agent-colocation'` | Playwright test artifacts for RF1 colocation | If `test-results` moves, update → `.artifacts/test-results/agent-colocation`; otherwise retain | audit_playwright |
| `playwright.agent-live.config.ts:44` | `outputDir: 'test-results/agent-run-live'` | Live browser evaluation runner output | If `test-results` moves, update → `.artifacts/test-results/agent-run-live`; otherwise retain | audit_playwright |
| `playwright.agent.config.ts:8` | `outputDir: 'test-results/agent-run'` | Agent Run E2E output | If `test-results` moves, update → `.artifacts/test-results/agent-run`; otherwise retain | audit_playwright |
| `playwright.agentic.config.ts:13` | `const outDir = 'dist-agentic'` | Agentic build output selected by Playwright web server | If agentic output moves, update → `.artifacts/dist-agentic`; otherwise retain | audit_playwright |
| `playwright.agentic.config.ts:18` | `outputDir: 'test-results/agentic'` | Agentic E2E output | If `test-results` moves, update → `.artifacts/test-results/agentic`; otherwise retain | audit_playwright |
| `playwright.agentic.config.ts:43` | `GIMPSHOP_BUILD_OUT_DIR=${outDir}` | Environment override passed to `npm run build` | Must remain coupled to `outDir`; proposed `.artifacts/dist-agentic` follows expression, not a second literal | audit_playwright |
| `playwright.agentic.config.ts:44` | `npm run preview -- --outDir ${outDir}` | Preview reads the agentic build directory | Must remain coupled to `outDir`; proposed `.artifacts/dist-agentic` follows expression | audit_playwright |
| `playwright.config.ts:12` | `outputDir: 'test-results'` | Ordinary Playwright output root | If moved, update → `.artifacts/test-results`; otherwise retain | audit_playwright |
| `playwright.config.ts:38` | `outputFolder: 'playwright-report'` | CI HTML reporter output | If report moves, update → `.artifacts/playwright-report`; otherwise retain | audit_playwright |
| `playwright.docs.config.ts:10` | `outputDir: 'test-results/docs-screenshots'` | Docs screenshot E2E output | If `test-results` moves, update → `.artifacts/test-results/docs-screenshots`; otherwise retain | audit_playwright |
| `playwright.shipped-agent-run.config.ts:10` | `outputDir: 'test-results/shipped-agent-run'` | Shipped static-agent E2E output | If `test-results` moves, update → `.artifacts/test-results/shipped-agent-run`; otherwise retain | audit_playwright |

No root Playwright config imports or extends another config. Therefore there is no inherited
`outputDir`, reporter, `webServer`, or environment override beyond the explicit entries above.
The ordinary config's HTML reporter is conditional on `CI`; locally it emits `list` only. The other
six root configs use `list` and do not create `playwright-report`. None of the seven root configs
references `coverage` or `ai-treatment-runs`. None writes a root `dist` directly; only the agentic
config names `dist-agentic`, and its build/preview commands share the `outDir` variable.

## Experiment configs checked

| file:line | exact literal / expression | role | relocation result | found-by |
|---|---|---|---|---|
| `experiments/cp10/playwright.cp10.config.ts:10` | `/private/tmp/cp10-evidence/runner` | CP10 evidence runner output | Absolute external path; no repo-root relocation | audit_playwright |
| `experiments/cp19-rollback/playwright.cp19-artifacts.config.ts:5` | `/private/tmp/cp19-final-artifact-evidence/runner` | CP19 evidence runner output | Absolute external path; no repo-root relocation | audit_playwright |
| `experiments/cp19-rollback/playwright.cp19-artifacts.config.ts:6` | `/private/tmp/cp19-final-artifact-evidence/results.json` | CP19 JSON reporter output | Absolute external path; no repo-root relocation | audit_playwright |
| `experiments/cp19-rollback/playwright.cp19-rollback.config.ts:5` | `/private/tmp/cp19-rollback-evidence/runner` | CP19 rollback runner output | Absolute external path; no repo-root relocation | audit_playwright |
| `experiments/cp19-rollback/playwright.cp19-rollback.config.ts:6` | `/private/tmp/cp19-rollback-evidence/results.json` | CP19 JSON reporter output | Absolute external path; no repo-root relocation | audit_playwright |

## Risks and reconciliation notes

The seven root configs account for 6 `test-results` consumers (one root plus five subdirectories),
one conditional `playwright-report` consumer, and one `dist-agentic` consumer expressed once and
used by both build and preview. The literal `dist/` mention at
`playwright.agentic.config.ts:11` is explanatory text only and does not create or consume a path.

The proposed destination names above are audit placeholders for the central reconciliation. If the
root agent elects to leave `dist` in place, this audit supports that: no root Playwright config
requires changing standalone `dist`; the agentic suite is independently parameterized. A move of
`test-results`, `playwright-report`, or `dist-agentic` must preserve the shared relative-path
relationship expected by the invoking process and any ignore rules. No generated artifact hashes,
deploy behavior, or runtime behavior were verified here.
