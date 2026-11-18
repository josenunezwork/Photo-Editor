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
| Gemini image edit | `gemini-nano-banana-2.1` | unchanged (already newest) |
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

## Consequences

Per-call ceilings rise for every role that moved off a cheaper line: OpenAI critic $0.021 → $0.21; Gemini routine and
critic $0.079 → $0.42, repair $0.21 → $0.42, ranker $0.02 → $0.105; the Claude council's fast tier is about 8× and its
balanced tier 4× dearer. OpenAI repair and expert critic fall from $0.41 to $0.21. GPT Image 2.6 at low or medium
quality produces more output tokens than 2.5; the engine sends no quality, so its default cost is unchanged. Older
OpenAI rows (`gpt-6-luna`, `gpt-6.1-terra`, `gpt-6.1-sol`) stay at or above today's list price. `gemini-4-carbon` is
not yet trusted to omit `serviceTier` the way Argon does, so an omitted tier keeps the full hold until a live response
shows it. The Gemini planner price window now ends 2027-01-01, when the Flash rows double.
