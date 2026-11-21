# CP10 W0 historical resource and latency evidence

Baseline: `3e291cfec22fbade743ac64ef8afd61fd05b942c` (2026-09-06).
This isolated experiment did not edit product code or widen admission at its recorded baseline.
Its measurements and ownership references are historical; verify current code and contracts before
using them to choose an implementation.

## Reproduction

The Playwright entry points were removed with the main browser suites. The commands below
are from the pre-removal tree at `6685b3a8812c3ced098f7f7f7bee2f25f210e595`. Use that revision
to inspect the harness and the reports' recorded revisions for matched measurements.

```sh
npx playwright test --config=experiments/cp10/playwright.cp10.config.ts --list
npx playwright test --config=experiments/cp10/playwright.cp10.config.ts
```

The config derives from the canonical Agent Run config, changes the test directory,
port to 4203, output location, and server cwd. It preserves Chromium, WebGL arguments,
one worker, zero retries and feature environment. A quiet slot must be coordinated
with the root before the timed run. The imported CC8 harness is archived at
`/private/tmp/cc-execution/cc8-quiet-timing-a748b899-harness.ts`; this variant uses the
same actual import, trusted keyboard/click, region gesture and displayed/proven endpoint.

Four cases compare small/3 MP sources with and without timing probes. Each has one
initial request and five regional corrections. Instrumented cases additionally
record one separately reported sixth correction with the CDP sampling profiler.
The input PNG uses the existing asymmetric CC2 fixture, not a new numeric oracle.
The ordinary source import hash is verified before timing. No provider requests.

Probes pass through original `Compositor.captureCreativeNativeSnapshot`, WebGL
`readPixels`, and typed-array `slice`, `every`, `some` calls without replacing their
arguments, return values or exceptions. They store metadata only, never clone
native frames, invoke a second renderer or fabricate a proof. Restore happens in
`finally`. Output is capped at 2048 probe records per action. Generic typed-array
spans are not exclusively proof spans; attribution below combines source inspection
with their observed carrier sizes. Native capture includes readPixels; these times
must not be added as independent costs. CDP sampled self time is an estimate, not a
wall-clock phase measurement. Profiling startup/actionability overhead is outside the
trusted-event timing and may appear in the full CDP profile.

Raw evidence writes to `/private/tmp/cp10-evidence/`; never overwrite another
source/variant receipt during comparison. Change the suffix when changing source.

## Reports

- [Fresh stage measurements](stage-report.md)
- [Tile feasibility and rejected assumptions](tile-report.md)
- [Resource calculations and implementation seams](resource-seams.md)
