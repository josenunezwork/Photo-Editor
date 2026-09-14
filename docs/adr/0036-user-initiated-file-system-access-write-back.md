# ADR 0036: User-Initiated File System Access Write-Back

## Status

Accepted. This ADR adds a narrowly scoped local persistence path. It does not
change the offline-first or hosted-control-plane boundaries in `AGENTS.md`.

## Context

Until IMP48, **Save Project** only started a browser download. The editor then
cleared its dirty state even though the browser, not GIMPshop Web, owned the
download destination and completion semantics. Chromium already captures
`FileSystemFileHandle`s when a user opens a file, and the Recents side table
may retain them locally for a later user-initiated reopen. That capability can
make an opened `.gimpshop` project behave like an application document, but it
is not universal and it is not permissionless.

## Decision

### 1. Scope and authority

Only a user-created File System Access handle for an already opened
`.gimpshop` archive is eligible for write-back. The browser's **Save Project**
command (including Cmd+S) is the sole invocation. Imported raster, PSD, ORA,
Library, recovered, sample, and newly created documents have no writable
backing file and keep the download flow.

Handles are local browser capabilities only. They may be held in the live tab
map and the existing local Recents side table; they never enter a document
archive, recovery record, automation receipt, provider payload, analytics,
hosted service, or project backup.

### 2. Permission and write protocol

Before writing, the browser queries `readwrite` permission and requests it if
needed. A denial, stale handle, aborted writable stream, close failure, or any
other exception is a failed save: no dirty bit, savepoint, recovery record, or
"on disk" receipt changes. The user sees a concrete local recovery action:
retry Save Project after granting permission, or use Save Project As to start
a download.

The archive is assembled from one captured document session. The writable
stream receives the complete archive and must resolve `close()` before the
savepoint can move. A document/tab identity fence runs after that proof, so a
late completion can never mark a replaced tab or divergent document saved.
Permission is requested before archive encoding so the browser can associate
the request with the original user gesture. Per-tab saves are serialized, and
an editor transition fence holds the captured document stable through encoding
and write-back.

### 3. Truthful save state

The tab savepoint records its destination:

- `on-disk`: the writable stream closed successfully for the captured handle;
- `downloaded`: a browser download was requested. It is a local savepoint for
  close/recovery purposes, but GIMPshop Web cannot prove destination or disk
  persistence.

Visible copy must distinguish **“Saved to name.gimpshop · on disk”** from
**“Downloaded name.gimpshop — the browser owns the copy.”** A save completion
never claims a filesystem write for a download.

### 4. Close and recovery

For a dirty tab with a writable handle, Close Document offers **Save and
Close**. It closes only when write-back proves success and the exact tab remains
current; permission denial or write failure leaves the tab open and dirty.
The usual Cancel and Close Without Saving paths remain explicit.

After a proven savepoint, the dirty recovery record is cleared. While a tab is
dirty, autosave remains the existing local crash-recovery checkpoint; it is
never an implicit disk write. A handle does not make recovered pixels equal to
the disk archive and does not survive recovery through a recovery payload.

**Save Project As** is a browser download copy, not a new writable destination.
Once it becomes the tab's savepoint, the former write-back handle is detached;
a later Cmd+S cannot overwrite the older opened archive.

## Consequences

Chromium users who open a `.gimpshop` file through File System Access gain
real Cmd+S write-back and a safe Save and Close flow. Safari, Firefox, and
documents without an eligible handle retain the portable download behavior.
The product therefore gains a better local persistence experience without
adding general filesystem authority, hidden writes, uploads, or a new backend.

## Amendments

**Amendment (2026-09-14, UI round 6): the download half of the truthful-save
rule now names the browser's downloads and asks the user to confirm arrival.**
Decision section 3 quotes the shipped copy. The download string has changed
from **“Downloaded name.gimpshop — the browser owns the copy.”** to **“Sent
name.gimpshop to your browser downloads — check that it arrived; the browser
owns the copy.”** The rule is unchanged and strengthened: because
`downloadBlob` returns on the synthetic click, a download the user cancelled in
the browser's own Save dialog is indistinguishable from one that landed, so the
copy claims only the request and asks the user to verify the result. The
in-place string **“Saved to name.gimpshop · on disk”** is unchanged, and a save
completion still never claims a filesystem write for a download.
