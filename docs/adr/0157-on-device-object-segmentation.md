# ADR 0157 — Saved Methods Can Try IS-Net on This Device

Status: Accepted. Decided by the planning session under the owner's delegation on 2026-11-17.

## Decision

Saved-method sample trials, project jobs, and the catalogue CLI can try IS-Net when classical
separation refuses an opaque, quiet photo as not separated, missing a subject, or having an
implausibly sized subject. Classical admission takes priority, including the clear-glass route.
In the CLI, a configured native SAM 3.1 runner gets the first attempt when the method has a
subject prompt. Its admitted matte and its person, animal, or rival-product exclusions take
priority over IS-Net. The browser's saved-method path runs IS-Net on the device without requiring
a worker. Browser SAM text segmentation is currently task-bound and requires its own grant.

An IS-Net matte needs a decisiveness score of at least 0.9 and must pass the independent piece,
coverage, frame, contour, classical-overlap, and bundled person-model checks. The first WebGPU
answer in a browser runtime is checked against WASM. WASM takes over if they disagree.

## Model and download

The [pinned LiteRT conversion](https://huggingface.co/litert-community/DIS-ISNet-LiteRT/tree/1b966dbe2f33bd5ca1299cf94fbab59265210b6b)
uses [IS-Net general-use](https://github.com/xuebinqin/DIS) weights published under Apache-2.0.
IS-Net was trained on DIS5K. The owner accepted the commercial-terms risk of that training data
on 2026-11-17 and approved the model file download.

The file is 176,223,448 bytes. Its SHA-256 is
`0c3c93b6a2a65e7c69137ec82596944e6bfb97d982c75bab03acb0738dbaa087`. It runs on
the existing LiteRT runtime and adds no npm dependency. Its browser code loads from
`segmentation-lazy/` on first use. The weights are fetched only when inference needs them.

Each build mode adds the exact revision-pinned Hugging Face file path and the observed redirect
origin `https://us.aws.cdn.hf.co` to `connect-src`, in both the document policy and `_headers`.
The CDN supplies its own signed redirect parameters. The app sends a fixed GET with no body,
query, credentials, or referrer to the initial URL. Photo pixels, prompts, and project data
remain on the device. The build checks admit this URL and hash only under the segmentation
first-use root.

The browser stores the verified file in Cache Storage by pinned URL and keeps that cache across
app deploys. The CLI stores it in `~/.cache/gimpshop/models/` by default. Both verify size and
SHA-256 before loading a cached or downloaded copy. A cold offline run or a failed download
leaves the photo in the local review queue when its earlier routes refuse it.

## Qualification

For the same 71 photographs and a white-background method with the `glass bottle` subject
prompt, the CLI passed 4 without glass or models, 5 with classical glass, 5 with glass and
IS-Net, and 6 with glass, native SAM 3.1, and IS-Net. All 29 portraits, groups, and pets
remained in review. All 60 busy photos refused with SAM off. With SAM on, the existing
SAM box route admitted one busy product photo. Its matte and PNG match the output from
`main` byte for byte. The cutout preserves the visible part of an occluded bottle, so
it passes the numeric checks but is visually incomplete.

Every earlier pass kept identical matte and PNG bytes. IS-Net attempted two photos and
admitted neither. The current clear-glass route takes the bottle that IS-Net had rescued
on the older branch. The owner's decision makes the fallback available for eligible
photos outside this corpus.

In Chromium at 1440 × 900, the saved-method sample proof for the 17.98 MP glass bottle
used the classical route without a model download. A separate inference probe on that
same file used the production standalone CSP and downloaded the pinned file on first
use. A fresh page reused the verified Cache Storage entry and reproduced the same matte
without a second request.
