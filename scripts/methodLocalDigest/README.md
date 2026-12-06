# Saved-Look implementation digest

`LOCAL_METHOD_IMPLEMENTATION_DIGEST` in `src/lib/automation/generalImage/methodLocalCatalog.ts` is the identity of
saved Looks. `projectPhotoPrepStore.ts` compares it with stored rows, so a stored Look is qualified again when the code
that produced its proof changes. It is never regenerated blindly, and lanes never write hashes.

Covered files are `LOCAL_METHOD_IMPLEMENTATION_FILES` (code that determines output pixels, mattes, tones, holds or the
recorded proof) plus the extra sources under `entries/pinned/`.

## A lane that changes a covered file

Add one declaration, `entries/declare/<lane>.json`, naming every covered file the lane changed (adding a file to the
list or removing one counts as a change):

```json
{ "lane": "<lane>", "files": ["src/lib/marketplace/resample.ts"], "kind": "equivalent", "reason": "<evidence>" }
```

- `equivalent`: no saved Look can produce different output or holds. Cite the evidence.
- `identity-change`: saved Looks must be qualified again. Say which saved-Look behaviour changed. Optional `runner` (a
  label for Looks bound to the old digest) and `op` (a helper op, default `frame-subject`).

Do not edit the digest constant, `entries/accepted.json`, or the pinned and requalify entries. Before READY, run
`npx vitest run src/lib/automation/generalImage/methodLocalCatalog.test.ts`; it runs the settle step read-only and
fails on an undeclared change. `vite-node scripts/methodLocalDigest/cli.ts --check` prints what landing would do.

## Landing

`vite-node scripts/methodLocalDigest/cli.ts --settle` runs on the merged tree. `entries/accepted.json` records, per
covered file in digest order, the value the digest commits to (`row`) and the sha256 of the bytes last accepted.

- Every covered file whose bytes differ from `accepted` (or its pinned entry) must be named by a declaration, else the
  landing is refused. Two lanes that edited different parts of one file both declare it; the merged bytes settle once.
- All equivalent: `accepted` becomes the merged bytes (pinned entries likewise); the digest does not move. A removed file
  is retired (its row stays frozen in the digest); an added file is tracked but joins the digest only at the next bump.
- Any identity change: the digest is recomputed from the merged bytes of the listed files, retired rows are dropped,
  the constant is rewritten, and `entries/requalify/<previous digest>.json` is added.
- Declarations are then deleted. An identity-change declaration whose files did not change is refused.

Still read, for lanes started before declarations: `entries/equivalent/<path>.json` (`qualified` must equal the file's
current `row`, `equivalent` the merged bytes) and lane-wide `entries/identity-change/<lane>.json`.
