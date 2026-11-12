# GIA harness reduction — one segmenter, no Sets, no private intermediates

Owner direction, 2026-11-12: "replace SAM 2 with 3, remove Set … look at what it touches and refactor those
replacing it, look at intermediate tasks and handle it carefully." Three serial lanes in one checkout, one writer at
a time, because all three edit `service.ts`, `types.ts`, `protocol.ts`, `client.ts` and the task panel.

Rules for every lane:

- Delete leaf to root; keep the tree compiling and the touched suites green at each commit.
- No behaviour change for what remains. In particular the mandatory expert-review rules for image-service outputs,
  the delivery gate, Keep conditions and budgets must be byte-for-byte equivalent in effect.
- A removed capability is removed on both sides of the wire in the same commit (client probes and worker status).
- ADRs are amended, not deleted: each removed authority gets a dated "Withdrawn" note. Specs for removed features
  are deleted with their index rows.
- No full gate inside a lane. Lanes run `npm run typecheck`, `npm run typecheck:scripts`, lint on touched files and
  the focused suites; the integration owner runs `npm run verify` once per lane and re-pins.

## Lane C — private intermediate images (first)

Remove the opt-in "Private Intermediate Images" feature: its setup checkbox and activity strip, the controller's
intermediate dispatch and accounting, the worker's `/v1/intermediate/*` routes, registry, review contract, resource
budget and task host, the `compositeOutput*` origin machinery that exists only to adopt an intermediate final, the
`--intermediate-stage-bytes` flag, the client probe entries and the feature-capability names.

Decisions:

1. `TaskGrant` keeps every ordinary budget field it inherits from `IntermediateTaskBudget`; the interface is inlined
   before its file is deleted.
2. `GENERAL_IMAGE_PROTOCOL` stays `general-image-v13`. A bump was tried and reverted: the literal is typed into saved
   collection and method records, so v14 would have stopped stored collections from parsing. A stale worker that
   still reports the removed status keys is refused by the browser's exact-key status parser, which fails closed.
3. The `origin` field and the `image-derived-composition` working-input kind go, because only composite adoption
   populated them. The expert-review requirement for image-service outputs is unchanged and must be shown unchanged
   by the existing review tests still passing without edits to their assertions.
4. ADR 0092, 0093 and 0096 each get a "Withdrawn 2026-11-12" note on their private-intermediate amendments.

Proof: the two feature-only test files are deleted; every other touched suite passes with assertions unchanged
except where an assertion named the removed feature; `grep -ri intermediate` over the four general-image trees
returns only the English word.

## Lane B — Sets (second)

*Decisions recorded after recon.*

## Lane A — SAM 3.1 as the only segmenter (third)

*Decisions recorded after recon.*
