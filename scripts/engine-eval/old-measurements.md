# What the old measurements showed

Between 29 November and 3 December 2026 each change to the removal engine and the catalogue tools came with a file of raw results, and some came with a script that was used once. Those files are no longer in the tree. This page keeps what each one showed.

To read one, take it from the last commit that had it:

```sh
git show 3460a750a6:scripts/engine-eval/g1fast-receipt.json
```

Reports with their own page keep their findings there: the reports in [`scripts/catalogue/proof/`](../catalogue/proof/) and [`identity-receipts/`](identity-receipts/), and [physics-v2.md](physics-v2.md).

**The 94 cases** are 14 saved removals, 52 made cases (v1) and 28 made cases with real shadows and JPEG wear (v2). **The 60 catalogue outputs** are ten photos, three times each, through a Saved Look and through a role program.

## Changes that left the saved outputs alone

These files compared every output byte for byte with main. None found a difference, except the last row, which tests the check itself.

| File in `identity-receipts/` | What was compared |
| --- | --- |
| `achromatic-caption-landing`, `c4i10-landing-identity`, `c5i10-landing`, `g2harden-landing`, `n7tone-landing`, `p35compexact-landing`, `p35fix-landing`, `r3frameid-landing`, `r3ground-grounding-landing`, `removal-competition-retained-frame`, `spatial-adjustments-landing`, `ask-lifestyle-v-landing` | The 94 cases |
| `catalogue`, `c5i10-catalogue`, `r3ground-catalogue` and `competition-receipts/catalogue` | The 60 catalogue outputs |
| `competition-receipts/identity` | The 94 cases, and every candidate behind the chosen draft |
| `physics-v2-receipts/identity-v2` | The 28 v2 cases |
| `landing-one-pixel` | One changed pixel in a 1024 × 1024 picture was reported |

Three full comparisons never finished: `g2harden-nightly-timeout` and `p35compexact-nightly-timeout` ran out of 15 minutes while LaMa was filling, and `p35compexact-nightly-interrupted` was stopped by hand. They prove nothing either way.

## Changes that were held back

| File | Finding |
| --- | --- |
| `identity-receipts/r3ground-combined-landing` | Grounding and the texture check together changed 62 of the 94 cases and lost 59 drafts. Grounding alone changed none (`r3ground-verification` has the tests of both). |
| `identity-receipts/n6flux-verification` | Filling by boundary flux raised the mean error in five groups of cases. |
| `identity-receipts/b11-perspective-qualification` | The perspective report has the reasons. 31 of 36 JPEG exports passed and 5 were held. |
| `rail-extrusion-evidence` | Continuing rails through a mark changed 2 of 28 v2 cases, both for the better (error 45.3 to 41.9 and 10.2 to 4.2), and none of the other 66. It stayed blocked because the first trial's placements were lost. |
| `paid-return-receipt`, `paid-fix-receipt` | The paid repair was tested only with stand-in replies, because no provider session could be opened. No cell failed at native size, and nothing was spent. |
| `catalogue/proof/hardwareToneResults` | Matching tone by the metal parts clipped no new pixels in three sets of photos and met every goal in one. In the other two it missed the color goal and gave up on photos it should have taken. Held. During this work a separate scan of picture sizes opened the headers of sealed test files by mistake. None of those pictures was loaded. |
| `catalogue/proof/classCascadeVerification`, `classCascadeRequalification` | The first run was blocked because none of 43 drafts was ready for a shop. The second run was cleared for unattended release because it holds such drafts back. Still none of the 43 passed. |

## Changes that helped

