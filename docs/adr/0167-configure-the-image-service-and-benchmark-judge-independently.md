# ADR 0167 — Configure the Image Service and Benchmark Judge Independently

Status — Accepted. This was decided by the planning session under the owner's delegation on 2026-11-20.

The paired worker can use OpenAI's standalone Images API for edits with any supported planner.
The direct endpoint uses `gpt-image-2.6-sunburst` by default. It submits the source first and
then any disclosed reference photos. The standalone `openai-image-png-v6` revision advertises
reference support under [ADR 0164](0164-person-attached-reference-photos.md). The service is
optional and requires a configured ceiling and the existing task-specific approval. Usage
settles against [ADR 0150](0150-paid-images-reserve-the-cap.md), with the admitted reservation
ceiling retained if usage cannot be verified.

The bench selects image provider and judge independently through `--image-provider` and
`--judge-provider`. Gemini remains the default judge. The optional Codex CLI judge uses a
separate session and a strict rubric response. Reports flag when the judge and engine critic
share Sol. A failed judgment retains the images and pixel audit for inspection.

The first 39-trial OpenAI Images and Sol run recorded 9 passes in 33 judged edits, six expected
upscale refusals, and 19 image calls costing $1.125560 in total. A manual crop audit disputed the
single audited composite pass. That disagreement stays separate from the recorded rubric score,
and the photos in that run were 0.10–1.00 MP. This establishes a comparison baseline for the
configured pair.

See the [standalone image adapter](../../scripts/generalImageWorker/openAIImageService.ts),
[reference capability check](../../src/lib/automation/generalImage/approvedReferences.ts) and
[judge](../../scripts/engine-eval/judge.ts).

## Benchmark follow-ups

At `00fbaf41d`, dry runs use the offline fixture worker and simulated model waits.
They can exercise the runner without dispatching to a configured planner. Two separate
follow-ups were decided by the planning session under the owner's delegation.

- At `a25093f76`, both judges receive up to five labelled preservation crop pairs in
  addition to whole-photo evidence. If the sizes differ, bounds map by relative position
  and each crop keeps its native pixels. The receipt records the sent rectangles. Gemini
  requests are checked for inline size before dispatch under the existing reservation.
  This change awaits integration. The benchmark's earlier contact-sheet crops were
  display evidence only, and the effect on live scores remains unverified.
- At `a9e9f36c6`, a sent OpenAI image billing or rate refusal stops new benchmark
  dispatch and releases reservations caught before dispatch. This change also awaits
  integration. The baseline recorded no such refusals. The branch verified the stop with
  a mocked refusal.
