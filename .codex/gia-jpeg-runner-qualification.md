# Exact JPEG Dependency Execution Qualification

The eight-hour editor campaign authorizes the implementation and required local
qualification work. This is a prospective root implementation decision after
independent architecture review; it is not a claim that the owner separately
approved a numeric coverage exception. No threshold is lowered or accepted.

The sole lock addition is pinned pure-JavaScript `jpeg-js@0.4.4`, with no runtime
transitive dependency, native addon, installation hook or optional package.
Exact candidate lock SHA: 079733b20261b4ae4915ef13b60af9a2c7a9f5ecc09ae70dc788430c7196727a.
Vitest, V8 provider, jsdom, runner code, platform/runtime admission and worker
counts are unchanged. The reviewed fingerprint remains unchanged until proof.

Clean baseline d210cf394cac2b494843ae5e936cc815ee60aa46 passes all 21,076 tests
with 32 existing skips on Node24, but fails the same 80% non-automation UI branch
floor in both forced forks (76.6189%) and qualified layout (76.61795%). All 656
production files in that bucket are byte-identical in this implementation.
A proposal receipt retains source-manifest and raw-report hashes in
[the qualification proposal](../.artifacts/retained/gia-model-skills-20261101/runner-exception-proposal.json).

This named exact-lock exception separates runner execution/isolation
qualification from application coverage acceptance. Coverage acceptance stays
RED. Complete both Darwin Node24 and Node26 ordinary and coverage executions,
with every case successful, unchanged skips, and no collection/framework/teardown
errors. For every red runtime retain its matching clean-baseline counterexample;
only the reproduced unchanged UI bucket may use this exception. Investigate a
new loss of covered functions or an unexplained source/collection difference.
All other coverage floors must pass.

Use a throwaway, explicitly unaccepted candidate fingerprint only when needed
to exercise the existing production parallel configuration. Complete maintained
concurrent qualification with all native-load/isolation scenarios, full peer
membership, negative handshakes, discovery/routing and override refusals on both
runtimes. Complete full parallel ordinary and coverage executions as well.
Promote the actual reviewed fingerprint only after compact receipts and their
logs/report hashes are retained and reviewed. The final machine-readable status
must explicitly say execution qualified while coverage acceptance is blocked.

Do not alter any coverage include/exclude, threshold, denominator policy,
classifyUnitRun refusal, unknown-lock rule, process exception, worker count or
landing-gate step. Do not label coverage green. The landing gate runs ordinary
test:parallel; its result and the separate red coverage acceptance are reported
independently. This exception qualifies no other lock, runtime or platform.


## Execution decision

The independent review approves only exact-lock execution qualification for
079733b20261b4ae4915ef13b60af9a2c7a9f5ecc09ae70dc788430c7196727a.
The retained [decision](../.artifacts/retained/gia-model-skills-20261101/runner-execution-decision.json)
and matrix distinguish successful test execution from coverage acceptance, which
remains red. Both Node versions pass all 32 fixture controls and the full original
fork and qualified parallel corpora with identical discovery and census skips.
The matched Node24 parallel control has no exact-common function or branch
covered-to-uncovered losses; Node26's outside-focus range remains a documented
runtime/layout caveat. Worker bounds, coverage policy and the landing gate remain
unchanged. The later PSD correction and final combined product require their own
landing gate; dependency qualification is not that product proof.
