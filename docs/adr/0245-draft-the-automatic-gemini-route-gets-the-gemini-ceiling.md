# ADR 0245 — Draft: the automatic Gemini route gets the Gemini ceiling

Status: draft (lane g-geminiceiling, 2026-12-08)

## Decision

`defaultEngineImageService` reads the image route from its own output, after it adds the automatic
`--image-provider gemini` or `--image-providers gemini,openai`. A route that includes Gemini gets
`--image-cost-micros` = `GEMINI_IMAGE_MIN_RESERVATION_MICROS` (1,500,000). An OpenAI-only route keeps 500,000.
An explicit `--image-cost-micros` is never changed.

## Why

Before, the check read only the incoming arguments, so a person with only a Gemini key (the common case) got
500,000. The Gemini service refuses a whole-photo or reference call below max(price bound,
`GEMINI_IMAGE_MIN_RESERVATION_MICROS`) with "allowance-insufficient", so those paid edits were silently blocked.

## Prices

Read on 2026-12-08 from Google's Gemini API pricing page (https://ai.google.dev/gemini-api/docs/pricing, which now
redirects to https://aistudio.google.com/docs/pricing). For `gemini-nano-banana-3` (the default
`GEMINI_IMAGE_DEFAULT_MODEL`), Standard tier: input $1.50 per million tokens (text/image/video), output $7.50 per
million (text and thinking) and $30.00 per million (images); per image $0.0336 at 1K, $0.0504 at 2K, $0.113 at 4K.
The service's worst-case bound for one 2K call (`geminiImageCostBound`) is about $0.81, below the existing $1.50
reservation, so the reservation constant is reused unchanged.

## What did not change

The per-call hold, product consent, the price table and `geminiImageService.ts`.
