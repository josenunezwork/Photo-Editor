# 0110 — Give the default Pro dock room for layers

Status: Accepted. Its panel sizing is replaced by [the movable panels](2119-a-person-arranges-the-pro-panels-and-the-column-plans-their.md) (24 December 2026).

Decided by the planning session under the owner's delegation.

The previous default protected a 55% Inspector share and capped Layers at three rows. With blend-mode guidance, the layered sample could show only one row at desktop sizes.

For desktop-height docks (at least 600 px), the default now gives Layers the remaining space after reserving at least 140 px, or 23% of the usable dock height, for Inspector. It rounds down to whole rows and caps the default at six rows and never reserves more rows than the document contains. The six-row cap leaves the text Inspector useful even without guidance above the list. Shorter docks retain the previous Inspector-first allocation. The selected blend and opacity row also uses 6 px vertical padding so the text Inspector’s first action row fits whole at 1440 × 900. Compact guidance retains its full explanation on hover, keyboard focus or click without expanding the panel. This makes four rows available at 1280 × 720 and six at 1440 × 900 in the layered sample, including Soft Light.

A saved or newly dragged split continues to take precedence. The adjustable stack ceiling grows from 72% to 80% so the larger default split is accurately announced and reachable by dragging or keyboard. Find Layers and footer actions remain visible. Document content, History, blend math and persisted preference formats are unchanged.

Acceptance is pinned by the dock unit tests and `tests/e2e/ux14-layer-reveal.editor-canary.spec.ts`, including both desktop sizes, each sample layer, Inspector visibility and a dragged split.
