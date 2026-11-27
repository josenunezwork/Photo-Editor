**32,909,348 repair-planner tokens · 13,785,816 critic/review tokens · 12,108,130 route/plan tokens** in 228 N1 development requests.

# Engine token and spend audit

N1 spent **$2.818498 on 50 image edits** and recorded **58,803,294 engine tokens** across 1,056 model turns. Of those tokens, 56,745,720 were input and 2,057,574 were output. The evaluator recorded $0 in marginal charges for the subscription engine turns. On 20 matched development requests the later v3 run used **1,223,350 tokens in 58 turns**, down from **8,673,175 in 136 turns** on N1. The v3 run had image generation off. N1 settled $0.362580 for six edits on the same requests.

## What the receipts measure

- **N1** is the registered Neon baseline at `887f3f166`. Its 228 development trials include 21 glass, 18 colour-variant and six exposure trials outside the eight requested kinds. **V3** is the 20-trial `v3live4` development frontier at `e51b0159b`, no-image arm. It includes four colour-variant trials outside the requested kinds. These are different cohorts. Only the 20 exact trial-key matches support the direct N1–v3 comparison. **Outpaint** is a separate development probe with three runs of one request. **Generation** is the seven-trial `genlive1` development screen and provides a small image-enabled v3 check.
- A request is one receipt, including a non-delivery. Catalogue is a separate author-once path and its photo receipts count local applications. `modelCalls` matches the number of `plannerTurns` in all 465 live receipts examined across the four cohorts and the 207-trial `famscore` development comparison. **Plan** counts planner turns before the first critic, excluding explicit repair routes. **Repair** counts explicit repair routes/mode and any planner turns after the first critic. This captures loop cost without pretending each turn is a completed repair. **Review** includes candidate ranking, visual judging by the engine, inspection requests and re-reviews. Benchmark judges are accounted for separately. These are controller-level turns. ACP can retry a request internally, and the returned usage can cover only the last attempt, so the turn ledger cannot establish every upstream dispatch or its tokens.
- Each pair below is **median / maximum**. Request medians include zeros. Call medians use receipts with usage. Engine input includes cache reads and any cache writes. Vision for the text model is included in input. The archived turns expose no vision token subtotal, image count or exact wire dimensions for every call. The separate image-service receipts supply aggregate vision input and output tokens for each edit.
- Paid calls and dollars come from `paidImageCalls` and `settledImageMicros`. N1 had 50 provider-reported settlements and 11 additional image-edit records marked `not-sent`. A reservation is separate from a settled charge.

## Calls and spend by request kind

| Cohort and request kind | Requests | Engine calls/request | Recorded engine tokens/request | Paid edits/request | Settled USD/request | Total paid edits / USD |
| --- | ---: | ---: | ---: | ---: | ---: | ---: |
| N1 Framing | 24 | 1/4 | 31,192.5/209,020 | 0/1 | $0.0000/$0.0866 | 3/$0.225966 |
| N1 Catalogue | 30 | 0/0 | 0/0 | 0/0 | $0.0000/$0.0000 | 0/$0.000000 |
| N1 Upscale | 6 | 0.5/1 | 20,024/40,232 | 0/0 | $0.0000/$0.0000 | 0/$0.000000 |
| N1 Removal | 93 | 4/16 | 128,218/1,237,239 | 0/1 | $0.0000/$0.0547 | 19/$1.024868 |
| N1 Composite | 15 | 16/18 | 1,134,798/1,571,468 | 1/1 | $0.0543/$0.0557 | 12/$0.651806 |
| N1 Background | 12 | 7/19 | 324,807.5/1,426,924 | 0.5/1 | $0.0244/$0.0778 | 6/$0.393289 |
| N1 Straighten | 3 | 2/2 | 35,581/35,929 | 0/0 | $0.0000/$0.0000 | 0/$0.000000 |
| V3 Framing | 3 | 3/3 | 58,878/58,975 | 0/0 | $0.0000/$0.0000 | 0/$0.000000 |
| V3 Upscale | 2 | 1/2 | 25,833/51,666 | 0/0 | $0.0000/$0.0000 | 0/$0.000000 |
| V3 Removal | 5 | 3/5 | 64,288/92,392 | 0/0 | $0.0000/$0.0000 | 0/$0.000000 |
| V3 Composite | 3 | 4/4 | 88,188/89,679 | 0/0 | $0.0000/$0.0000 | 0/$0.000000 |
| V3 Background | 2 | 2.5/3 | 58,174/64,499 | 0/0 | $0.0000/$0.0000 | 0/$0.000000 |
| V3 Straighten | 1 | 1/1 | 26,018/26,018 | 0/0 | $0.0000/$0.0000 | 0/$0.000000 |
| Live Outpaint | 3 | 3/3 | 71,860/71,874 | 1/1 | $0.0542/$0.0543 | 2/$0.108476 |
| Generation Removal | 2 | 8/13 | 172,644.5/279,552 | 0.5/1 | $0.0272/$0.0544 | 1/$0.054353 |
| Generation Composite | 3 | 3/3 | 64,372/65,990 | 0/0 | $0.0000/$0.0000 | 0/$0.000000 |
| Generation Background | 2 | 4/6 | 97,163.5/143,426 | 1/1 | $0.0658/$0.0774 | 2/$0.131537 |

