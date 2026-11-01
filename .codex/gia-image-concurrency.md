# Independent Remote Image Queue

Owner authorization is the current eight-hour editor campaign with $100 OpenAI
and $50 Gemini caps, unchanged. Baseline 308414195e7c266a5182cf1bfe1ce916421cbeb7
contains the image-set integration; its live and final landing qualification is
still open. This lane is separate and must not alter that frozen checkout.

The current worker holds its one local slot while waiting on a remote image
service. Add a fixed pool of two for the existing image-edit endpoint, leaving
the native/OCI/SAM pool at one and the model pool policy unchanged. Acquire the
per-task lock first and retain the existing deadline, exact source/method/grant,
recipient, revocation and journal-before-dispatch checks after pool acquisition.
The image pool covers preparation, networking and bounded fixed decoding. It
never invokes native compute or widens a task grant. All ordinary/cohort image
requests share this pool. Existing pending-request and two-active-cohort limits
remain unchanged. Abort removes waiting requests, forwards to active backends
and releases slots through the current final cleanup. No schema or provider
change and no fallback/retry are included.

One builder owns serviceScheduler.ts, serviceScheduler.test.ts, service.ts,
service.process.test.ts and the short concurrency paragraph in SAM_LOCAL_SETUP.
No other product modules, dependencies, profiles or image tools are in scope.
Use controlled backend signals: a held image must not block unrelated OCI/SAM;
two independent images enter while a third waits and aborts without dispatch;
same-task requests stay serial while another task uses the second slot; Stop
and shutdown release queued/active work without cancelling unrelated compute.
Do not use fixed sleeps or increase timing limits. No paid calls are needed.
Root integrates only after the preceding cohort browser qualification and
reviews this lane independently. Deadline feature freeze13:10 UTC, handoff14:44.
