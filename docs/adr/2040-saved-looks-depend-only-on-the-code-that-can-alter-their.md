# ADR 2040 — Saved Looks depend only on the code that can alter their output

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
   reference-tone step, the renderer core, the rest of the layer-program renderer, the command-line host, and photo reading per
   host and per format. A Look binds everything except the reference-tone step it does not have and the renderer code no
   ordinary run of a Look reaches (fills, repairs, recolours, scene parts). Subject, framing, fill and shadow stay one part: every Look that makes an output runs all of
   them and they import each other.
2. Files that decide no pixel, matte or hold (job storage, the method library, wording) are no longer covered. Run drivers and
   the command-line run script stay covered: they choose the subject model, the marks to remove and the captions. Files that
   read TIFF pixels, photo orientation and embedded profiles, which the old digest missed, are covered.
3. A fingerprint is a function of file contents. The manifest remembers every accepted content, so a revert restores the
   old fingerprint and needs no declaration.
4. While a digest's parts equal the tree at the split, the digest is the old single one. Stored Looks, proofs, prepared
   photos and unfinished runs therefore match as they are; nothing stored is rewritten. One earlier
   digest, whose covered files were byte for byte the same, is accepted the same way. The two around it lack a change to how
   the command line finishes small products, so they are not.
5. Photo reading and the command-line host stale a Look. A witness guards the sample photos only. Every other photo would be
   read or finished differently with nothing said, because a Look file does not record which formats or host it was proven with.
6. A role-method run stores the code identity in `run.json` and refuses to resume on another, or when it has none. A
   recorded-automation report states it; such a run never resumes, because it needs an empty output folder.
7. `method upgrade` needs `--sample PHOTO_DIR` when the digests change, and writes the look file only after the look has
   run on them and finished at least one. The report says why any were held, and the results stay beside the new file for a
   person to look at.

## Consequences

- Replaying the 76 moves since 2026-12-06 against the split, about 10 would not have made a Look without a reference tone stale. The
  larger gain is that a revert restores Looks. To narrow it further, a Look file must first record what it was proven with.
- `--layer-program` draws with renderer code a Look does not bind, so its summary says every result must be looked at.
- A role-method run started before this change cannot be resumed; it has to be started again.
