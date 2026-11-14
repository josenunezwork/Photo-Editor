# Parameterized editor-command fixture

`parameterized-product.png` is a 64 × 48 RGBA test derivative of the CLI survey's
synthetic `SKU-005__01.png` (800 × 1000, source SHA-256
`d2bc2b7d4b187af5013098c970e7bccf4b34a1692ff3d7e63001d2b407c209d0`).
It was resized with Pillow's Lanczos sampler. It contains a synthetic product,
warm background, and varied edges; it is plumbing evidence, not real-photo quality evidence.

The survey's `join-listings.py` binds listing images to pipeline outputs by source SHA-256.
The browser test retains that same source-to-result identity: each parameterized command starts
from this exact fixture, compares its resulting pixels with the requested filter's local kernel,
and proves native Undo restores the input. No listing URL is fetched and no model is contacted.
