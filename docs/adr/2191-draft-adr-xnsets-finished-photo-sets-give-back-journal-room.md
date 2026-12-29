# ADR 2191 — Draft ADR (xnsets) — Finished photo sets give back journal room, full journals roll over, and damaged files stay untouched until the person sets them aside

Decided 2026-12-28 by the builder of lane `xnsets` on the owner's order; amends the collection journal capacity and
recovery rules of ADR 0094.

## Context

Each photo set reserves its worst-case journal commitment up front (`memberCount × 64 + 16` records of 2 kB) inside a
128 MiB, 128,000-record, 128-set journal file. Previously, that worst-case room was never returned after a set finished,
and 128 sets filled the file for good. After roughly 1,000 photos across finished sets, every new set was refused
permanently even though the file was tens of kilobytes.

Separately, a power cut leaving an unfinished last line, an empty lock file, or a stop mid-takeover left the journal
unopenable while the app only said "A collection-ready paired engine is required." or "The collection is unavailable."

## Decision

- **Reclaim room when no photo of a set can still cost anything.** Once every attempt in a set is terminal and no new
  attempt can ever be admitted (all members attempted, over-budget, failed or inconclusive canary without continuation,
  or blocked/interrupted sample selection), the set counts only its written records and bytes plus exact room for its
  remaining possible late records (`retire`, `image-overage`, `stop`, `epoch`, `continue`, `selection-settlement`).
  Replay applies the exact same rule while opening the file. Unfinished sets still hold their full worst-case room, so
  two live 500-photo sets remain the ceiling and a third simultaneous unfinished 500-photo set is still refused.
- **Roll over to numbered segments when a file is full.** When a journal file reaches 128 sets or its per-file event or
  byte ceiling while global unfinished sets still fit within the existing ceilings, the journal opens `<path>.2`,
  `<path>.3`, and so on (up to 1,024 contiguous segments) under the same private directory and single `.lock` lease.
  Prior segments stay readable, keep all collection, ledger, event, attempt, task, and reservation tombstones enforced
  globally, and still accept late records for their own sets. A missing segment in the sequence fails closed as damaged.
- **Recover abandoned lock artifacts without stealing live locks.** A 0-byte `owner` file or a dead `reclaim` left by a
  stop during takeover is reclaimed atomically; new `owner` files are staged and fsynced before linking so crashes do
  not leave empty locks. Any live `owner` or live `reclaim` is refused as `in-use`.
- **Never discard an unfinished last line automatically.** A cut tail (missing trailing newline) cannot be distinguished
  with certainty from truncated confirmed evidence. On open, it is refused as `damaged` and left byte-for-byte intact.
  The engine reports the closed reason (`full`, `damaged`, `in-use`) in a status response header
  (`X-Gimpshop-Collection-Journal`), and only when the person explicitly confirms **Set Aside Old File** does the engine
  move the damaged file (and any segments) aside unchanged under a `.damaged-*` name and start a fresh journal.

## Consequences

- Shops running hundreds of photos a week no longer hit a permanent wall at ~1,000 photos or 128 sets, with no increase
  to per-file ceilings and no change required in the Mac app.
- Setting aside a damaged journal preserves all prior evidence verbatim on disk; stopped sets from the moved-aside file
  can no longer be resumed, while already delivered output files stay untouched.
