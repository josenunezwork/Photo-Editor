# Saved Looks depend only on the code their steps run

- Status: Accepted
- Date: 2026-12-22
- Decided by: the lane, within the owner-approved stage 0 plan (split the saved-Look fingerprint; keep stored Looks valid)

## Context

One digest over 244 files identified every saved Look. It moved 76 times between 2026-12-06 and 2026-12-22, and each move
made every saved Look stale, including moves that changed only RAW reading, the command line, or run bookkeeping. A counter
in the digest meant that even an exact revert left them stale. Role-method and recorded runs carried no code identity, and
`method upgrade` wrote current digests into a Look without running it.

## Decision

1. Covered files are split into parts (`scripts/methodLocalDigest/codeParts.ts`): the code every Look runs, the
   reference-tone step, the layer-program renderer, the command-line host, and photo reading per host and per format. A Look's
   step binds the parts it runs. Subject, framing, fill and shadow stay one part: every Look that makes an output runs all of
   them and they import each other.
2. Files that decide no pixel, matte or hold (job storage, run drivers, the method library, proof records, the
   command-line run script) are no longer covered.
3. A fingerprint is a function of file contents. The manifest remembers every accepted content, so a revert restores the
   old fingerprint and needs no declaration.
4. While a digest's parts equal the tree at the split, the digest is the old single one. Stored Looks, proofs, prepared
   photos and unfinished runs therefore match as they are; nothing stored is rewritten. The three digests before it, whose
   Look code is byte-identical, are accepted the same way.
5. Photo reading does not stale a Look. A proof binds the decoded pixels of its samples, not the files, and a photo whose
   decoded pixels change stops matching its own witness. Prepared photos and command-line runs do bind it, the latter only
   for the formats in the run.
6. A role-method run stores the code identity in `run.json` and refuses to resume on another, or when it has none. A
   recorded-automation report states it; such a run never resumes, because it needs an empty output folder.
7. `method upgrade` needs `--sample PHOTO_DIR` when the digests change, and writes the look file only after the look has
   run on them and finished at least one. The report says why any were held, and the results stay beside the new file for a
   person to look at.

## Consequences

- Replaying the last 75 moves against the split, 37 would not have made a Look without a reference tone stale.
- A fresh command-line run after a change to the command-line host is not refused, as the Look's proof came from the
  browser host. Resuming across such a change is refused.
- A role-method run started before this change cannot be resumed; it has to be started again.
