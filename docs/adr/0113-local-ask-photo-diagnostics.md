# 0113 — Observe Ask on Local Photographs

## Status

Accepted 2026-11-14, decided by the planning session under the owner's delegation.

## Context

The automation bridge opens images but exposes no Ask conversation or draft-result method. Replaying a look recipe
would miss the starting-point controls, local language interpretation, replies and the displayed draft. The generated
agent rules prohibit scraping panel results for production batch execution.

## Decision

The local `photos:judge` diagnostic imports through the existing closed `openImageDataUrl` bridge, then presses Ask's
ordinary starting-point buttons or types into its composer with Playwright. It may observe Ask's displayed reply and
draft bar and capture the whole displayed photo for diagnostic reports. This is a narrow exception to the panel-result
scraping rule for this read-only quality investigation; it provides no new browser command or execution authority.
The diagnostic never presses Keep. Each draft is discarded before the next trial and each request has disposable browser
storage. It blocks network requests outside its owned loopback app, accepts local images only, preserves originals and
writes private, untracked reports. Image looks are judged separately from successful rendering and automated flags.

The reports compare 512 px screen-render thumbnails. They do not prove full-resolution pixel equality, correct colour
management for every format, semantic background recognition, or human approval. Neutral-border cast heuristics and
intentional looks require visual review. A refusal is a recorded outcome, not an image-processing failure.
