# Catalogue keep-size verification

## Pre-mortem

1. A retry could change an already-written photo. The retry requires the CLI opt-in and an enlargement-only hold. The procedural controls compare the no-flag and successful first-pass results, and the matched batch compares full rows and output hashes on the same inputs.
2. A unit replay could skip worker serialization or the CLI. The eight saved mailbox JPEGs enter the shipped CLI, which writes verified PNGs and editable projects. The integration test also opens the embedded Look.
3. A fill guard could catch ordinary products. The four local cases assert the number of `runLocalMethod` calls. The batch records seven eligible same-size holds, one ineligible hold, and 49 exact controls.
4. A neighboring label or mark could be altered by a new pixel-write path. The retry calls the existing v6 method with its required source-preservation check and the same source and matte evidence. It adds no mask operation or preview/Keep route. The 1:1 checks show the existing logo replacement on c12 and c21 and retain the door labels and hardware in view.
5. An unrelated quality change could confound the result. The two CLI arms use the same Look, source bytes, mark learning and decoder settings. Only the same-size retry can account for the seven additional deliveries.
6. The forecast fill and counts could be mistaken for thresholds. The comparison uses observed baseline eligibility, exact hashes, dimensions and native scale. The receipt carries observed fill.
7. Model order or visual rubric bias cannot affect the framing comparison because it uses deterministic geometry and file hashes. No provider handles the photo batch.
8. The measured gain could be hidden by benchmark noise. The comparison re-reads output SHA-256 values, records per-photo transforms and carries no stochastic judge verdict.
9. The extra pass could hit packed-worker size or latency limits. The change adds no packed-worker bytes or model calls. It executes at most one additional local method pass per eligible photo. The proof records complete command wall time for both arms.
10. The result could be lost when the worktree is pruned. The committed receipt carries the input, output and Look hashes, comparison counts and browser measurements.
11. Held-out data could be discovered by a traversal. Staging reads the eight requested SHA filenames and the named files from the previous 57-photo development index. No photo folder is listed or globbed. Verification scripts reject held-out paths.
12. A green test could miss the retry. The synthetic wrapper asserts one or two real `runLocalMethod` invocations per case. Seven CLI rows record `fallback: keep-size` and each archive is verified against its own Look binding.
13. The lane could grow past the card. The implementation uses the installed framing policy. Enlargement caps, shared framing code and interactive Ask entry points are outside the diff.
14. A browser port could already be occupied. The one Chromium pass uses an OS-selected loopback port and Vite strict-port mode. Both processes close in the script's cleanup.
15. A paid receipt or raw photo could leak into the lane. The comparison is local-only, with empty engine settings and IS-Net download disabled. Only hashes and measurements go into Git.
16. A CLI opt-in could be reported as a default gain. All seven recovered deliveries used `--allow-smaller`. The existing entry points and default Look policy are exercised by the controls.
17. Runtime tests could pass with a broken worker receipt type. Both application and script TypeScript checks cover the worker-to-journal result.

## Observed result

The archived Look failed current admission because of stale helper and check digests. A re-authored copy differed from it only in those ten digest fields. Both matched arms used the re-authored Look and all 57 original SHA-256 bindings matched the archived development run. The archived run differed on PNG digest or status for 32 controls. Against current baseline `72471fc1d`, all 49 control rows and all 60 of their PNG and editable project files were byte-identical.

The opt-in baseline wrote 30 and held 27. The candidate wrote 37 and held 20. Both exited 2 for a completed partial batch, with zero provider requests or spend. The seven new outputs are 1000 × 1000 at scale 1.0 with canvas fill of 48.3–65.4%, or 56.8–76.9% of the span available inside the Look's 7.5% margins. C24 stayed held with an identical row and no output. Command wall time, including the shared slot wrapper, was 53.43 s before and 54.99 s after. The sample is too small to estimate operator time saved on 500 photos.

At 1440 × 900 and device pixel ratio 1, Chromium displayed the c12 and c21 sources and outputs at 1000 × 1000 CSS pixels. I saw more even white space around each product, intact visible doors, labels and locks, and slight softening of fine lettering after fractional-pixel placement. The report showed the keep-size advice for c24 and opened its original by keyboard. The changed samples were 1 MP. The six inputs at 12 MP or more belonged to the unchanged controls.

Raw local artifacts and 1:1 screenshots are in `.tmp/keepsize-proof/`. The committed [receipt](keepsize-receipt.json) contains the per-photo details.

## Checks

- The red run on the pre-change code failed ten new expectations. The focused catalogue run then passed 77 tests in six files.
- `npm run verify:quick` passed both typechecks, lint and 327 tests in 31 files. The standalone `npm run typecheck:scripts` also passed. The verifier excluded fixture directories from its file discovery.
- `npm run engine:guards -- packing` passed 11 selected tests in two files. The remaining 14 tests were outside the packing selection.
- The first combined engine run passed 2,748 of 2,750. The LayerProgram native-Keep test timed out and the Stop-settlement test received HTTP 409. The two files passed in isolation on the baseline and lane, 52/52 in each. A combined rerun at four workers passed 720 runtime tests in 52 files and 2,030 worker tests in 153 files.

## Decisions

As decided by the planning session under the owner's delegation, `--allow-smaller` may keep an eligible product at native scale on the requested canvas after an enlargement-only hold. A genuinely smaller source still uses the existing smaller-frame retry, and a same-size retry only writes after the existing Look checks pass.

Report achieved fill as the largest of the product's width and height fractions on the actual canvas. Eligibility still uses the Look's existing threshold relative to the span inside its margins.
