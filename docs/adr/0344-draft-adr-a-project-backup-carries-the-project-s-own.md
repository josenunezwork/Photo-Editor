# ADR 0344 — Draft ADR: a project backup carries the project's own decisions, and nothing about the device

Status: proposed. Decided by the project-backup lane; the owner asked for a backup that brings the whole project back.

## Context

A `.gimpshoproj` held photos, names, notes, color, ratings and flags. Product groups made by hand, product details from a
shop list, the Instructions for Ask, saved decisions and saved looks were lost without a word, so a restored project had
to be sorted again.

## Decision

1. **What is added.** Per photo: `product`, `productFamily`. Per project: `brief`, `decisions` (without ids), `view`
   (sort, size, square, groupByProduct) and `looks` (name and look-file text). `projectArchiveDetails.ts` names every
   field. Two more fields travel in `record` without being read: `productSheet` and `shot`, less any key inside them, at
   any depth, whose name suggests an account, a key, money, consent or a device link. `projectArchiveRecord.ts` holds a
   rule for every known field, and the typecheck fails when a new one has none. A stored field without a rule stays home
   and the person is told: this build cannot judge it, and on restore a file could plant a value a later build trusts.
   The same rules apply on restore. In `record`, only texts that are exactly a photo's old id,
   or a group id named after one, change.
2. **The archive `version` stays 1.** Older builds refuse any other version but ignore unknown fields, so they open new
   files without the new parts. `detailsVersion` counts the parts: a higher number than a build knows still opens, and
   the person is told that something newer was left out. All of it is in `manifest.json`, because older builds cap the
   number of ZIP entries.
3. **A look comes back as settings to try.** Proof is about the photos it ran on, and an imported file is not proof. The
   looks wait in `gimpshop.projectBackupLooks.v1:<project id>` (one bounded row per project, deleted with it) and are
   offered in Looks through the look file's import path. A look with engine-written steps holds program text, so it is
   refused when a backup is made and when one is read; its name is listed as not included.
4. **Group ids follow their photos.** Ids of the form `manual:<photo>` and `shape:<photo>` name a photo, and restored
   photos have new ids, so those are mapped. All new ids are made before the first photo is read.
5. **Every part is read by itself.** A damaged decision, look, group or product is counted and left out. Instructions
   are all or nothing: with a line missing they could mean the opposite.
6. **Restored instructions are read before they are sent.** Ask sends them to a model only when the person includes them
   for one request, and that box now shows every line, not only the first.
7. **The person is told first.** Back Up Project opens a list of what is and is not in the file before making it. A new
   part must be added to that list in the same change.
8. **Only Back Up Project carries these parts.** The archive writer adds them when its caller passes `fullBackup`. Any
   other `.gimpshoproj` holds none of them, because it may be handed to someone else.

## Left out on purpose

Versions, Undo and recovery copies (kept rule 2); Ask conversations and edit memory; runs, drafts, holds and receipts;
accounts, keys, spending and consent; file handles, folder grants, watched folders and schedules, which would start work
or point at another device; export history, export presets and brand kits, which belong to the device; capture facts,
which are local-only by an earlier decision; remembered choices and photos left out of looks, which are tied to a look
id that a restored look does not have.

## Consequences

A later build must add a field to the rules before a backup carries it. Inside `productSheet` the name check is a net, not
a promise: a private value under an innocent name would still travel.

Cloud backup is unchanged and still lacks every part named above. A restored look costs one sample trial.
