# Brush decline salvage receipt

## Pre-mortem

- A broader parser could change ordinary requests or repair protected artwork. The 24 development prompts exercise `readMarkRemovalRequest` against main. The replay calls `prepareMarkRemovalPatch` 96 times and compares the accepted boxes, RGBA, masks and protected pixels. The focused tests cover malformed and unanchored names and refusal beside touching same-colour hardware.
- A cleared or replaced brush could open an unscoped review, or opening review could send the photo. The Ask tests exercise the decline effect with the current, cleared and stale brushes. Three host cases exercise the handoff with a remembered, offered or absent Engine. The remembered and offered cases capture the exact feathered mask after Send and assert zero captures and worker turns before it. The original direct-Send mutation failed all three selected consent assertions.
- A headless trial could bypass the changed code. The C05 browser receipt exercises Ask with the optional Engine absent and offered. The separate headless evaluator bypasses the Ask handoff and the on-device parser. Its model score cannot qualify these changes.
- Bundling the two changes could hide a regression. Parser and patch identity are measured separately from review and consent. Latency is an observation and the packing guard measures worker headroom. No new model turn or packed program is introduced.
- The evidence could leak held-out data or be lost with the worktree. The salvage reads the numeric receipts for explicitly named development cases and opens no photo fixtures. This receipt records the tested product tree and the private archive paths.

## Decision and source

SALVAGE keeps `ad728d03ea4d0b43a2cb99b3b542a6aab4858037` and `dae9cb13d80de7da5f1bd32275eac3012b6eaeec`. The six product and test files match the tested tree `d0d4599750ec5d38683f29785775076a379a1280`. The empty qualification commit `1b5bb0244757421b740276f6c05e6c354002299b` is replaced by this receipt. A Git merge-tree check against the local `origin/main` at `0bb7b4910` succeeded. The combined tree still needs the integrator's gate.

Corner-anchored logo names accept internal dots and trailing ™ or ®. A declined brushed removal opens the existing review while that request's original feathered mask still resolves. This reverses the exclusion in `5efae0a22` and leaves Send as the person's explicit action. The on-device decline explains that the mark could not be separated and offers retouch tools.

The earlier headless C05 run scored 0/3 and made zero paid image calls. It bypassed the changed code, supplied four boxes covering only the middle of the word while grading the whole word, and hit a resource refusal in the existing worker. The failure was in the choice of qualification path. This lane made no live call because the changes affect local parsing and whether Ask opens a review before Send. Live quality for the exact feathered brush and a browser Keep and Undo remain unverified.

## Archived qualification

- `~/.gimpshop-tools/paid-receipts/brushdecl/replay.json` records 24/24 existing prompt parses matching main. Dotted and trademarked phrases matched all 22 draft boxes and pixel and mask bytes. C05 and C24 declined. The unanchored brand-name phrase drafted on 0/24. Across 88 renders the receipt records zero worse outputs, outside writes, protected-pixel changes and source mutations. The dotted route took 136 ms median and 753 ms maximum on 1000 × 1000 development photos.
- `~/.gimpshop-tools/paid-receipts/brushdecl/browser.json` records Chromium at 1440 × 900 on C05. With no Engine it showed the new copy and retouch help. With an offered Engine it opened review with the mask on both the canvas and thumbnail. There were zero turns and zero external requests before Send. The browser and photo replay were carried forward against the identical product tree.

## Fresh verification

- `npm run typecheck` and `npm run typecheck:scripts` passed.
- The three focused Vitest files passed all 79 tests. The parser and patch file passed 45, Ask truth passed 31 and the host integration passed 3.
- `npm run engine:guards -- packing` passed all 11 selected checks, with 14 tests outside the packing filter skipped. The packing assertions require at least 1,500 characters of headroom.
- The parallel Engine runtime and worker run passed 2,808 tests with five skipped and one timeout in the native-size whole-photo adjustment and generative patch Keep and Undo case. The unchanged case passed in isolation in 5.47 s on the salvaged source and 5.55 s on the original base `9726d017c`. Across the full run and isolated retry, all 2,809 selected cases passed, matching the original qualification's 776 runtime and 2,033 worker passes. The timeout did not reproduce in either isolated run. The timeout and assertions were kept as written.
