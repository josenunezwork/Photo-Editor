# Local photo library

Real photographs for judging how an edit looks. The images are not in the repository: they belong to
their owners and stay on the machine that downloaded them.

- `stores/` — product photographs from public shop listings, one folder per shop, with `manifest.jsonl`
  (source page, image address, product title, pixel size, date fetched).
- `open/` — openly licensed portraits, landscapes and large camera photographs, with `manifest.jsonl`
  (source page, author, licence).

Tests that must pass on every machine use the procedural fixtures elsewhere under `tests/fixtures/`.
Anything that reads this folder skips when it is empty.
