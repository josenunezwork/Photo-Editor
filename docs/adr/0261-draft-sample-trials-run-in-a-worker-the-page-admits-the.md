# ADR 0261 — Draft: sample trials run in a worker; the page admits the reply

Status: decided under the owner's delegation (2026-12-11). Lane s-trialworker.

## Context

Authoring or re-proving a Look ran `runMethodSampleTrial` on the page for every sample, freezing it for a full Method run
per sample (about 2 to 7 s at 12 to 24 MP with a 2048 px Look). A trial is accepted only if the page issued it
(`issuedTrials`), so a trial cloned back from a worker could not be accepted.

## Decision

- `projectMethodSampleTrial.worker.ts` runs the unchanged `runMethodSampleTrial`. `projectMethodSampleTrialClient.ts`
  sends a copy of the pixels, terminates the worker on abort and runs the trial on the page when `Worker` is missing,
  the worker fails, live run options (sandbox sessions) are in use, or a reply is refused.
- `admitWorkerMethodSampleTrial` is the only way a worker reply becomes an issued trial. The reply is untrusted data. The
  page recomputes, from the returned bytes and its own Look, parameters, witness and source: the Look, invocation and
  catalog digests, the witness and source fields, the source pixel digest, the mask, logo and preview digests, and the
  plan digest. It admits only shapes the in-thread runner returns (`checks-passed` with no failures; `needs-check` with
  at least one failure). Any mismatch returns null; registration is the last step.
- Acceptance itself is unchanged: `acceptMethodSampleTrial` still recomputes its own digests, and a never-admitted
  clone is still refused.

## Why this is safe

What acceptance relies on is a set of digests that bind the candidate's bytes to the page's Look, parameters and
photo. Admission checks the same bindings against page-side values (not the worker's own claims), so an admitted reply
holds exactly the bytes, plan and identities acceptance would check on an in-thread trial. Check values and
measurements are carried as reported, as they already are in-thread (acceptance never recomputed them); the worker is
the app's own same-origin module running the same code. A refused reply is discarded and the page reruns the trial. Admission costs about 2 to 3% of the trial (51 ms
against 2.1 s at 12 MP, 75 ms against 3.3 s at 24 MP).
