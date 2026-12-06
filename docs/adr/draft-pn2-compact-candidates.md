# ADR draft — Prepared results are stored compressed

Status: draft (pn2-compact-candidates lane; decided by the lane under delegated product decisions).

## Decision

A prepared result (method candidate) staged in the `methodCandidates` IndexedDB store is written as a compact row:
the same key (`id`) and every non-pixel field in place, plus `encoding: 'compact-v1'`. Each pixel plane (source
RGBA, mask, shadow alpha, logo RGBA, preview RGBA, the deferred raster's cleaned RGBA, and the native foreground and
alpha) is replaced by `{ deflateRaw, byteLength }`: lossless `CompressionStream('deflate-raw')` bytes and the raw byte
length. `projectMethodCandidateCodec.ts` owns the format; `projectMethodStorage.ts` encodes before the staging
transaction and decodes after the read transaction, before validation.

The draft store's 4 GiB limit, each item's `methodResult.storageBytes`, the job's `candidateStorageBytes` and the
store total row count the compressed plane bytes. The 1 GiB per-candidate refusal still applies to raw bytes.

## Why

The 4 GiB limit was spent on raw planes; catalogue photos with flat backgrounds compress several times over, so the
same limit now holds several times as many prepared photos.

## Backward compatibility

- A row without `encoding` is the original raw shape and decodes as itself. Such rows are never rewritten, and their
  recorded raw `storageBytes` is never recomputed, so totals stay consistent with the ledger.
- `payloadDigest`, candidate ids, receipts and Keep/Undo read the decoded raw record; their values are unchanged.
- A compact row whose plane fails to decompress or whose decompressed length differs from the recorded length reads
  as an unreadable candidate (null), as a damaged raw row does today. Nothing is thrown and nothing is deleted.
- An unknown future `encoding` value reads as unreadable rather than being guessed at.
- An older app version cannot read compact rows: it would see plane objects instead of byte arrays and treat the
  prepared result as unreadable. Downgrades within a project's life are
  rare and lose only re-computable drafts, never kept work.

## Unchanged

No stored row is deleted or migrated by this change. The worker protocol, `jobs/types.ts`, `database.ts` and the
4 GiB `candidateStorageBytes` bound are unchanged.
