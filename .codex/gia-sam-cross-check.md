# GIA SAM cross-check — catch and repair a wrong selection

Evidence (Lane 6 of `gia-rough-edges.md`, eleven photos, one Mac): half precision and a 1008-pixel working size are
the right settings — full precision changes nothing at twice the cost and larger sizes make masks worse. Three of
eleven box prompts returned a wrong mask (backdrop or shadow with the product). Asking by name as well and comparing
caught all three with no false alarm (box-versus-name IoU 0.47 / 0.49 / 0.71 against ≥ 0.92 on the good photos), and
using the name's answer repaired all three — but only when the name's answer was not capped at four masks (six
bottles and eight grocery items need more). Re-ranking the four box candidates cannot fix it: on two of the three no
right candidate exists. Boundary length per √area above 30 flagged the same three (good photos ≤ 18.7).

## Decisions

1. **Settings stay**: half precision, 1008, cut-off 0.
2. **Text answers keep up to twelve masks.** Interactive prompts keep four.
3. **A box may carry the object's name.** A geometric region request takes an optional short `label`. When it has one
   and text prompts are available, the worker also asks by name, takes the union of every detection scoring ≥ 0.5,
   clips it to the box grown by 3 px, and compares it with the top box mask. Below IoU 0.85 the region returned is
   the name's union, and the region says so; otherwise the box mask is returned as before. One region operation is
   charged either way.
4. **Every region says how far to trust it.** After cleanup the worker computes boundary length per √area; above 30
   the region is marked unreliable. The planner is told what that means: ask again by name, or with a label on the
   box; do not build on an unreliable region.
5. **No protocol version change** (saved collection records carry `general-image-v13`); new fields are optional and
   exact on both sides, changed in the same commit.
6. The editor's own Select Object route is unchanged.

## Proof

The eleven-photo table reproduced from the saved masks by the shipped functions (three repaired, zero false alarms,
shampoo and groceries complete); unit and process tests for the cap, the label path, the comparison threshold, the
clip, the unreliable flag and the charge; mutation checks on each new guard. Live: the integration owner runs one
task on the pressure cooker (0266) and one on the fire-pit table (0474).

## As built

- **Cap.** `sam31Native.py` keeps `MAX_INTERACTIVE_MASKS = 4` and `MAX_TEXT_MASKS = 12`; `sam31Protocol.ts` refuses more
  than `SAM31_MAX_CANDIDATES` (4) interactive or `SAM31_MAX_TEXT_CANDIDATES` (12) text masks. Requests keep the 48 MiB
  bound; the runner reads one response line up to `SAM31_MAX_RESPONSE_BYTES` (twelve base64 masks at the 4 MP cap,
  67,108,896 bytes, plus 64 KiB). The delivery gate reads all twelve. The editor's Select Object route is
  interactive and unchanged (decision 6).
- **Wire.** All optional and exact on both sides, `general-image-v13` unchanged:
  - `label` on a geometric prompt (`regionProtocol.ts`): nonblank, at most 120 characters, only with a box, only on a
    segment request — refused on refine and on a zero-match fallback. The planner schema's one geometric shape requires
    a nullable `label`; null is stripped before parsing, like `radiusPx`.
  - `unreliable: true` on a model region whose cleaned mask's boundary length per √area exceeds 30.
  - `detectionUnion: { basis, instances }` on a model region that unites text detections; its score is the lowest
    detector confidence among them and its `scoreKind` must be `detector-confidence`. `name-cross-check`: a labelled
    box whose top mask disagreed with the name (the union takes the top mask's place; the other box alternatives
    follow). `all-instances`: a text answer with more than four detections returns their union first, then the three
    strongest instances (`hasMore` stays true: the individual instances are not all returned). The browser answer
    stays at four regions because twelve full-size alphas exceed the 48 MiB wire bound at 4 MP.
- **Roughness** (`samRegionCheck.ts`): 4-neighbour foreground/background pairs inside the image, the image border not
  counted, divided by √(foreground pixels) — Lane 6's `roughness`. It equals Lane 6's value to the last digit on all
  eleven saved box-top masks.
- **Cost.** One region operation per labelled box whether or not the name is asked. The name request re-encodes the
  photo with the detector: median 593 ms extra on these photos (588–797 ms, the larger on 2–3 MP). Twelve 4 MP text
  masks: a 67 MB line; 138 ms to upsample and encode on MPS, 160 ms to parse and validate, about 1.1 s to clean all
  twelve, 55 ms to unite; 768 MB worker RSS in that synthetic run.

