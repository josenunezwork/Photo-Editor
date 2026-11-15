# Engine candidate choices — implementation and evidence

Implemented on `cx/enginevariants`, from clean baseline `d547403b2`, entirely in this worktree.
Product commits: `ed9f0cae1` and `4829dae34`. Nothing was pushed.

Ask offers a device-remembered choice of one or three engine images. One remains the default.
Three discloses the multiplied image ceiling and time. Both host and worker refuse an unfunded
three-image batch before image dispatch. Human choice requires no model review or selector hold.

OpenAI uses native `n=3`; providers without the native operation use three scheduler-owned calls.
Completed fallback candidates stream independently. The browser verifies each proof before exposing
its pixels. Thumbnails retain full-size image URLs, so hover, arrows and number keys switch the
photo without encoding again. Before uses the shown option. Keep freezes that option, cancels
remaining work, publishes through one existing History command and drops the alternatives.
Try 3 More reuses the original admitted prompt within the same assignment allowance, with task and
intent checks before and after waits. It cannot erase the current results on a refused preflight.

Protocol stays `general-image-v13`. Optional `humanSelection: true` was added to the variants
capability, request and result. Only that request mode uses newline-delimited outcome events and a
final result on the existing variants endpoint. Optional host API additions are
`GeneralImageTaskInput.candidateCount`, `GeneralImageTaskView.humanCandidates`,
`GeneralImageTaskController.tryThreeMore`, and an outcome callback on `imageVariants`.
Old JSON requests and model-selected variant review behavior remain covered by the related tests.
No command ids, shortcuts or persisted project/recipe formats changed.

Shared integration edits are in `AskComposer.tsx`, `GeneralImageTaskPanel.tsx`,
`GeneralImageActionBar.tsx`, `GeneralImageCanvasResult.tsx`, the task controller,
shared protocol/client/types, and worker service/provider/mixed backend. The result view has an
optional chooser slot and uses the new shared URL hook; chooser implementation lives in new files.
ADR 0114 records the human-choice amendment; the integrator may renumber it if another worktree
uses the same number. CHANGELOG contains the user-visible change.

| Verification | Result |
| --- | --- |
| `npm run verify:quick` | PASS: both TypeScript checks, cached lint, 241 related files / 3,043 tests; related tests 24.62 s |
| `npm run lint` | PASS |
| `npm run docs:check` and `npm run comments:check` | PASS |
| Worker/provider/controller focused run | PASS: 82 tests before the final retry regression; final related run includes that regression |
| New Playwright spec, agentic build | PASS: 2 cases, 1440 × 900 and 1280 × 720, 37.6 s including build |
| Private Vite server on 15900, real mouse and keyboard script | PASS: both sizes, cost refusal, hover, arrows, 1–3, Before, Try 3 More, one Keep, Undo |
| Standalone production build | PASS: 24.36 s |
| Bundle fence | PASS: entry 280.48 / 340 kB, boot 655.06 / 700 kB, install 1465.98 / 1510 kB, Agent Run on demand 362.64 / 375 kB gzip; no budget raised |
| `npm run pins` | PASS, run last; inspected four new chunk-collision rows and source hashes; menu and generated command artifacts unchanged |
| Independent read-only review | All reported findings resolved, including proof admission and stale retry intent |

Deliberate break-and-restore evidence is retained in `mutation-*.log`: the host multiplied-spend
guard, worker multiplied-spend guard and candidate-proof publication guard each produced exit 1
when deliberately broken. Restored guard tests passed. Review also added regressions for a refused
third batch preserving existing choices and a new direction preventing an old-prompt retry.

The first related run found three old UI assertions assuming no Options buttons. All three passed
at baseline in a temporary detached worktree (3 pass, 2.19 s), and the updated assertions passed
(3 pass, 2.33 s). They explicitly pin the two choices while retaining the ordinary control limit,
Send placement and tools-row checks. The temporary baseline worktree was removed.

The usual Ask Playwright configuration explicitly disables the agentic build. Therefore the engine
scenario uses the existing `playwright.agentic.config.ts` and its `chromium-agentic` project:

```
E2E_PORT_BASE=16000 npx playwright test tests/e2e/engine-candidates.agent-run.agentic.browser.spec.ts --config playwright.agentic.config.ts --project chromium-agentic
```

That existing configuration owns port 4295 rather than the Agent Run port band. No configuration
or npm script was changed. Private visual checks used exactly port 15900. Both servers and the
owned browser processes were stopped; ports 15900 and 4295 were checked unbound.

Real-photo evidence used the supplied cat photograph (3036 × 4048, 12.29 MP). The existing engine
capture refused the original, with zero image calls, because it admits at most 4,194,304 pixels.
A local 900 × 1200 working copy was inspected at both requested viewport sizes. The combined
candidate memory ceiling is still 8,388,608 pixels. These pre-existing limits are not lifted here.
The mock creates visibly different tints; this proves selection and publication behavior, not
paid-model image quality. No live worker pairing, credentials or paid request was used.

Screenshots and logs are retained locally under `out/enginevariants/`, including
`candidates-photo-1440.png`, `candidates-1280.png`, `original-12mp-capture-refusal.png`,
`browser-check.log`, `playwright.log`, `verify-quick.log`, `bundle.log` and `pins.log`.
Photographs and screenshots containing them are not committed. The Playwright driving script is
under the requested private scratchpad directory. No full unit corpus, full browser suite, gate,
census, release or push was run. There are no unrepaired spec files in this change.
