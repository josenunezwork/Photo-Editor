# ADR 0156 — Every provider role defaults to its provider's newest model and API version

Status: Accepted — decided by the owner on 2026-11-17 ("use the latest api version for api calls on this project";
then "latest model", dropping the keep-the-tier rule). Number may move when other ADRs land.

## Decision

Each role's default is the newest model its provider lists, on the provider's newest stable API version. A role keeps
an older or cheaper model only where the newest one cannot do its job; none needed that exception this time. Older
ids stay accepted wherever a person may have saved or configured one, and records written under an earlier default
(planning receipts, region suggestions, a hosted turn proxy not yet regenerated) still validate.

| Role | Old default | New default |
| --- | --- | --- |
| OpenAI engine routine planner | `gpt-6.1-terra` (latest Terra) | `gpt-6.2-sol` (latest Sol in the catalogue) |
| OpenAI engine repair, expert critic | `gpt-6.1-sol` | `gpt-6.2-sol` |
| OpenAI engine critic | `gpt-6-luna` | `gpt-6.2-sol` |
| OpenAI method author | latest Sol, priced as `gpt-6.1-sol` | latest Sol at its own price |
| OpenAI image edit | `gpt-image-2.5-sunburst` | `gpt-image-2.6-sunburst` |
| OpenAI browser / Ask key, smoke, edit queue | `gpt-5-mini` | `gpt-6.2-sol` |
| Codex CLI planner | `gpt-6-astra` | `gpt-6.2-sol` |
| Gemini engine routine planner and critic | `gemini-3.8-flash` | `gemini-4-carbon` |
| Gemini engine repair and expert critic | `gemini-4-argon` | `gemini-4-carbon` |
| Gemini best-of ranker | `gemini-3.8-flash` | `gemini-4-carbon` |
| Gemini fast planning profile, companion default, canaries | `gemini-3.5-flash-lite`, thinking `minimal` | `gemini-4-carbon`, thinking `low` |
| Gemini reasoning profile, Agent Run, hosted turn | `gemini-3.6-flash` | `gemini-4-carbon` |
| Gemini image edit | `gemini-nano-banana-2.1` | unchanged (already newest); `gemini-nano-banana-3` from 2026-12-08 (see below) |
| Gemini API version | `v1beta` | `v1` |
| Claude council: reasoning / balanced / fast | `claude-opus-5` / `claude-sonnet-5` / `claude-haiku-4-5` | `claude-fable-5-2` on every tier, effort high / medium / low |
| Claude CLI planner | `claude-opus-5-5` | `claude-fable-5-2` |
| Anthropic Messages API version | `2023-06-01` | `2026-10-21` |

Wire changes: Gemini `v1` takes the same `generateContent`, `countTokens` and Interactions bodies as `v1beta`
(checked with free `countTokens` calls and a model `GET` on both versions for `gemini-4-carbon`, `gemini-4-argon`,
`gemini-3.8-flash` and `gemini-nano-banana-2.1`). `gemini-4-carbon` lists thinking levels low, medium and high, so
the fast profile moved from `minimal` to `low`. Claude `2026-10-21` rejects sampling parameters, a document in an
assistant turn and cited text in a user turn, none of which the transport sends; the newest Claude models reject a
forced `tool_choice`, so a required tool call is now sent as `auto`.

## Evidence (read 2026-11-17, no keys, no generation)

- OpenAI `GET /v1/models`: newest `gpt-6.2-sol` (created 2026-11-02), `gpt-image-2.6-sunburst` (2026-10-28). No dated
  `gpt-6.2-sol-2026-11-17` id is listed; the method author still accepts a dated response snapshot.
- https://developers.openai.com/api/docs/pricing: `gpt-6.2-sol` standard $2 / $10 per million tokens;
  `gpt-image-2.6-sunburst` image in $8, text in $5, image out $30 (same as 2.5).
- https://developers.openai.com/api/docs/guides/image-generation (its token calculator): GPT Image 2.6 output tokens
  are 4.2× (low) and 3.3× (medium) the 2.5 count; high and above are unchanged.
- Gemini `GET /v1/models` and `/v1beta/models`: both list `gemini-4-carbon` (input 1,048,576, output 32,768,
  `generateContent` + `countTokens`). https://aistudio.google.com/docs/models: Carbon is "our strongest reasoning
  model", latest update November 2026. https://aistudio.google.com/docs/api-versions: `v1` is the stable version.
- https://aistudio.google.com/docs/pricing: `gemini-4-carbon` and `gemini-4-argon` $2 / $10 through 2026-11-30 and
  $4 / $20 from 2026-12-01; the code uses $4 / $20 throughout, so no reservation or receipt understates a charge.
- https://platform.claude.com/docs/en/about-claude/models/overview: `claude-fable-5-2` ($8 / $40) is the most recently
  released model (retirement no sooner than 2027-11-09, later than every other current model).
  https://platform.claude.com/docs/en/api/migration-2026-10-21 for the API version. No Anthropic key is in the
  photo-editor profile, so no Anthropic list call was made.

## Amendment 2026-12-08: Gemini image edit moves to Nano Banana 3

