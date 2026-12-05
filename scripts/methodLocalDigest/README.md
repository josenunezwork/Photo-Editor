# Saved-Look implementation digest

`LOCAL_METHOD_IMPLEMENTATION_DIGEST` in `src/lib/automation/generalImage/methodLocalCatalog.ts` is the identity of
saved Looks. `projectPhotoPrepStore.ts` compares it with stored rows. It is never regenerated blindly. When a lane changes
a file in `LOCAL_METHOD_IMPLEMENTATION_FILES`, the lane picks one of two options.

## Equivalent: no saved Look can produce different output or holds

Add or update `entries/equivalent/<path with / replaced by __>.json`:

```json
{ "file": "src/lib/marketplace/resample.ts", "qualified": "<hash the digest committed to>", "equivalent": "<sha256 of the new bytes>", "reason": "<evidence>" }
```

If the file already has an entry, keep `qualified` and replace `equivalent`.

An extra source pinned outside the digest uses `entries/pinned/<path>.json`:

```json
{ "file": "...", "sha256": "...", "reason": "..." }
```

## Identity change: saved Looks must be qualified again

Do not edit the digest constant. Add `entries/identity-change/<lane>.json`:

```json
{ "lane": "<lane>", "runner": "<label for Looks bound to the old digest>", "op": "frame-subject", "reason": "<which saved-Look behaviour changed>" }
```

`op` must be a helper op. At landing, `vite-node scripts/methodLocalDigest/cli.ts --settle` runs on the merged tree. It
writes the recomputed digest and adds `entries/requalify/<previous digest>.json`. It also deletes the declarations. It
refuses two cases: a changed digest with no declaration, and a declaration with no change. `--check` reports without
writing.

`methodLocalCatalog.test.ts` requires an exact match whenever no declaration is pending.
