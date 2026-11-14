# Synthetic catalogue fixture

These six listings and eight images are copied from the CLI survey's generated 20-listing set.
They retain its original listing facts and image order. SKU-005 has two shots; SKU-020 retains one
valid shot and its corrupt third PNG. SKU-002/003 exercise holes, clutter and advisory QC. The
supplied mark is the survey's procedural North Shop mark.

The survey artifacts and `join-listings.py` live in the owner-provided `cx-clisurvey` scratchpad.
The conductor follows that glue's report-designated output/hash continuity across marketplace,
graphics and mark stages, while binding each image to a stable listing/image identity before work.
This avoids conflating two identical source images belonging to different listings.

No real photograph is present. Fixtures establish stage composition, metadata continuity, corrupt
input handling and byte reproducibility; they do not qualify product-photo appearance. The tiny
fixture presentation uses 256 px PNGs to keep two complete CLI runs plus retries below one minute.
Its holes warnings are blocking, while other non-pass QC findings remain advisory.
