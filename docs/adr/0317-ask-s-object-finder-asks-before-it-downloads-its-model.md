# ADR 0317 — Ask's object finder asks before it downloads its model

- Status: accepted (product decision delegated by the owner; decided by the lane that built it, 2026-12-22)
- Amends: [ADR 0232](0232-draft-adr-markseg-core-on-device-promptable-object-selection.md), "What the browser
  contacts, and what leaves the device"

## Context

ADR 0232 let arming Point or Brush, or the first mark, start the 97 MB SAM 2.1 download from `huggingface.co`. The
composer showed progress and a Cancel, but nobody was asked first.

## Decision

- The model's files are requested only after the person presses **Download** (or **Try Again**) on the question, or
  while their earlier yes for this model is on record. The look model's yes does not count for this one.
- The rule is held where the request is made: the worker reads its cache and, without the yes in the request, ends
  `not-allowed` before any network call. A damaged cached copy is treated the same way.
- The question appears only once a mark needs the model, on a computer that can run it. The mark waits for the answer.
- **Not Now** and **Cancel** take the yes back and stop what is running. The quick on-device pick answers instead, a
  Brush stroke stays as brushed, and a sentence says what is missing, with a way back to the question.
- The question goes when its mark can no longer be made: Point turned off, or the photo changed. The second press of a
  double click never answers it.
- The yes stays until it is taken back. If the browser drops the stored model but keeps the yes, the next Point or Brush
  downloads it again without a new question, with the progress and Cancel shown; clearing the site's data clears both.
- Arming a tool still warms a model that is already here. With no yes on record, arming shows no question and requests nothing.

## What still may not happen

No photo, mark or words go with the request. No other file, revision or host is allowed. No agent tool or
automation command answers the question: the yes is written only by its buttons.
