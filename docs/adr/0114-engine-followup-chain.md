# 0114 — Engine Follow-ups Refine the Shown Result

## Status

Accepted, decided by the planning session under the owner's delegation.

## Decision

An engine result belongs to a short, document-scoped chain in Ask. A refinement uses the shown result as its working
source and carries the previous request and the same permission mask. Try again repeats that step's request and
input with a fresh task. For pixel results, whole-result strength changes interpolate the original and result in linear light on the
device; they make no provider request. Their interactive draft uses at most a 1024 px edge; Keep and the next engine pass apply the same strength to the full retained pixels, rather than publishing the preview. Undo that selects the preceding preview step. No preview writes History.

One Keep publishes the selected result through the revision-bound canvas port as one History command. A kept photo
may be refined again, with a fresh document binding; the next Keep is its own single command. Native editable results
retain their native publication path. All steps are memory-only and are released on Discard, closing the task or
closing its document. No chain data is added to recents, recovery or project storage.

All passes share the original model and image allowance and sharing choices. The same request fields carry the
previous request as text and the previous result as source pixels; general-image-v13 has no new wire fields,
recipients or default uploads. A later pass never renews an allowance. Unavailable refinements retain the shown step
and answer in one sentence.

## Current limits

Native editable results keep their staged publication path. They refuse local pixel blending rather than flattening
adjustment nodes. A previously staged native step cannot be selected again after a Keep changes its document binding;
a new engine pass starts from the kept photo. The existing 4,194,304-pixel engine capture limit is unchanged.
