# ADR 0150 — Paid image requests reserve the person's cap and record actual spend

Status: Accepted — decided by the owner on 2026-11-17 ("Use my cap", "you can calculate spend").

## Decision

The image engine (`scripts/generalImageWorker/`) may send a paid image request even though the provider does not
publish how it counts an input photo. Before each request it reserves the person's per-image ceiling (the lower of
`--image-cost-micros` and the in-app limit) and refuses locally when the remaining allowance is below it or when the
part it can compute already exceeds it. After the response it calculates the actual spend from the reported usage at
the published rates in `imagePrices.ts`, releases the rest of the reservation and records the receipt as `actual`.
Missing or implausible usage keeps the full ceiling as the charge. A charge above the ceiling is recorded truthfully,
stops further paid images in that run (durably, across resume) and is shown to the person. Direct image edits are
priced at full uncached input rates.
Gemini settlement bills the larger of total and initial input, bills image and unclassified output at the image rate, and bills text output and thought at the text rate. Usage below the requested size’s one-image floor or above the admitted limits keeps the bound.

## Reason

The earlier rule refused every paid image (`price-unavailable`) because no exact price existed before sending. The
reservation bounds what a person commits to, and the receipt from reported usage is the true charge. The interface
calls the cap a reservation and says the provider's charge could exceed it, because it can.

## Consequences

The first live runs should check how often the usage floor rejects real usage, since each rejection charges the full
ceiling. The streamed partial-image fee is added unless the usage breaks it out, which can over-count by about
$0.009 per streamed image.
