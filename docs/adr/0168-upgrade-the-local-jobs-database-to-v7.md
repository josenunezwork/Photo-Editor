# ADR 0168 — Upgrade the Local Jobs Database to v7

Status — Accepted, pending integration. This was decided by the planning session under the owner's delegation on 2026-11-21.

Parallel Apply Look preparation can settle detached candidates in a different order from their
preparation. Jobs records those candidates under the next fenced ordinal and accounts for their
storage as they settle. The local IndexedDB schema advances from v6 to v7. A v6 client rejects
the new batch summary field and its writes omit the new candidate counters, so mixed-version
writes could compromise both recovery and storage accounting.

Existing Jobs rows stay in place. An open older connection closes for the version upgrade and
a later v6 open fails with a version error. Older tabs need to reload before using Jobs again.
The migration regression in `4cd656ee9` verifies that a previously queued job survives and
that a stale writer cannot cancel it after the upgrade. The catch-up baseline `00fbaf41d`
still opens Jobs at v6.

See the [Jobs database](../../src/lib/automation/project/jobs/database.ts) and
[its tests](../../src/lib/automation/project/jobs/database.test.ts).
