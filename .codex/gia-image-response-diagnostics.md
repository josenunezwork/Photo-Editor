# Bounded image-response failure diagnostics

Status: implemented and locally qualified; actual provider billing remains independent.

The worker already refuses off-profile Gemini frames and retains the full paid
reservation. This amendment explains local refusal with closed metadata; it does
not change admission, budgets, retry policy, geometry tables or execution revision.

`general-image-response-diagnostic-v1` is optional request-local response-format
negotiation on POST /v1/image-edit through one exact features query parameter. The
image request body and provider payload remain unchanged. Unopted, unknown, mixed
or duplicate offers receive the legacy exact failure object. An inspected older
pathname-routed worker ignores the query and returns that readable legacy failure;
the client never resends paid work to obtain diagnostics.

The optional diagnostic contains only its fixed revision and a closed reason.
Geometry refusal additionally permits expected and observed integer dimensions
from 1 through 65535. No arbitrary messages, URLs, identifiers, prompts, image data
or provider fields cross this contract. The service reparses the diagnostic before
serialization. One existing bounded JPEG marker parser supplies both admission
and dimension evidence; off-profile bytes never reach decoding or acceptance.

Accounting continues to use kind and dispatch state. A completely received malformed
JSON response can be a known local invalid/sent refusal. Interrupted or oversized
reads, cancellation and uncertain decoder cleanup retain conservative treatment.
Catalog failures remain pre-dispatch. CURRENT/REPAIR fences, consumed calls and
full holds remain unchanged; diagnostic detail implies neither a refund nor a known
invoice. External experiment-ledger reconciliation is a separate boundary.

Focused checks cover exact legacy/new negotiation, absent and malformed details,
wrong geometry without decoding, full retained holds, body interruption and Stop.
No raw-response persistence, new provider call or automatic retry is introduced.

The integrated production revision `dd97cb2a` passed focused parser/client,
JPEG/adapter and authenticated HTTP checks, both typechecks, changed-file lint,
and one agentic build/privacy/bundle check. Independent source review found no
remaining material diagnostic issue. Prior full holds and recorded failures remain
unchanged. Qualification and test/docs-only closure are retained at
`/private/tmp/gia-focused-closure-19d7a4b11-20261102/`; no new live provider failure
or invoice reconciliation is claimed by these checks.
