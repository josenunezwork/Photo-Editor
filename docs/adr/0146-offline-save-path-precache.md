# ADR 0146 — Install precache carries the offline save path

Status: Accepted — decided by the planning session under the owner's delegation.

## Decision

The install-precache fence moves from 1,495 kB to 1,505 kB gzip. Entry, boot and the on-demand fences are unchanged.

## Reason

The project-saving work of 2026-11-16 made saving safe for ordinary 24–50 MP collections: a photo's pixels are stored
once and shared between versions, every snapshot is written in one transaction, removal frees only pictures no other
snapshot uses, and the free-space report counts each picture once. That code runs whenever a person saves, including
offline, so it must be installed. Sourcemap attribution put about 8.5 kB of growth in that path
(`projectDocuments.ts`, `tileStore.ts`, `libraryMaintenance.ts`, the version-save workflow); the optional dialogs and
copy added under 1 kB. Moving first-use code out instead would push the non-Agent on-demand fence over, which had
under 3 kB of room.

## Consequences

Measured install precache: 1,503.5 kB on Node 24.20.0. The rule from ADR 0145 stands: dormant or optional code never
joins boot or precache to fit a raised fence.