The owner moved the Gemini image default to `gemini-nano-banana-3` once the models list showed it. Facts read on
2026-12-08: `GET v1beta/models/gemini-nano-banana-3` gives inputTokenLimit 131,072 (2.1: 65,536), outputTokenLimit
65,536, thinking, `generateContent`, `countTokens` and `batchGenerateContent`. https://aistudio.google.com/docs/pricing
(entry `gemini-nano-banana-3`): $1.50 input, $7.50 text and thinking output, $30 image output per million tokens;
1,120 tokens ($0.0336) per 1K image, 1,680 ($0.0504) at 2K, 3,780 ($0.113) at 4K, 11,340 ($0.3402) at 8K; batch is
half. https://aistudio.google.com/docs/image-generation: thinking levels minimal, medium (default) and high; up to 14
reference images; its own 1K and 2K canvas table, which differs from 2.1 for every ratio except 1:1, 1:4 and 4:1
(for example 3:2 is 1248x832, 4:5 is 895x1120, both confirmed live). The Interactions endpoint rejects
`max_output_tokens` for this model ("not supported for this model", live), so the service omits it for Nano Banana 3
only; the pre-check keeps 2.1's output and thinking allowance and settlement accepts reported usage up to the model's
own output limit, so a larger reply settles at its real cost as an overage. Holds are unchanged ($1.50 full photo,
$0.15 regional floor); the full-photo bound rises from $0.62 to $0.81 with the larger input limit. Nano Banana 3 calls
carry the execution revision suffix `-nb3-v1`. `gemini-nano-banana-2.1` stays priced and admitted
(`--gemini-image-model nano-banana-2.1`), on its own canvases and bodies, so a saved configuration still runs. The
offline pilot still names 2.1 with its own fixed 1K carrier table. The catalogue clean plate moved to Nano Banana 3 with
the tagged hard mask on 2026-12-09 (ADR 0252) and keeps the 2.1 envelope for photos that cannot take the crop.

Review follow-up, same day. Without an output cap the regional quote is no longer a bound, so the Nano Banana 3 price
row carries its own measured allowance. Thought tokens on 34 live 1K regional calls: minimal (removal, clean plate)
327 to 1,174, median about 400; medium (surgical repair, add-integrate, outpaint frame, three calls each) 669 to 1,639,
median 1,066. Output always equalled the image tokens exactly. The row allows 4,096 thought tokens at minimal and
6,144 at medium (over 3x the observed maximum) and 1,536 unclassified output tokens (2.1 keeps 0 / 1,536 and 3,072).
Regional quotes are $0.119 / $0.135 at 1K and $0.149 / $0.164 at 2K (minimal / medium), inside the unchanged $0.15 and
$0.20 holds. Minimal is already the lowest level the model accepts and stays on removal, clean plate, relight and
harmonise; surgical repair, add-integrate and outpaint frame stay on medium, because they synthesise structure and no
study shows minimal is good enough for them. The true worst case is the output limit: about $0.52 at 1K and $0.54 at
2K if the excess is thinking (up to about $1.97 if it were billed as image output). Nothing refuses on that; a charge
above the hold settles at its real cost as an overage and the ledger refuses the next call it no longer fits. Totals
that parse with a broken breakdown settle as actual at the larger of input + output at the image rate + thinking at
the text rate, and the quote; only usage with no parseable totals settles at the quote. All 24 Nano Banana 3 canvases
(14 at 1K, 10 at 2K) were confirmed live. Size checks read the execution revision without its `-nb3-vN` model suffix
(`geminiTransportRevision`), so the automatic-size Nano Banana 3 service still steps large regional crops up to 2K.

Removal default, 2026-12-08 (owner). Regional removals on Nano Banana 3 whose target no neighbour overlaps go as the tagged hard mask
([ADR 0119](0119-engine-area-edits-preserve-outside.md), amendment of the same date): the crop at its own size as a PNG
rather than on a 1K or 2K canvas. The quotes above still bound it: a crop up to one megapixel prices on the 1K row and
a larger one on the 2K row, and a crop whose bound is above the call's hold goes as the envelope instead. The thought
token counts above were measured on envelope calls.

## Consequences

Per-call ceilings rise for every role that moved off a cheaper line: OpenAI critic $0.021 → $0.21; Gemini routine and
critic $0.079 → $0.42, repair $0.21 → $0.42, ranker $0.02 → $0.105; the Claude council's fast tier is about 8× and its
balanced tier 4× dearer. OpenAI repair and expert critic fall from $0.41 to $0.21. GPT Image 2.6 at low or medium
quality produces more output tokens than 2.5; the engine sends no quality, so its default cost is unchanged. Older
OpenAI rows (`gpt-6-luna`, `gpt-6.1-terra`, `gpt-6.1-sol`) stay at or above today's list price. `gemini-4-carbon` is
not yet trusted to omit `serviceTier` the way Argon does, so an omitted tier keeps the full hold until a live response
shows it. The Gemini planner price window now ends 2027-01-01, when the Flash rows double.

Amended 2026-12-16 by [the newer-model and price-date record](0281-a-newer-model-or-one-model-s-price-change-no-longer-stops.md): each Gemini model has its own price dates,
and a newer listed model is reported, not a reason to refuse.
