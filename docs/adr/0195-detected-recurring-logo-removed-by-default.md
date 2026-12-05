# ADR 0195 — A detected recurring logo is removed by default on a new Look

Status: draft (pmlogo lane). Precedent: ADR 0191 (default output changes are recorded with the change).

## Decision

When learning finds a recurring logo in the photos a new Look will cover, the logo question opens with "Remove it" selected instead of "Keep it". The default applies only to a new automatic Look (not a reproof, imported, authored, fixed-scope or saved Look) and only until the person touches the logo choice. Choosing Keep it, then editing anything else, stays Keep it.

## Why

The owner's job is consistent catalogue images and ADR 0183 already removes corner logos in Prepare. Making the person find and open the logo section to get the common outcome hid the default.

## Unchanged

`HAND_BUILT_LOGOS_DEFAULT`, share and reproof defaults, and every pinned saved-Look file. The default is applied in the dialog's effective settings, so saved Looks keep whatever policy they were built with.

Also in this change: the logo scope line counts the photos actually checked ("the first 256 checked photos (of 300)") when learning read fewer photos than the project holds. Copy only.