The zero per-photo engine counts for catalogue exclude one author call for each ten-photo set. N1 removal combines mark removal, old badges and overlay text. Their medians ranged from **50,764.5** tokens for 36 mark-removal trials to **398,713** for 33 overlay-text trials. Old badges used a median **75,336.5** over 24 trials. Their respective paid totals were 12 edits / $0.650921, seven / $0.373947 and zero. Outside the requested kinds, glass accounted for the remaining ten N1 paid edits and $0.522569. A colour-variant request was N1's overall worst at 1,594,699 engine tokens and 20 turns.

### Engine turn usage by stage

Call and token pairs show median / maximum. **Turns** gives the sample size for each stage and kind. Every listed turn reported input and output usage. Review counts include the critic calls after a repair planner turn, which were 243 in N1 and two in V3, with median 34,202 and 25,515.5 total tokens per call, respectively.

| Cohort and kind | Stage | Calls/request | Turns | Input/call | Output/call |
| --- | --- | ---: | ---: | ---: | ---: |
| N1 Framing | Plan | 0/2 | 15 | 40,164/47,318 | 1,768/3,165 |
| N1 Framing | Review | 1/1 | 15 | 16,831/29,909 | 1,288/2,095 |
| N1 Framing | Repair | 0/2 | 14 | 50,137/64,655 | 1,308.5/2,128 |
| N1 Upscale | Plan | 0.5/1 | 3 | 39,682/39,689 | 543/547 |
| N1 Removal | Plan | 1/3 | 113 | 40,093/51,561 | 1,386/2,999 |
| N1 Removal | Review | 1/7 | 167 | 29,876/32,135 | 1,965/4,978 |
| N1 Removal | Repair | 1/8 | 165 | 70,160/175,479 | 1,593/5,271 |
| N1 Composite | Plan | 4/8 | 70 | 59,644/123,574 | 1,020.5/5,725 |
| N1 Composite | Review | 7/8 | 87 | 31,901/39,529 | 1,754/4,772 |
| N1 Composite | Repair | 5/7 | 61 | 134,813/218,820 | 1,775/3,614 |
| N1 Background | Plan | 1/1 | 9 | 40,102/40,233 | 1,940/3,759 |
| N1 Background | Review | 3/9 | 42 | 32,188.5/33,312 | 2,654/3,867 |
| N1 Background | Repair | 3/9 | 38 | 78,482/187,030 | 2,690.5/4,714 |
| N1 Straighten | Plan | 1/1 | 3 | 16,527/16,644 | 816/892 |
| N1 Straighten | Review | 1/1 | 3 | 16,794/16,940 | 1,181/1,892 |
| V3 Framing | Plan | 1/1 | 3 | 25,223/25,954 | 1,298/1,462 |
| V3 Framing | Review | 2/2 | 6 | 14,871/18,719 | 577/874 |
| V3 Upscale | Plan | 0.5/1 | 1 | 25,422/25,422 | 1,396/1,396 |
| V3 Upscale | Review | 0.5/1 | 1 | 23,752/23,752 | 1,096/1,096 |
| V3 Removal | Plan | 1/1 | 5 | 24,910/25,184 | 1,486/1,731 |
| V3 Removal | Review | 2/4 | 13 | 13,200/23,672 | 643/1,513 |
| V3 Composite | Plan | 1/1 | 3 | 24,353/24,785 | 1,820/2,178 |
| V3 Composite | Review | 2/2 | 6 | 18,372/24,152 | 994/2,350 |
| V3 Composite | Repair | 1/1 | 2 | 21,060/21,274 | 2,562/2,619 |
| V3 Background | Plan | 1/1 | 2 | 24,036/24,218 | 2,470.5/2,713 |
| V3 Background | Review | 1.5/2 | 3 | 23,361/23,488 | 1,557/1,738 |
| V3 Straighten | Plan | 1/1 | 1 | 24,217/24,217 | 1,801/1,801 |
| Live Outpaint | Plan | 1/1 | 3 | 24,477/24,587 | 1,021/1,108 |
| Live Outpaint | Review | 1/1 | 2 | 22,574/22,659 | 1,655.5/1,721 |
| Live Outpaint | Repair | 1/1 | 2 | 20,756/20,828 | 1,362.5/1,395 |
| Generation Removal | Plan | 1/1 | 2 | 25,208/25,324 | 1,866.5/2,145 |
| Generation Removal | Review | 6.5/11 | 13 | 23,865/25,048 | 1,726/2,852 |
| Generation Removal | Repair | 0.5/1 | 1 | 22,792/22,792 | 1,424/1,424 |
| Generation Composite | Plan | 1/1 | 3 | 24,135/24,355 | 1,866/2,013 |
| Generation Composite | Review | 2/2 | 6 | 18,170/23,863 | 1,164/2,479 |
| Generation Background | Plan | 1/1 | 2 | 24,126.5/24,133 | 2,015/2,452 |
| Generation Background | Review | 2.5/4 | 5 | 24,086/24,712 | 2,454/2,635 |
| Generation Background | Repair | 0.5/1 | 1 | 21,145/21,145 | 1,552/1,552 |

