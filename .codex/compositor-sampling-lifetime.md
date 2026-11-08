# Composite sampling filter lifetime

Display at reduced zoom uses linear texture sampling. The accumulator is reused for compositing, where nearest sampling is required. Restore nearest sampling after display, including on failure. Downscaled composite samples explicitly use linear sampling and restore nearest afterward; full-size samples retain nearest sampling.

The implementation leaves compositor math, shader programs, dithering, caching and history unchanged. The focused qualification passed 83 CPU tests and five Chromium WebGL2 browser tests, along with application and script typechecks, documentation checks, changed-file lint and diff checks. The browser coverage includes odd and even accumulator parity, four zoom levels, full and reduced readback, and incremental replay against a fresh full composite.

A private paired diagnostic identified accumulator filter lifetime as the cause of the observed neutral-adjustment discrepancy on the bag design. With the fix, the real bag trial preserved the full RGBA8, PNG and native composite for the original, neutral adjustment and Undo; the changed adjustment and Redo also matched. The real hoodie trial changed the composite when its Color Dodge layer was hidden and restored the full RGBA8, PNG and native composite on Undo. Both retained source pixels and layer resources. Independent visual review accepted the five bag images at full view and native detail.

These browser trials used software SwiftShader WebGL2; physical-GPU behavior remains unqualified. The hoodie import still has severe unsupported Fill behavior. These checks do not establish general PSD import fidelity, smart-object editability or PSD export fidelity.

The first full quick gate found six stale class-count assertions in three unrelated capability and operation-policy suites. The same failures reproduced on clean base `c76eccd57c4eccd81f4c7d27c8f1af9770ff3346`; the fixture update accounts for the existing reviewed editable-text content class while retaining the closed catalog and default-policy checks.
