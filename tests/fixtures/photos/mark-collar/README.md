# Grounded mark repair photographs

These are development-only crops at the original pixel scale from the first repeat of the grey grille and wood door price-tag cases. The source, first donor draft, and original fallback donor mask are from the live evaluator on `7b5377f2d`, whose collar path matches `4ed1c89b4`. The repaired image and its donor mask are from the archive on `24f72c83e`.

The crops preserve 24 pixels of context beyond the initial worker ROI on each side. `scope.png` is the projected development task location. `truth.png` is the labelled contaminated footprint. The tests replay retained donor pixels through the host repair and publication paths without starting a worker or calling a provider.

The blue-door stock-label crop uses repeat 2 from the outline-rule evaluation at `3f4c96cea` for the source, first donor draft and its grounded matte. The clean donor repair and its matte come from Main A, pass 1, repeat 2. The crop starts at (1213, 610) in the 1775 × 1087 source. Ask located the label in this run, so the scope covers the whole crop.
