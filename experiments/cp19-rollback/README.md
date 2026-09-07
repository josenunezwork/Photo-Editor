# CP19 native browser upgrade and compatible rollback

This experiment builds the unmodified standalone application at candidate `389e96d8` and rollback `24a74ead`. The rollback is schema-five compatible; a schema-four binary must fail with `VersionError`. The separately bundled `fixtureProbe.ts` is test-only and is never included in either application artifact.

Run `node experiments/cp19-rollback/build-fixtures.mjs`, then `npx playwright test --config experiments/cp19-rollback/playwright.cp19-rollback.config.ts --list` and the same command without `--list`. Both application artifacts are served serially at one origin, with Chromium service workers blocked solely to force the selected artifact rather than a previously installed cache. Each build's actual SHA is recorded in the evidence. Coordinate the browser slot with the other native verification lanes.

The browser seeds native IndexedDB Library/Jobs version-four stores and two editable 2×2 native snapshots (head plus distinct saved history) in the unchanged tile database. It checks legacy project, example, memory-event and historical Jobs records through upgrade, writes a current named direction and canonical idle series record through candidate production APIs, reloads, and then boots the older compatible application. Rollback inspection and collection must retain unknown new series envelopes without activating them. Future context remains stored and returns an explicit refusal. The actual rollback project UI opens the retained saved-history snapshot.

Evidence is written to `/private/tmp/cp19-rollback-evidence`: full structured data/digests, actual artifact SHAs, browser version, request/write observations, runner results, and Hub/native-history screenshots. Source/probe inspection is distinguished from public UI actions. No providers are called, no project content leaves localhost, and no production files are edited.

## Observed qualification — 2026-09-06

Passed one serial Chromium 149.0.7827.55 scenario, zero retries, 1.9 s test / 2.4 s runner. Both standalone `npm run build` runs passed on Node 26.3.0. Experiment ESLint, strict TypeScript checking, collection and diff checking passed. One initial runner setup attempt exited before launching Chromium because its server command used a repository-relative path from the configuration directory; the final configuration uses its own directory correctly.

- Candidate: `389e96d82a559df8117fe2cebbcebc5fed13986d`.
- Compatible rollback: `24a74ead3361953b44a6df21ce806674430cd5dc`.
- Native Library and Jobs versions advanced 4 → 5; tile database remained version 2. Both old version-four openers returned `VersionError` afterward.
- Native project head and historical snapshot remained editable, with distinct composite digests preserved across candidate save/reload and rollback boot. All native tile-store content retained digest `33480fc30928bef5c68549b787e9a1b723978b49149c7e7a887d612522890465` in this run. Project version records, legacy example/PNG, memory event, and historical Jobs records were retained.
- Candidate production APIs saved an example, named direction and canonical idle series preparation record. Reopening did not advance its work counters, create jobs or append execution events.
- Rollback reported the newer series envelope as one unknown record: `writesEnabled: false`, `influenceEnabled: false`, `overLimit: null`. Its entire row survived both initial boot and explicit inert garbage collection. This proves conservative retention, not understanding of the new `revision` field.
- An explicitly injected future context payload remained byte-for-byte present and returned `{ code: 'refused', reason: 'corrupt-store' }`; legacy example reads remained ready. This is the production storage API's truthful unavailable disposition, not a claim that an unavailable-context message was mounted in the old app UI.
- Initial rollback boot had no user action or mutation probe before readonly inspection. Observed cross-origin requests and browser POST/write requests were both zero; all retained job/series data stayed unchanged. After that check, real project UI clicks opened the saved historical snapshot in the native editor. The reviewed screenshot shows the four colored pixels and its native layer.

The full structured receipt and screenshots are local at `/private/tmp/cp19-rollback-evidence`. These native IndexedDB fixtures use synthetic tiny photos and intentionally inert historical Jobs records. They qualify storage fidelity and native reopening, not photographic quality, performance, execution of a legacy queued job, every historical schema variant, mounted context UX, or service-worker rollback behavior. Service workers were blocked to force loading each selected unmodified artifact at the same origin. No complete release or Node 24 qualification is implied by this bounded run.

## Prepared artifact and cold-install matrix — not run

The four `*-artifacts*` experiment files prepare standalone, hosted and agentic artifact inspection plus a real service-worker cold-install offline Library path. Preparation uses source `827bfd0228c6f0044d726adcfcfbbc303915a6c2`. The artifact triplet and its four browser cases have **not run**: work stopped for the Claude handoff before builds or browser launch. Four cases collected successfully; experiment ESLint and strict TypeScript checking passed. These preparation checks are not artifact or offline qualification.

`build-final-artifacts.mjs` builds each mode into `/private/tmp/cp19-final-artifacts-output`, records the actual source SHA and Node version, runs client privacy inspection, and inventories maintenance precaching and hosted service-worker behavior. Hosted configuration is synthetic and its browser services are locally mocked; no real hosted services or providers are used. `ask-artifacts.browser.spec.ts` checks the shipped Hub Ask entry, initial document/history preservation, provider availability and credential absence in each mode. Its standalone offline case installs the worker before opening Ask, disconnects, and creates, saves, reloads and deletes a native Library document through shipped UI/automation APIs, inspecting native IndexedDB retention and cleanup. It does not qualify cold first-use Ask loading; coordinate that separate behavior with CP17/CP18.

Before running, advance this isolated worktree to the root's repaired final artifact checkpoint and record its exact SHA. Root reported that its later `baa6` pin changes removed static cross-import violations, but bundle budgets remain red: boot 536.06 KiB / 524 KiB and Agent 582.84 KiB / 487 KiB. Those are root-reported results, not results from this matrix. Do not treat the current preparation baseline as the final freeze or skip failed budget checks.

Use the reviewed Node 24 runtime, keep output outside root `dist`, and obtain the coordinated browser/GPU slot before the final command:

```sh
export PATH=/Users/josenunez/.npm/_npx/387698761821791d/node_modules/node/bin:/opt/homebrew/bin:/usr/local/bin:/usr/bin:/bin:/usr/sbin:/sbin
node experiments/cp19-rollback/build-final-artifacts.mjs
npx playwright test --config experiments/cp19-rollback/playwright.cp19-artifacts.config.ts --list
npx playwright test --config experiments/cp19-rollback/playwright.cp19-artifacts.config.ts
```

The three local servers use ports 4239–4241. Browser receipts and runner evidence will be written to `/private/tmp/cp19-final-artifact-evidence`; absence of receipts currently means unrun. Runtime selectors, hosted mock behavior and the offline cleanup path remain unverified until the actual run. CP18 owns the canonical artifact suite; this bounded matrix complements it and does not replace full release gates.
