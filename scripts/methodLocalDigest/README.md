# Saved-Look code fingerprints

A saved Look is proven on sample photos with the code installed at the time. Each of its steps carries a digest of that
code, so a stored Look is qualified again when code that can alter its output has changed, and only then. The digests are the
`LOCAL_METHOD_*_DIGEST` constants in `src/lib/automation/generalImage/methodLocalCatalog.ts`. They are never regenerated
blindly, and lanes never write hashes.

Covered files are `LOCAL_METHOD_IMPLEMENTATION_FILES`: code that decides output pixels, mattes, tones or holds. Journals,
retries, storage, reports and command-line arguments are not covered. `codeParts.ts` puts each file in one part:

| Part | A change stales |
| --- | --- |
| `look`, `program`, `cli`, every `decode-*` | every saved Look, prepared photos, and command-line runs in progress |
| `tone` | Looks with a reference tone, prepared photos, runs in progress |
| `role` | only role-method, recorded-automation and Look runs in progress on the command line |

A file that no part names is in `look`. A Look binds the command line's code and every photo format because one stored Look runs
in both hosts and on any photo, and its file does not say which it was proven with: photos it was not proven on would otherwise
come out differently with nothing said. When unsure which part a file belongs to, leave it in one that every Look binds. A
wrongly stale Look costs a new sample run; a wrongly current one is wrong output over a whole catalogue.

## A lane that changes a covered file

Add one declaration, `entries/declare/<lane>.json`, naming every covered file the lane changed (adding a file to the
list, removing one, or moving one to another part counts as a change):

```json
{ "lane": "<lane>", "files": ["src/lib/marketplace/resample.ts"], "kind": "equivalent", "reason": "<evidence>" }
```

- `equivalent`: nothing that binds the file's part (see the table) can produce different output or holds: no saved Look, and for
  `role` no role method or recorded automation. Cite the evidence.
  The identity tracks the default (worker) path's output, so moving a non-default driver onto the worker path's
  already-proven output is equivalent, when a test shows the worker path's stored rows unchanged and the moved driver's
  stored rows now equal to them.
- `identity-change`: what the file's part covers must be qualified again. Say which behaviour changed.

A file whose content was accepted before, for example by an exact revert, needs no declaration.

One declaration has one kind. A lane that needs both adds a second file, `<lane>-<word>.json`, with that as its `lane`.

### Covering more files

A lane that adds files to the list, or brings some back, owes a ruling on every change main made to them since the lane wrote its
rows in `fingerprints.json`. The lanes that made those changes landed under the shorter list, so they had nothing to declare.
After merging main, `--check` refuses and names the files. For each, whoever integrates the widening lane:

1. reads what main did: `git log -p <commit that wrote the row>..HEAD -- <file>`;
2. rules on it under the new list. An older declaration or ADR says where to look; it answered for the old coverage, so it is not
   evidence that nothing the new part binds can change;
3. names the file in the widening lane's own declaration, not in one for the lane that already landed.

Never write the rows again to make the refusal go away: that accepts the change unread. A lane that is still open and touched
a newly covered file adds it to its own declaration when it next merges main.

Do not edit the digest constants or the other files in `entries/`, and do not run `--settle` in a lane. Before READY, run
`npx vitest run src/lib/automation/generalImage/methodLocalCatalog.test.ts`; it runs the settle step read-only and
fails on an undeclared change. `vite-node scripts/methodLocalDigest/cli.ts --check` prints what landing would do.

## Landing

`vite-node scripts/methodLocalDigest/cli.ts --settle` runs on the merged tree. `entries/fingerprints.json` keeps, per
covered file, every content ever accepted (`known`) and the row it stands for. A part's fingerprint is the hash of its
files' rows, so it depends on their bytes only: there is no counter, and the same bytes always give the same fingerprint.

- Content that is not in `known` must be named by a declaration, else the landing is refused. Two lanes that edited
  different parts of one file both declare it; the merged bytes settle once.
- Equivalent content takes the file's current row, so no fingerprint moves. Changed content gets a row of its own, which
  moves the fingerprint of that file's part.
- Declarations are then deleted and `entries/fingerprints-receipt.json` records them. `--check`, `--settle` and the
  catalog test compare `fingerprints.json` with its copy at the merge base (`GATE_BASE` or `origin/main`, then `main`) and
  accept a difference only when replaying the receipt from the base copy reproduces it.

## Looks saved before the split

Until the split one digest covered everything. `baseline` in `fingerprints.json` holds that digest and what each part's
fingerprint was on the same tree. While the parts a digest covers equal the baseline, the digest *is* the old one, so
Looks, proofs, prepared photos and unfinished runs stored under it stay valid and nothing stored is rewritten.
`entries/accepted.json` and `entries/settle-receipt.json` belong to the single digest and are frozen; the first is still
read for equivalents that landed just before the split.

## Renewing a stale Look

`localMethodCatalogForArtifact` in `methodLocalCompatibility.ts` returns null exactly when code a Look's steps run has
changed. Renewal starts there: bind the steps to `installedLocalMethodCatalog()`, run the stored samples, and compare each
new output with the `candidateDigest` in the stored proof.
