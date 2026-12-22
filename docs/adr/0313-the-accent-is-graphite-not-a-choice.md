# ADR 0313 — The accent is graphite, not a choice

Status: accepted. Decided by the accentcolour lane under the owner's delegated theme direction.
Amends ADR 0112, which let saved accents remain personal choices.

Preferences offered eight accents and a custom colour. Any pick recoloured every slider, switch, focus
ring and selected row, then sat beside coral Ask as a second accent; amber and rose also read as warning
and danger. The Accent row is gone. Appearance is System, Light or Dark.

A stored accent is ignored on load and the stored theme is kept. Saves keep the same format, with
`accent: "graphite"`, so an older build still reads them; the next theme change replaces a stored hue.