## Evidence

Reproduced on 2026-11-12 through this branch's worker route (`/v1/region`, labelled box then text) with the real
SAM 3.1 runner (half precision, 1008), the eleven ADR 0098 photos, Lane 6's box prompts and names. References are
Lane 6's: SAM 2.1's top box mask on the eight good photos, the SAM 3.1 text mask on abo-0266 and abo-0474, the
hand-checked threshold mask on abo-0306. "Model / cleaned" roughness is the raw saved top mask and the cleaned one the
worker measures; cleanup keeps the three wrong masks unchanged (its 5 % guard).

| Photo | Name | Box top (index) | Roughness, model / cleaned | Unreliable | Box vs name IoU | Name detections | Returned | IoU with reference, box top / returned | Returned roughness | Box / name / route ms |
|---|---|---|---|---|---|---|---|---|---|---|
| truck | truck | 0 | 6.2 / 6.2 | no | 0.992 | 1 | box mask | 0.988 / 0.988 | 6.2 | 878 / 710 / 2103 |
| groceries | groceries | 0 | 12.1 / 9.8 | no | 0.931 | 8 | box mask | 0.892 / 0.892 | 9.8 | 548 / 639 / 1327 |
| cars | car | 0 | 6.0 / 6.0 | no | 0.981 | 2 | box mask | 0.985 / 0.985 | 6.0 | 950 / 797 / 2455 |
| abo-0058 | laptop sleeve | 0 | 6.1 / 5.4 | no | 0.990 | 1 | box mask | 0.993 / 0.993 | 5.4 | 551 / 597 / 1223 |
| abo-0104 | tote bag | 0 | 10.5 / 9.6 | no | 0.921 | 2 | box mask | 0.973 / 0.973 | 9.6 | 533 / 589 / 1170 |
| abo-0138 | sandal | 0 | 18.7 / 15.2 | no | 0.936 | 1 | box mask | 0.952 / 0.952 | 15.2 | 538 / 589 / 1178 |
| abo-0266 | pressure cooker | 2 | 71.0 / 71.0 | yes | 0.471 | 1 | name union (1) | 0.471 / 1.000 | 6.4 | 535 / 588 / 1174 |
| abo-0306 | shampoo bottles | 2 | 93.1 / 93.1 | yes | 0.492 | 6 | name union (6) | 0.478 / 0.965 | 15.6 | 548 / 622 / 1281 |
| abo-0448 | armchair | 0 | 9.6 / 8.0 | no | 0.981 | 1 | box mask | 0.970 / 0.970 | 8.0 | 544 / 593 / 1208 |
| abo-0474 | fire pit table | 0 | 60.8 / 60.8 | yes | 0.707 | 1 | name union (1) | 0.707 / 1.000 | 12.4 | 531 / 591 / 1164 |
| abo-0500 | torque wrench | 0 | 12.3 / 11.7 | no | 0.935 | 1 | box mask | 0.955 / 0.955 | 11.7 | 545 / 593 / 1202 |

- **Cross-check: three hits, no false alarm.** The three wrong box masks are replaced and the eight good ones are
  returned unchanged (box-versus-name IoU 0.921–0.992 on the good photos, 0.471 / 0.492 / 0.707 on the wrong ones).
  After replacement all eleven returned regions are right: IoU with the reference 0.892–1.000.
- **Roughness flags the same three** box masks (61–93 against at most 15.2 cleaned, 18.7 raw, on the good ones); no
  returned region is unreliable, the name unions included (6.4–15.6).
- **Shampoo and groceries are complete.** abo-0306's name answer has all six bottles and repairs the box (0.965).
  Groceries' name answer has all eight items, so the cross-check agrees with the good box mask (0.931) — under the old
  four-mask cap it was the measurement's false alarm (0.13). Asked by text alone, groceries returns its eight-item
  `all-instances` union first (IoU 0.928 with the reference) and abo-0306 its six-bottle union (0.965).
- **Against Lane 6.** Every figure matches: box-versus-name IoU 0.47 / 0.49 / 0.71 and ≥ 0.92 on the good photos,
  roughness of the saved masks identical, the groceries agreement 0.93 once the text answer is not capped. On the good photos the
  cleaned roughness is lower and the box tops' IoU with the reference moves by at most 0.013 (abo-0138) only because
  the worker measures cleaned masks (cleanup removed specks there).
- Model ready in 5.7 s. Not yet run: a live task. The integration owner runs one on the pressure cooker (0266) and
  one on the fire-pit table (0474).