A missing stage had zero calls in that cohort and kind. N1 sent 177 requests through route/plan turns, 174 through critic turns and 113 through repair-planner turns. Requests that entered the repair stage used a median **136,190** repair-planner tokens and a maximum **1,239,338**. N1's median request cost in composite was **1,134,798** total engine tokens. V3's matched composite median was **88,188** on its three frontier requests. The median paired reduction on those three requests was **1,069,262**. One of the two matched upscale requests rose by 11,618 tokens and the other remained at zero. Counting contiguous repair-planner turns as one observed round, the N1 median/max was **4/6** for composite, **3/8** for background, **1/7** for removal and **0/1** for framing. The V3 composite and live outpaint probes each had **1/1** median/max. A generation-enabled removal request still reached 13 engine turns (one plan, five ranks, six visual reviews and one repair), using **279,552** tokens and one $0.054353 image edit. Grouping consecutive turns leaves local retries and exact render counts outside this measure.

### Image service usage per settled edit

The text and image token columns are from the provider's usage in `imageEdits`. Image input is the call total. For a masked or multi-input edit, it cannot be apportioned to each file. These rows were all single-output edits. Within the requested kinds, N1 settled 12 composite edits after the first critic and all six background edits before the first critic. Across all N1 kinds, 18 edits cost $1.086851 before the first critic and 32 cost $1.731647 after it. Use this timing split as a proxy for first generation versus repair escalation.

