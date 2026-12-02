# Provider cassettes

Recorded Gemini exchanges, replayed by CI so the transport normalizer has a
contract-drift signal that does not need a credential.

**This corpus is currently empty, and that is the expected shipped state.** A
cassette may only come from `--record` against a live key. Nothing here is
hand-written, synthesized, or copied from a provider's documentation — a
fabricated cassette would prove the parser accepts a shape nobody ever sent.
An obsolete recording must be removed rather than rewritten: its request and
response shape are active compatibility evidence, and changing either without
a fresh live recording would fabricate that evidence. Tests that need a
recording create their own temporary corpus.

## Recording

Recording needs a live `GEMINI_API_KEY` or `GOOGLE_API_KEY` and bills a real
request. Use the photo-editor key wrapper and a canary's exact closed live arguments; `--record` alone
does not satisfy those grammars. For example:

```bash
~/.config/ai-keys/session-node ~/.config/ai-keys/session/cli.mjs run \
  --profile photo-editor --aliases gemini -- \
  npm run automation:agent-gemini-canary -- \
  --live --allow-remote-content --max-provider-dispatches=2 --record
```

A canary flushes cassettes only when it passes. A failed run writes nothing,
because a recorded failure would replay green forever afterwards.

## Replaying

Replay makes **zero** network calls and needs no credential:

```bash
npm run automation:cassette-replay
```

With no cassettes it prints `cassette-corpus-empty`, warns on stderr, and exits
0. A recorded corpus runs each canary in `--replay`; a request the corpus does
not contain is a `cassette-miss`, never a fall-through to the network.
`npm run automation:agent-eval-ladder:cassettes` feeds this same replay into
the evidence ladder as an explicitly replayed-recorded evidence block — never
live-provider proof.

## Re-seeding

The replay runner covers exactly three recorded canaries, with these closed
arguments:

- `agent-run-gemini-canary`: `--live --allow-remote-content --max-provider-dispatches=2`
- `agent-invariant-gemini-canary`: `--live --allow-remote-content --max-provider-dispatches=1 --scenario=layer-opacity`
- `agent-run-gemini-replay-canary`: `--live --allow-remote-content --max-provider-requests=3`

That is narrower than the five canaries described in `docs/AUTOMATION.md` as
accepting `--record`: the cassette replay runner replays only these three.
A recording under any other canary ID is not seeded replay coverage and the
repository honesty guard rejects it while the manifest covers zero cassettes.

Record all three through the checked key wrapper. Each command bills a real
provider request, and each canary flushes its cassette only after a pass:

```bash
~/.config/ai-keys/session-node ~/.config/ai-keys/session/cli.mjs run --profile photo-editor --aliases gemini -- npm run automation:agent-gemini-canary -- --live --allow-remote-content --max-provider-dispatches=2 --record
~/.config/ai-keys/session-node ~/.config/ai-keys/session/cli.mjs run --profile photo-editor --aliases gemini -- npm run automation:agent-invariant-gemini-canary -- --live --allow-remote-content --max-provider-dispatches=1 --scenario=layer-opacity --record
~/.config/ai-keys/session-node ~/.config/ai-keys/session/cli.mjs run --profile photo-editor --aliases gemini -- npm run automation:agent-gemini-replay-canary -- --live --allow-remote-content --max-provider-requests=3 --record
```

Then verify both CI entry points:

```bash
npm run automation:cassette-replay
npm run automation:agent-eval-ladder:cassettes
```

The first command must print `"classification":"replay-passed"`; the second
must report `cassetteEvidence.classification` as `replay-passed`.

In the same commit, retract all four empty-state claims or
`scripts/provider-cassette-corpus-honesty.test.ts` will remain red:

- the bold expected-empty sentence near the top of this file
- the bold ships-empty sentence in `docs/AUTOMATION.md`
- ` (0 recorded, wire-shape UNGATED)` and ` (0 recorded, tier empty)` from the
  two cassette step names in `.github/workflows/ci.yml`

`EMPTY_CORPUS_CLAIMS_V1` in
`scripts/provider-cassette-corpus-claims.ts` is the authoritative checklist of
those retired literals. Leave it unchanged so the seeded-corpus guard can prove
all four are absent.

Also update the `routes the production CLI entry to the GitHub step summary`
cases in both runner test files: they deliberately exercise the shipped empty
corpus and must stop expecting the UNGATED summary once replay passes.

When a recording becomes obsolete, remove it rather than rewriting it. Only a
fresh passing live run may replace retired evidence.

## What is stored, and what is not

Each file holds one exchange: the endpoint **path**, the method, a digest of
the request, the response status, and the response body.

Never stored:

- **Request headers.** The recorder does not accept them at all, so the
  `x-goog-api-key` header carrying the credential has no path to disk.
- **Host or origin.** Only the path is kept.
- A body that trips a credential sentinel, or one over the declared size cap.
  Both are refused outright rather than scrubbed or truncated — a scrub that
  quietly succeeds is indistinguishable from one that quietly missed a copy.

## The digest is not authentication

Each cassette carries a self-digest, and replay refuses a record whose digest
does not match its content. Like the FNV fingerprints used elsewhere in this
repo, it is a deterministic accidental-change check: it catches hand edits and
drift. It does **not** prove a byte came from Google.

Replay proves the parser still accepts the recorded shape. Nothing more — a
cassette cannot approve a proposal, grant consent, widen an allowlist, or make
a canary pass.

## Layout

```
tests/cassettes/<canary-id>/<scenario>/<NNN>-<key-prefix>.json
```

`NNN` orders the multi-round canaries, where request order is semantic.
