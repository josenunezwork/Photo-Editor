# Catalogue framing verification

## Pre-mortem

The [pre-mortem](pre-mortem.md) records the checks planned before implementation. The first scheduled run exposed a missed controller condition. Ask installed a retained-frame lookup even for a new plan, and the initial guard skipped placement whenever the lookup existed. K01's first draft matched its off-center census output. The regression test with Ask's lookup shape reproduced the failure in both saved K01 turns and the synthetic edge case. The corrected guard checks whether the lookup returns geometry for the admitted frame. [Regression receipt](retained-lookup.json)

The corrected live run exposed a separate disagreement. The critic flagged jagged lower edges on K01 and assigned a partial verdict. The archived first draft and published result matched byte for byte. At 1:1 the outlines, feet, and logo matched the source, and the entire source raster was present at integer offset (128, 137). The evaluator's simulated user confirmation published the draft after programmatic Keep returned invalid.

## Default Ask route

| Task | Kept square | Cabinet offset | Top / bottom | Native 1:1 |
| --- | ---: | ---: | ---: | --- |
| K01 | 1,262 × 1,262 | 0 px | 12.04% / 11.97% | Pass. The first draft centered the cabinet. The feet and the complete logo remain intact. |
| K02 | 1,174 × 1,174 | 0 px | 12.01% / 12.01% | Pass. The published result matched census6 byte for byte, including the cabinet and logo. |

The K01 planner proposed a union of the cabinet and logo. Local placement converted it to canvas padding using the cabinet's bounds at native scale. K02's planner proposed 15% for a 12% request. The guard left that plan to the existing repair path, which produced the successful padding and published programmatically.

The first drafts appeared at 5.185 s and 5.032 s on the second live run. These are individual observations. Both jobs completed with zero paid image calls, no holds, and $0.00 charged under the $0.50 lane cap. The launcher used the installed Codex CLI build, whose digest differed from its reviewed pin. The selected planner and critic model matched the census configuration. [Live numeric receipt](live.json)

## Verification

- Both TypeScript targets passed. The focused replay and capability digest tests passed 18 tests. The packing gate passed 11 tests with at least 1,500 characters of asserted headroom. The geometry added zero model calls and zero packed worker characters.
- The policy folders passed 798 runtime tests and 2,081 worker tests, with six skips. A previous overlapping run timed out in one native Keep test. The isolated rerun passed with the lane patch and its base flow.
- The census contained four reframe programs. Both K01 turns moved from 95.4 px left of center to 0 px. Both K02 turns matched their own baseline preview and Keep bytes. Both first plans from the initial live run also reached the corrected guard in replay. The 52 worker removal cases contain no eligible frame-only programs and were outside this replay.
- Chromium showed both published files at 100% and fitted to the 1,440 × 900 editor viewport. The result and its native crops were inspected separately. The named source photos were 1 MP. Browser Keep and Undo, 12 MP sources, held-out images, and the full landing gate remain unverified.

## Decisions

An implicit square frame may use the grounded product's bounds for centering and literal spacing when the entire source fits at unit scale. Group placement, ambiguous spacing, scoped edits, and frames with retained geometry continue through their existing paths.

[Offline numeric receipt](offline.json) · [Live numeric receipt](live.json)