| Cohort and kind | Settlements | Text input/call | Image input/call | Image output/call | USD/call |
| --- | ---: | ---: | ---: | ---: | ---: |
| N1 Framing | 3 | 219/222 | 1,024/1,024 | 2,578/2,578 | $0.0866/$0.0866 |
| N1 Removal | 19 | 162/256 | 1,536/1,536 | 1,372/1,449 | $0.0542/$0.0547 |
| N1 Composite | 12 | 205/260 | 1,536/1,536 | 1,372/1,439 | $0.0544/$0.0557 |
| N1 Background | 6 | 244/289 | 1,408/1,408 | 1,805.5/2,172 | $0.0668/$0.0778 |
| Live Outpaint | 2 | 158/165 | 1,536/1,536 | 1,372/1,372 | $0.0542/$0.0543 |
| Generation Removal | 1 | 181/181 | 1,536/1,536 | 1,372/1,372 | $0.0544/$0.0544 |
| Generation Background | 2 | 166.5/192 | 1,472/1,536 | 1,772/2,172 | $0.0658/$0.0774 |

The two charged outpaint runs used one source input and a mask, with no reference. A 1380 × 757 source expanded to 1680 × 757 in the retained result. The receipts record a resampled carrier and one charged request image. They leave the exact carrier dimensions and any mask-token allocation unspecified. Their edit strings were 378 and 454 UTF-8 bytes before worker framing text, with 151 and 165 reported input text tokens respectively. Both produced a partial draft and used a single repair-plan call without a second image charge. The third run stopped after planning and spent $0. The current [image-service adapter](../../scripts/generalImageWorker/openAIImageService.ts#L287) adds fixed geometry/framing text, sends one padded or focus-cropped source plus optional mask and approved references, and reserves on that geometry. Focus carriers can be 1024 × 1024, 1536 × 1024 or 1024 × 1536. These are code sizes, distinct from the archived provider receipt fields.

### Offline benchmark judges

Benchmark review adds **2,872,919** tokens in 152 live visual votes on N1 and **265,852** in 13 on V3. Median/max input and output per live vote were **18,017.5 / 25,540** and **1,035.5 / 3,876** on N1, and **20,629 / 25,438** and **1,225 / 3,466** on V3. The evaluator recorded $0 settled for these subscription votes. N1 also recorded 54 exact visual-vote cache hits. V3 recorded six visual-vote cache hits and one full baseline verdict reuse. V3's published “19 live” includes 19 verdict paths evaluated without full verdict reuse. Six of those paths used cached visual votes, leaving 13 requests with positive current judge usage. This distinction matters when converting verdict counts to provider calls. The judge tokens above are outside the engine totals. The engine ledger uses the adapter’s reported output field and does not add any separate thought-token field.

The published combined `famscore` summary reports 91 settled edits at **$5.236549**. Its separate development receipts account for 61 edits and **$3.519562**, leaving 30 edits and **$1.716987** in the remainder of that published total. No fresh request-level measurements enter this audit.

## What goes into a model turn

These are **measured UTF-8 text bytes from the current builders** at `3f020a922`, using small synthetic request variants and generated PNGs. They describe representative payloads. Archived ACP token receipts include CLI/provider framing and, on N1, session context, so the payload sizes cannot be subtracted from those receipts to calculate image tokens. Numbers in parentheses in the last column are per-image **OpenAI-style proxy tokens** from the local [cache-prefix estimator](../../scripts/generalImageWorker/cachePrefixBench.ts#L32). The Neon ACP projection supplies inline images without the OpenAI `detail` flag, so the proxies describe scale only. Base64 bytes are transport size.

| Stage and sample | Fixed/conditional instructions | Tool declarations + response schema | Per-request/turn text | Attached views (vision proxy each) |
| --- | ---: | ---: | ---: | --- |
| Legacy route/plan | 22,391 | 145 + 5,752 | 4,501 | One compact 384 × 307 source (85 at low detail) |
| Typed route/plan, straighten | 571 | 1,377 + 3,872 | 879 | One 768 × 614 source (765) |
| V3 local LayerProgram plan | 1,060 | 4,239 + 42,724 | 946 | One 768 × 614 source (765) |
| V3 image-enabled plan, outpaint | 1,060 + 1,249 | 4,239 + 43,288 | 935 | One 768 × 614 source (765) |
| Legacy critic sample | 12,048 | 24 + 2,108 | 2,063 | Two 1024 × 819 views (765 each) in this input shape |
| V3 candidate ranking | 509 | 0 + 930 | 282, including candidate instructions | One 1184 × 792 contact sheet (1,105) |
| V3 draft review | 1,957 | 0 + 1,218 | 228, including review instructions | Two 1024 × 819 overviews (765 each) and a matched 256 × 256 crop pair (255 each) |
| Legacy repair planner | 22,391 | 145 + 26,362 | 4,873 | Two compact 384 × 307 views (85 each at low detail) |
| V3 local layer repair | 654 | 4,239 + 24,878 | 1,336 | A 768 × 614 source and candidate (765 each in this sampled request) |
| Catalogue author | 1,697, sent twice by ACP | 3,121 + 12,672 | 199, before sample labels | Three samples, longest edge ≤512. 512 × 410 in this projection (255 each) |

The engine rows exclude ACP boilerplate (278 bytes appended to the system text and 123 for the schema lead) and 42–330 bytes of JSON labels on these examples. Catalogue adds sample metadata, sample labels and its own schema lead. Legacy fixed instructions contain general tool and safety rules as prose. The declaration column counts structured capability and operation fields separately. Per-request text includes the goal, scene facts, review intent, feedback, journal or program state as applicable. A qualified Python manifest, a larger scene, approved reference, grounding overlay, or more crop pairs changes those sizes. [Current contract builder](../../scripts/generalImageWorker/modelContract.ts#L2064), [catalogue author transport](../../scripts/engine-eval/catalogue.ts#L49), [review payload](../../src/lib/automation/generalImage/reviewContract.ts#L209).

- **Plan and repair evidence.** V3 initial source and reference previews have a 768 px edge limit and may include a numbered parts overlay. The repair contract focuses on one failing layer and carries the current program, tried/refused rungs and bounded visual evidence. The number and resolution of repair attachments vary; the synthetic 768 px pair is illustrative. Legacy preview packing can replace the two main critic views with a before/after sheet, keep native crop pairs at high detail, compact planner overviews and pack region overlays. [Planner attachments](../../src/automationRuntime/generalImage/generalImageProgramTask.ts#L1638), [legacy preview packing](../../scripts/generalImageWorker/modelContract.ts#L1906).
- **Review evidence.** V3 uses two overviews up to 1024 px, optionally up to four paired local crops, plus optional grounding overlays within a ten-image cap. Candidate ranking gets one native contact sheet with BEFORE and labelled variants instead of the review packet. In the saved V3 run the 19 ranking calls consumed **254,161** tokens, median **13,437** (max **13,867**). The median separate draft review used **24,910** tokens (max **25,858**). [Review attachments](../../src/automationRuntime/generalImage/generalImageProgramTask.ts#L1031).
- **Visual rubric for evaluation.** The benchmark judge is a separate transport. Its per-task rubric, source/result and requested detail crops can differ from the engine's review evidence. Its receipts support the aggregate judge usage above. [Judge cache identity](../../scripts/engine-eval/judgeCache.ts#L12), [judge request assembly](../../scripts/engine-eval/judge.ts#L218).

### Byte-identical prefixes

The current ACP message sends the system append first, request metadata and evidence in order, then any turn metadata and conditional guidance, with the JSON schema as the **last** prompt block. The measurements below concatenate logical ACP blocks for comparison. They omit any provider-owned prefix, delimiters and session framing. PNG comparisons use exact encoded bytes. A provider-reported cache read can include provider-owned tokens or prior session context. [ACP projection](../../scripts/generalImageWorker/agyCliProtocol.ts#L70).

| Projection pair | Contiguous identical text bytes from start | Identical images reached | First difference |
| --- | ---: | ---: | --- |
| Legacy planner, same source and goal, changed turn state | 23,217 | 1 (1,548 base64 bytes) | Turn metadata after the source |
| Legacy planner, changed goal and source | 22,868 | 0 | Goal in first user metadata block |
| V3 local plan, changed goal and source | 1,361 | 0 | Goal in first user metadata block |
| V3 local plan versus image-enabled plan | 767 | 0 | Availability-dependent system instructions |
| V3 plan versus layer repair | 0 | 0 | Mode-specific system instructions |
| V3 review, same instructions and source, changed candidate | 2,631 | 1 (6,900 base64 bytes) | Candidate overview |

In the two sampled V3 local plans **42,724 schema bytes and 4,239 bytes of declarations** were identical. Only the 1,361-byte prefix was contiguous because the goal came first in metadata and ACP placed the schema last. Likewise in catalogue authoring, the common instructions and most of the canonical metadata lead, while the schema follows the request/sample text and can sit beyond its first variation. An OpenAI Responses request submits the schema as a separate `text.format` field. The local prefix tool models that transport as schema-first. A mode- or capability-dependent schema can break the OpenAI prefix before it reaches the role text. Gemini HTTP supplies system instructions and schema in separate fields, so ACP ordering gives no verified Gemini HTTP cache guarantee. [Responses request](../../scripts/generalImageWorker/provider.ts#L220), [Gemini request](../../scripts/generalImageWorker/geminiProvider.ts#L134).

N1 reported cache reads on **68.4% of planner input**, **20.8% of critic input**, and **57.6% of all engine input** (32,714,187 / 56,745,720 tokens). V3 reported **39.2%, 55.7%, and 48.3%**, respectively (559,230 / 1,156,949). Those shares do not measure the cacheability of the app-owned prefix. N1's `887f3f166` CLI could append to earlier turns and admitted up to 250,000 prior context tokens before rotating a session. The current CLI deliberately starts each turn stateless. The old warm-session token growth therefore measures a historical cost. [Current session policy](../../scripts/generalImageWorker/agyCliProvider.ts#L192).

## Decisions already made by code or prior work

- **Direct routes.** In N1, 18 requests were marked `device` and **zero** sent a typed planner. Three direct upscales used zero engine calls. Fifteen direct framing requests each sent a critic, at **18,691** median tokens (max **31,245**), and one also made a routine experiment and repair-finish planner call. These two planner turns came from `D-frame-large-white__r1` after its initial critic. The 207-trial comparison again had 15 direct framing critics but no planner on any direct device receipt. The current controller can hand an unambiguous frame straight to local delivery and can ask for help when the request needs more than that frame. The current measured-review bypass also skips deterministic-only review when no open visual checks remain. [Local delivery](../../src/automationRuntime/generalImage/generalImageTaskController.ts#L1344), [review bypass](../../src/automationRuntime/generalImage/layerProgramFlow.ts#L1521).
- **Typed execution still needed decisions.** N1's 23 `measured` requests each sent one typed planner and a critic. The typed planner cost **17,175** median (max **19,490**) tokens. Its reply chose the operation order/parameters and in removal could supply the target. It was useful work when these facts were unresolved. A second group paid for a typed proposal then fell through anyway. This happened on **16/157** N1 fall-throughs, at **17,209.5** median tokens, and **39/96** `famscore` fall-throughs, at **17,475** median. Nine of those 39 returned `operation-cannot`. These counts bound the cost of an unnecessary route attempt only where code can prove it will fall through. The current engine uses LayerProgram. The typed-to-legacy fall-through numbers describe its predecessor.
- **Exact raster repeats.** N1's 54 benchmark visual-vote hits avoided **885,593** tokens using the cached original usage, or **14,266** median and **27,188** max per hit. V3's seven cached visual votes, including the full baseline reuse, retain **132,474** original tokens (median **19,455**, max **23,576**). The full reuse was the direct upscale `T10-upscale-02`. A scan for subsequent engine verdicts on the same task-local `candidate-*` ID list with identical saved crop descriptors found **zero** such repeats in N1, `famscore`, or V3. The scan cannot establish identity across different candidate IDs or across synthesized overview IDs. Existing current code can skip a repeat visual review on an identical output digest when no grounding question is open, and still reruns measured checks. Benchmark verdict reuse separately binds exact RGBA, original when present, rubric and policy. [Engine review reuse](../../src/automationRuntime/generalImage/layerProgramFlow.ts#L1553), [benchmark verdict reuse](../../scripts/engine-eval/verdictReuse.ts#L132).
- **Similar photos within a project.** A geometrically similar photo is a candidate for reusing the admitted recipe or a partial program. It still needs fresh localization, measurements and any unresolved visual review. An identical requested style plus a different source cannot inherit an old image-specific verdict. A retained completed-work replay explicitly saw fresh critic calls for changed bytes and new claim scope. That was a qualification replay, so it supplies no production hit rate.

## Saved methods versus fresh plans

| Scope | Observed reuse and new work | Fresh-plan cost |
| --- | --- | --- |
| N1 catalogue | Three distinct fresh methods, one per 10-photo set. All 30 photo applications used that set's saved version. No cross-repeat method carry-forward was observed. | One CLI author call per set, equivalent to 0.1 calls/photo. Median **30.899 s**, max **31.237 s**. The author usage is discarded by the adapter and absent from the report. |
| `famscore` catalogue | Same shape. Three fresh methods, 30 local photo applications. | One call per set, median **28.958 s**, max **31.117 s**. |
| Offline catalogue and CLI resume | The offline E15 fixture used one hand-built method on ten photos with zero author calls. The saved `land9` CLI verification applied a fixed method to a 142-photo workload and resumed 100 entries, processing 42 after resume, with zero provider requests and byte-identical resume. | Zero model calls for those runs. |
| Ask project program memory | The V3 frontier and generation receipts contain **zero** `startingProgram` markers across 27 requests. That field describes a near-match model turn. The evaluator uses isolated single-trial controllers without a shared program-memory store. The field cannot capture a successful zero-plan exact hit. A product reuse rate is unavailable. | First unseeded planner turn on 19 V3 frontier requests, **26,521** median and **27,416** max engine tokens. The outpaint probe used **25,453** median and **25,585** max. Both ran at $0 marginal model cost in the evaluator. |

Live catalogue records store author call count, elapsed time and a digest. They do not retain author input/output tokens. The current ACP catalogue call forwards instructions twice and attaches three source previews, so the synthetic contract size above is an estimate of the text payload only. An exact project-memory match is rebound to the current photo and its draft goes through current measurements. A near match supplies a seeded diff and still pays for a model call. If retrieval or validation fails, the engine can fall back to a fresh plan. A prevalidated method author receipt cannot stand in for new-photo quality evidence. [Catalogue authoring and local dispatch](../../scripts/engine-eval/catalogue.ts#L196), [project retrieval, rebinding and selected methods](../../src/automationRuntime/generalImage/generalImageProgramTask.ts#L603), [exact/near flow](../../src/automationRuntime/generalImage/layerProgramFlow.ts#L586).

## Five savings ranked by tokens per eligible request

Each row uses its own eligible population. These magnitudes overlap where the same calls could be removed by more than one change. The audit assigns no rollout-wide savings from these slices.

| Rank | Savings mechanism | Observed or estimated tokens saved per eligible request | Quality risk |
| --- | --- | ---: | --- |
| 1 | Keep stateless bounded planning and localized repair in place on work that formerly entered the legacy loop. | **235,205** median paired reduction, max **1,506,362**, on 20 matched DEV requests. Calls fell from 136 to 58. This is an observed whole-path difference with generation off in the v3 arm. | Hard scene edits can need a second approach or actual missing pixels. The published v3 screen had 20 vs 12 deliveries, with a **−0.1181** matched-draft rubric delta on the 12 common deliveries. Savings alone cannot qualify an image-enabled or fresh rollout. |
| 2 | Replace repeated localization round-trips with one bounded set of independent queries, or reuse a still-valid localized result when the requested target and source are unchanged. | **107,664** median historical upper opportunity in 23 N1 requests with multiple region/chain replies, max **465,395**. This sums calls after the first localization proposal. The current loop already supports batched queries and these receipts do not establish that every later query was redundant. | Later queries may disambiguate a different object, split a mixed mask or recover a missed part. Removing those blindly can preserve the wrong surface, miss text, or lose a needed protection. |
| 3 | Start from verified local geometry or an exact, admitted project method when all requested operations and constraints are determined. | **26,521** median V3 first-plan tokens, max **27,416** across 19 fresh-plan requests. One explicit straightening request used **26,018** with no model review. A real population-level eligible rate is unavailable. | A plain geometry request can conceal a composition preference. A different photo can invalidate a saved crop, selected subject or background. Preserve fresh binding and let ambiguous, compound or generative requests reach planning. |
| 4 | Extend exact visual-evidence reuse to more repeated evaluation requests, retaining the current output-digest check for engine re-review. | **19,455** median tokens already avoided per cached V3 visual vote (seven hits). N1 gives a larger 54-hit reference at **14,266** median. These are realized savings where eligible. Incremental hit rate is unknown. | A new goal, reference, crop, quality claim or rubric can change the decision for the same-looking result. Exact keying and current measured checks preserve that distinction. |
| 5 | Use measured proof alone when the request is just deterministic dimensions/padding and all relevant visual obligations are closed. | **18,691** median and **31,245** max per N1 direct-frame critic (15 calls). V3 already skips review for fully proved deterministic work. This is the cost of losing that protection against extra calls or of failing to recognize a similarly provable case. | Exact dimensions miss a clipped subject, wrong inferred anchor or unnatural fill. Keep review available for unresolved composition and any generated extension. |

V3 candidate ranking is the next measurable opportunity at **13,437** tokens per eligible call. In the same archive 19 calls appeared on 16 distinct receipts, one more receipt than the ledger summary reports. Six calls chose a non-baseline variant, so blanket elimination would change real choices. Compacting the V3 plan schema and declarations has a separate input-only budget of about **11,741 text-token equivalents** at four bytes per token across the entire 46,963-byte block. Removable schema is a subset, and moving common content into a leading prefix can reduce uncached input while leaving total logical input unchanged. Either change can remove useful action distinctions or weaken conformance if it flattens the contract.

## Evidence and reproduction

- N1 development receipts and catalogue method digests are under `~/.gimpshop-tools/engine-baselines/887f3f166863bbf077116b1aee4c04f5323876ed--5-neon/attempts/neon-n1/{runs,catalogue}`.
- V3, `famscore` and generation development inputs are `~/.gimpshop-worktrees/cx-v3live4/.tmp/v3live4-score/frontier-dev-v2/runs`, `cx-neonarm1/.tmp/neonarm1-famscore/dev/{runs,catalogue}` and `cx-genlive1/.tmp/genlive1/score/frontier-dev/runs`, each relative to the same worktrees root where applicable. The outpaint observations are `cx-genesc1/.tmp/genesc1/live-{1,2}/runs/D-paid-outpaint.json` and `cx-deliver1/.tmp/deliver1-provider-on-valid/runs/D-paid-outpaint.json`. Keep these small probes separate from N1 and V3.
- The catalogue controls are `cx-landplan2/.tmp/landplan2/verification/e15-offline` and `cx-land9/.tmp/land9/cli/verification.json`. The changed-byte/new-claim replay is the main checkout's retained `.artifacts/retained/general-image-completed-work-repeat-20261028/receipt-audit.json`. Published historical summaries are in the [engine ledger](ledger.md#L63), [Neon candidate summary](ledger.md#L1581) and [v3 frontier report](ledger.md#L1714).
- Aggregate each root's direct `runs/*.json` members by `category`, treating mark removal, badges and overlay text as removal and overriding the specific outpaint probe's archival framing label. Walk `plannerTurns` in turn-index order, sum `usage.inputTokens + usage.outputTokens`, and count each settled image from the per-trial fields. Group catalogue by repeat and method digest before using `authorCalls`. Match V3 to N1 by `runKey`. Use positive top-level judge usage for current visual votes and nested cached vote usage for the avoided token total.
- No model, network, or image-service calls were made for this audit. No held-out folders or fixture images were opened. Per-image Neon tokens, catalogue author token usage, and an end-user saved-method hit rate require telemetry that these archives did not retain. All code and policy observations are read-only.
