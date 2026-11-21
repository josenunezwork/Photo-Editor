# ADR 0178 — Prepare Project Photos Off-Thread and Publish in Order

Status — Accepted, pending integration. This was decided by the planning session under the owner's delegation on 2026-11-21.

The project grid can prepare reusable photo measurements and classical mattes in a
disposable local cache. A linked source must still match live size, modification time
and the SHA-256 of the file bytes before a cached result is used. The storage byte count
describes saved snapshot tiles. Linked rows leave it unset. Apply reuses a prepared matte
only when its input pixels still match after preprocessing.

Apply Look and Keep may prepare several photos off-thread within their memory limits.
Apply admits workers under a 2.5 GiB estimated shared renderer ceiling. Keep publishes
in order under the existing per-photo guards. Review reflects a settled Keep or Undo
as it arrives, and repeated resource bytes can share durable storage. The person's
Keep still controls publication for each photo.

Idle preparation is implemented at `eb5540ab2`, Apply and the Jobs boundary at
`4cd656ee9`, and ordered Keep at `f2fd30293`. All three changes await integration
with the catch-up baseline `00fbaf41d`. See also
[ADR 0168](0168-upgrade-the-local-jobs-database-to-v7.md).
