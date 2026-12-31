# ADR 0263 — Draft ADR: desktop bridge sections for wave 3 (keys, notify, models, files, memory, ai, photos, login)

Status: draft (lane desk-contract3, 2026-12-11). Extends ADR 0255 (one platform seam for a desktop shell); keeps its
Kept rule 3 and its error rule (`{ ok: false, code }` only, never a message, stack, path or payload text).

## Context

Every desktop-only capability of wave 3 needs a bridge section, and the contract, the web host and the desktop host
are one shared trust boundary. Defining every new section in one change lets each feature lane add only
`desktop/src/sections/<name>.ts` and its own feature code.

## Decision

`DESKTOP_SECTIONS` gains `keys`, `notify`, `models`, `files`, `memory`, `ai`, `photos` and `login`. Each is `null`
on the web host and on a desktop shell that does not report it; the shell still loads a section only when its
`sections/<name>.js` exists, so the new channels answer `unavailable` until a lane ships the file. Every request and
reply is parsed to exactly its documented shape (exact keys, plain objects, no extra key, no NaN, no fractions).
New error code: `timeout` (an `ai.run` or `models.segment` that ran out of time).

| Channel | Request | Reply | Caps |
|---|---|---|---|
| `keys.list` | `{}` | `{providers}` | providers from the allowlist, no duplicates |
| `keys.get` | `{provider}` | `{value: string or null}` | value 20-512 chars, no whitespace, Cc or Cf |
| `keys.set` | `{provider, value}` | `null` | as above; a parse failure never carries the value |
| `keys.forget` | `{provider}` | `null` | |
| `notify.show` | `{title, body, tag}` | `null` | title 1-128, body 0-1,024 (newlines only), no control or format characters, no URL; tag `[A-Za-z0-9._:-]{1,64}` |
| `notify.progress` | `{done, total, held}` or `null` | `null` | counts 0-1,000,000, `done` and `held` at most `total`; `null` clears |
| `models.status` | `{}` | `{available, reason?}` | `isnet`, `sam31`; `reason` is a contract error code, never text |
| `models.segment` | `{model, width, height, rgba, points?, box?}` (box: whole-pixel edges, 0 <= x0 < x1 <= width, 0 <= y0 < y1 <= height) | `{width, height, alpha, masks?}`, masks 1-4 `{alpha, score 0-1}` in the model's order | edges 1-16,384, `rgba` exactly width x height x 4 bytes, 512 MB; at most 64 points inside the image; `alpha` exactly width x height; alpha + masks within the transfer cap. The editor SAM dialog uses it when `models.status` lists `sam31`; saved methods keep the paired worker. A reply with masks shows each score as predicted mask quality; a one-alpha reply has no model score and is shown with none (score kind `none`). |
| `files.dragOut` | `{name, bytes}` | `null` | a single safe file name (no slash, colon, backslash, control or format character, device name, trailing dot or space), 1 byte to 512 MB |
| `files.takeOpened` | `{}` | `{files: {name, bytes}[]}` | at most 100 files, 512 MB in all |
| `memory.limits` | `{}` | `{heapLimitBytes, deviceMemoryBytes}` | positive safe integers |
| `ai.list` | `{}` | `{clis, local}` | `clis` ids `codex`, `claude`, `agy` (unique) with a printable version of at most 64 chars; at most 32 local runners `{id, label}` |
| `ai.run` | `{runId, id, model?, prompt, images?, timeoutMs}` | `{text}` | `runId` 32 hex (minted by the page, so `ai.cancel` can name the run); `id` and `model` start with a letter or digit (never read as a CLI flag); prompt 1-24,576 chars (fits the router's 64 KB structured budget); at most 8 non-empty images, 512 MB in all; `timeoutMs` 1,000-600,000; reply at most 1,048,576 chars |
| `ai.cancel` | `{runId}` | `null` | |
| `photos.pick` | `{max}` | `{items: {name, bytes, width?, height?}[], left?, waiting?}` | `max` 1-100; items at most 100, 512 MB in one reply; `left` names what cannot be handed over; `waiting` 1-100 counts what `photos.next` still holds; `denied`, `cancelled`, `unavailable` arrive as error codes |
| `photos.next` | `{}` | as `photos.pick` | the rest of the last pick, until a reply has no `waiting` |
| `login.get` | `{}` | `{openAtLogin}` | boolean |
| `login.set` | `{openAtLogin}` | `{openAtLogin}` | boolean; the reply is the state the system now holds |

Events: `notify.clicked {tag}` and `files.opened {count}` (count 1-100).

Provider allowlist for `keys`: `openai` and `gemini`, the existing browser providers; a new provider is one entry in
`DESKTOP_KEY_PROVIDERS`.

## Kept rule 3 reading

Click-only (a person's click, or a mode a person explicitly switched on; never automation, an agent or an MCP tool):
`files.dragOut` (a person's drag), `photos.pick`, `login.set`, `keys.set` and `keys.forget` (the settings screen;
the one-time move of existing keys out of the page's storage is the app moving its own data, not acting outside the
app), `ai.run` and `ai.cancel` (only a person's Ask turn, under the existing consent and spend ceiling), and
`models.segment` (a person's editor action). Not click-only, because they act inside the app or only report:
`keys.list`, `keys.get` (the existing provider turn's read, as today's IndexedDB read), `notify.show`,
`notify.progress`, `models.status`, `files.takeOpened` (files the person opened with the app), `memory.limits`,
`ai.list` and `login.get`. Each feature lane pins its own rule with a test where it adds a call.

Two later records let `models.segment` answer a person's wish to Ask as well: [ADR 2200](2200-ask-looks-for-a-named-thing-itself-before-it-asks-for-a-tap.md)
for a sentence that names a thing, and the amendment in [ADR 2221](2221-one-ask-a-photo-a-set-and-a-project-take-the-same-road.md) for photos and sets.

## Consequences

- Nothing leaves the device through this change: it adds parsers and null fields only. What `ai.run` sends to a
  CLI's own provider is decided, with consent and ceiling, by the desk-localai lane.
- The web boot chunk gains only the eight `null` fields; the parsers stay in the lazy desktop chunk.
- A longer `ai.run` prompt needs the router's structured budget raised per channel first (follow-up for desk-localai).
