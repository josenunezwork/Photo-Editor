# ADR 0209 — Draft: lint and contract enforcement of four layering rules

Status: draft (lane enf-lint).

Decision: four rules that were prose become mechanical.

- `src/lib/automation` non-test files may not import `react`, `react-dom`, `@radix-ui/*` or `lucide-react`. Added to the
  lower-layer `no-restricted-imports` options for that glob, repeating the earlier patterns because flat config replaces
  rule options rather than merging them.
- No non-test file under `src` may import `agentCommandParityDecisions`.
- `getContext('2d')` and a `putImageData` plus blob-encode round trip under `src/engine`, `src/lib/export`, `src/model` and
  `src/tools` are confined to allowlists (shrink-only) in `canvas2dBoundary.contract.test.ts`.
- Every pinned menu title is Title Case (small words lowercase, six selection-combine titles excepted), and every
  `createPortal` under `src/ui/automation` carries the keymap boundary attribute or is allowlisted. Three portal entries
  are marked BACKLOG: real gaps to fix.

Consequence: the allowlists and exception sets may only shrink; a stale entry fails the test.
