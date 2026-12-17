# ADR 0269 — Draft: desktop project photos linked by folder grant

Status: draft, 2026-12-11. Amends ADR 0255 (one platform seam for a desktop shell) for project storage.

## Decision

Desktop project photos may be linked by grant: `{ kind: 'folder', grantId, path }`. Reading such a
photo through `folders.read` is allowed wherever reading a linked `handle` photo is allowed today,
including Method and Look runs, through `readLinkedFile` only. Automation, agent and MCP surfaces are
never handed the `folders` section. `pick`, `watch`, `reveal`, `write` and `forget` stay behind a
person's action. Opening a project counts as one for `watch`, which only offers new photos and never
adds them.

## Stored shape

- `LibraryDocumentSource` gains `{ kind: 'folder'; grantId; path }`. `LibraryDocumentRef` gains an
  optional `originalFolder: { grantId; path }` (the Keep/Undo twin of `originalHandle`), and
  `LibraryProject` an optional `folderSource: { kind: 'grant'; grantId; name }`.
- All three are optional and additive: no `DB_VERSION` bump, no new store or index, and web rows are
  unchanged. The record guards accept them only with exact keys, a 32-hex grant id and a safe relative
  path (the bridge contract's rules, restated in the eager guard module and pinned to the contract by
  a test).
- Folder refs hold no file handle, so they never enter the handle bundle store.
- Nothing new leaves the device: cloud sync reports a folder photo as `{ kind: 'handle' }` (a device
  file) with no grant id or path, and the automation recipe surface reports it as `'handle'`.
- An older build hides (does not delete) a project holding a folder ref. Desktop updates forward only.
