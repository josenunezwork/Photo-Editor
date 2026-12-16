# 0102 — On-Device Ask Finishing Operations

## Status

Accepted 2026-11-14, decided by the planning session under the owner's delegation.
The implementation assignment reserves ADR 0102 for this decision. This amends
[ADR 0082](0082-creative-partner-operations-and-regions.md)'s seven-operation sentence
for one origin: a request a person typed and the device drafted. Historical CP
specifications remain unchanged.

## Decision

On-device Ask may draft existing native finishing effects with fixed ancillary
parameters, integer amounts and no new shader. The grammar admits vignette, film
grain, sepia, glow and invert only as each completes native qualification. Native
slider ranges are authoritative; the wire table and mapper both enforce them.
Vignette uses signed native amount (negative darkens, positive lightens), midpoint
0.5, roundness 0.5 and feather 0.4. Grain uses monochrome noise of size 1 with a
fixed seed, so rebuilding a draft produces the same pixels. Sepia uses its native
amount. Glow uses radius 8 and threshold 0.4. Invert is the native perceptual toggle; its optional enabled bit defaults to true.
A disabled owned node expresses turning it off without inventing an amount or
claiming a missing operation is present in an exact proof.

A model may not propose any new kind. The provider tool schema, response parser,
model grammar and coordinator guard keep the seven CP2 kinds and bounds. A new
kind carried unchanged from the request's graph is preserved, including its
instance, scope and position; a model may not edit, add, remove or move it. This
extends the carried-value rule in [ADR 0099 §2](0099-on-device-ask-uses-native-ranges.md).

Vignette is whole-photo only. Other region forms require the existing exact
complement and alpha proof before admission; mapper availability does not promote
a scope. S4 retains [ADR 0100](0100-on-device-ask-layered-backdrop.md)'s immutable
layered backdrop and opaque-composite requirements. New effects are bounded to
the existing 3 MP path; they do not inherit historical 24 MP qualification.

Shadows/highlights is deferred. There is no native tone-region operation in the
registry: levels controls endpoints and gamma, while curves requires defining a
new transfer function. Neither is an established native shadows/highlights
mapping. No exposure substitute or claim to reconstruct clipped detail is made.

## Publication and compatibility

Drafts write no History. The person's explicit Keep publishes the exact proven
frame in one native History command, and Undo restores the original document and
pixels. More/Less and Strength change only owned draft values; a toggle has no
amount to scale. Strength scales the look of the pixels and never their
geometry: a crop, a straighten or a reframe stays exactly as it was asked for,
and has no strength of its own. Words follow the same rule: "a bit less" on a
request with a look changes the look alone, and on a crop or straighten alone
still adjusts that. Words always mean the newest request. Strength alone looks
back: after a later crop or straighten it stays, and still scales the draft's
newest look. Removing a vignette affects only Ask's owned slot. Existing command
IDs, record versions, consent, spending and worker protocols remain unchanged.
Older builds cannot parse newly admitted operation kinds.

## Qualification

Co-located finishing-operation tests exercise grammar, native mapping, wire
bounds, provider exclusion and immutable model carry. The native browser parity
pattern compares displayed draft, kept native effect and exact Undo on RGBA16F
and RGBA8. Qualification evidence and any unshipped kinds are recorded in the
implementation report; this decision alone is not a runtime release receipt.

## Amendment — 2026-11-14

Accepted 2026-11-14, decided by the planning session under the owner's delegation.
The native `shadows-highlights` operation now exists, superseding the deferral
above. On-device Ask admits signed integer shadows and highlights amounts in
−1000…1000, mapped to native −1…1, with radius always 0 (automatic). Positive
shadows lift; negative highlights recover tone without reconstructing clipped
detail. Bare requests use ±0.35, small requests ±0.12, and HDR combines shadow
lift with highlight recovery. The model retains only unchanged carried nodes;
it cannot propose, edit, remove or move this kind. Whole-photo and reviewed
region admission stay within the existing 3 MP envelope: regional proof uses
the full native luminance-neighbourhood result, then the reviewed mask, with
exact complement and alpha preservation. Local photo correction under ADR 0103
prefers this operation over global exposure when the 1st-percentile linear
luminance is at most 0.003 with a healthy median of 0.12…0.32, or when the
99th-percentile luminance is at least 0.9 with a dark but nonzero median below
0.12. Automatic tone amounts stay at or below 0.35; existing exposure, contrast
and colour caps remain. Drafts write no History; only explicit Keep publishes
one command, and Undo restores the source.


## Amendment — Named Colour Ranges and Split Toning, 2026-11-14

Accepted 2026-11-14, decided by the planning session under the owner's delegation.
Typed on-device requests may use `color-range`, mapped to the native
`hue-saturation` effect, with all six R/Y/G/C/B/M ranges in one owned operation.
Each range has signed integer hue, saturation and lightness fields in
−1000…1000, mapped to the native −1…1 arrays; the master stays zero and overlap
stays zero. One slot preserves independent ranges across requests and reuses the
existing More/Less/Strength field algebra without extending graph identity.
Orange shares the native yellow range. Bare saturation steps are 0.25, small
steps 0.08; deeper colours also darken by 0.08. “Turn the blues teal” shifts hue
by −0.17 (−30.6 degrees). Replies name the whole colour range, including when
words name sky, grass, water or leaves: these words never create a semantic mask.
Other object requests remain unserved; plain “less orange” and “less yellow”
retain temperature correction.

`split-tone` maps to native `split-toning` with balance zero, teal `#208c99`
and orange `#f0a050`. One signed amount in −1000…1000 selects warm highlights
and cool shadows when positive, the reverse when negative; its magnitude maps
to the native 0…1 amount. Bare requests use 0.4 and small requests use 0.12.
This is split toning, not a claim to reproduce chemical cross processing,
duotone or neon; those requests remain unserved. Both kinds retain CP2 model
exclusion and unchanged carry, native editable effects, exact Keep and Undo,
and the existing 3 MP envelope. Reviewed regions require native complement and
alpha parity before release; semantic subject/background matching is unchanged.

Optional ADR 0103 sample statistics count chromatic pixels in the same six hue
sectors. A requested range below 0.5 percent of visible sampled pixels produces
an honest absence reply and no new draft. Missing or invalid statistics do not
block a typed colour request. These estimates remain local and do not enter
persisted graphs or model input.


## Draft-size amendment

[ADR 0106](0106-drafts-preview-keep-applies.md) supersedes this decision's on-device megapixel policy and
preview-versus-kept pixel-equality requirements. Local drafts promise the same native operations and values at full
size; kept-result alpha, regional preservation, one-command publication and exact Undo remain required. Historical
qualification measurements above describe their original implementations. Model-origin limits remain unchanged.