| File | Finding |
| --- | --- |
| `competition-receipts/g08-b04-test` | Small repairs on 72 damaged and 12 sound cases, with a stand-in for the paid service: 11 repairs were accepted, the mean error fell by 46% and no case got worse. Before it, 5 had. |
| `identity-receipts/n6flux2-verification` | With a check in front, boundary flux lowered the mean error over 85 cases from 15.85 to 14.76 and raised it in no group of cases. |
| `g1fast-receipt` | Solving for the mark's color took 394 ms instead of 918 ms at the median of 80 made cases, with the same pixels. |
| `measured-removal-sham-receipt`, `measured-removal-real-receipt` | Main edited 4 of 24 pictures that had no mark. The change edited none, and the 144 pictures with a mark came out the same. |
| `guard-p33safeland-receipt` | Writes next to the mark: failing cells went from 29 to 0 on the host and from 60 to 12 in the worker. |
| `guard-p17fix-receipt` | The step before it: 0 of 432 host cells failed and 12 of 447 worker cells were left. |
| `guard-pixel-receipt-e68f9b9f3`, `guard-census-receipt-e68f9b9f3` | The state before both: 29 of 429 host cells and 60 of 447 worker cells failed. Of the guards' conditions, 545 never came true in 119 cases. |
| `identity-receipts/bridgeprotect` | White bites into the product fell from 163,716 pixels to 0. |
| `identity-receipts/grainfix` | Added grain no longer decides which fill wins. It had changed the winner in two cases. |
| `identity-receipts/c4i2-periodic-donor`, `c4i2b-periodic-donor-fallback` | Copying a repeating pattern could copy locks and door numbers. It now checks the pattern's phase, and uses the other fill when the check fails. |
| `identity-receipts/c4i4-opaque-context` | Filling from opaque surroundings cut the error beside a transparent border from 86.0 to 0.15. |
| `identity-receipts/c4i5-donor-exclusion` | Pixels cloned from a marked neighbor went from 224 and 560 to 0. |
| `identity-receipts/c5i10-verification` | A single seam can be rebuilt across an opaque mark. None of the 94 cases needed it, so only tests show that it works. |
| `identity-receipts/c4i10-marked-spot-heal` | 1, 4, 5 or 12 marked spots heal in one draft. All four counts were refused before. |
| `identity-receipts/spatial-adjustments`, `spatial-adjustments-s32` | Blur and clarity inside a small area now read the pixels around it, and match the full-frame result byte for byte. |
| `identity-receipts/c5i3-tone-captures` | Copies of one photo count once when a set's tone is measured. |
| `identity-receipts/phase-stable-tone` | The tone step kept the 94 cases and the 60 catalogue outputs. One long test ran past its time limit. |
| `identity-receipts/catalogue-approved-baseline` | Product bottoms in a set differed by 1 pixel instead of 164 at a height of 640. |
| `identity-receipts/achromatic-caption-grounding` | A black, white or gray caption that is named in the wish can be found without a click. When shadow, print or a swatch could be meant, Ask asks for the place. |
| `identity-receipts/neutral-overlay-grounding` | The search for see-through gray marks ran on 10 of 24 pictures and settled none of them. It left the 94 cases alone. |
| `identity-receipts/ask-scene-pick-overflow` | With more things in a scene than Ask can list, it asks again instead of guessing. |
| `identity-receipts/ask-lifestyle-v-worker` | 52 of 52 cases gave a draft, with nothing painted outside at full size. |
| `identity-receipts/perspective-full-view`, `perspective-straighten-development`, `perspective-straighten-compound-development` | Straightening took the worst measured lean in one large photo from 4.06° to 0.18°. It can keep the full view or crop, and can be joined with other edits in one wish. |
| `oqcompound-receipt` | Two wishes with several parts both gave drafts. One kept some tilt and a sliver of hallway. |
| `recolor-route-receipt` | Recoloring landed as an improvement, not as solved: 93% of the metal parts kept their color against a goal of 98%. |
| `logo-speck-dev-receipt`, `logo-reland-dev-receipt` | The place for a logo was measured in 78 of 80 tries. Nothing was painted outside it. |
| `identity-receipts/archive-alpha-salvage`, `openaialpha2`, `paidtrace1` | Saved paid replies now say how many pixels are see-through, requests ask for an opaque picture, and the log says why a paid repair was not offered. |

## Scores to compare with

| File | Finding |
| --- | --- |
| `independent-truth-main-40bf5141d` | Mean color error of main on the test half of 168 cases: text 6.6, caption 6.5, engraving 10.3, badge 11.3, logo 14.9, sticker 30.2. With the mark still on: 12.4, 17.0, 30.3, 17.9, 24.2, 63.6. |
| `physics-v2-receipts/main-9884b1b3e`, `grounding-9884b1b3e`, `guards-9884b1b3e`, `calibration` | The scores in [physics-v2.md](physics-v2.md). |
| `identity-receipts/p35fix-verification` | Of 94 winners, 87 came from the matching ring around the mark and 7 from removing the mark itself. |
| `competition-receipts/memory` | Three candidates at once used 503 MB at most, in containers of 512 MB each. |
| `competition-receipts/browser`, `competition-receipts/tests` | One recoloring gave a result to keep; the script failed only because it looked for an older button name. The same 23 tests failed on main. |

## Catalogue trials without a page of their own

| File in `catalogue/proof/` | Finding |
| --- | --- |
| `artworkAlphaClearance` | The clear space around a placed logo is measured from the logo's real pixels. A product that touched it was held. |
| `feasibilityAdmission` | Sorting 80 made removals took under 2 ms each. It sent none of them to "cannot be done", and sent all 20 made impossible ones there. |
| `generatedCleanPlatePreflight` | 48 photos were ready to send and nothing was sent. |
| `heroSpecReceipt` | Settings read from one example photo gave fewer warnings than settings by hand (40 against 66), but all 14 photos were held either way. |
| `proportional-mark-receipt` | A logo can be sized and placed in proportion to the photo. Old settings in pixels gave the same output. |
| `releaseParityReceipt` | On 142 photos the one-step release gave the same rows as the steps by hand: 66 released, 76 held. |
| `shopReadyReplayResults` | The automatic check for "ready for a shop" agreed with a person on 7 of 8 photos and caught both cloned parts. |
