# ADR draft — The full check packs its test files by measured time, also in a fresh checkout

Status: Accepted — decided by the lead session under the owner's delegation, 31 December 2026.

## Decision

The gate already packs the files of its unit shards longest first, but only where an earlier run left its times in the same
checkout. Landings use fresh checkouts, so they were packed by count. The times of the slow files (3 seconds and more) are
now committed in `scripts/gate/slowUnitFiles.json`, written from the gate's own records by `scripts/gate/slowUnitFiles.mjs`.
A checkout's own record wins over it. A file without a time weighs 3 seconds.

On a host with at least 24 cores and 64 GB there are ten process shards instead of eight. The source and process shards
run at a lower priority than the build with its checks and the browser files, which are the longest chains.

The browser files still run one after another in one controller, but from the start and no longer after the chunk check
(ADR 0130). None of them reads the build. One,
`service.binaryTransport.process.test.ts`, listens on two fixed ports that nothing else in the same check uses; two
checks at once on one computer could clash there, as before. A failure beside other work still runs again alone.

The long tests beside a landing run four at a time on such a host instead of two.

numpy gets one thread in the tests of both (`OPENBLAS_NUM_THREADS`, unless it is set already).

Times decide only where a file runs. What runs is still the exact selected set, in exactly one shard each, and every shard
must report exactly its files.

## Reason

On four landings the slowest process shard took 332 to 633 seconds while others ended after 10 to 200 and cores stood idle.
Replaying one of them with the times of the three before it gives 400 seconds for the slowest shard of ten, which is one
single file, and under 300 for all others. The browser files began 180 to 290 seconds into the check and then ended it. More than ten shards would not end sooner and each holds 1.4 to 2.7 GB.
The 24 long tests of the largest landing took 732 seconds in two workers, longer than the check beside them.
A quarter of the processor time of a landing was spent in the system. numpy's OpenBLAS opens one thread per core at every start, and on
a full host they spin: one small start of the cutout helper took 8 seconds of processor time, and 0.3 with one thread, with the same bytes.
