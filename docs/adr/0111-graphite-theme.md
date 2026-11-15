# 0111 — Graphite chrome for the dark editor

Status: Accepted

Decided by the planning session under the owner's delegation.

The owner requested modern chrome in the spirit of Apple's pro apps. Graphite replaces the dark
palette's tinted greys with the supplied near-neutral tone steps, system typography, 8px controls,
12px panels and dialogs, and 10px floating chrome. Blue marks focus and selection; a separate darker
blue carries white action labels. State hues and action fills remain separate roles.

Raised and hover surfaces admit primary, secondary and muted text above 4.5:1; active rows retain
primary prose. Control boundaries retain at least 3:1. Panel separation uses tone and a 9% white
hairline instead of near-black grooves. Floating material uses an 85% opaque fill with backdrop blur,
with opaque fallbacks for reduced transparency and unsupported filters. Panels stay opaque and no
shadow weight increases. The 80% trial left blue glyphs at 2.80:1 over white; 85% gives 3.31:1.
Control outlines use `#96969b` to clear 3:1 even against a pressed segmented item. The 13px base
size passes the five-viewport UI census without raising a baseline limit; explicit control sizes stay.
The design system records measured contrasts and the token mirror.

The default accent, WebGL surround and install chrome mirror the new tokens so the loaded editor
matches its stylesheet. Existing saved accents remain personal choices. Token names, persisted
formats, document publication, History and provider defaults do not change. The existing light
palette remains independently overridable; redesigning it is future work.
